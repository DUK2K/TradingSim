/**
 * Game lifecycle: creation from presets and scenarios, command handling with
 * an append-only log, weekly advance with benchmarks and reviews, autosave,
 * save slots (as branches), export, import and verification by replay.
 */
import { randomUUID } from 'node:crypto';
import {
  BenchmarkRunner,
  DURATION_PRESETS,
  ENGINE_VERSION,
  PRESETS,
  Rng,
  SESSION_LOG_FORMAT,
  SESSION_LOG_VERSION,
  Simulation,
  SimulationError,
  addDays,
  buildWeeklyReview,
  upgradeReview,
  canonicalJSON,
  defaultBenchmarks,
  exportSessionLog,
  sha256Hex,
  weekStart,
  type CommandType,
  type GameMode,
  type MarketData,
  type PresetName,
  type SessionLog,
  type SimulationConfig,
  type WeeklyReview,
} from '@tradingsim/engine';
import { HISTORICAL_BENCHMARKS, HISTORICAL_MARKET_IDS, SYNTHETIC_BENCHMARKS, SYNTHETIC_MARKET_IDS } from '@tradingsim/data';
import type { DatasetRegistry } from './datasets.js';
import { scenarioById, type Scenario } from './scenarios.js';
import type { GameRow, SnapshotRow, UserStore } from './store.js';

export interface CreateGameInput {
  profileId: string;
  title?: string;
  datasetId: string;
  preset: PresetName;
  mode: GameMode;
  startDate?: string | 'random';
  duration: string;
  startingCapital?: string;
  mystery?: boolean;
  scenarioId?: string;
  customBenchmarkId?: string;
  overrides?: Partial<Pick<SimulationConfig, 'accountType' | 'allowShort' | 'optionsLevel' | 'allowFutures' | 'realism' | 'commission' | 'maxLeverage' | 'allowFractional' | 'dividendReinvest' | 'cashInterest' | 'instrumentKinds' | 'borrowRateBps' | 'marginSpreadBps'>>;
}

interface Loaded {
  sim: Simulation;
  bench: BenchmarkRunner;
  row: GameRow;
  md: MarketData;
}

export class GameError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const now = () => new Date().toISOString();

export function marketIdsFor(md: MarketData): string[] {
  const ids = md.info().synthetic ? SYNTHETIC_MARKET_IDS : HISTORICAL_MARKET_IDS;
  return ids.filter((id) => md.instrument(id));
}

export function benchmarkIdsFor(md: MarketData) {
  return md.info().synthetic ? SYNTHETIC_BENCHMARKS : HISTORICAL_BENCHMARKS;
}

/** Hash of the rules that must match for two sessions to be ranked against each other. */
export function rulesHash(c: SimulationConfig): string {
  const rules = {
    datasetId: c.datasetId,
    datasetVersion: c.datasetVersion,
    startDate: weekStart(c.startDate),
    durationWeeks: c.durationWeeks,
    startingCapital: c.startingCapital,
    accountType: c.accountType,
    allowFractional: c.allowFractional,
    allowShort: c.allowShort,
    optionsLevel: c.optionsLevel,
    allowFutures: c.allowFutures,
    maxLeverage: c.maxLeverage,
    realism: c.realism,
    commission: c.commission,
    cashInterest: c.cashInterest,
    marginSpreadBps: c.marginSpreadBps,
    borrowRateBps: c.borrowRateBps,
    dividendReinvest: c.dividendReinvest,
    instrumentKinds: [...c.instrumentKinds].sort(),
    instrumentIds: c.instrumentIds,
    limits: c.limits,
    rates: c.rates,
  };
  return sha256Hex(canonicalJSON(rules)).slice(0, 16);
}

export class GameManager {
  private cache = new Map<string, Loaded>();

  constructor(
    private store: UserStore,
    private datasets: DatasetRegistry,
  ) {}

  // ---------------------------------------------------------------------------
  // Profiles
  // ---------------------------------------------------------------------------

  listProfiles() {
    return this.store.db.all<{ id: string; name: string; created_at: string; settings: string }>('SELECT * FROM profiles ORDER BY created_at').map((p) => ({ ...p, settings: JSON.parse(p.settings) }));
  }

  createProfile(name: string) {
    const id = randomUUID();
    this.store.db.run('INSERT INTO profiles (id, name, created_at, settings) VALUES (?,?,?,?)', id, name, now(), JSON.stringify({ hints: true, watchlists: { Default: [] } }));
    return this.listProfiles().find((p) => p.id === id)!;
  }

