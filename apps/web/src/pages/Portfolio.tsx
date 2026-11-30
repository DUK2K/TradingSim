import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, enc } from '../api';
import { BarsH } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Stat, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty } from '../format';

export default function Portfolio() {
  const { game, refreshKey, refresh, openTicket } = useApp();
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
      await api.del(`/api/games/${game!.id}/orders/${id}`);
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const amend = async (o: any) => {
    const field = o.type === 'limit' ? 'limitPrice' : o.type === 'stop' ? 'stopPrice' : 'quantity';
    const v = prompt(`New ${field === 'quantity' ? 'quantity' : field === 'limitPrice' ? 'limit price' : 'stop price'}`, o[field] ?? o.quantity);
    if (!v) return;
    try {
      await api.patch(`/api/games/${game!.id}/orders/${o.id}`, { [field]: v });
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const open = (st.data.openOrders as any[]).length;
  return (
    <div className="col">
      <h1>Portfolio</h1>
      <div className="grid g6">
        <Card><Stat label={<Term id="equity">Net liquidation value</Term>} value={money(a.equity)} /></Card>
        <Card><Stat label="Cash" value={money(a.cash)} sub={Number(a.marginLoan) > 0 ? `Margin loan ${money(a.marginLoan)}` : `Settled ${money(a.settledCash)}`} /></Card>
        <Card><Stat label={<Term id="buying-power">Buying power</Term>} value={money(a.buyingPower)} /></Card>
        <Card><Stat label={<Term id="margin">Margin utilisation</Term>} value={a.marginUtilization !== null ? pct(a.marginUtilization, 1, false) : '—'} sub={`Maintenance ${money(a.maintenanceRequirement)}`} /></Card>
        <Card><Stat label={<Term id="realized-pnl">Realised P&L</Term>} value={<span className={cls(a.realizedPnl)}>{money(a.realizedPnl)}</span>} sub={`Dividends ${money(a.dividends)} · interest ${money(a.interest)}`} /></Card>
        <Card><Stat label="Costs" value={money(Number(a.commissions) + Number(a.fees) + Number(a.borrowFees) + Number(a.marginInterest))} sub={`Commissions ${money(a.commissions)} · fees ${money(a.fees)}`} /></Card>
      </div>
      {a.goodFaithViolations > 0 && <div className="banner warn"><Term id="settlement">Good-faith violations</Term>: {a.goodFaithViolations}. Real brokers restrict cash accounts after repeated violations.</div>}
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} options={[['positions', 'Positions'], ['orders', `Orders${open ? ` (${open})` : ''}`], ['transactions', 'Transactions'], ['allocation', 'Allocation & exposure'], ['ledger', 'Ledger']]} />
      {err && <ErrorBox error={err} />}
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
            { key: 't', label: '', render: (p: any) => <button className="small" onClick={(e) => { e.stopPropagation(); openTicket({ instrumentId: p.id, action: p.side === 'long' ? 'sell' : 'cover', quantity: String(Math.abs(Number(p.quantity))) }); }}>Close</button> },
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
              { key: 'x', label: '', render: (o: any) => (['working', 'partially_filled'].includes(o.status) && o.source === 'player' ? <span className="row"><button className="small" onClick={() => amend(o)}>Amend</button><button className="small danger" onClick={() => cancel(o.id)}>Cancel</button></span> : null) },
            ]} />
          )}
        </Card>
      )}
      {tab === 'transactions' && (
        <Card flush actions={<a className="small" href={`/api/games/${game!.id}/export?format=csv&table=transactions`}>Export CSV</a>} title="Executions">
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
          <Card title="Journal entries (double-entry)" className="span2" flush actions={<a className="small" href={`/api/games/${game!.id}/export?format=csv&table=ledger`}>Export CSV</a>}>
            <DataTable rows={ledger.data.entries} maxRows={200} columns={[
              { key: 'd', label: 'Date', render: (e: any) => fmtDate(e.date) },
              { key: 'k', label: 'Kind', render: (e: any) => <span className="small">{e.kind.replace('_', ' ')}</span> },
              { key: 'm', label: 'Memo', render: (e: any) => <span className="small">{e.memo}</span> },
              { key: 'l', label: 'Lines', render: (e: any) => <span className="small mono">{e.lines.map((l: any) => `${l.account} ${Number(l.amount) >= 0 ? '+' : ''}${l.amount}`).join(' · ')}</span> },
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
