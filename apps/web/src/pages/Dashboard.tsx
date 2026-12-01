import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, enc, gameCmd } from '../api';
import { AdvanceButton } from '../components/Advance';
import { LineChart, Sparkline } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, DataTable, ErrorBox, Figure, Figures, Loading, More, PageHead, Section, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, pct, price, qty, signedMoney } from '../format';

/** Overview of the current week: where you stand, what you hold, what is waiting, and what happened. */
export default function Dashboard() {
  const { game, refreshKey, openTicket, canTrade, easy, refresh } = useApp();
  const nav = useNavigate();
  const st = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  const [cancelErr, setCancelErr] = useState<string>();
  if (st.loading && !st.data) return <Loading />;
  if (st.error) return <ErrorBox error={st.error} onRetry={st.reload} />;
  const d = st.data;
  const a = d.account;
  const gain = Number(a.equity) - Number(a.contributions);
  const margin = a.accountType === 'margin';
  const costsPaid = Number(a.commissions) + Number(a.fees) + Number(a.borrowFees) + Number(a.marginInterest);
  const income = Number(a.dividends) + Number(a.interest);
  const bench = d.benchmarks.filter((b: any) => b.available && b.equity);
  const nextDay: string | undefined = d.nextWeek?.[0];
  const cancel = async (id: string) => {
    setCancelErr(undefined);
    try {
      await api.del(gameCmd(game!, `orders/${id}`));
      refresh();
    } catch (e) {
      setCancelErr((e as Error).message);
    }
  };
  const sellBtn = (p: any) =>
    canTrade && (
      <button
        className="small"
        onClick={(e) => {
          e.stopPropagation();
          openTicket({ instrumentId: p.id, action: p.side === 'long' ? 'sell' : 'cover', quantity: String(Math.abs(Number(p.quantity))) });
        }}
      >
        {p.side === 'long' ? 'Sell' : 'Buy to cover'}
      </button>
    );

  const alerts = (
    <>
      {d.status !== 'active' && <div className="banner warn">This game has finished: {d.finishReason}. <a href="#/report">See your results.</a></div>}
      {a.marginCall && <div className="banner error" role="alert"><b>Margin call.</b> Your equity is below the maintenance requirement ({money(a.maintenanceRequirement)}). Positions will be reduced at the next open unless you add equity or reduce positions.</div>}
      {game!.config.scenario && <p className="note"><b>Goal:</b> {game!.config.scenario.objective}</p>}
    </>
  );

  const holdings = (
    <div className="card flush">
      <DataTable
        rows={d.positions}
        onRow={(p: any) => nav(`/asset/${enc(p.id)}`)}
        empty={
          <span>
            You don’t own anything yet.{' '}
            {canTrade && <button className="link" onClick={() => openTicket({})}>Make your first trade</button>}
          </span>
        }
        columns={
          easy
            ? [
                { key: 's', label: 'Holding', render: (p: any) => <><b>{p.symbol}</b>{p.provenance === 'model' && <> <Badge kind="model">synthetic</Badge></>}<span className="sub clip">{p.side === 'short' ? 'Short ' : ''}{qty(Math.abs(Number(p.quantity)))} {p.option || p.future ? 'contracts' : 'shares'} · {p.name}</span></>, sort: (p: any) => p.symbol },
                { key: 'v', label: 'Value', render: (p: any) => money(p.marketValue), num: true, sort: (p: any) => Number(p.marketValue) },
                { key: 'u', label: 'Gain or loss', render: (p: any) => <span className={cls(p.unrealizedPnl)}>{signedMoney(p.unrealizedPnl)}<span className="sub">{pct(p.unrealizedPct, 1)}</span></span>, num: true, sort: (p: any) => Number(p.unrealizedPnl) },
                { key: 't', label: <span className="visually-hidden">Actions</span>, render: sellBtn },
              ]
            : [
                { key: 's', label: 'Instrument', render: (p: any) => <><b>{p.symbol}</b>{p.provenance === 'model' && <> <Badge kind="model">synthetic</Badge></>}<span className="sub">{p.name}</span></>, sort: (p: any) => p.symbol },
                { key: 'q', label: 'Quantity', render: (p: any) => `${p.side === 'short' ? '−' : ''}${qty(Math.abs(Number(p.quantity)))}`, num: true },
                { key: 'c', label: 'Avg cost', render: (p: any) => price(p.averageCost), num: true },
                { key: 'p', label: 'Price', render: (p: any) => <>{price(p.price)}{p.stale && <span className="warn" title="No trade on the latest day; last available close"> *</span>}</>, num: true },
                { key: 'd', label: 'Day', render: (p: any) => <span className={cls(p.dayChange)}>{pct(p.dayChange)}</span>, num: true, sort: (p: any) => p.dayChange },
                { key: 'v', label: 'Market value', render: (p: any) => money(p.marketValue), num: true, sort: (p: any) => Number(p.marketValue) },
                { key: 'u', label: <Term id="unrealized">Unrealised P&L</Term>, render: (p: any) => <span className={cls(p.unrealizedPnl)}>{signedMoney(p.unrealizedPnl)}<span className="sub">{pct(p.unrealizedPct, 1)}</span></span>, num: true, sort: (p: any) => Number(p.unrealizedPnl) },
                { key: 'w', label: 'Weight', render: (p: any) => pct(p.weight, 1, false), num: true, sort: (p: any) => p.weight },
                { key: 't', label: <span className="visually-hidden">Actions</span>, render: sellBtn },
              ]
        }
      />
    </div>
  );

  const waiting = (
    <div className="plain">
      <h3>
        Waiting orders <a href="#/portfolio?tab=orders" className="small">All orders</a>
      </h3>
      {cancelErr && <p className="field-msg error">{cancelErr}</p>}
      {d.openOrders.length === 0 ? (
        <p className="muted">No orders waiting.</p>
      ) : (
        <div className="list">
          {d.openOrders.map((o: any) => (
            <div className="item" key={o.id}>
              <div className="grow">
                <b>{o.symbol}</b> <span className="muted">{o.description}</span>
                <div className="small muted">Waiting · can execute from {fmtDate(o.activeFrom)}</div>
              </div>
              {canTrade && <button className="small" onClick={() => cancel(o.id)} aria-label={`Cancel order ${o.id} for ${o.symbol}`}>Cancel</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const news = (
    <div className="plain">
      <h3>
        News <a href="#/news" className="small">All news</a>
      </h3>
      {d.news.length === 0 ? (
        <p className="muted">No news items for these days. Prices can move without a headline.</p>
      ) : (
        d.news.slice(0, easy ? 4 : 8).map((n: any) => (
          <div key={n.id} className="news-item">
            <div className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></div>
            <h4>{n.title}</h4>
          </div>
        ))
      )}
    </div>
  );

  const chart = (
    <div className="plain">
      <h3>
        Portfolio value <a href="#/analytics" className="small">Performance</a>
      </h3>
      {d.equitySeries.length > 1 ? (
        <LineChart height={easy ? 200 : 240} series={[{ label: 'Your account', color: 'var(--accent)', data: d.equitySeries.map((x: any) => ({ time: x.date, value: x.equity })) }]} />
      ) : (
        <p className="muted">The chart starts after your first week.</p>
      )}
      {bench.length > 0 && (
        <>
          <h4 style={{ marginTop: 14 }}><Term id="benchmark">Benchmarks</Term> <span className="note" style={{ fontWeight: 400 }}>same start, same costs</span></h4>
          <dl className="kv-list" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', fontSize: 13.5 }}>
            {bench.map((b: any) => <Fragment key={b.id}><dt>{b.label}</dt><dd>{money(b.equity, 0)}</dd></Fragment>)}
          </dl>
        </>
      )}
    </div>
  );

  const market = (
    <div className="plain">
      <h3>
        Market this week <a href="#/markets" className="small">{easy ? 'Buy and sell' : 'All markets'}</a>
      </h3>
      <table>
        <tbody>
          {d.market.slice(0, easy ? 4 : 99).map((m: any) => (
            <tr key={m.id} className="clickable" onClick={() => nav(`/asset/${enc(m.id)}`)}>
              <td><b>{m.symbol}</b><span className="sub" style={{ maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span></td>
              {!easy && <td><Sparkline values={m.spark} /></td>}
              <td className="num">{price(m.price)}<span className={`sub ${cls(m.change1w)}`}>{pct(m.change1w, 1)}{easy ? ' this week' : ''}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const head = (
    <PageHead
      title={`Week ${d.weekIndex}${d.durationWeeks ? ` of ${d.durationWeeks}` : ''}`}
      sub={<><span className="game-name">{game!.title}</span> · {fmtDate(d.decisionDate, { weekday: true })}, after the market closed.{canTrade ? ` Orders placed now execute on the next trading day${nextDay ? ` (${fmtDate(nextDay)})` : ''}.` : ''}</>}
    />
  );

  if (easy) {
    return (
      <div>
        {head}
        {alerts}
        <Figures label="Your account">
          <Figure hero label="Portfolio value" value={money(a.equity)} sub={<span className={cls(gain)}>{signedMoney(gain)} ({pct(a.totalReturn)}) since you started</span>} />
          <Figure label={<Term id="buying-power">Available to spend</Term>} value={money(a.buyingPower)} sub={Number(a.reserved) > 0 ? `${money(a.reserved)} held for waiting orders` : margin ? 'Includes what you can borrow' : 'Cash you can invest'} />
          <Figure label="Invested" value={money(a.longValue)} sub={`${d.positions.length} ${d.positions.length === 1 ? 'holding' : 'holdings'}${Number(a.shortValue) > 0 ? ` · short ${money(a.shortValue)}` : ''}`} />
          {margin && Number(a.marginLoan) > 0 && <Figure label={<Term id="margin">Borrowed</Term>} value={money(a.marginLoan)} sub={`Must keep ${money(a.maintenanceRequirement)} in equity`} />}
        </Figures>
        <div className="split" style={{ marginTop: 28 }}>
          <div className="col" style={{ gap: 28, minWidth: 0 }}>
            <div>
              <h2>Your holdings</h2>
              {holdings}
            </div>
            {waiting}
          </div>
          <div className="col" style={{ gap: 28, minWidth: 0 }}>
            {canTrade && (
              <div className="card">
                <h3>Next step</h3>
                <p className="small" style={{ marginBottom: 12 }}>
                  When you’re done for this week, move on. Waiting orders execute on the next trading day{nextDay ? ` (${fmtDate(nextDay)})` : ''}, then you’ll see a review of the week.
                </p>
                <AdvanceButton />
              </div>
            )}
            {news}
          </div>
        </div>
        <Section>
          <More label="Show details: chart, market, upcoming events, costs and activity">
            <div className="grid g2" style={{ gap: 28 }}>
              {chart}
              {market}
              <dl className="kv-list">
                <dt>Cash</dt><dd>{money(a.cash)}</dd>
                <dt>Dividends and interest received</dt><dd>{money(income)}</dd>
                <dt>Trading costs and charges paid</dt><dd>{money(costsPaid)}</dd>
              </dl>
              <Upcoming items={d.upcoming} />
            </div>
          </More>
        </Section>
      </div>
    );
  }

  return (
    <div>
      {head}
      {alerts}
      <Figures label="Your account">
        <Figure label={<Term id="equity">Portfolio value</Term>} value={money(a.equity)} sub={<span className={cls(gain)}>{signedMoney(gain)} · {pct(a.totalReturn)}</span>} />
        <Figure label="Cash" value={money(a.cash)} sub={`Settled ${money(a.settledCash)}`} />
        <Figure label={<Term id="buying-power">Buying power</Term>} value={money(a.buyingPower)} sub={Number(a.reserved) > 0 ? `${money(a.reserved)} reserved` : margin ? 'Margin account' : 'Cash account'} />
        <Figure label="Invested" value={money(a.longValue)} sub={Number(a.shortValue) > 0 ? `Short ${money(a.shortValue)}` : `${d.positions.length} positions`} />
        <Figure label={<Term id="leverage">Gross leverage</Term>} value={`${Number(a.leverage ?? 0).toFixed(2)}×`} sub={margin ? `Maintenance ${money(a.maintenanceRequirement)}` : 'No borrowing'} />
        <Figure label="Income · costs" value={<span className={income > 0 ? 'pos' : ''}>{signedMoney(income)}</span>} sub={`Costs ${money(costsPaid)}`} />
      </Figures>
      <div className="grid g3" style={{ marginTop: 28, gap: 28 }}>
        <div className="span2">{chart}</div>
        {market}
      </div>
      <Section title="Positions" actions={<a href="#/portfolio" className="small">Portfolio</a>}>
        {holdings}
      </Section>
      <div className="grid g3 section" style={{ gap: 28 }}>
        {waiting}
        <Upcoming items={d.upcoming} />
        {news}
      </div>
      <div className="grid g2 section" style={{ gap: 28 }}>
        <div className="plain">
          <h3>Weekly movers (stocks)</h3>
          <div className="grid g2">
            <table><tbody>{d.movers.gainers.map((m: any) => <tr key={m.id}><td><a href={`#/asset/${enc(m.id)}`}>{m.symbol}</a></td><td className="num pos">{pct(m.change1w, 1)}</td></tr>)}</tbody></table>
            <table><tbody>{d.movers.losers.map((m: any) => <tr key={m.id}><td><a href={`#/asset/${enc(m.id)}`}>{m.symbol}</a></td><td className="num neg">{pct(m.change1w, 1)}</td></tr>)}</tbody></table>
          </div>
        </div>
        <div className="plain">
          <h3>Recent activity</h3>
          {d.lastEvents.length === 0 ? <p className="muted">No activity yet.</p> : (
            <table><tbody>{d.lastEvents.slice(0, 8).map((e: any, i: number) => <tr key={i}><td className="nowrap muted">{fmtDate(e.date)}</td><td>{e.message}</td></tr>)}</tbody></table>
          )}
        </div>
      </div>
    </div>
  );
}

function Upcoming({ items }: { items: any[] }) {
  return (
    <div className="plain">
      <h3>Scheduled events</h3>
      {items.length === 0 ? <p className="muted">Nothing scheduled in the next three weeks.</p> : (
        <table><tbody>{items.map((u: any, i: number) => <tr key={i}><td className="nowrap muted">{fmtDate(u.date)}</td><td>{u.title}</td></tr>)}</tbody></table>
      )}
      <p className="note">Only events announced in advance are listed.</p>
    </div>
  );
}