  updateProfileSettings(id: string, settings: Record<string, unknown>) {
    const p = this.store.db.get<{ settings: string }>('SELECT settings FROM profiles WHERE id = ?', id);
    if (!p) throw new GameError(404, 'not_found', 'Profile not found');
    const merged = { ...JSON.parse(p.settings), ...settings };
    this.store.db.run('UPDATE profiles SET settings = ? WHERE id = ?', JSON.stringify(merged), id);
    return merged;
  }

  // ---------------------------------------------------------------------------
  // Creation
  // ---------------------------------------------------------------------------

  buildConfig(input: CreateGameInput, md: MarketData): SimulationConfig {
    const info = md.info();
    const preset = PRESETS[input.preset] ?? PRESETS.standard;
    const scenario: Scenario | undefined = input.scenarioId ? scenarioById(input.scenarioId) : undefined;
    if (input.scenarioId && !scenario) throw new GameError(400, 'invalid', 'Unknown scenario');
    if (scenario && scenario.dataset !== (info.synthetic ? 'synthetic' : 'historical')) throw new GameError(400, 'invalid', 'This scenario needs a different dataset');
    const durationKey = scenario?.duration ?? input.duration;
    if (!(durationKey in DURATION_PRESETS)) throw new GameError(400, 'invalid', 'Unknown duration');
    const durationWeeks = DURATION_PRESETS[durationKey];
    const seed = Math.floor(Math.random() * 2 ** 31);
    const cal = md.calendar();
    let start = scenario?.startDate ?? input.startDate;
    if (!start || start === 'random') {
      // Leave a year of history before the start and enough data after it.
      const lo = addDays(info.startDate, 380);
      const span = durationWeeks === null ? 52 : durationWeeks;
      const hi = addDays(info.endDate, -7 * span - 7);
      if (hi <= lo) throw new GameError(400, 'invalid', 'The dataset is too short for this duration');
      const days = Math.max(1, Math.round((Date.parse(hi) - Date.parse(lo)) / 86_400_000));
      start = weekStart(addDays(lo, new Rng(seed).int(0, days)));
    }
    const sessions = cal.sessionsBetween(weekStart(start), addDays(weekStart(start), 6));
    if (!sessions.length) throw new GameError(400, 'invalid', 'The chosen start week has no trading sessions');
    const b = benchmarkIdsFor(md);
    const benchmarks = defaultBenchmarks({ sp500: md.instrument(b.sp500) ? b.sp500 : undefined, nasdaq100: md.instrument(b.nasdaq100) ? b.nasdaq100 : undefined, broad: md.instrument(b.broad) ? b.broad : undefined, bonds: md.instrument(b.bonds) ? b.bonds : undefined, fictional: md.info().synthetic });
    if (input.customBenchmarkId) {
      if (!md.instrument(input.customBenchmarkId)) throw new GameError(400, 'invalid', 'Unknown custom benchmark instrument');
      benchmarks.unshift({ id: 'custom', kind: 'buy_and_hold', label: `Custom: ${md.instrument(input.customBenchmarkId)!.symbol} (buy and hold)`, instrumentId: input.customBenchmarkId });
    }
    const capital = input.startingCapital ?? '10000';
    if (!/^\d+(\.\d{1,2})?$/.test(capital) || Number(capital) < 100 || Number(capital) > 1e9) throw new GameError(400, 'invalid', 'Starting capital must be between $100 and $1,000,000,000');
    const { description: _d, ...presetFields } = preset;
    const config: SimulationConfig = {
      id: randomUUID(),
      title: input.title?.trim() || scenario?.name || `${info.synthetic ? 'Training market' : 'Historical'} game`,
      mode: scenario?.mode ?? input.mode,
      datasetId: info.id,
      datasetVersion: info.version,
      startDate: start,
      durationWeeks,
      startingCapital: capital,
      accountType: 'cash',
      allowFractional: false,
      allowShort: false,
      optionsLevel: 0,
      allowFutures: false,
      maxLeverage: 1,
      realism: 'standard',
      commission: 'era',
      cashInterest: { enabled: false, spreadBps: 50 },
      marginSpreadBps: 250,
      borrowRateBps: 30,
      dividendReinvest: false,
      instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'],
      benchmarks,
      mystery: input.mystery ?? (input.mode === 'mystery' || info.synthetic),
      seed,
      rates: {},
      ...presetFields,
      ...(scenario?.config ?? {}),
      ...(input.overrides ?? {}),
      scenario: scenario ? { id: scenario.id, name: scenario.name, objective: scenario.objective } : undefined,
      limits: scenario?.limits,
    };
    if (config.accountType === 'cash') {
      config.allowShort = false;
      config.maxLeverage = 1;
      config.allowFutures = false;
    }
    const kinds = new Set(config.instrumentKinds);
    if (config.optionsLevel > 0) kinds.add('option');
    if (config.allowFutures) kinds.add('future');
    config.instrumentKinds = [...kinds];
    return config;
  }

