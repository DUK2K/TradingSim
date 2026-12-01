import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, enc, gameCmd } from '../api';
import { BarsH } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Figure, Figures, Loading, Modal, PageHead, Stat, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty, signedMoney } from '../format';
import { ExportLink } from '../components/ExportLink';

export default function Portfolio() {
  const { game, refreshKey, refresh, openTicket, canTrade, easy } = useApp();
  const [amending, setAmending] = useState<any>();
  const [exercising, setExercising] = useState<any>();
  const [okMsg, alertOk] = useState<string>();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'positions') as 'positions' | 'orders' | 'transactions' | 'allocation' | 'ledger';
  const st = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  const orders = useAsync<any[]>(() => (tab === 'orders' ? api.get(`/api/games/${game!.id}/orders`) : Promise.resolve([])), [game!.id, refreshKey, tab]);
  const fills = useAsync<any[]>(() => (tab === 'transactions' ? api.get(`/api/games/${game!.id}/fills`) : Promise.resolve([])), [game!.id, refreshKey, tab]);
  const analytics = useAsync<any>(() => (tab === 'allocation' ? api.get(`/api/games/${game!.id}/analytics`) : Promise.resolve(null)), [game!.id, refreshKey, tab]);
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
  const costs = Number(a.commissions) + Number(a.fees) + Number(a.borrowFees) + Number(a.marginInterest);
  const margin = a.accountType === 'margin';
  const tabs: Array<[typeof tab, string]> = easy
    ? [['positions', 'Holdings'], ['orders', `Orders${open ? ` (${open} waiting)` : ''}`], ['transactions', 'Transactions']]
    : [['positions', 'Positions'], ['orders', `Orders${open ? ` (${open})` : ''}`], ['transactions', 'Transactions'], ['allocation', 'Allocation & exposure'], ['ledger', 'Ledger']];
  return (
    <div className="col">
      <PageHead title={easy ? 'My portfolio' : 'Portfolio'} />
      <Figures label="Account">
        <Figure label={<Term id="equity">{easy ? 'Portfolio value' : 'Net liquidation value'}</Term>} value={money(a.equity)} sub={<span className={cls(a.totalReturn)}>{pct(a.totalReturn)} since start</span>} />
        <Figure label="Cash" value={money(a.cash)} sub={Number(a.marginLoan) > 0 ? `Borrowed ${money(a.marginLoan)}` : `Settled ${money(a.settledCash)}`} />
        <Figure label={<Term id="buying-power">{easy ? 'Available to spend' : 'Buying power'}</Term>} value={money(a.buyingPower)} sub={Number(a.reserved) > 0 ? `${money(a.reserved)} held for waiting orders` : undefined} />
        {(!easy || margin) && <Figure label={<Term id="margin">Margin used</Term>} value={a.marginUtilization !== null ? pct(a.marginUtilization, 1, false) : '—'} sub={margin ? `Must keep ${money(a.maintenanceRequirement)}` : 'Cash account'} />}
        <Figure label={<Term id="realized-pnl">{easy ? 'Gains or losses from sales' : 'Realised P&L'}</Term>} value={<span className={cls(a.realizedPnl)}>{signedMoney(a.realizedPnl)}</span>} sub={`Dividends ${money(a.dividends)} · interest ${money(a.interest)}`} />
        <Figure label="Costs paid" value={money(costs)} sub={`Commissions ${money(a.commissions)} · fees ${money(a.fees)}`} />
      </Figures>
      {a.goodFaithViolations > 0 && <div className="banner warn"><Term id="settlement">Good-faith violations</Term>: {a.goodFaithViolations}. Real brokers restrict cash accounts after repeated violations.</div>}
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} options={tabs} />
      {err && <ErrorBox error={err} />}
      {okMsg && <div className="banner">{okMsg}</div>}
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
      {tab === 'positions' && (
        <Card flush>
          <DataTable rows={st.data.positions} onRow={(p: any) => nav(`/asset/${enc(p.id)}`)} empty="No positions." columns={[
            { key: 's', label: 'Instrument', render: (p: any) => <><b>{p.symbol}</b> {p.provenance === 'model' && <Badge kind="model">synthetic</Badge>}<div className="small muted">{p.name}</div></>, sort: (p: any) => p.symbol },
            { key: 'k', label: 'Type', render: (p: any) => <span className="small">{p.kind.replace('_', ' ')}{p.option ? ` · ${p.option.right === 'C' ? 'call' : 'put'} ${p.option.strike} exp ${fmtDate(p.option.expiry)}` : ''}{p.future ? ` · exp ${fmtDate(p.future.expiry)}` : ''}</span> },
            { key: 'side', label: 'Side', render: (p: any) => p.side },
            { key: 'q', label: 'Qty', render: (p: any) => qty(Math.abs(Number(p.quantity))), num: true },
            { key: 'c', label: 'Avg cost', render: (p: any) => price(p.averageCost), num: true },
            { key: 'p', label: 'Price', render: (p: any) => price(p.price), num: true },
            { key: 'v', label: 'Market value', render: (p: any) => money(p.marketValue), num: true, sort: (p: any) => Number(p.marketValue) },
            { key: 'n', label: 'Exposure', render: (p: any) => money(p.notional), num: true, sort: (p: any) => Number(p.notional) },
            { key: 'u', label: 'Unrealised', render: (p: any) => <span className={cls(p.unrealizedPnl)}>{money(p.unrealizedPnl)}</span>, num: true, sort: (p: any) => Number(p.unrealizedPnl) },
            { key: 'up', label: 'Return', render: (p: any) => <span className={cls(p.unrealizedPct)}>{pct(p.unrealizedPct, 1)}</span>, num: true, sort: (p: any) => p.unrealizedPct },
            { key: 'w', label: 'Weight', render: (p: any) => pct(p.weight, 1, false), num: true, sort: (p: any) => p.weight },
            { key: 'o', label: 'Since', render: (p: any) => fmtDate(p.openedOn) },
            { key: 't', label: '', render: (p: any) => canTrade && <span className="row nowrap"><button className="small" onClick={(e) => { e.stopPropagation(); openTicket({ instrumentId: p.id, action: p.side === 'long' ? 'sell' : 'cover', quantity: String(Math.abs(Number(p.quantity))) }); }}>Close</button>{p.option && p.side === 'long' && <button className="small" title="Exercise early (American option): processed at the next open" onClick={(e) => { e.stopPropagation(); setErr(undefined); setExercising(p); }}>Exercise</button>}</span> },
          ]} />
        </Card>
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
              { key: 'c', label: 'Comm. + fees', render: (f: any) => money(Number(f.commission) + Number(f.fees)), num: true },
              { key: 'i', label: <Term id="slippage">Spread/slip.</Term>, render: (f: any) => money(f.implicitCost), num: true },
              { key: 'r', label: 'Realised', render: (f: any) => (f.realizedPnl !== undefined && f.realizedPnl !== null ? <span className={cls(f.realizedPnl)}>{money(f.realizedPnl)}</span> : '—'), num: true },
              { key: 'st', label: 'Settles', render: (f: any) => fmtDate(f.settlementDate) },
              { key: 'rule', label: 'Execution rule', render: (f: any) => <span className="small muted">{f.rule}</span> },
            ]} />
          )}
        </Card>
      )}
      {easy && tab !== 'allocation' && tab !== 'ledger' && (
        <p className="note">More: <button className="link" onClick={() => setSp({ tab: 'allocation' })}>allocation and exposure</button> · <button className="link" onClick={() => setSp({ tab: 'ledger' })}>double-entry ledger</button></p>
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

function ExerciseDialog({ position: p, positions, onClose, onDone }: { position: any; positions: any[]; gameId: string; onClose: () => void; onDone: (message: string) => void }) {
  const { game } = useApp();
  const held = Math.abs(Number(p.quantity));
  const [contracts, setContracts] = useState(String(held));
  const [err, setErr] = useState<string>();
  const o = p.option;
  const k = Number(contracts);
  const valid = Number.isInteger(k) && k > 0 && k <= held;
  const shares = valid ? k * Number(p.multiplier) : 0;
  const strike = Number(o.strike);
  const underlying = p.symbol.split(' ')[0];
  const owned = Number(positions.find((x) => x.id === o.underlyingId)?.quantity ?? 0);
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
      {valid ? (
        <ul className="small">
          <li>
            {o.right === 'C' ? 'Buys' : 'Sells'} {qty(shares)} {underlying} at the {price(strike)} strike ({money(shares * strike)}) at the next session's open.
          </li>
          {o.right === 'C' && <li>The purchase needs {money(shares * strike)} of cash or buying power.</li>}
          {o.right === 'P' && owned < shares && (
            <li className="neg">You hold {qty(Math.max(0, owned))} {underlying}, so {qty(shares - Math.max(0, owned))} shares would be sold short. That needs a margin account that allows short selling.</li>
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
