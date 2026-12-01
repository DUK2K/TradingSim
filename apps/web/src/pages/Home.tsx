import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, standalone } from '../api';
import { DataTable, ErrorBox, Loading, PageHead, Section, useAsync } from '../components/ui';
import { useApp, type Profile } from '../context';
import { fmtDate, money } from '../format';

const MODE_LABEL: Record<string, string> = {
  academy: 'Beginner academy',
  replay: 'Historical replay',
  mystery: 'Mystery timeline',
  crisis: 'Crisis survival',
  portfolio_manager: 'Portfolio manager',
  challenge: 'Challenge',
  sandbox: 'Sandbox',
};

export default function Home() {
  const { profile, setProfile, setGameId, game, easy } = useApp();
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
      <div style={{ maxWidth: 600 }}>
        <h1>Welcome to TradingSim</h1>
        <p className="lead">Learn to invest by playing through market history one week at a time: research, place orders, and see how your decisions hold up. No real money is involved, and nothing here is investment advice.</p>
        <form
          className="card"
          style={{ marginTop: 20 }}
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <label className="field" htmlFor="new-profile">
            What should we call you?
          </label>
          <div className="row" style={{ marginTop: 6 }}>
            <input id="new-profile" className="grow" placeholder="Your name or nickname" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="primary" type="submit" disabled={!name.trim()}>
              Create profile
            </button>
          </div>
          <p className="note" style={{ marginTop: 10, marginBottom: 0 }}>
            {standalone
              ? 'Everything runs in this browser: your profile and games are saved here, on this device only, and nothing is sent to a server.'
              : 'Your profile and games are stored only on this computer.'}
          </p>
        </form>
      </div>
    );
  const list = games.data ?? [];
  const newOpen = showNew || (!games.loading && list.length === 0);
  return (
    <div>
      <PageHead
        title={newOpen ? (list.length === 0 ? 'Start your first game' : 'New game') : 'Your games'}
        sub={
          <span className="row tight">
            Playing as
            <select value={profile.id} onChange={(e) => setProfile(profiles.data?.find((p) => p.id === e.target.value))} aria-label="Player profile">
              {profiles.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </span>
        }
        actions={list.length > 0 && !newOpen ? <button className="primary" onClick={() => setShowNew(true)}>New game</button> : undefined}
      />
      {newOpen && <NewGame onCreated={(id) => open(id)} onCancel={list.length ? () => setShowNew(false) : undefined} />}
      {list.length > 0 && (
        <Section title={newOpen ? 'Your games' : undefined}>
          {games.loading ? (
            <Loading />
          ) : (
            <div className="card flush">
              <DataTable
                rows={list}
                onRow={(g) => open(g.id)}
                columns={[
                  { key: 'title', label: 'Game', render: (g) => <><b>{g.title}</b><span className="sub">{MODE_LABEL[g.mode] ?? g.mode}{g.imported ? ' · imported' : ''}</span></>, sort: (g) => g.title },
                  { key: 'week', label: 'Progress', render: (g) => (g.status === 'active' ? `Week ${g.weekIndex}${g.durationWeeks ? ` of ${g.durationWeeks}` : ''}` : 'Finished'), sort: (g) => g.weekIndex },
                  ...(easy ? [] : [{ key: 'date', label: 'Simulated date', render: (g: any) => (g.mystery ? 'Hidden (mystery)' : fmtDate(g.decisionDate)) }, { key: 'capital', label: 'Started with', render: (g: any) => money(g.startingCapital, 0), num: true }]),
                  { key: 'updated', label: 'Last played', render: (g) => new Date(g.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), sort: (g) => g.updatedAt },
                  {
                    key: 'x',
                    label: <span className="visually-hidden">Actions</span>,
                    render: (g) => (
                      <span className="row tight" style={{ justifyContent: 'flex-end' }}>
                        <button className="small" onClick={(e) => { e.stopPropagation(); open(g.id); }}>{g.status === 'active' ? 'Continue' : 'View'}</button>
                        <button className="small ghost danger" onClick={(e) => { e.stopPropagation(); remove(g.id); }} aria-label={`Delete ${g.title}`}>Delete</button>
                      </span>
                    ),
                  },
                ]}
                initialSort={{ key: 'updated', dir: -1 }}
              />
            </div>
          )}
        </Section>
      )}
      <Section title="Players" className="card no-print">
        <details className="more">
          <summary>Add another player</summary>
          <div className="row more-body">
            <input placeholder="Name or nickname" value={name} onChange={(e) => setName(e.target.value)} aria-label="New player name" />
            <button onClick={create} disabled={!name.trim()}>Add player</button>
          </div>
        </details>
      </Section>
    </div>
  );
}