  create(input: CreateGameInput) {
    const md = this.datasets.get(input.datasetId);
    if (!this.store.db.get('SELECT id FROM profiles WHERE id = ?', input.profileId)) throw new GameError(404, 'not_found', 'Profile not found');
    const config = this.buildConfig(input, md);
    let sim: Simulation;
    try {
      sim = Simulation.create(md, config);
    } catch (e) {
      if (e instanceof SimulationError) throw new GameError(400, e.code, e.message);
      throw e;
    }
    const bench = BenchmarkRunner.create(md, config);
    const ts = now();
    this.store.db.transaction(() => {
      this.store.db.run(
        'INSERT INTO games (id, profile_id, title, mode, dataset_id, dataset_version, engine_version, config, status, decision_date, week_index, state_hash, command_count, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        config.id, input.profileId, config.title, config.mode, config.datasetId, config.datasetVersion, ENGINE_VERSION, JSON.stringify(sim.state.config), sim.state.status, sim.state.decisionDate, 0, sim.hash(), 0, ts, ts,
      );
      this.writeSnapshot(config.id, 'auto', null, sim, bench);
    });
    const row = this.row(config.id);
    this.cache.set(config.id, { sim, bench, row, md });
    return this.summary(config.id);
  }

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------

  private row(id: string): GameRow {
    const r = this.store.db.get<GameRow>('SELECT * FROM games WHERE id = ?', id);
    if (!r) throw new GameError(404, 'not_found', 'Game not found');
    return r;
  }

  list(profileId?: string) {
    const rows = profileId ? this.store.db.all<GameRow>('SELECT * FROM games WHERE profile_id = ? ORDER BY updated_at DESC', profileId) : this.store.db.all<GameRow>('SELECT * FROM games ORDER BY updated_at DESC');
    return rows.map((r) => this.rowSummary(r));
  }

  private rowSummary(r: GameRow) {
    const config = JSON.parse(r.config) as SimulationConfig;
    return {
      id: r.id,
      profileId: r.profile_id,
      title: r.title,
      mode: r.mode,
      datasetId: r.dataset_id,
      datasetVersion: r.dataset_version,
      engineVersion: r.engine_version,
      status: r.status,
      decisionDate: r.decision_date,
      weekIndex: r.week_index,
      durationWeeks: config.durationWeeks,
      startingCapital: config.startingCapital,
      mystery: config.mystery,
      stateHash: r.state_hash,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      imported: !!r.imported,
      verified: !!r.verified,
      rulesHash: rulesHash(config),
      scenario: config.scenario,
    };
  }

  summary(id: string) {
    return this.rowSummary(this.row(id));
  }

  load(id: string): Loaded {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const row = this.row(id);
    const md = this.datasets.get(row.dataset_id);
    if (md.info().version !== row.dataset_version) {
      throw new GameError(409, 'dataset_version', `This game was played on dataset version ${row.dataset_version}; the installed version is ${md.info().version}. Rebuild that version or import the session log elsewhere.`);
    }
    const snap = this.store.db.get<SnapshotRow>("SELECT * FROM game_snapshots WHERE game_id = ? AND kind = 'auto' ORDER BY id DESC LIMIT 1", id);
    let sim: Simulation;
    let bench: BenchmarkRunner;
    if (snap) {
      sim = Simulation.restore(md, snap.state);
      bench = BenchmarkRunner.restore(md, JSON.parse(snap.bench));
      const later = this.store.db.all<{ type: CommandType; payload: string }>('SELECT type, payload FROM game_commands WHERE game_id = ? AND seq > ? ORDER BY seq', id, snap.command_count);
      for (const c of later) this.applyRaw(sim, bench, c.type, JSON.parse(c.payload));
    } else {
      const r = this.replay(md, JSON.parse(row.config), this.commands(id));
      sim = r.sim;
      bench = r.bench;
    }
    if (sim.hash() !== row.state_hash) {
      // Snapshot and log disagree: rebuild from the authoritative command log.
      const r = this.replay(md, JSON.parse(row.config), this.commands(id));
      sim = r.sim;
      bench = r.bench;
    }
    const loaded = { sim, bench, row, md };
    this.cache.set(id, loaded);
    return loaded;
  }

