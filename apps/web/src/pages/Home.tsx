import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, standalone } from '../api';
import { Badge, Card, DataTable, ErrorBox, Loading, useAsync } from '../components/ui';
import { useApp, type Profile } from '../context';
import { fmtDate, money } from '../format';

export default function Home() {
  const { profile, setProfile, setGameId, game } = useApp();
  const nav = useNavigate();
  const profiles = useAsync<Profile[]>(() => api.get('/api/profiles'), [profile?.id]);
  const games = useAsync<any[]>(() => (profile ? api.get(`/api/games?profileId=${profile.id}`) : Promise.resolve([])), [profile?.id, game?.id]);
  const [name, setName] = useState('');
  const [showNew, setShowNew] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    const p = await api.post<Profile>('/api/profiles', { name: name.trim() });
    setProfile(p);
    setName('');
    profiles.reload();
  };
  const open = (id: string) => {
    setGameId(id);
    nav('/dashboard');
  };
  const remove = async (id: string) => {
    if (!confirm('Delete this game and its saves? This cannot be undone.')) return;
    await api.del(`/api/games/${id}`);
    if (game?.id === id) setGameId(undefined);
    games.reload();
  };

  if (profiles.loading && !profiles.data) return <Loading />;
  if (profiles.error) return <ErrorBox error={profiles.error} onRetry={profiles.reload} />;
  if (!profile)
    return (
      <div style={{ maxWidth: 560 }}>
        <h1>Welcome to TradingSim</h1>
        <p className="muted">A historical market simulator for learning to invest. Play week by week through real (or synthetic) market history with a professional brokerage interface. No real money is involved and nothing here is investment advice.</p>
        <Card title="Create a local player profile">
          <div className="row">
            <input placeholder="Your name or nickname" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
            <button className="primary" onClick={create}>Create profile</button>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            {standalone
              ? 'Everything runs in this browser: profiles and games are saved here, on this device only, and nothing is sent to a server. Export a session log to back up a game or move it elsewhere.'
              : 'Profiles are stored only on this computer.'}
          </p>
        </Card>
      </div>
    );
  return (
    <div className="col">
      <div className="page-title">
        <h1>Games</h1>
        <div className="row">
          <select value={profile.id} onChange={(e) => setProfile(profiles.data?.find((p) => p.id === e.target.value))} aria-label="Profile">
            {profiles.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input placeholder="New profile name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 150 }} />
          <button onClick={create} disabled={!name.trim()}>Add profile</button>
          <button className="primary" onClick={() => setShowNew((v) => !v)}>{showNew ? 'Close' : 'New game'}</button>
        </div>
      </div>
      {showNew && <NewGame onCreated={(id) => open(id)} />}
      <Card title="Your games" flush>
        {games.loading ? (
          <Loading />
        ) : (
          <DataTable
            rows={games.data ?? []}
            empty={<>No games yet. Start one with <b>New game</b> — the beginner academy is a good first step.</>}
            onRow={(g) => open(g.id)}
            columns={[
              { key: 'title', label: 'Game', render: (g) => <><b>{g.title}</b> {g.imported && <Badge kind="historical">imported</Badge>} {g.datasetId === 'synthetic-training' && <Badge kind="synthetic">training</Badge>}</>, sort: (g) => g.title },
              { key: 'mode', label: 'Mode', render: (g) => g.mode.replace('_', ' '), sort: (g) => g.mode },
              { key: 'status', label: 'Status', render: (g) => g.status },
              { key: 'week', label: 'Week', render: (g) => `${g.weekIndex}${g.durationWeeks ? ` / ${g.durationWeeks}` : ''}`, num: true, sort: (g) => g.weekIndex },
              { key: 'date', label: 'Simulated date', render: (g) => (g.mystery ? 'hidden (mystery)' : fmtDate(g.decisionDate)) },
              { key: 'capital', label: 'Starting capital', render: (g) => money(g.startingCapital, 0), num: true },
              { key: 'updated', label: 'Last played', render: (g) => new Date(g.updatedAt).toLocaleString(), sort: (g) => g.updatedAt },
              { key: 'x', label: '', render: (g) => <button className="small danger" onClick={(e) => { e.stopPropagation(); remove(g.id); }}>Delete</button> },
            ]}
            initialSort={{ key: 'updated', dir: -1 }}
          />
        )}
      </Card>
    </div>
  );
}

const MODES: Array<[string, string, string]> = [
  ['academy', 'Beginner academy', 'Guided lessons on the synthetic market; products are introduced step by step.'],
  ['replay', 'Historical replay', 'Play a chosen or random historical period.'],
  ['mystery', 'Mystery timeline', 'Dates and (for real data) company names are hidden.'],
  ['crisis', 'Crisis survival', 'Navigate a difficult period with a drawdown limit.'],
  ['portfolio_manager', 'Portfolio manager', 'Manage a mandate with position and cash limits.'],
  ['challenge', 'Competitive challenge', 'Identical rules for everyone; logs can be compared and ranked.'],
  ['sandbox', 'Sandbox', 'Unlimited duration and flexible settings.'],
];