/** Goal first; then only the choices that goal needs. */
const GOALS: Array<{ mode: string; title: string; desc: string; more?: boolean }> = [
  { mode: 'academy', title: 'Learn the basics', desc: 'Short guided lessons on a practice market. Best place to start.' },
  { mode: 'replay', title: 'Replay market history', desc: 'Trade week by week through a chosen or random period.' },
  { mode: 'sandbox', title: 'Sandbox', desc: 'Everything is on: every instrument, margin and short selling, options and futures. Choose your starting money and play as long as you like.' },
  { mode: 'mystery', title: 'Mystery timeline', desc: 'Dates (and, for real data, company names) are hidden.', more: true },
  { mode: 'crisis', title: 'Crisis survival', desc: 'Get through a difficult period within a loss limit.', more: true },
  { mode: 'portfolio_manager', title: 'Portfolio manager', desc: 'Manage money under position and cash limits.', more: true },
  { mode: 'challenge', title: 'Challenge', desc: 'Identical rules for everyone; results can be compared.', more: true },
];

const PRESET_LABELS: Record<string, string> = { beginner: 'Beginner', standard: 'Standard', realistic: 'Realistic', advanced: 'Advanced', everything: 'Everything on' };

const DURATIONS: Array<[string, string]> = [['3m', '3 months'], ['6m', '6 months'], ['1y', '1 year'], ['3y', '3 years'], ['5y', '5 years'], ['unlimited', 'No end date']];

function Option({ on, onClick, title, desc, children }: { on: boolean; onClick: () => void; title: string; desc?: string; children?: ReactNode }) {
  return (
    <button type="button" className="option" aria-pressed={on} onClick={onClick}>
      <b>{title}</b>
      {desc && <span className="desc">{desc}</span>}
      {children}
    </button>
  );
}