  private commands(id: string) {
    return this.store.db.all<{ type: CommandType; payload: string }>('SELECT type, payload FROM game_commands WHERE game_id = ? ORDER BY seq', id).map((c) => ({ type: c.type, payload: JSON.parse(c.payload) }));
  }

  private applyRaw(sim: Simulation, bench: BenchmarkRunner, type: CommandType, payload: unknown) {
    if (type === 'advance') {
      bench.advance();
      return sim.advanceWeek();
    }
    return sim.apply(type, payload);
  }

  replay(md: MarketData, config: SimulationConfig, commands: Array<{ type: CommandType; payload: unknown }>) {
    const sim = Simulation.create(md, config);
    const bench = BenchmarkRunner.create(md, config);
    for (const c of commands) this.applyRaw(sim, bench, c.type, c.payload);
    return { sim, bench };
  }

  // ---------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------

  /**
   * Apply a command and append it to the log atomically.
   *
   * `expectWeek`, when given, is the week the player was looking at: if the game
   * has moved on since (another tab, a repeated click), the command is refused
   * instead of being applied to a state the player has not seen.
   *
   * If anything fails after the engine has started changing the in-memory game
   * (a week that fails half-way, or a failed database write), the cached copy is
   * dropped so the next request rebuilds it from the saved log, which is the
   * authoritative record. Nothing is persisted unless every step succeeded.
   */
  command<T>(id: string, type: CommandType, payload: unknown, fn: (sim: Simulation, bench: BenchmarkRunner) => T, opts: { expectWeek?: number; persist?: (result: T) => void } = {}): T {
    const g = this.load(id);
    if (g.row.imported) throw new GameError(409, 'read_only', 'Imported sessions are read-only');
    if (opts.expectWeek !== undefined && opts.expectWeek !== g.sim.state.weekIndex) {
      throw new GameError(409, 'stale', `The game has moved on to week ${g.sim.state.weekIndex} since this screen was loaded (week ${opts.expectWeek}). Nothing was changed; reload to see the current state.`);
    }
    const before = g.sim.state.commands.length;
    let result: T;
    try {
      result = fn(g.sim, g.bench);
      const added = g.sim.state.commands.slice(before);
      const ts = now();
      const hash = g.sim.hash();
      this.store.db.transaction(() => {
        for (const c of added) {
          this.store.db.run('INSERT INTO game_commands (game_id, seq, sim_date, week_index, type, payload, issued_at) VALUES (?,?,?,?,?,?,?)', id, c.seq, c.date, c.weekIndex, c.type, JSON.stringify(c.payload), ts);
        }
        this.store.db.run('UPDATE games SET status = ?, decision_date = ?, week_index = ?, state_hash = ?, command_count = ?, updated_at = ? WHERE id = ?', g.sim.state.status, g.sim.state.decisionDate, g.sim.state.weekIndex, hash, g.sim.state.counters.cmd, ts, id);
        if (type === 'advance') this.writeSnapshot(id, 'auto', null, g.sim, g.bench, hash);
        opts.persist?.(result);
      });
    } catch (e) {
      if (type === 'advance' || g.sim.state.commands.length !== before || !(e instanceof SimulationError)) this.cache.delete(id);
      if (e instanceof SimulationError) throw new GameError(e.code === 'not_found' ? 404 : 400, e.code, e.message);
      throw e;
    }
    g.row = this.row(id);
    void payload;
    return result;
  }

  advance(id: string, expectWeek?: number): WeeklyReview {
    const g = this.load(id);
    return this.command(
      id,
      'advance',
      {},
      (sim, bench) => {
        bench.advance();
        const week = sim.advanceWeek();
        return buildWeeklyReview(sim, week, bench.results(), marketIdsFor(g.md));
      },
      {
        expectWeek,
        persist: (review) => this.store.db.run('INSERT OR REPLACE INTO game_reviews (game_id, week_index, review) VALUES (?,?,?)', id, review.weekIndex, JSON.stringify(review)),
      },
    );
  }

