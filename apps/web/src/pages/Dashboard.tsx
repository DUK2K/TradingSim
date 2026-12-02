import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, enc, gameCmd } from '../api';
import { AdvanceButton } from '../components/Advance';
import { LineChart, Sparkline } from '../components/charts';
import { Icon } from '../components/icons';
import { Term } from '../components/Term';
import { Badge, CardHead, Change, DataTable, ErrorBox, IdBadge, Loading, More, PageHead, useAsync, WeekRing } from '../components/ui';
import { useApp } from '../context';
import { bpNote, cls, fmtDate, fmtRange, money, pct, price, qty, signedMoney } from '../format';
import { useCountUp } from '../hooks';

const chg = (v: number | null | undefined, dp = 1) => (v === null || v === undefined ? '—' : pct(v, dp));

/** Overview of the current week: where you stand, what you hold, what is waiting, and what happens next. */
export default function Dashboard() {
  const { game, refreshKey, openTicket, canTrade, easy, refresh } = useApp();
  const nav = useNavigate();
  const st = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  const [cancelErr, setCancelErr] = useState<string>();
  if (st.loading && !st.data) return <Loading />;
  if (st.error) return <ErrorBox error={st.error} onRetry={st.reload} />;
  const d = st.data;
  const a = d.account;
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
      {d.status !== 'active' && <div className="banner warn">This game has finished: {d.finishReason}. <Link to="/report">See your results.</Link></div>}
      {a.marginCall && <div className="banner error" role="alert"><b>Margin call.</b> Your equity is below the maintenance requirement ({money(a.maintenanceRequirement)}). Positions will be reduced at the next open unless you add equity or reduce positions.</div>}
      {game!.config.scenario && <p className="note"><b>Goal:</b> {game!.config.scenario.objective}</p>}
    </>
  );

  const ident = (p: any, sub: string) => (
    <span className="row tight" style={{ flexWrap: 'nowrap' }}>
      <IdBadge symbol={p.symbol} small />
      <span style={{ minWidth: 0 }}>
        <b>{p.symbol}</b>
        {p.provenance === 'model' && <> <Badge kind="model">model-priced</Badge></>}
        <span className="sub clip">{sub}</span>
      </span>
    </span>
  );
  const holdings = (
    <section className="card flush c8" aria-label="Holdings">
      <CardHead icon={<Icon name="list" />} title="Holdings">
        <span className="small muted">{d.positions.length} {d.positions.length === 1 ? 'holding' : 'holdings'}</span>
        <Link to="/portfolio" className="small">Portfolio</Link>
      </CardHead>
      <DataTable
        rows={d.positions}
        onRow={(p: any) => nav(`/asset/${enc(p.id)}`)}
        empty={
          <span>
            You don’t own anything yet.{' '}
            {canTrade && <button className="link" onClick={() => nav('/markets')}>Pick something on Markets</button>}
          </span>
        }
        columns={
          easy
            ? [
                { key: 's', label: 'Holding', render: (p: any) => ident(p, `${p.side === 'short' ? 'Short ' : ''}${qty(Math.abs(Number(p.quantity)))} ${p.option || p.future ? 'contracts' : 'shares'} · ${p.name}`), sort: (p: any) => p.symbol },
                { key: 'v', label: 'Value', render: (p: any) => money(p.marketValue), num: true, sort: (p: any) => Number(p.marketValue) },
                { key: 'u', label: 'Gain or loss', render: (p: any) => <span className={cls(p.unrealizedPnl)}>{signedMoney(p.unrealizedPnl)}<span className="sub">{pct(p.unrealizedPct, 1)}</span></span>, num: true, sort: (p: any) => Number(p.unrealizedPnl) },
                { key: 't', label: <span className="visually-hidden">Actions</span>, render: sellBtn },
              ]
            : [
                { key: 's', label: 'Instrument', render: (p: any) => ident(p, p.name), sort: (p: any) => p.symbol },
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
    </section>
  );

  const waiting = (
    <div className="waiting">
      <div className="row between" style={{ marginBottom: 4 }}>
        <h3 className="small" style={{ margin: 0, fontWeight: 600 }}>Waiting orders</h3>
        <Link to="/portfolio?tab=orders" className="small">All orders</Link>
      </div>
      {cancelErr && <p className="field-msg error">{cancelErr}</p>}
      {d.openOrders.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>No orders waiting. Orders you place are checked when you play the next week.</p>
      ) : (
        <div className="txlist">
          {d.openOrders.map((o: any) => (
            <div className="tx" key={o.id}>
              <IdBadge symbol={o.symbol} small />
              <span className="grow" style={{ minWidth: 0 }}>
                {o.description[0].toUpperCase() + o.description.slice(1)}
                <small>Can execute from {fmtDate(o.activeFrom)}</small>
              </span>
              {canTrade && o.source === 'player' && <button className="small danger" onClick={() => cancel(o.id)} aria-label={`Cancel order ${o.id} for ${o.symbol}`}>Cancel</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const news = (span: string) => (
    <section className={`card ${span}`} aria-label="News">
      <CardHead icon={<Icon name="news" />} title="News">
        <Link to="/news" className="small">All news</Link>
      </CardHead>
      {d.news.length === 0 ? (
        <p className="muted small">No news items for these days. Prices can move without a headline.</p>
      ) : (
        <ul className="headlines">
          {d.news.slice(0, easy ? 4 : 5).map((n: any) => (
            <li key={n.id}>
              <span className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></span>
              <span className="t">{n.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const upcoming = (span: string) => (
    <section className={`card ${span}`} aria-label="Scheduled events">
      <CardHead icon={<Icon name="cal" />} title="Scheduled events" />
      {d.upcoming.length === 0 ? (
        <p className="muted small">Nothing scheduled in the next three weeks.</p>
      ) : (
        <ul className="events" style={{ marginTop: 0 }}>
          {d.upcoming.slice(0, 6).map((u: any, i: number) => (
            <li key={i}><span className="d">{fmtDate(u.date)}</span><span className="grow">{u.title}</span></li>
          ))}
        </ul>
      )}
      <p className="small muted" style={{ marginTop: 10, marginBottom: 0 }}>Only events announced in advance are listed.</p>
    </section>
  );

  const market = (span: string, rows: number) => (
    <section className={`card fit ${span}`} aria-label="Market this week">
      <CardHead icon={<Icon name="chart" />} title="Market this week">
        <Link to="/markets" className="small">All markets</Link>
      </CardHead>
      <div className="col" style={{ gap: 2 }}>
        {d.market.slice(0, rows).map((m: any) => (
          <button key={m.id} type="button" className="irow" onClick={() => nav(`/asset/${enc(m.id)}`)}>
            <IdBadge symbol={m.symbol} />
            <span className="nm"><b>{m.symbol}</b><span>{m.name}</span></span>
            <Sparkline values={m.spark ?? []} width={72} height={28} />
            <span className="px"><b>{price(m.price)}</b><Change value={m.change1w} text={chg(m.change1w)} /></span>
          </button>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 8, marginBottom: 0 }}>Change over the last played week.</p>
    </section>
  );

  const head = (
    <PageHead
      title="Overview"
      sub={<><span className="game-name">{game!.title}</span> · prices to the close of {fmtDate(d.decisionDate, { weekday: true })}</>}
    />
  );

  if (easy) {
    return (
      <div>
        {head}
        {alerts}
        <div className="bento enter">
          <AccountCard d={d} />
          <NextStep d={d} waiting={waiting} />
          {holdings}
          {news('c4')}
          {upcoming('c4')}
          <section className="card c8" aria-label="More details">
            <More label="Show details: chart, market and costs">
              <div className="grid g2" style={{ gap: 28, marginTop: 8 }}>
                <div>
                  <h3>Portfolio value over time</h3>
                  {d.equitySeries.length > 1 ? <LineChart height={200} money series={[{ label: 'Your account', color: 'var(--series-1)', data: d.equitySeries.map((x: any) => ({ time: x.date, value: x.equity })) }]} /> : <p className="muted small">The chart starts after your first week.</p>}
                </div>
                <div>
                  <dl className="kv-list">
                    <dt>Cash</dt><dd>{money(a.cash)}</dd>
                    <dt>Dividends and interest received</dt><dd>{money(a.income)}</dd>
                    <dt>Trading costs and charges paid</dt><dd>{money(a.costsPaid)}</dd>
                  </dl>
                  <h3 style={{ marginTop: 18 }}>Market this week</h3>
                  <table><tbody>{d.market.slice(0, 5).map((m: any) => <tr key={m.id}><td><b>{m.symbol}</b><span className="sub clip">{m.name}</span></td><td className="num">{price(m.price)}<span className={`sub ${cls(m.change1w)}`}>{pct(m.change1w, 1)} this week</span></td></tr>)}</tbody></table>
                </div>
              </div>
            </More>
          </section>
        </div>
      </div>
    );
  }

  const bench = d.benchmarks.filter((b: any) => b.available && b.equity !== null);
  return (
    <div>
      {head}
      {alerts}
      <div className="bento enter">
        <AccountCard d={d} />
        <NextStep d={d} waiting={waiting} />
        {holdings}
        {market('c4', 6)}
        {upcoming('c4')}
        {news('c4')}
        <section className="card c4" aria-label="Benchmarks">
          <CardHead icon={<Icon name="target" />} title={<Term id="benchmark">Benchmarks</Term>}>
            <Link to="/analytics" className="small">Performance</Link>
          </CardHead>
          <p className="small muted" style={{ marginTop: 0 }}>Same start, same costs, run by the same engine.</p>
          {bench.length === 0 ? <p className="muted small">No benchmark is available for this dataset.</p> : (
            <ul className="legendlist">
              <li><i style={{ background: 'var(--series-1)' }} /><span className="grow"><b>Your account</b></span><span className="tnum">{money(a.equity, 0)}</span><span className={`tnum ${cls(a.totalReturn)}`}>{chg(a.totalReturn)}</span></li>
              {bench.map((b: any) => <li key={b.id}><i style={{ background: 'var(--series-5)' }} /><span className="grow">{b.label}</span><span className="tnum">{money(b.equity, 0)}</span><span className={`tnum ${cls(b.totalReturn)}`}>{chg(b.totalReturn)}</span></li>)}
            </ul>
          )}
        </section>
        <section className="card c6" aria-label="Weekly movers">
          <CardHead icon={<Icon name="movers" />} title="Weekly movers (stocks)" />
          {d.movers.gainers.length === 0 ? <p className="muted small">Not enough trading history yet.</p> : (
            <div className="grid g2" style={{ gap: 12 }}>
              {[d.movers.gainers, d.movers.losers].map((list: any[], k: number) => (
                <ul key={k} className="mini-list" aria-label={k === 0 ? 'Largest gains' : 'Largest losses'}>
                  {list.map((m: any) => <li key={m.id}><Link to={`/asset/${enc(m.id)}`}>{m.symbol}</Link><span className={`tnum ${cls(m.change1w)}`}>{pct(m.change1w, 1)}</span></li>)}
                </ul>
              ))}
            </div>
          )}
        </section>
        <section className="card c6" aria-label="Recent activity">
          <CardHead icon={<Icon name="swap" />} title="Recent activity" />
          {d.lastEvents.length === 0 ? <p className="muted small">No activity yet.</p> : (
            <ul className="events" style={{ marginTop: 0 }}>
              {d.lastEvents.slice(0, 6).map((e: any, i: number) => <li key={i}><span className="d">{fmtDate(e.date)}</span><span className="grow">{e.message}</span></li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** Account value with its change since the start; the essentials underneath. */
function AccountCard({ d }: { d: any }) {
  const { game, easy } = useApp();
  const a = d.account;
  const margin = a.accountType === 'margin';
  const shown = useCountUp(Number(a.equity), game!.id);
  return (
    <section className="card glow c8" aria-label="Portfolio value">
      <CardHead icon={<Icon name="wallet" />} title={<Term id="equity">Portfolio value</Term>}>
        {!easy && <Link to="/portfolio" className="small">Portfolio</Link>}
      </CardHead>
      <div className="price-row" style={{ marginTop: 0 }}>
        <span className="bignum"><span className="cur">$</span>{shown.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <Change value={a.totalReturn} text={chg(a.totalReturn, 2)} />
        <span className="small muted"><span className={cls(a.gain)}>{signedMoney(a.gain)}</span> since you started with {money(a.contributions, 0)}</span>
      </div>
      <dl className={`substats ${easy ? '' : 'six'}`}>
        {easy ? (
          <>
            <div><dt><Term id="buying-power">Buying power</Term></dt><dd>{money(a.buyingPower)}</dd><span className="small muted">{bpNote(a, margin ? 'Includes what you can borrow' : 'Cash you can invest')}</span></div>
            <div><dt>Invested</dt><dd>{money(a.longHoldings)}</dd><span className="small muted">{d.positions.length} {d.positions.length === 1 ? 'holding' : 'holdings'}{Number(a.shortValue) > 0 ? ` · short ${money(a.shortValue)}` : ''}</span></div>
            {margin && Number(a.marginLoan) > 0 ? (
              <div><dt><Term id="margin">Borrowed</Term></dt><dd>{money(a.marginLoan)}</dd><span className="small muted">Keep {money(a.maintenanceRequirement)} in equity</span></div>
            ) : (
              <div><dt>Costs paid</dt><dd>{money(a.costsPaid)}</dd><span className="small muted">Income {money(a.income)}</span></div>
            )}
          </>
        ) : (
          <>
            <div><dt>Cash</dt><dd>{money(a.cash)}</dd><span className="small muted">Settled {money(a.settledCash)}</span></div>
            <div><dt><Term id="buying-power">Buying power</Term></dt><dd>{money(a.buyingPower)}</dd><span className="small muted">{bpNote(a, margin ? 'Margin account' : 'Cash account')}</span></div>
            <div><dt>Invested</dt><dd>{money(a.longHoldings)}</dd><span className="small muted">{Number(a.shortValue) > 0 ? `Short ${money(a.shortValue)}` : `${d.positions.length} positions`}</span></div>
            <div><dt><Term id="leverage">Gross leverage</Term></dt><dd>{Number(a.leverage ?? 0).toFixed(2)}×</dd><span className="small muted">{margin ? `Maintenance ${money(a.maintenanceRequirement)}` : 'No borrowing'}</span></div>
            <div><dt>Income</dt><dd className={cls(a.income)}>{signedMoney(a.income)}</dd><span className="small muted">Dividends and interest</span></div>
            <div><dt>Costs paid</dt><dd>{money(a.costsPaid)}</dd><span className="small muted">Commissions, fees and charges</span></div>
          </>
        )}
      </dl>
      {!easy && (d.equitySeries.length > 1 ? (
        <LineChart height={190} money series={[{ label: 'Your account', color: 'var(--series-1)', data: d.equitySeries.map((x: any) => ({ time: x.date, value: x.equity })) }]} />
      ) : (
        <p className="muted small">The chart starts after your first week.</p>
      ))}
    </section>
  );
}

/** What happens next: the week to play, when waiting orders are checked, and the Play button. */
function NextStep({ d, waiting }: { d: any; waiting: ReactNode }) {
  const { game, canTrade } = useApp();
  const played = d.weekIndex;
  const total = d.durationWeeks;
  const next: string[] = d.nextWeek ?? [];
  const orders = d.openOrders.length;
  return (
    <section className="card c4" aria-label="Next step">
      <CardHead icon={<Icon name="play" />} title="Next step">
        {played > 0 && <Link to="/review" className="small">Last week’s review</Link>}
      </CardHead>
      <div className="row" style={{ gap: 16, flexWrap: 'nowrap', alignItems: 'center' }}>
        <WeekRing played={played} total={total} active={d.status === 'active'} />
        <div style={{ minWidth: 0 }}>
          {d.status !== 'active' ? (
            <>
              <b>The game has finished.</b>
              <p className="small muted" style={{ margin: '4px 0 0' }}>{d.finishReason}</p>
            </>
          ) : (
            <>
              <b>Week {played + 1}{total ? ` of ${total}` : ''}{next.length ? `: ${fmtRange(next[0], next[next.length - 1])}` : ''}</b>
              <p className="small muted" style={{ margin: '4px 0 0' }}>
                {orders === 0 ? 'No orders waiting.' : `${orders} ${orders === 1 ? 'order is' : 'orders are'} waiting.`} Waiting orders are checked from the first trading day{next.length ? ` (${fmtDate(next[0])})` : ''}; prices for the week stay unknown until you play it.
              </p>
            </>
          )}
        </div>
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        {d.status !== 'active' ? (
          <Link className="btn primary" to="/report">See your results</Link>
        ) : canTrade ? (
          <AdvanceButton />
        ) : (
          <p className="small muted" style={{ margin: 0 }}>{game!.imported ? 'This imported game is read-only.' : 'This game cannot be played further.'}</p>
        )}
      </div>
      {d.status === 'active' && <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>{waiting}</div>}
    </section>
  );
}