function NewGame({ onCreated }: { onCreated: (id: string) => void }) {
  const { profile } = useApp();
  const datasets = useAsync<any[]>(() => api.get('/api/datasets'), []);
  const presets = useAsync<any>(() => api.get('/api/presets'), []);
  const [datasetId, setDatasetId] = useState('synthetic-training');
  const [mode, setMode] = useState('academy');
  const [scenarioId, setScenarioId] = useState<string>('academy-1');
  const [preset, setPreset] = useState('beginner');
  const [startDate, setStart] = useState('random');
  const [duration, setDuration] = useState('1y');
  const [capital, setCapital] = useState('10000');
  const [mystery, setMysteryOpt] = useState<boolean | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [adv, setAdv] = useState<Record<string, unknown>>({});
  const [customBench, setCustomBench] = useState('');
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ds = datasets.data?.find((d) => d.id === datasetId);
  const scenarios = useMemo(() => (presets.data?.scenarios ?? []).filter((s: any) => s.mode === mode && s.dataset === (ds?.synthetic ? 'synthetic' : 'historical')), [presets.data, mode, ds]);
  useEffect(() => {
    if (mode === 'academy') setDatasetId('synthetic-training');
    setScenarioId(scenarios[0]?.id ?? '');
  }, [mode, datasetId, scenarios.length]);
  const needsScenario = ['academy', 'crisis', 'portfolio_manager', 'challenge'].includes(mode);
  const scenario = scenarios.find((s: any) => s.id === scenarioId);

  const create = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const g = await api.post('/api/games', {
        profileId: profile!.id,
        datasetId,
        mode,
        preset,
        title: title || undefined,
        scenarioId: needsScenario ? scenarioId || undefined : undefined,
        startDate: needsScenario ? undefined : startDate,
        duration,
        startingCapital: capital,
        mystery,
        customBenchmarkId: customBench || undefined,
        overrides: Object.keys(adv).length ? adv : undefined,
      });
      onCreated(g.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (datasets.loading || presets.loading) return <Loading />;
  const set = (k: string, v: unknown) => setAdv((a) => ({ ...a, [k]: v }));
  return (
    <Card title="New game">
      <div className="col">
        <div className="wizard-step">
          <h4>1. Dataset</h4>
          <div className="grid g2">
            {datasets.data?.map((d) => (
              <button key={d.id} className={`choice ${datasetId === d.id ? 'on' : ''}`} onClick={() => setDatasetId(d.id)} disabled={!!d.error}>
                <b>{d.name ?? d.id}</b> {d.synthetic ? <Badge kind="synthetic" /> : <Badge kind="historical" />}
                <div className="small muted">{d.error ?? `${d.instruments} instruments · ${d.synthetic ? 'fictional market' : `${d.startDate} → ${d.endDate}`}`}</div>
              </button>
            ))}
          </div>
          {!datasets.data?.some((d) => !d.synthetic) && (
            <p className="small muted" style={{ marginTop: 8 }}>
              {standalone ? (
                <>This online version includes the synthetic training market only. Real market data cannot be published with the app because of provider licences; to play real market history, run TradingSim on your own computer and build a dataset there (see the README on GitHub).</>
              ) : (
                <>No historical dataset is installed yet. Real market data cannot be bundled with the app because of provider licences; build one on this computer with <code>npm run data:fetch</code> (see README and DATA_SOURCES.md). The synthetic training market works offline.</>
              )}
            </p>
          )}
          {ds && !ds.synthetic && ds.coverageNotes?.length > 0 && <details className="small"><summary>Coverage notes ({ds.coverageNotes.length})</summary><ul>{ds.coverageNotes.map((n: string) => <li key={n}>{n}</li>)}</ul></details>}
        </div>
        <div className="wizard-step">
          <h4>2. Mode</h4>
          <div className="grid g4">
            {MODES.map(([k, l, d]) => (
              <button key={k} className={`choice ${mode === k ? 'on' : ''}`} onClick={() => setMode(k)}>
                <b>{l}</b>
                <div className="small muted">{d}</div>
              </button>
            ))}
          </div>
          {needsScenario && (
            <div style={{ marginTop: 10 }}>
              {scenarios.length === 0 ? (
                <p className="warn small">No scenarios for this mode on this dataset. {ds?.synthetic ? '' : 'Try the synthetic training market, or another mode.'}</p>
              ) : (
                <div className="grid g3">
                  {scenarios.map((s: any) => (
                    <button key={s.id} className={`choice ${scenarioId === s.id ? 'on' : ''}`} onClick={() => setScenarioId(s.id)}>
                      <b>{s.name}</b>
                      <div className="small muted">{s.description}</div>
                      <div className="small">Objective: {s.objective}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="wizard-step">
          <h4>3. Rules</h4>
          <div className="grid g4">
            {Object.entries(presets.data.presets).map(([k, p]: [string, any]) => (
              <button key={k} className={`choice ${preset === k ? 'on' : ''}`} onClick={() => setPreset(k)}>
                <b style={{ textTransform: 'capitalize' }}>{k}</b>
                <div className="small muted">{p.description}</div>
              </button>
            ))}
          </div>
          {scenario?.config && <p className="small muted">This scenario sets some rules itself (e.g. {Object.keys(scenario.config).join(', ')}).</p>}
        </div>
        <div className="wizard-step">
          <h4>4. Period and capital</h4>
          <div className="grid g4">
            {!needsScenario && (
              <label className="field">
                Start week
                <select value={startDate === 'random' ? 'random' : 'pick'} onChange={(e) => setStart(e.target.value === 'random' ? 'random' : ds?.synthetic ? '2005-01-03' : '2008-01-07')}>
                  <option value="random">Random</option>
                  <option value="pick">Choose a date</option>
                </select>
              </label>
            )}
            {!needsScenario && startDate !== 'random' && <label className="field">Date<input type="date" value={startDate} min={ds?.startDate} max={ds?.endDate} onChange={(e) => setStart(e.target.value)} /></label>}
            {!scenario && (
              <label className="field">
                Duration
                <select value={duration} onChange={(e) => setDuration(e.target.value)}>
                  {['3m', '6m', '1y', '3y', '5y', 'unlimited'].map((d) => <option key={d} value={d}>{d === 'unlimited' ? 'Unlimited (sandbox)' : d.replace('m', ' months').replace('y', ' year(s)')}</option>)}
                </select>
              </label>
            )}
            <label className="field">Starting capital ($)<input inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} /></label>
            <label className="field">Title (optional)<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          </div>
          <label className="check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={mystery ?? (mode === 'mystery' || !!ds?.synthetic)} onChange={(e) => setMysteryOpt(e.target.checked)} /> Mystery mode: hide real dates{ds?.synthetic ? '' : ' and company names'}
          </label>
        </div>
        <details className="wizard-step">
          <summary><b>Advanced settings</b> <span className="muted small">(override the rules preset)</span></summary>
          <div className="grid g4" style={{ marginTop: 10 }}>
            <label className="field">Account type<select value={(adv.accountType as string) ?? ''} onChange={(e) => set('accountType', e.target.value || undefined)}><option value="">Preset</option><option value="cash">Cash</option><option value="margin">Margin</option></select></label>
            <label className="field">Realism<select value={(adv.realism as string) ?? ''} onChange={(e) => set('realism', e.target.value || undefined)}><option value="">Preset</option><option value="simplified">Simplified (no costs)</option><option value="standard">Standard</option><option value="strict">Strict</option></select></label>
            <label className="field">Commissions<select value={(adv.commission as string) ?? ''} onChange={(e) => set('commission', e.target.value || undefined)}><option value="">Preset</option><option value="era">Era-typical</option><option value="zero">Zero</option><option value="flat">$4.95 per order</option><option value="classic">$9.99 per order</option><option value="per_share">$0.005 per share</option></select></label>
            <label className="field">Max leverage<select value={String(adv.maxLeverage ?? '')} onChange={(e) => set('maxLeverage', e.target.value ? Number(e.target.value) : undefined)}><option value="">Preset</option><option value="1">1×</option><option value="1.5">1.5×</option><option value="2">2× (Reg T)</option></select></label>
            <label className="field">Options<select value={String(adv.optionsLevel ?? '')} onChange={(e) => set('optionsLevel', e.target.value === '' ? undefined : Number(e.target.value))}><option value="">Preset</option><option value="0">Off</option><option value="1">Level 1: covered</option><option value="2">Level 2: + long options</option><option value="3">Level 3: + spreads</option><option value="4">Level 4: + uncovered</option></select></label>
            <label className="check"><input type="checkbox" checked={!!adv.allowShort} onChange={(e) => set('allowShort', e.target.checked || undefined)} /> Short selling</label>
            <label className="check"><input type="checkbox" checked={!!adv.allowFutures} onChange={(e) => set('allowFutures', e.target.checked || undefined)} /> Futures (synthetic)</label>
            <label className="check"><input type="checkbox" checked={!!adv.allowFractional} onChange={(e) => set('allowFractional', e.target.checked || undefined)} /> Fractional shares</label>
            <label className="check"><input type="checkbox" checked={!!adv.dividendReinvest} onChange={(e) => set('dividendReinvest', e.target.checked || undefined)} /> Reinvest dividends</label>
            <label className="check"><input type="checkbox" checked={!!(adv.cashInterest as any)?.enabled} onChange={(e) => set('cashInterest', e.target.checked ? { enabled: true, spreadBps: 50 } : undefined)} /> Interest on cash (T-bill − 0.5 %)</label>
            <label className="field">Custom benchmark (instrument id)<input placeholder={ds?.synthetic ? 'e.g. SYN:XTEC' : 'e.g. US:EFA'} value={customBench} onChange={(e) => setCustomBench(e.target.value)} /></label>
          </div>
          <p className="small muted">Margin and shorting require a margin account. Options and futures are synthetic (model-priced) and labelled as such everywhere.</p>
        </details>
        {err && <ErrorBox error={err} />}
        <div className="row">
          <button className="primary" onClick={create} disabled={busy || (needsScenario && !scenarioId)}>{busy ? <span className="spinner" /> : null} Start game</button>
        </div>
      </div>
    </Card>
  );
}