function NewGame({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel?: () => void }) {
  const { profile } = useApp();
  const datasets = useAsync<any[]>(() => api.get('/api/datasets'), []);
  const presets = useAsync<any>(() => api.get('/api/presets'), []);
  const [datasetId, setDatasetId] = useState('synthetic-training');
  const [mode, setMode] = useState('academy');
  const [scenarioId, setScenarioId] = useState<string>('');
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
  const needsScenario = ['academy', 'crisis', 'portfolio_manager', 'challenge'].includes(mode);
  useEffect(() => {
    if (mode === 'academy') setDatasetId('synthetic-training');
    setScenarioId(scenarios[0]?.id ?? '');
    setPreset(mode === 'academy' ? 'beginner' : mode === 'sandbox' ? 'everything' : 'standard');
    if (mode === 'sandbox') setDuration('unlimited');
    else if (duration === 'unlimited') setDuration('1y');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, datasetId, scenarios.length]);
  const scenario = scenarios.find((s: any) => s.id === scenarioId);
  const capitalNum = Number(capital.replace(/,/g, ''));
  const capitalOk = Number.isFinite(capitalNum) && capitalNum >= 100;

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
        startingCapital: String(capitalNum),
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
  const moreGoal = GOALS.find((g) => g.mode === mode)?.more;
  const historical = (datasets.data ?? []).filter((d) => !d.synthetic && !d.error);
  const mysteryOn = mystery ?? (mode === 'mystery' || !!ds?.synthetic);
  return (
    <div className="card setup" style={{ marginBottom: 8 }}>
      <div className="step">
        <h3><span className="n">1</span> What would you like to do?</h3>
        <div className="options">
          {GOALS.filter((g) => !g.more).map((g) => <Option key={g.mode} on={mode === g.mode} onClick={() => setMode(g.mode)} title={g.title} desc={g.desc} />)}
        </div>
        <details className="more" open={moreGoal || undefined}>
          <summary>More ways to play</summary>
          <div className="options more-body">
            {GOALS.filter((g) => g.more).map((g) => <Option key={g.mode} on={mode === g.mode} onClick={() => setMode(g.mode)} title={g.title} desc={g.desc} />)}
          </div>
        </details>
      </div>

      {mode !== 'academy' && (
        <div className="step">
          <h3><span className="n">2</span> Market</h3>
          {historical.length > 0 ? (
            <div className="options">
              {(datasets.data ?? []).filter((d) => !d.error).map((d) => (
                <Option key={d.id} on={datasetId === d.id} onClick={() => setDatasetId(d.id)} title={d.synthetic ? 'Practice market (fictional)' : d.name ?? d.id} desc={d.synthetic ? `${d.instruments} fictional companies and funds` : `Real history, ${fmtDate(d.startDate)} – ${fmtDate(d.endDate)}`} />
              ))}
            </div>
          ) : (
            <p style={{ margin: 0 }}>
              Practice market with fictional companies.{' '}
              <span className="note">
                Real market history isn’t included because data licences don’t allow it to be shared;{' '}
                {standalone ? 'it can be added when TradingSim runs on your own computer.' : <>you can build it on this computer with <code>npm run data:fetch</code> (see the README).</>}
              </span>
            </p>
          )}
          {ds && !ds.synthetic && ds.coverageNotes?.length > 0 && (
            <details className="more"><summary>Data coverage notes ({ds.coverageNotes.length})</summary><ul className="small more-body">{ds.coverageNotes.map((n: string) => <li key={n}>{n}</li>)}</ul></details>
          )}
        </div>
      )}

      <div className="step">
        <h3><span className="n">{mode === 'academy' ? 2 : 3}</span> {mode === 'academy' ? 'Choose a lesson' : needsScenario ? 'Choose a scenario' : 'When and for how long'}</h3>
        {needsScenario ? (
          scenarios.length === 0 ? (
            <p className="warn">There are no scenarios for this on the selected market. Try the practice market, or another way to play.</p>
          ) : (
            <div className="options" style={{ gridTemplateColumns: '1fr' }}>
              {scenarios.map((s: any) => (
                <Option key={s.id} on={scenarioId === s.id} onClick={() => setScenarioId(s.id)} title={s.name} desc={s.description}>
                  <span className="desc">Goal: {s.objective}</span>
                </Option>
              ))}
            </div>
          )
        ) : (
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field">
              Start
              <select value={startDate === 'random' ? 'random' : 'pick'} onChange={(e) => setStart(e.target.value === 'random' ? 'random' : ds?.synthetic ? '2005-01-03' : '2008-01-07')}>
                <option value="random">A random week</option>
                <option value="pick">A date I choose</option>
              </select>
            </label>
            {startDate !== 'random' && <label className="field">Start date<input type="date" value={startDate} min={ds?.startDate} max={ds?.endDate} onChange={(e) => setStart(e.target.value)} /></label>}
            <label className="field">
              Length
              <select value={duration} onChange={(e) => setDuration(e.target.value)}>
                {DURATIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          </div>
        )}
      </div>

      <div className="step">
        <h3><span className="n">{mode === 'academy' ? 3 : 4}</span> Your account</h3>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field">
            Starting money ($)
            <input inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} aria-invalid={!capitalOk} style={{ width: 160 }} />
          </label>
          {mode !== 'academy' && (
            <label className="field">
              Rules
              <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Rules">
                {Object.keys(presets.data.presets).map((k) => <option key={k} value={k}>{PRESET_LABELS[k] ?? k[0].toUpperCase() + k.slice(1)}</option>)}
              </select>
            </label>
          )}
        </div>
        {!capitalOk && <p className="field-msg error">Enter at least $100.</p>}
        <p className="note" style={{ marginTop: 8 }}>
          {mode === 'academy' || scenario?.config ? `${scenario ? 'This ' + (mode === 'academy' ? 'lesson' : 'scenario') : 'The lesson'} sets the rules it needs. ` : ''}
          {mode !== 'academy' && presets.data.presets[preset]?.description}
        </p>
        <details className="more">
          <summary>Advanced settings</summary>
          <div className="more-body col">
            <div className="grid g3">
              <label className="field">Game name (optional)<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <label className="field">Account type<select value={(adv.accountType as string) ?? ''} onChange={(e) => set('accountType', e.target.value || undefined)}><option value="">From the rules</option><option value="cash">Cash</option><option value="margin">Margin (borrowing allowed)</option></select></label>
              <label className="field">Trading costs<select value={(adv.realism as string) ?? ''} onChange={(e) => set('realism', e.target.value || undefined)}><option value="">From the rules</option><option value="simplified">None (simplified)</option><option value="standard">Standard</option><option value="strict">Strict</option></select></label>
              <label className="field">Commissions<select value={(adv.commission as string) ?? ''} onChange={(e) => set('commission', e.target.value || undefined)}><option value="">From the rules</option><option value="era">Typical for the period</option><option value="zero">None</option><option value="flat">$4.95 per order</option><option value="classic">$9.99 per order</option><option value="per_share">$0.005 per share</option></select></label>
              <label className="field">Maximum leverage<select value={String(adv.maxLeverage ?? '')} onChange={(e) => set('maxLeverage', e.target.value ? Number(e.target.value) : undefined)}><option value="">From the rules</option><option value="1">1× (no borrowing)</option><option value="1.5">1.5×</option><option value="2">2× (Reg T)</option></select></label>
              <label className="field">Options<select value={String(adv.optionsLevel ?? '')} onChange={(e) => set('optionsLevel', e.target.value === '' ? undefined : Number(e.target.value))}><option value="">From the rules</option><option value="0">Off</option><option value="1">Level 1: covered</option><option value="2">Level 2: + buying options</option><option value="3">Level 3: + spreads</option><option value="4">Level 4: + uncovered</option></select></label>
              <label className="field">Custom benchmark (instrument id)<input placeholder={ds?.synthetic ? 'e.g. SYN:XTEC' : 'e.g. US:EFA'} value={customBench} onChange={(e) => setCustomBench(e.target.value)} /></label>
            </div>
            <div className="row" style={{ gap: 18 }}>
              <label className="check"><input type="checkbox" checked={mysteryOn} onChange={(e) => setMysteryOpt(e.target.checked)} /> Hide real dates{ds?.synthetic ? '' : ' and company names'} (mystery)</label>
              <label className="check"><input type="checkbox" checked={!!adv.allowShort} onChange={(e) => set('allowShort', e.target.checked || undefined)} /> Short selling</label>
              <label className="check"><input type="checkbox" checked={!!adv.allowFutures} onChange={(e) => set('allowFutures', e.target.checked || undefined)} /> Futures</label>
              <label className="check"><input type="checkbox" checked={!!adv.allowFractional} onChange={(e) => set('allowFractional', e.target.checked || undefined)} /> Fractional shares</label>
              <label className="check"><input type="checkbox" checked={!!adv.dividendReinvest} onChange={(e) => set('dividendReinvest', e.target.checked || undefined)} /> Reinvest dividends</label>
              <label className="check"><input type="checkbox" checked={!!(adv.cashInterest as any)?.enabled} onChange={(e) => set('cashInterest', e.target.checked ? { enabled: true, spreadBps: 50 } : undefined)} /> Interest on cash</label>
            </div>
            <p className="note" style={{ margin: 0 }}>Short selling and borrowing need a margin account. Options and futures are model-priced (synthetic) and labelled as such.</p>
          </div>
        </details>
      </div>

      {err && <ErrorBox error={err} />}
      <div className="row" style={{ borderTop: '1px solid var(--line)', paddingTop: 16 }}>
        <button className="primary" onClick={create} disabled={busy || !capitalOk || (needsScenario && !scenarioId)}>
          {busy ? <span className="spinner" /> : null} Start game
        </button>
        {onCancel && <button className="ghost" onClick={onCancel}>Cancel</button>}
        <span className="note">
          {money(capitalNum || 0, 0)} on the {ds?.synthetic ? 'practice market' : ds?.name ?? 'selected market'}
          {needsScenario ? (scenario ? ` · ${scenario.name}` : '') : ` · ${DURATIONS.find((d) => d[0] === duration)?.[1].toLowerCase()}`}
          {mysteryOn ? ' · dates shown as Year 1, 2, …' : ''}
        </span>
      </div>
    </div>
  );
}
