import { useNavigate } from 'react-router-dom';
import { api, enc } from '../api';
import { LineChart, Sparkline } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty } from '../format';

export default function Dashboard() {
  const { game, refreshKey, openTicket, canTrade } = useApp();
  const nav = useNavigate();
  const st = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  if (st.loading && !st.data) return <Loading />;
  if (st.error) return <ErrorBox error={st.error} onRetry={st.reload} />;
  const d = st.data;
  const a = d.account;
  const bench = d.benchmarks.filter((b: any) => b.available && b.equity);
  return (
    <div className="col">
      {game!.dataset?.synthetic && <div className="banner synthetic">You are trading the <b>synthetic training market</b>: fictional companies, macro data and news generated for practice. Nothing here is real history.</div>}
      {game!.config.scenario && <div className="banner"><b>{game!.config.scenario.name}.</b> {game!.config.scenario.objective}</div>}
      {d.status !== 'active' && <div className="banner warn">This game has finished: {d.finishReason}. <a href="#/report">Open the end-of-game report.</a></div>}
      {a.marginCall && <div className="banner error"><b>Margin call.</b> Equity is below the maintenance requirement; positions will be reduced at the next open.</div>}
      <div className="grid g6">
        <Card><Stat label={<Term id="equity">Account equity</Term>} value={money(a.equity)} sub={<span className={cls(a.totalReturn)}>{pct(a.totalReturn)} since start</span>} /></Card>
        <Card><Stat label="Cash" value={money(a.cash)} sub={`Settled ${money(a.settledCash)}`} /></Card>
        <Card><Stat label={<Term id="buying-power">Buying power</Term>} value={money(a.buyingPower)} sub={Number(a.reserved) > 0 ? `${money(a.reserved)} reserved by orders` : a.accountType === 'margin' ? 'Margin account' : 'Cash account'} /></Card>
        <Card><Stat label="Invested (long)" value={money(a.longValue)} sub={Number(a.shortValue) > 0 ? `Short ${money(a.shortValue)}` : `${d.positions.length} positions`} /></Card>
        <Card><Stat label={<Term id="leverage">Gross leverage</Term>} value={`${Number(a.leverage ?? 0).toFixed(2)}×`} sub={a.accountType === 'margin' ? `Maint. req. ${money(a.maintenanceRequirement)}` : 'No borrowing'} /></Card>
        <Card><Stat label="Income / costs" value={<span className={Number(a.dividends) + Number(a.interest) > 0 ? 'pos' : ''}>{money(Number(a.dividends) + Number(a.interest))}</span>} sub={`Costs ${money(Number(a.commissions) + Number(a.fees) + Number(a.borrowFees) + Number(a.marginInterest))}`} /></Card>
      </div>
      <div className="grid g3">
        <Card title="Portfolio value" className="span2" actions={<a href="#/analytics" className="small">Performance →</a>}>
          {d.equitySeries.length > 1 ? (
            <LineChart height={240} series={[{ label: 'Your account', color: 'var(--accent)', data: d.equitySeries.map((x: any) => ({ time: x.date, value: x.equity })) }]} />
          ) : (
            <p className="muted">Your equity curve appears after the first week. Research the market, place orders, then press <b>Advance one week</b>.</p>
          )}
          {bench.length > 0 && (
            <div className="row small" style={{ marginTop: 6 }}>
              <span className="muted"><Term id="benchmark">Benchmarks</Term> (same start, same costs):</span>
              {bench.map((b: any) => <span key={b.id} className="pill">{b.label}: <span className="mono">{money(b.equity, 0)}</span></span>)}
            </div>
          )}
        </Card>
        <Card title="Market" actions={<a href="#/markets" className="small">Explorer →</a>}>
          <table>
            <tbody>
              {d.market.map((m: any) => (
                <tr key={m.id} className="clickable" onClick={() => nav(`/asset/${enc(m.id)}`)}>
                  <td><b>{m.symbol}</b><div className="small muted" style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</div></td>
                  <td><Sparkline values={m.spark} /></td>
                  <td className="num">{price(m.price)}<div className={`small ${cls(m.change1w)}`}>{pct(m.change1w, 1)} wk</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      <Card title="Positions" flush actions={<a href="#/portfolio" className="small">Portfolio →</a>}>
        <DataTable
          rows={d.positions}
          onRow={(p: any) => nav(`/asset/${enc(p.id)}`)}
          empty="No positions yet."
          columns={[
            { key: 's', label: 'Instrument', render: (p: any) => <><b>{p.symbol}</b> {p.provenance === 'model' && <Badge kind="model">synthetic</Badge>}<div className="small muted">{p.name}</div></>, sort: (p: any) => p.symbol },
            { key: 'q', label: 'Qty', render: (p: any) => `${p.side === 'short' ? '−' : ''}${qty(Math.abs(Number(p.quantity)))}`, num: true },
            { key: 'c', label: 'Avg cost', render: (p: any) => price(p.averageCost), num: true },
            { key: 'p', label: 'Price', render: (p: any) => <>{price(p.price)}{p.stale && <span className="warn small" title="No bar on the latest session; last available close"> *</span>}</>, num: true },
            { key: 'd', label: 'Day', render: (p: any) => <span className={cls(p.dayChange)}>{pct(p.dayChange)}</span>, num: true, sort: (p: any) => p.dayChange },
            { key: 'v', label: 'Market value', render: (p: any) => money(p.marketValue), num: true, sort: (p: any) => Number(p.marketValue) },
            { key: 'u', label: 'Unrealised P&L', render: (p: any) => <span className={cls(p.unrealizedPnl)}>{money(p.unrealizedPnl)} <span className="small">{pct(p.unrealizedPct, 1)}</span></span>, num: true, sort: (p: any) => Number(p.unrealizedPnl) },
            { key: 'w', label: 'Weight', render: (p: any) => pct(p.weight, 1, false), num: true, sort: (p: any) => p.weight },
            { key: 't', label: '', render: (p: any) => canTrade && <button className="small" onClick={(e) => { e.stopPropagation(); openTicket({ instrumentId: p.id, action: p.side === 'long' ? 'sell' : 'cover', quantity: String(Math.abs(Number(p.quantity))) }); }}>{p.side === 'long' ? 'Sell' : 'Cover'}</button> },
          ]}
        />
      </Card>
      <div className="grid g3">
        <Card title="Open orders" flush actions={<a href="#/portfolio?tab=orders" className="small">All →</a>}>
          <DataTable rows={d.openOrders} empty="No working orders." columns={[
            { key: 'o', label: 'Order', render: (o: any) => <><b>{o.symbol}</b> <span className="small muted">{o.description}</span></> },
            { key: 'a', label: 'From', render: (o: any) => fmtDate(o.activeFrom) },
          ]} />
        </Card>
        <Card title="Upcoming (already scheduled)">
          {d.upcoming.length === 0 ? <p className="muted">Nothing scheduled in the next three weeks.</p> : (
            <table><tbody>{d.upcoming.map((u: any, i: number) => <tr key={i}><td className="nowrap small">{fmtDate(u.date)}</td><td>{u.title}</td></tr>)}</tbody></table>
          )}
        </Card>
        <Card title="Latest news" actions={<a href="#/news" className="small">News →</a>}>
          {d.news.length === 0 ? <p className="muted">Limited news coverage for this period.</p> : d.news.map((n: any) => (
            <div key={n.id} className="news-item"><div className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></div><h4>{n.title}</h4></div>
          ))}
        </Card>
      </div>
      <div className="grid g2">
        <Card title="Weekly movers (stocks)">
          <div className="grid g2">
            <div>{d.movers.gainers.map((m: any) => <div key={m.id} className="row between"><a href={`#/asset/${enc(m.id)}`}>{m.symbol}</a><span className="pos mono">{pct(m.change1w, 1)}</span></div>)}</div>
            <div>{d.movers.losers.map((m: any) => <div key={m.id} className="row between"><a href={`#/asset/${enc(m.id)}`}>{m.symbol}</a><span className="neg mono">{pct(m.change1w, 1)}</span></div>)}</div>
          </div>
        </Card>
        <Card title="Recent activity">
          {d.lastEvents.length === 0 ? <p className="muted">No activity yet.</p> : (
            <table><tbody>{d.lastEvents.slice(0, 8).map((e: any, i: number) => <tr key={i}><td className="nowrap small">{fmtDate(e.date)}</td><td className="small">{e.message}</td></tr>)}</tbody></table>
          )}
        </Card>
      </div>
    </div>
  );
}
