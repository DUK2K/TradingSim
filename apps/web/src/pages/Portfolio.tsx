import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, enc, gameCmd } from '../api';
import { BarsH, LineChart } from '../components/charts';
import { ExportLink } from '../components/ExportLink';
import { Term } from '../components/Term';
import { Card, CardHead, Change, DataTable, ErrorBox, IdBadge, Loading, Modal, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, n, pct, price, qty, signedMoney } from '../format';
import { useCountUp } from '../hooks';

export default function Portfolio() {
  const { game, refreshKey, refresh, canTrade, easy } = useApp();
  const [amending, setAmending] = useState<any>();
  const [exercising, setExercising] = useState<any>();
  const [okMsg, alertOk] = useState<string>();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'overview') as 'overview' | 'orders' | 'transactions' | 'allocation' | 'ledger';
  const st = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  const analytics = useAsync<any>(() => (tab === 'overview' || tab === 'allocation' ? api.get(`/api/games/${game!.id}/analytics`) : Promise.resolve(null)), [game!.id, refreshKey, tab === 'overview' || tab === 'allocation']);
  const orders = useAsync<any[]>(() => (tab === 'orders' ? api.get(`/api/games/${game!.id}/orders`) : Promise.resolve([])), [game!.id, refreshKey, tab]);
  const fills = useAsync<any[]>(() => (tab === 'transactions' ? api.get(`/api/games/${game!.id}/fills`) : Promise.resolve([])), [game!.id, refreshKey, tab]);
  const ledger = useAsync<any>(() => (tab === 'ledger' ? api.get(`/api/games/${game!.id}/ledger?limit=400`) : Promise.resolve(null)), [game!.id, refreshKey, tab]);
  const [err, setErr] = useState<string>();
  if (st.loading && !st.data) return <Loading />;
  if (st.error) return <ErrorBox error={st.error} onRetry={st.reload} />;
  const a = st.data.account;
  const cancel = async (id: string) => {
    setErr(undefined);
    try {
      await api.del(gameCmd(game!, `orders/${id}`));
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const open = (st.data.openOrders as any[]).length;
  const tabs: Array<[typeof tab, string]> = easy
    ? [['overview', 'Overview'], ['orders', `Orders${open ? ` (${open} waiting)` : ''}`], ['transactions', 'Transactions']]
    : [['overview', 'Overview'], ['orders', `Orders${open ? ` (${open})` : ''}`], ['transactions', 'Transactions'], ['allocation', 'Allocation & exposure'], ['ledger', 'Ledger']];
  return (
    <div className="col">
      <div className="page-title" style={{ marginBottom: 0 }}>
        <h1>{easy ? 'My portfolio' : 'Portfolio'}</h1>
        <Tabs value={tab} onChange={(t) => setSp(t === 'overview' ? {} : { tab: t })} options={tabs} />
      </div>
      {a.goodFaithViolations > 0 && <div className="banner warn"><Term id="settlement">Good-faith violations</Term>: {a.goodFaithViolations}. Real brokers restrict cash accounts after repeated violations.</div>}
      {a.marginCall && <div className="banner error" role="alert"><b>Margin call.</b> Equity is below the maintenance requirement of {money(a.maintenanceRequirement)}; positions are sold at the next open until the requirement is met.</div>}
      {err && <ErrorBox error={err} />}
      {okMsg && <div className="banner ok">{okMsg}</div>}
      {exercising && (
        <ExerciseDialog
          position={exercising}
          positions={st.data.positions}
          gameId={game!.id}
          onClose={() => setExercising(undefined)}
          onDone={(m) => { setExercising(undefined); refresh(); alertOk(m); }}
        />
      )}
      {amending && <AmendDialog order={amending} gameId={game!.id} onClose={() => setAmending(undefined)} onDone={() => { setAmending(undefined); refresh(); }} />}
      {tab === 'overview' && (
        <div className="bento enter">
          <AccountCard a={a} analytics={analytics.data} error={analytics.error} onRetry={analytics.reload} />
          <AllocationCard a={a} analytics={analytics.data} error={analytics.error} onRetry={analytics.reload} />
          <HoldingsCard positions={st.data.positions} equity={Number(a.equity)} onExercise={(p) => { setErr(undefined); setExercising(p); }} />
          <RiskCard a={a} analytics={analytics.data} positions={st.data.positions} />
          <OrdersCard orders={st.data.openOrders} onAmend={setAmending} onCancel={cancel} />
          <ActivityCard fills={st.data.recentFills} />
        </div>
      )}
      {tab === 'orders' && (
        <Card flush>
          {orders.loading ? <Loading /> : (
            <DataTable rows={orders.data ?? []} empty="No orders yet." columns={[
              { key: 'id', label: 'Order', render: (o: any) => <span className="mono small">{o.id}</span> },
              { key: 'placed', label: 'Placed', render: (o: any) => fmtDate(o.placedAt), sort: (o: any) => o.seq },
              { key: 's', label: 'Instrument', render: (o: any) => <b>{o.symbol}</b> },
              { key: 'd', label: 'Order', render: (o: any) => <span className="small">{o.description}{o.note ? <span className="muted"> — {o.note}</span> : null}</span> },
              { key: 'f', label: 'Filled', render: (o: any) => `${qty(o.filledQuantity)} / ${o.notional ? '$' + o.notional : qty(o.quantity)}`, num: true },
              { key: 'st', label: 'Status', render: (o: any) => <span className={`badge status-${o.status}`}>{o.status.replace('_', ' ')}</span> },
              { key: 'src', label: 'Source', render: (o: any) => <span className="small muted">{o.source}</span> },
              { key: 'h', label: 'Last event', render: (o: any) => <span className="small muted">{o.history[o.history.length - 1]?.detail ?? o.history[o.history.length - 1]?.event}</span> },
              { key: 'x', label: '', render: (o: any) => (canTrade && ['working', 'partially_filled'].includes(o.status) && o.source === 'player' ? <span className="row nowrap"><button className="small" onClick={() => setAmending(o)}>Amend</button><button className="small danger" onClick={() => cancel(o.id)}>Cancel</button></span> : null) },
            ]} />
          )}
        </Card>
      )}
      {tab === 'transactions' && (
        <Card flush actions={<ExportLink className="small" url={`/api/games/${game!.id}/export?format=csv&table=transactions`}>Export CSV</ExportLink>} title="Executions">
          {fills.loading ? <Loading /> : (
            <DataTable rows={fills.data ?? []} empty="No executions yet." columns={[
              { key: 'd', label: 'Date', render: (f: any) => fmtDate(f.date), sort: (f: any) => f.id },
              { key: 's', label: 'Instrument', render: (f: any) => <b>{f.symbol}</b> },
              { key: 'a', label: 'Action', render: (f: any) => f.action },
              { key: 'q', label: 'Qty', render: (f: any) => qty(f.quantity), num: true },
              { key: 'p', label: 'Price', render: (f: any) => price(f.price), num: true },
              { key: 'v', label: 'Value', render: (f: any) => money(f.notional), num: true },
              { key: 'c', label: 'Comm. + fees', render: (f: any) => money(f.charges), num: true },
              { key: 'i', label: <Term id="slippage">Spread/slip.</Term>, render: (f: any) => money(f.implicitCost), num: true },
              { key: 'r', label: 'Realised', render: (f: any) => (f.realizedPnl !== undefined && f.realizedPnl !== null ? <span className={cls(f.realizedPnl)}>{money(f.realizedPnl)}</span> : '—'), num: true },
              { key: 'st', label: 'Settles', render: (f: any) => fmtDate(f.settlementDate) },
              { key: 'rule', label: 'Execution rule', render: (f: any) => <span className="small muted">{f.rule}</span> },
            ]} />
          )}
        </Card>
      )}
      {easy && tab !== 'allocation' && tab !== 'ledger' && (
        <p className="note">More: <button className="link" onClick={() => setSp({ tab: 'allocation' })}>allocation and exposure</button>, <button className="link" onClick={() => setSp({ tab: 'ledger' })}>double-entry ledger</button></p>
      )}
      {tab === 'allocation' && (analytics.loading || !analytics.data ? <Loading /> : (
        <div className="grid g3">
          <Card title="By asset class"><BarsH rows={analytics.data.allocation.byAssetClass.map((x: any) => ({ label: x.key.replace('_', ' '), value: x.weight }))} format={(v) => pct(v, 1, false)} /></Card>
          <Card title="By sector"><BarsH rows={analytics.data.allocation.bySector.map((x: any) => ({ label: x.key, value: x.weight }))} format={(v) => pct(v, 1, false)} /></Card>
          <Card title="By region"><BarsH rows={analytics.data.allocation.byRegion.map((x: any) => ({ label: x.key, value: x.weight }))} format={(v) => pct(v, 1, false)} /></Card>
          <Card title="Exposure">
            <dl className="kv-list">
              <dt>Long</dt><dd>{money(analytics.data.allocation.long)}</dd>
              <dt>Short</dt><dd>{money(analytics.data.allocation.short)}</dd>
              <dt><Term id="leverage">Gross leverage</Term></dt><dd>{Number(a.leverage ?? 0).toFixed(2)}×</dd>
              <dt>Net exposure</dt><dd>{money(a.netExposure)}</dd>
              <dt><Term id="concentration">Concentration (HHI)</Term></dt><dd>{analytics.data.exposure.latestHHI.toFixed(3)}</dd>
              <dt>Largest position</dt><dd>{pct(analytics.data.exposure.latestMaxWeight, 1, false)}</dd>
            </dl>
          </Card>
        </div>
      ))}
      {tab === 'ledger' && (ledger.loading || !ledger.data ? <Loading /> : (
        <div className="grid g3">
          <Card title="Journal entries (double-entry)" className="span2" flush actions={<ExportLink className="small" url={`/api/games/${game!.id}/export?format=csv&table=ledger`}>Export CSV</ExportLink>}>
            <DataTable rows={ledger.data.entries} maxRows={200} columns={[
              { key: 'd', label: 'Date', render: (e: any) => fmtDate(e.date) },
              { key: 'k', label: 'Kind', render: (e: any) => <span className="small">{e.kind.replace('_', ' ')}</span> },
              { key: 'm', label: 'Memo', render: (e: any) => <span className="small">{e.memo}</span> },
              { key: 'l', label: 'Lines', render: (e: any) => <span className="small mono">{e.lines.map((l: any) => `${l.account} ${Number(l.amount) >= 0 ? '+' : '−'}${Math.abs(Number(l.amount)).toFixed(2)}`).join(' · ')}</span> },
            ]} />
          </Card>
          <Card title="Account balances">
            <p className="small muted">Debits positive, credits negative; the total is always zero.</p>
            <table><tbody>{Object.entries(ledger.data.balances).filter(([, v]) => Number(v) !== 0).map(([k, v]) => <tr key={k}><td className="small mono">{k}</td><td className="num small">{money(v)}</td></tr>)}</tbody></table>
          </Card>
        </div>
      ))}
    </div>
  );
}

const ICON = {
  wallet: 'M3 7h18v12H3zM3 10h18M16 14.5h2',
  pie: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  list: 'M4 7h16M4 12h16M4 17h10',
  shield: 'M12 3l8 4v5c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V7z',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
};
const ico = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

function AccountCard({ a, analytics, error, onRetry }: { a: any; analytics: any; error?: Error; onRetry: () => void }) {
  const { game, easy } = useApp();
  const equity = Number(a.equity);
  const shown = useCountUp(equity, game!.id);
  const bench = analytics?.benchmarks?.find((b: any) => b.id === 'sp500' && b.available && b.series.length > 1);
  const benchRet: number | null = bench?.metrics?.totalReturn ?? null;
  const series = [
    { label: 'Your account', color: 'var(--series-1)', data: (analytics?.equity ?? []).map((x: any) => ({ time: x.date, value: x.equity })) },
    ...(bench ? [{ label: bench.label, color: 'var(--series-5)', width: 1, data: bench.series.map((x: any) => ({ time: x.date, value: x.equity })) }] : []),
  ];
  return (
    <section className="card glow c8" aria-label="Account value">
      <CardHead icon={ico(ICON.wallet)} title={<Term id="equity">{easy ? 'Portfolio value' : 'Account value'}</Term>} />
      <div className="price-row" style={{ marginTop: 0 }}>
        <span className="bignum"><span className="cur">$</span>{shown.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <Change value={a.totalReturn} text={a.totalReturn === null ? '—' : pct(a.totalReturn)} />
        <span className="small muted">
          since you started with {money(a.contributions, 0)}
          {benchRet !== null ? `. ${bench.label}: ${pct(benchRet)} over the same weeks.` : '.'}
        </span>
      </div>
      <dl className="substats">
        <div><dt>Cash</dt><dd>{money(a.cash)}</dd><span className="small muted">{Number(a.marginLoan) > 0 ? `Borrowed ${money(a.marginLoan)}` : `Settled ${money(a.settledCash)}`}</span></div>
        <div><dt><Term id="buying-power">{easy ? 'Available to spend' : 'Buying power'}</Term></dt><dd>{money(a.buyingPower)}</dd>{Number(a.reserved) > 0 && <span className="small muted">{money(a.reserved)} held for waiting orders</span>}</div>
        <div><dt><Term id="unrealized">Unrealised gain</Term></dt><dd className={cls(a.unrealizedPnl)}>{signedMoney(a.unrealizedPnl)}</dd><span className="small muted">Realised {signedMoney(a.realizedPnl)}</span></div>
        <div><dt>Costs paid</dt><dd>{money(a.costsPaid)}</dd><span className="small muted">Income {money(a.income)}</span></div>
      </dl>
      {error ? <ErrorBox error={error} onRetry={onRetry} /> : analytics ? (series[0].data.length > 1 ? <LineChart series={series} height={220} money /> : <p className="muted small">The chart starts after the first week is played.</p>) : <div className="skeleton" style={{ height: 220 }} />}
    </section>
  );
}

/**
 * Where the money is. A long-only cash account is shown as shares of account value (they add up to 100 %).
 * Once there is borrowing or short selling, shares of value no longer add up, so exposure is shown instead:
 * long and short as percentages of equity, on a scale that can exceed 100 %.
 */
function AllocationCard({ a, analytics, error, onRetry }: { a: any; analytics: any; error?: Error; onRetry: () => void }) {
  const equity = Number(a.equity);
  const short = Number(a.shortValue);
  const leveraged = short > 0 || Number(a.marginLoan) > 0 || (a.grossExposurePct ?? 0) > 1.0001;
  const COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
  let body;
  if (error) {
    body = <ErrorBox error={error} onRetry={onRetry} />;
  } else if (!analytics && !leveraged) {
    body = <div className="skeleton" style={{ height: 180 }} />;
  } else if (equity <= 0) {
    body = <p className="muted">Account value is zero or negative, so holdings cannot be expressed as shares of it. See Risk and the ledger for the balances.</p>;
  } else if (!leveraged) {
    const rows = (analytics?.allocation?.byAssetClass ?? []).filter((x: any) => Math.abs(x.value) > 0.005);
    const nonCash = rows.filter((x: any) => x.key !== 'Cash');
    const segs = [...nonCash.map((x: any, i: number) => ({ label: x.key.replace('_', ' '), weight: x.weight, value: x.value, colour: COLOURS[i % COLOURS.length] })), ...rows.filter((x: any) => x.key === 'Cash').map((x: any) => ({ label: 'Cash', weight: x.weight, value: x.value, colour: 'var(--surface-3)' }))];
    body = (
      <>
        <Gauge segs={segs.map((x) => ({ value: Math.max(0, x.weight), colour: x.colour }))} max={1} centre={pct(a.longPct, 1, false)} caption="of your account is invested" />
        <ul className="legendlist">
          {segs.map((x) => <li key={x.label}><i style={{ background: x.colour }} /><span className="grow">{x.label === 'Cash' ? 'Cash' : x.label[0].toUpperCase() + x.label.slice(1)}</span><span className="tnum">{money(x.value)}</span><span className="tnum muted">{pct(x.weight, 1, false)}</span></li>)}
        </ul>
      </>
    );
  } else {
    const gross = a.grossExposurePct ?? 0;
    const max = Math.max(1, gross) * 1.1;
    body = (
      <>
        <Gauge segs={[{ value: a.longPct ?? 0, colour: 'var(--series-1)' }, { value: a.shortPct ?? 0, colour: 'var(--neg)' }]} max={max} mark={1} centre={pct(gross, 0, false)} caption="gross exposure (long plus short, of equity)" />
        <ul className="legendlist">
          <li><i style={{ background: 'var(--series-1)' }} /><span className="grow">Long positions</span><span className="tnum">{money(a.longHoldings)}</span><span className="tnum muted">{pct(a.longPct, 1, false)}</span></li>
          <li><i style={{ background: 'var(--neg)' }} /><span className="grow">Short positions</span><span className="tnum">{money(-short)}</span><span className="tnum muted">{pct(a.shortPct, 1, false)}</span></li>
          <li><i style={{ background: 'transparent', boxShadow: 'inset 0 0 0 1px var(--line-strong)' }} /><span className="grow">Net exposure</span><span className="tnum">{money(a.netExposure)}</span><span className="tnum muted">{pct(a.netExposurePct, 1, false)}</span></li>
          {Number(a.marginLoan) > 0 && <li><i style={{ background: 'var(--warn)' }} /><span className="grow">Borrowed (margin loan)</span><span className="tnum">{money(a.marginLoan)}</span><span /></li>}
        </ul>
        <p className="small muted" style={{ marginTop: 8 }}>The tick marks 100 % of equity. Short positions are owed shares, so they count towards exposure, not towards what you own.</p>
      </>
    );
  }
  return (
    <section className="card c4" aria-label="Allocation">
      <CardHead icon={ico(ICON.pie)} title={leveraged ? 'Exposure' : 'Allocation'} />
      {body}
    </section>
  );
}

function Gauge({ segs, max, mark, centre, caption }: { segs: Array<{ value: number; colour: string }>; max: number; mark?: number; centre: string; caption: string }) {
  const r = 100;
  const cx = 120;
  const cy = 118;
  const pt = (f: number) => { const ang = Math.PI * (1 + Math.min(1, Math.max(0, f))); return `${cx + r * Math.cos(ang)},${cy + r * Math.sin(ang)}`; };
  let acc = 0;
  const arcs = segs.filter((s) => s.value > 0).map((s) => {
    const f0 = acc / max;
    acc += s.value;
    const f1 = acc / max;
    return { d: `M${pt(f0 + 0.004)} A${r},${r} 0 0 1 ${pt(f1 - 0.004)}`, colour: s.colour, len: Math.PI * r * (f1 - f0) };
  });
  return (
    <div className="gauge">
      <svg viewBox="0 0 240 130" width="100%" style={{ maxWidth: 280 }} aria-hidden>
        <path d={`M${pt(0)} A${r},${r} 0 0 1 ${pt(1)}`} stroke="var(--surface-2)" strokeWidth="20" fill="none" />
        {arcs.map((x, i) => <path key={i} d={x.d} stroke={x.colour} strokeWidth="20" fill="none" className="gauge-seg" style={{ strokeDasharray: x.len + 2, strokeDashoffset: 0, animationDelay: `${0.1 + i * 0.15}s` }} />)}
        {mark !== undefined && <line x1={cx + (r - 14) * Math.cos(Math.PI * (1 + mark / max))} y1={cy + (r - 14) * Math.sin(Math.PI * (1 + mark / max))} x2={cx + (r + 14) * Math.cos(Math.PI * (1 + mark / max))} y2={cy + (r + 14) * Math.sin(Math.PI * (1 + mark / max))} stroke="var(--text)" strokeWidth="2" />}
      </svg>
      <div className="c"><b>{centre}</b><span className="small muted">{caption}</span></div>
    </div>
  );
}

function HoldingsCard({ positions, equity, onExercise }: { positions: any[]; equity: number; onExercise: (p: any) => void }) {
  const { openTicket, canTrade, select, easy } = useApp();
  const nav = useNavigate();
  const [openId, setOpenId] = useState<string>();
  const sorted = [...positions].sort((x, y) => Math.abs(Number(y.marketValue)) - Math.abs(Number(x.marketValue)));
  return (
    <section className="card c8" aria-label="Holdings">
      <CardHead icon={ico(ICON.list)} title={<>{easy ? 'What you own' : 'Holdings'} <span className="small muted" style={{ fontWeight: 400 }}>{positions.length} {positions.length === 1 ? 'position' : 'positions'}</span></>} />
      {positions.length === 0 ? (
        <p className="muted">You have no positions yet. Find something on <Link to="/markets">Markets</Link>; orders execute when you play the next week.</p>
      ) : (
        <div className="hold">
          <div className="hhead" aria-hidden><span>Name</span><span className="r">Quantity</span><span className="r">Average cost</span><span className="r">Value</span><span className="r">Gain or loss</span><span className="r">Weight</span><span /></div>
          {sorted.map((p) => {
            const open = openId === p.id;
            const short = p.side === 'short';
            const w = p.weight ?? null;
            return (
              <div key={p.id} className={`hgroup ${open ? 'open' : ''}`}>
                <button type="button" className="hrow" aria-expanded={open} onClick={() => setOpenId(open ? undefined : p.id)}>
                  <span className="who"><IdBadge symbol={p.symbol} small /><span style={{ minWidth: 0 }}><b>{p.symbol}</b>{short && <span className="badge status-rejected" style={{ marginLeft: 6 }}>Short</span>}<span className="sub">{p.option ? `${p.option.right === 'C' ? 'Call' : 'Put'} ${p.option.strike}, expires ${fmtDate(p.option.expiry)}` : p.future ? `Future, expires ${fmtDate(p.future.expiry)}` : p.name}</span></span></span>
                  <span className="r m-hide tnum">{short ? '−' : ''}{qty(Math.abs(Number(p.quantity)))}</span>
                  <span className="r m-hide tnum">{price(p.averageCost)}</span>
                  <span className="r tnum">{money(p.marketValue)}<small className={`m-only ${cls(p.unrealizedPnl)}`}>{signedMoney(p.unrealizedPnl)}</small></span>
                  <span className={`r m-hide tnum ${cls(p.unrealizedPnl)}`}>{signedMoney(p.unrealizedPnl)}<small>{p.unrealizedPct === null ? '' : pct(p.unrealizedPct, 1)}</small></span>
                  <span className="r m-hide tnum">{w === null ? '—' : pct(w, 1, false)}<span className="wbar"><i style={{ width: `${Math.min(100, Math.abs(w ?? 0) * 100 * 3)}%`, background: short ? 'var(--neg)' : undefined }} /></span></span>
                  <svg className="chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
                <div className="lots" aria-hidden={!open}>
                  <div>
                    {p.lots.length > 0 && (
                      <table className="lot-table">
                        <thead><tr><th>Lot (FIFO order)</th><th className="num">Quantity</th><th className="num">Unit cost</th><th className="num">Value</th><th className="num">Gain or loss</th></tr></thead>
                        <tbody>
                          {p.lots.map((l: any, i: number) => (
                            <tr key={i}>
                              <td>{short ? 'Sold short' : 'Bought'} {fmtDate(l.openDate)}{i === 0 && p.lots.length > 1 && <span className="small" style={{ color: 'var(--accent)', marginLeft: 6 }}>{short ? 'covered first' : 'sold first'}</span>}</td>
                              <td className="num">{qty(l.quantity)}</td>
                              <td className="num">{price(l.unitCost)}</td>
                              <td className="num">{money(l.value)}</td>
                              <td className={`num ${cls(l.unrealizedPnl)}`}>{signedMoney(l.unrealizedPnl)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <div className="row" style={{ padding: '8px 4px 12px' }}>
                      {canTrade && <button className="small" onClick={() => openTicket({ instrumentId: p.id, action: short ? 'cover' : 'sell', quantity: String(Math.abs(Number(p.quantity))) })}>{short ? 'Cover' : 'Sell'}</button>}
                      {canTrade && !short && !p.option && !p.future && <button className="small" onClick={() => openTicket({ instrumentId: p.id, action: 'buy' })}>Buy more</button>}
                      {canTrade && p.option && !short && <button className="small" title="Exercise early (American option): processed at the next open" onClick={() => onExercise(p)}>Exercise</button>}
                      {!p.option && !p.future && <button className="small ghost" onClick={() => { select(p.id); nav('/markets'); }}>Show on Markets</button>}
                      <Link className="small" to={`/asset/${enc(p.id)}`}>Research</Link>
                      <span className="small muted grow" style={{ textAlign: 'right' }}>Held since {fmtDate(p.openedOn)}{equity > 0 && Number(p.notional) !== Math.abs(Number(p.marketValue)) ? `, exposure ${money(p.notional)}` : ''}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RiskCard({ a, analytics, positions }: { a: any; analytics: any; positions: any[] }) {
  const m = analytics?.metrics;
  const ex = analytics?.exposure;
  const meter = (label: ReactNode, v: number | null, colour: string, note?: string) => (
    <div className="meterrow">
      <div className="row between"><span className="muted">{label}</span><b className="tnum">{v === null ? '—' : pct(v, 1, false)}</b></div>
      <div className="track-bar" title={note}><i style={{ width: `${Math.min(100, Math.abs(v ?? 0) * 100 / 2)}%`, background: colour }} /></div>
    </div>
  );
  const shorts = positions.filter((p) => p.side === 'short').length;
  return (
    <section className="card c4" aria-label="Risk">
      <CardHead icon={ico(ICON.shield)} title="Risk" />
      <div className="col tight">
        {meter(<Term id="leverage">Gross exposure</Term>, a.grossExposurePct, 'var(--series-1)', 'Bar scale: 0 to 200 % of equity')}
        {meter('Net exposure', a.netExposurePct, 'var(--series-2)')}
        {meter(<Term id="concentration">Largest position</Term>, ex ? ex.latestMaxWeight : null, 'var(--warn)')}
      </div>
      <dl className="kv-list" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <dt><Term id="beta">Beta to the market benchmark</Term></dt><dd>{m?.beta === null || m?.beta === undefined ? <span className="muted" title="Needs at least 60 trading days">not yet</span> : n(m.beta, 2)}</dd>
        <dt><Term id="drawdown">Worst drop from a high</Term></dt><dd className={m && m.maxDrawdown < 0 ? 'neg' : ''}>{m ? pct(m.maxDrawdown, 2) : '—'}</dd>
        <dt><Term id="margin">Margin in use</Term></dt><dd>{a.accountType !== 'margin' ? 'Cash account' : Number(a.maintenanceRequirement) > 0 ? `${money(a.maintenanceRequirement)} (${pct(a.marginUtilization, 0, false)} of equity)` : 'None'}</dd>
        <dt>Short positions</dt><dd>{shorts === 0 ? 'None' : shorts}</dd>
      </dl>
    </section>
  );
}

function OrdersCard({ orders, onAmend, onCancel }: { orders: any[]; onAmend: (o: any) => void; onCancel: (id: string) => void }) {
  const { canTrade } = useApp();
  return (
    <section className="card c6" aria-label="Open orders">
      <CardHead icon={ico(ICON.clock)} title="Open orders"><span className="small muted">Checked when you play the week</span></CardHead>
      {orders.length === 0 ? <p className="muted small">No open orders. Orders placed on Markets wait here until you play the next week.</p> : (
        <div className="txlist">
          {orders.map((o) => (
            <div key={o.id} className="tx">
              <IdBadge symbol={o.symbol} small />
              <span className="grow" style={{ minWidth: 0 }}>{o.description[0].toUpperCase() + o.description.slice(1)}<small>{o.tif === 'gtc' ? 'Until filled or cancelled' : o.tif === 'day' ? 'Next trading day only' : `Until ${fmtDate(o.gtdDate)}`}{o.source !== 'player' ? `, ${o.source}` : ''}</small></span>
              <span className="status-dot" style={{ color: 'var(--warn)' }}>{o.status === 'partially_filled' ? 'Partly filled' : 'Waiting'}</span>
              {canTrade && o.source === 'player' && (
                <span className="row tight nowrap">
                  <button className="small" onClick={() => onAmend(o)}>Amend</button>
                  <button className="small danger" onClick={() => onCancel(o.id)}>Cancel</button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ActivityCard({ fills }: { fills: any[] }) {
  return (
    <section className="card c6" aria-label="Recent activity">
      <CardHead icon={ico(ICON.swap)} title="Recent fills"><Link className="small" to="/portfolio?tab=transactions">All transactions</Link></CardHead>
      {fills.length === 0 ? <p className="muted small">Nothing has executed yet.</p> : (
        <div className="txlist">
          {fills.slice(0, 6).map((f) => {
            const buy = f.action === 'buy' || f.action === 'cover';
            return (
              <div key={f.id} className="tx">
                <IdBadge symbol={f.symbol} small />
                <span className="grow" style={{ minWidth: 0 }}>{f.action[0].toUpperCase() + f.action.slice(1)} {qty(f.quantity)} {f.symbol}<small>{fmtDate(f.date)}, at {price(f.price)}</small></span>
                <span className="tnum">{buy ? '−' : '+'}{money(Math.abs(Number(f.notional)))}</span>
                <span className="status-dot" style={{ color: 'var(--pos)' }}>Filled</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ExerciseDialog({ position: p, positions, onClose, onDone }: { position: any; positions: any[]; gameId: string; onClose: () => void; onDone: (message: string) => void }) {
  const { game } = useApp();
  const held = Math.abs(Number(p.quantity));
  const [contracts, setContracts] = useState(String(held));
  const [err, setErr] = useState<string>();
  const o = p.option;
  const k = Number(contracts);
  const valid = Number.isInteger(k) && k > 0 && k <= held;
  const underlying = p.symbol.split(' ')[0];
  // Shares, strike amount and any short sale come from the engine's exercise preview.
  const pv = useAsync<any>(() => (valid ? api.get(`/api/games/${game!.id}/exercise/preview?instrumentId=${enc(p.id)}&quantity=${k}`) : Promise.resolve(null)), [game!.id, p.id, k, valid]);
  const e = pv.data;
  const submit = async () => {
    setErr(undefined);
    try {
      await api.post(gameCmd(game!, 'exercise'), { instrumentId: p.id, quantity: contracts });
      onDone(`Exercise of ${k} ${p.symbol} contract${k === 1 ? '' : 's'} queued: it is processed at the next session's open.`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title={`Exercise ${p.symbol}`} onClose={onClose}>
      <label className="field" style={{ maxWidth: 220 }}>Contracts (you hold {held})<input inputMode="numeric" value={contracts} onChange={(e) => setContracts(e.target.value)} /></label>
      {valid && pv.error ? <ErrorBox error={pv.error} onRetry={pv.reload} /> : valid && !e ? <Loading /> : valid ? (
        <ul className="small">
          <li>
            {o.right === 'C' ? 'Buys' : 'Sells'} {qty(e.shares)} {underlying} at the {price(o.strike)} strike ({money(e.strikeAmount)}) at the next session's open.
          </li>
          {o.right === 'C' && <li>The purchase needs {money(e.strikeAmount)} of cash or buying power.</li>}
          {o.right === 'P' && Number(e.sharesShort) > 0 && (
            <li className="neg">You hold {qty(e.underlyingHeld)} {underlying}, so {qty(e.sharesShort)} shares would be sold short. That needs a margin account that allows short selling.</li>
          )}
          <li className="muted">Exercising before expiry gives up the option's remaining time value; selling the contract instead keeps it. The option is currently valued at {price(p.price)} per share (model price).</li>
        </ul>
      ) : (
        <p className="small neg">Enter a whole number of contracts between 1 and {held}.</p>
      )}
      {err && <ErrorBox error={err} />}
      <div className="row" style={{ marginTop: 10 }}><button className="primary" disabled={!valid} onClick={submit}>Exercise</button><button onClick={onClose}>Cancel</button></div>
    </Modal>
  );
}

function AmendDialog({ order, onClose, onDone }: { order: any; gameId: string; onClose: () => void; onDone: () => void }) {
  const { game } = useApp();
  const [quantity, setQuantity] = useState(order.quantity);
  const [limitPrice, setLimit] = useState(order.limitPrice ?? '');
  const [stopPrice, setStop] = useState(order.stopPrice ?? '');
  const [tif, setTif] = useState(order.tif);
  const [gtdDate, setGtd] = useState(order.gtdDate ?? '');
  const [err, setErr] = useState<string>();
  const save = async () => {
    setErr(undefined);
    const body: Record<string, string> = { quantity, tif };
    if (order.limitPrice !== null) body.limitPrice = limitPrice;
    if (order.stopPrice !== null) body.stopPrice = stopPrice;
    if (tif === 'gtd') body.gtdDate = gtdDate;
    try {
      await api.patch(gameCmd(game!, `orders/${order.id}`), body);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title={`Amend order ${order.id}: ${order.symbol}`} onClose={onClose}>
      <p className="small muted">{order.description}. Amending replaces the working order; already filled shares are unaffected.</p>
      <div className="grid g3">
        <label className="field">Total quantity<input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
        {order.limitPrice !== null && <label className="field">Limit price<input inputMode="decimal" value={limitPrice} onChange={(e) => setLimit(e.target.value)} /></label>}
        {order.stopPrice !== null && <label className="field">Stop price<input inputMode="decimal" value={stopPrice} onChange={(e) => setStop(e.target.value)} /></label>}
        <label className="field">Time in force<select value={tif} onChange={(e) => setTif(e.target.value)}><option value="day">Day</option><option value="gtc">Good till cancelled</option><option value="gtd">Good till date</option></select></label>
        {tif === 'gtd' && <label className="field">Expires on<input type="date" value={gtdDate} onChange={(e) => setGtd(e.target.value)} /></label>}
      </div>
      {err && <ErrorBox error={err} />}
      <div className="row" style={{ marginTop: 10 }}><button className="primary" onClick={save}>Save changes</button><button onClick={onClose}>Cancel</button></div>
    </Modal>
  );
}