  /** Compact list of reviews (week, dates, portfolio change) for navigation. */
  reviewIndex(id: string) {
    this.row(id);
    return this.store.db.all<{ week_index: number; review: string }>('SELECT week_index, review FROM game_reviews WHERE game_id = ? ORDER BY week_index', id).map((r) => {
      const v = JSON.parse(r.review) as WeeklyReview;
      return { weekIndex: v.weekIndex, from: v.sessions[0] ?? v.from, to: v.to, changePct: v.portfolio.changePct, fills: v.fills.length };
    });
  }

  review(id: string, week: number): WeeklyReview {
    this.row(id);
    const r = this.store.db.get<{ review: string }>('SELECT review FROM game_reviews WHERE game_id = ? AND week_index = ?', id, week);
    if (!r) throw new GameError(404, 'not_found', `No review for week ${week}`);
    return upgradeReview(JSON.parse(r.review) as WeeklyReview);
  }

  // ---------------------------------------------------------------------------
  // Saves
  // ---------------------------------------------------------------------------

  private writeSnapshot(id: string, kind: 'auto' | 'slot', name: string | null, sim: Simulation, bench: BenchmarkRunner, knownHash?: string) {
    if (kind === 'auto') this.store.db.run("DELETE FROM game_snapshots WHERE game_id = ? AND kind = 'auto'", id);
    this.store.db.run(
      'INSERT INTO game_snapshots (game_id, kind, slot_name, created_at, sim_date, week_index, state, bench, state_hash, command_count) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, kind, name, now(), sim.state.decisionDate, sim.state.weekIndex, sim.serialize(), JSON.stringify(bench.serialize()), knownHash ?? sim.hash(), sim.state.counters.cmd,
    );
  }

  saveSlot(id: string, name: string) {
    const g = this.load(id);
    this.writeSnapshot(id, 'slot', name.slice(0, 80) || 'Save', g.sim, g.bench);
    return this.listSaves(id);
  }

  listSaves(id: string) {
    return this.store.db.all<Omit<SnapshotRow, 'state' | 'bench'>>('SELECT id, game_id, kind, slot_name, created_at, sim_date, week_index, state_hash, command_count FROM game_snapshots WHERE game_id = ? ORDER BY id DESC', id);
  }

  /** Loading a save slot creates a new game that continues from that point (the original is untouched). */
  branchFromSave(id: string, snapshotId: number) {
    const src = this.row(id);
    const snap = this.store.db.get<SnapshotRow>('SELECT * FROM game_snapshots WHERE id = ? AND game_id = ?', snapshotId, id);
    if (!snap) throw new GameError(404, 'not_found', 'Save not found');
    const newId = randomUUID();
    const config = { ...(JSON.parse(src.config) as SimulationConfig) };
    const ts = now();
    const cmds = this.store.db.all<{ seq: number; sim_date: string; week_index: number; type: string; payload: string; issued_at: string }>('SELECT * FROM game_commands WHERE game_id = ? AND seq <= ? ORDER BY seq', id, snap.command_count);
    this.store.db.transaction(() => {
      this.store.db.run(
        'INSERT INTO games (id, profile_id, title, mode, dataset_id, dataset_version, engine_version, config, status, decision_date, week_index, state_hash, command_count, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        newId, src.profile_id, `${src.title} (from save "${snap.slot_name ?? 'autosave'}")`, src.mode, src.dataset_id, src.dataset_version, src.engine_version, JSON.stringify(config), JSON.parse(snap.state).status, snap.sim_date, snap.week_index, snap.state_hash, snap.command_count, ts, ts,
      );
      for (const c of cmds) this.store.db.run('INSERT INTO game_commands (game_id, seq, sim_date, week_index, type, payload, issued_at) VALUES (?,?,?,?,?,?,?)', newId, c.seq, c.sim_date, c.week_index, c.type, c.payload, c.issued_at);
      this.store.db.run('INSERT INTO game_snapshots (game_id, kind, slot_name, created_at, sim_date, week_index, state, bench, state_hash, command_count) VALUES (?,?,?,?,?,?,?,?,?,?)', newId, 'auto', null, ts, snap.sim_date, snap.week_index, snap.state, snap.bench, snap.state_hash, snap.command_count);
      for (const r of this.store.db.all<{ week_index: number; review: string }>('SELECT week_index, review FROM game_reviews WHERE game_id = ? AND week_index <= ?', id, snap.week_index)) {
        this.store.db.run('INSERT INTO game_reviews (game_id, week_index, review) VALUES (?,?,?)', newId, r.week_index, r.review);
      }
    });
    return this.summary(newId);
  }

