/**
 * Passive benchmark strategies executed by the same engine, with the same
 * calendar, costs, settlement and dividend rules as the player.
 * See SIMULATION_RULES.md §12.
 */
import type { BenchmarkSpec, SimulationConfig } from './config.js';
import { D, ZERO, money } from './decimal.js';
import { quarterOf } from './dates.js';
import type { MarketData } from './market-data.js';
import { positionQty } from './ledger.js';
import { Simulation } from './simulation.js';
import type { DailySnapshot } from './types.js';

export interface BenchmarkResult {
  spec: BenchmarkSpec;
  available: boolean;
  reason?: string;
  daily: DailySnapshot[];
}

interface BenchState {
  spec: BenchmarkSpec;
  available: boolean;
  reason?: string;
  sim?: Simulation;
}

export function benchmarkConfig(player: SimulationConfig, spec: BenchmarkSpec): SimulationConfig {
  return {
    ...player,
    id: `${player.id}:bench:${spec.id}`,
    title: spec.label,
    accountType: 'cash',
    allowFractional: true,
    allowShort: false,
    optionsLevel: 0,
    allowFutures: false,
    maxLeverage: 1,
    dividendReinvest: true,
    instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market', 'index'],
    instrumentIds: undefined,
    limits: undefined,
    benchmarks: [],
    cashInterest: spec.kind === 'tbills' ? { enabled: true, spreadBps: 0 } : { enabled: false, spreadBps: 0 },
  };
}

export class BenchmarkRunner {
  private states: BenchState[];

  private constructor(states: BenchState[]) {
    this.states = states;
  }

  static create(md: MarketData, player: SimulationConfig): BenchmarkRunner {
    const states: BenchState[] = [];
    for (const spec of player.benchmarks) {
      const cfg = benchmarkConfig(player, spec);
      const sim = Simulation.create(md, cfg);
      const view = sim.view();
      const needed = spec.kind === 'buy_and_hold' ? [spec.instrumentId] : spec.kind === 'sixty_forty' ? [spec.equityId, spec.bondId] : [];
      const missing = needed.filter((id) => !view.instrument(id));
      if (missing.length) {
        states.push({ spec, available: false, reason: `No data for ${missing.join(', ')} at the start date` });
        continue;
      }
      if (spec.kind === 'tbills' && !cfg.rates.riskFree && !md.info().rates?.riskFree) {
        states.push({ spec, available: false, reason: 'No Treasury bill rate series in this dataset' });
        continue;
      }
      states.push({ spec, available: true, sim });
    }
    const runner = new BenchmarkRunner(states);
    return runner;
  }

  static restore(md: MarketData, serialized: Array<{ spec: BenchmarkSpec; available: boolean; reason?: string; state?: string }>): BenchmarkRunner {
    return new BenchmarkRunner(
      serialized.map((s) => ({ spec: s.spec, available: s.available, reason: s.reason, sim: s.state ? Simulation.restore(md, s.state) : undefined })),
    );
  }

  serialize() {
    return this.states.map((s) => ({ spec: s.spec, available: s.available, reason: s.reason, state: s.sim?.serialize() }));
  }

  /** Called at each decision point before the player's week is processed. */
  private act(s: BenchState) {
    const sim = s.sim;
    if (!sim || sim.state.status !== 'active') return;
    const spec = s.spec;
    const capital = D(sim.config.startingCapital);
    if (spec.kind === 'buy_and_hold') {
      if (sim.state.weekIndex === 0) {
        sim.placeOrder({ instrumentId: spec.instrumentId, action: 'buy', type: 'market', tif: 'day', notional: money(capital.times('0.995')).toString() }, 'benchmark');
      }
      return;
    }
    if (spec.kind === 'sixty_forty') {
      const next = sim.nextWeekSessions()[0];
      const newQuarter = next && quarterOf(next) !== quarterOf(sim.state.decisionDate);
      if (sim.state.weekIndex === 0) {
        sim.placeOrder({ instrumentId: spec.equityId, action: 'buy', type: 'market', tif: 'day', notional: money(capital.times('0.6').times('0.995')).toString() }, 'benchmark');
        sim.placeOrder({ instrumentId: spec.bondId, action: 'buy', type: 'market', tif: 'day', notional: money(capital.times('0.4').times('0.995')).toString() }, 'benchmark');
        return;
      }
      if (!newQuarter) return;
      const acct = sim.account();
      const equity = acct.equity;
      const targets: Array<[string, number]> = [
        [spec.equityId, 0.6],
        [spec.bondId, 0.4],
      ];
      for (const [id, w] of targets) {
        const mark = acct.valuation.marks.find((m) => m.instrumentId === id);
        const cur = mark?.marketValue ?? ZERO;
        const target = equity.times(w);
        const diff = target.minus(cur);
        const px = sim.referencePrice(id);
        if (!px || px.isZero()) continue;
        if (diff.lt(equity.times('-0.005'))) {
          const qty = diff.abs().div(px).toDecimalPlaces(6, 1);
          const held = positionQty(sim.state.positions[id]);
          const q = qty.gt(held) ? held : qty;
          if (q.gt(0)) sim.placeOrder({ instrumentId: id, action: 'sell', type: 'market', tif: 'day', quantity: q.toString() }, 'benchmark');
        }
      }
      for (const [id, w] of targets) {
        const mark = acct.valuation.marks.find((m) => m.instrumentId === id);
        const cur = mark?.marketValue ?? ZERO;
        const diff = equity.times(w).minus(cur);
        if (diff.gt(equity.times('0.005'))) {
          try {
            sim.placeOrder({ instrumentId: id, action: 'buy', type: 'market', tif: 'day', notional: money(diff.times('0.99')).toString() }, 'benchmark');
          } catch {
            // Buying power is checked at entry against current cash; sells settle first at the open,
            // so a rebalance buy that does not fit now is skipped rather than approximated.
          }
        }
      }
    }
  }

  advance() {
    for (const s of this.states) {
      if (!s.sim || s.sim.state.status !== 'active') continue;
      this.act(s);
      s.sim.advanceWeek();
    }
  }

  results(): BenchmarkResult[] {
    return this.states.map((s) => ({ spec: s.spec, available: s.available, reason: s.reason, daily: s.sim?.state.daily ?? [] }));
  }

  simulation(id: string): Simulation | undefined {
    return this.states.find((s) => s.spec.id === id)?.sim;
  }
}