  delete(id: string) {
    this.row(id);
    this.store.db.transaction(() => {
      for (const t of ['game_commands', 'game_snapshots', 'game_reviews']) this.store.db.run(`DELETE FROM ${t} WHERE game_id = ?`, id);
      this.store.db.run('DELETE FROM games WHERE id = ?', id);
    });
    this.cache.delete(id);
  }

  // ---------------------------------------------------------------------------
  // Export / import / verification
  // ---------------------------------------------------------------------------

  exportLog(id: string): SessionLog {
    const g = this.load(id);
    const p = this.store.db.get<{ id: string; name: string }>('SELECT id, name FROM profiles WHERE id = ?', g.row.profile_id);
    return exportSessionLog(g.sim, { profileId: p?.id, name: p?.name });
  }

  /** Replay a log against the local dataset; returns whether it reproduces the recorded final state. */
  verify(log: SessionLog): { verified: boolean; reason?: string; hash?: string; sim?: Simulation; bench?: BenchmarkRunner } {
    let md: MarketData;
    try {
      md = this.datasets.get(log.dataset.id);
    } catch {
      return { verified: false, reason: `Dataset ${log.dataset.id} is not installed here` };
    }
    if (md.info().version !== log.dataset.version) return { verified: false, reason: `Log uses dataset version ${log.dataset.version}; installed is ${md.info().version}` };
    if (log.engineVersion !== ENGINE_VERSION) return { verified: false, reason: `Log was produced by engine ${log.engineVersion}; this is ${ENGINE_VERSION}` };
    try {
      const r = this.replay(md, log.config, log.commands);
      const hash = r.sim.hash();
      return hash === log.finalStateHash ? { verified: true, hash, ...r } : { verified: false, reason: 'Replaying the commands did not reproduce the recorded final state', hash, ...r };
    } catch (e) {
      return { verified: false, reason: `Replay failed: ${(e as Error).message}` };
    }
  }

  importLog(log: SessionLog, profileId: string) {
    const v = this.verify(log);
    if (!v.sim || !v.bench) throw new GameError(422, 'unverifiable', v.reason ?? 'Session could not be replayed');
    const id = randomUUID();
    const config = { ...log.config, id };
    const ts = now();
    this.store.db.transaction(() => {
      this.store.db.run(
        'INSERT INTO games (id, profile_id, title, mode, dataset_id, dataset_version, engine_version, config, status, decision_date, week_index, state_hash, command_count, created_at, updated_at, imported, verified) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)',
        id, profileId, `Imported: ${log.config.title} (${log.player.name ?? 'unknown player'})`, config.mode, config.datasetId, config.datasetVersion, log.engineVersion, JSON.stringify(log.config), v.sim!.state.status, v.sim!.state.decisionDate, v.sim!.state.weekIndex, v.sim!.hash(), v.sim!.state.counters.cmd, ts, ts, v.verified ? 1 : 0,
      );
      log.commands.forEach((c, i) => this.store.db.run('INSERT INTO game_commands (game_id, seq, sim_date, week_index, type, payload, issued_at) VALUES (?,?,?,?,?,?,?)', id, c.seq ?? i + 1, c.date, c.weekIndex, c.type, JSON.stringify(c.payload), ts));
      this.writeSnapshot(id, 'auto', null, v.sim!, v.bench!);
    });
    return { game: this.summary(id), verified: v.verified, reason: v.reason };
  }
}

export function validateSessionLogShape(x: unknown): asserts x is SessionLog {
  const l = x as SessionLog;
  if (!l || typeof l !== 'object') throw new GameError(400, 'invalid_log', 'Not a JSON object');
  if (l.format !== SESSION_LOG_FORMAT) throw new GameError(400, 'invalid_log', 'Not a TradingSim session log');
  if (typeof l.version !== 'number' || l.version > SESSION_LOG_VERSION) throw new GameError(400, 'invalid_log', `Unsupported session log version ${String(l.version)}`);
  if (!l.config || !Array.isArray(l.commands) || !l.dataset?.id || typeof l.finalStateHash !== 'string' || !l.summary) throw new GameError(400, 'invalid_log', 'Session log is missing required fields');
  for (const c of l.commands) if (!c || typeof c.type !== 'string' || !['placeOrder', 'cancelOrder', 'amendOrder', 'journal', 'predict', 'exercise', 'advance'].includes(c.type)) throw new GameError(400, 'invalid_log', 'Session log contains an unknown command');
}
