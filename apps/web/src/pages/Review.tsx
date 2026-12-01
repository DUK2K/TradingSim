import { Link, useSearchParams } from 'react-router-dom';
import { api, enc } from '../api';
import { Icon } from '../components/icons';
import { Term } from '../components/Term';
import { Badge, Card, CardHead, Change, DataTable, ErrorBox, IdBadge, Loading, More, PageHead, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, fmtRange, money, pct, price, qty, signedMoney } from '../format';

/** Review of one played week: result, trades, what to learn, what moved, and what is known about next week. */
export default function Review() {
  const { game, refreshKey, easy } = useApp();
  const [sp, setSp] = useSearchParams();
  const index = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/reviews`), [game!.id, refreshKey]);
  const list = index.data ?? [];
  const latest = list.length ? list[list.length - 1].weekIndex : 0;
  const wanted = Number(sp.get('week') ?? latest);
  const week = list.some((x) => x.weekIndex === wanted) ? wanted : latest;
  const one = useAsync<any>(() => (week ? api.get(`/api/games/${game!.id}/reviews/${week}`) : Promise.resolve(null)), [game!.id, week, refreshKey]);
  if ((index.loading && !index.data) || (one.loading && !one.data)) return <Loading />;
  if (index.error) return <ErrorBox error={index.error} onRetry={index.reload} />;
  if (one.error) return <ErrorBox error={one.error} onRetry={one.reload} />;
  if (!list.length || !one.data) {
    return (
      <div>
        <PageHead title="Weekly review" />
        <div className="card"><p className="muted" style={{ margin: 0 }}>Your first review appears after you play a week.</p></div>
      </div>
    );
  }
  const r = one.data;

  const result = (
    <section className="card glow c8" aria-label="This week">
      <CardHead icon={<Icon name="chart" />} title="Change in portfolio value" />
      <div className="price-row" style={{ marginTop: 0 }}>
        <span className={`bignum ${cls(r.portfolio.change)}`}>{signedMoney(r.portfolio.change)}</span>
        <Change value={r.portfolio.changePct} text={pct(r.portfolio.changePct / 100)} />
        <span className="small muted">this week, from {money(r.portfolio.startEquity)} to {money(r.portfolio.endEquity)}</span>
      </div>
      <dl className="substats">
        <div><dt>Portfolio value</dt><dd>{money(r.portfolio.endEquity)}</dd><span className="small muted">at the close of {fmtDate(r.to)}</span></div>
        <div><dt>Trading costs</dt><dd>{money(r.costs.total)}</dd><span className="small muted">{easy ? 'Commissions, fees and spreads' : `Commissions ${money(r.costs.commissions)}, fees ${money(r.costs.fees)}, spread and slippage ${money(r.costs.implicit)}`}</span></div>
        <div><dt>Income</dt><dd className={cls(r.income.received)}>{money(r.income.received)}</dd><span className="small muted">{r.income.charges > 0 ? `Charges ${money(r.income.charges)}` : 'Dividends and interest'}</span></div>
      </dl>
      <p className="small muted" style={{ margin: '14px 0 0' }}>Uses only what was known by the end of this week. Links between news and prices are possible explanations, not certainties.</p>
    </section>
  );

  const lessons = (
    <section className="card c4" aria-label="What to learn from this week">
      <CardHead icon={<Icon name="bulb" />} title="What to learn from this week" />
      {r.lessons.length === 0 ? <p className="muted small">No specific lesson this week.</p> : (
        <div className="col" style={{ gap: 12 }}>
          {r.lessons.map((l: any) => (
            <div key={l.concept} className="lesson">
              <b>{l.title}</b>
              <p className="small" style={{ margin: '4px 0 0' }}>{l.body}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  const trades = (
    <section className="card flush c8" aria-label="Your trades this week">
      <CardHead icon={<Icon name="swap" />} title="Your trades this week">
        <Link to="/portfolio?tab=transactions" className="small">All transactions</Link>
      </CardHead>
      <DataTable rows={r.fills} empty="No trades executed this week." columns={[
        { key: 'd', label: 'Date', render: (f: any) => <span className="nowrap">{fmtDate(f.date)}</span> },
        { key: 'i', label: 'Instrument', render: (f: any) => <span className="row tight" style={{ flexWrap: 'nowrap' }}><IdBadge symbol={f.symbol ?? f.instrumentId} small /><b>{f.symbol ?? f.instrumentId}</b></span> },
        { key: 'a', label: 'Action', render: (f: any) => f.action[0].toUpperCase() + f.action.slice(1) },
        { key: 'q', label: easy ? 'Shares' : 'Qty', render: (f: any) => qty(f.quantity), num: true },
        { key: 'p', label: 'Price', render: (f: any) => price(f.price), num: true },
        { key: 'c', label: 'Costs', render: (f: any) => money(f.totalCost), num: true },
        { key: 'r', label: 'How it filled', render: (f: any) => <span className="muted small">{f.rule}</span> },
      ]} />
    </section>
  );

  const notExecuted = (
    <section className="card c4" aria-label="Orders that did not execute">
      <CardHead icon={<Icon name="clock" />} title="Orders that did not execute" />
      {r.unexecuted.length === 0 ? <p className="muted small">None.</p> : (
        <div className="txlist">
          {r.unexecuted.map((u: any) => (
            <div className="tx" key={u.orderId}>
              <IdBadge symbol={u.symbol} small />
              <span className="grow" style={{ minWidth: 0 }}><b>{u.symbol}</b> <span className={`badge status-${u.status}`}>{u.status}</span><small>{u.reason}</small></span>
            </div>
          ))}
        </div>
      )}
      {r.working.length > 0 && (
        <>
          <h3 className="small muted" style={{ margin: '14px 0 6px', fontWeight: 600 }}>Still waiting</h3>
          <div className="txlist">
            {r.working.map((w: any) => (
              <div className="tx" key={w.orderId}><IdBadge symbol={w.symbol} small /><span className="grow" style={{ minWidth: 0 }}>{w.detail}</span></div>
            ))}
          </div>
        </>
      )}
    </section>
  );

  const movers = [...r.contributors, ...r.detractors];
  const maxPnl = Math.max(1, ...movers.map((c: any) => Math.abs(c.pnl)));
  const moved = (
    <section className="card c4" aria-label="What moved your portfolio">
      <CardHead icon={<Icon name="movers" />} title="What moved your portfolio" />
      {movers.length === 0 ? <p className="muted small">No holdings changed in value this week.</p> : (
        <ul className="pnl-bars">
          {movers.map((c: any) => (
            <li key={c.instrumentId}>
              <span className="s">{c.symbol}</span>
              <span className="bar" aria-hidden><i className={c.pnl >= 0 ? 'pos' : 'neg'} style={{ width: `${(Math.abs(c.pnl) / maxPnl) * 100}%` }} /></span>
              <span className={`tnum ${cls(c.pnl)}`}>{signedMoney(c.pnl)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const market = (
    <section className="card c4" aria-label="Market this week">
      <CardHead icon={<Icon name="chart" />} title="Market this week" />
      <ul className="mini-list">
        {r.market.map((m: any) => (
          <li key={m.instrumentId}>
            <Link to={`/asset/${enc(m.instrumentId)}`} className="clip" title={m.name}><b>{m.symbol}</b> <span className="muted">{m.name}</span></Link>
            <span className={`tnum ${cls(m.changePct)}`}>{pct(m.changePct / 100, 1)}</span>
          </li>
        ))}
      </ul>
    </section>
  );

  const benchmarks = (
    <section className="card c4" aria-label="Benchmarks this week">
      <CardHead icon={<Icon name="target" />} title={<Term id="benchmark">Benchmarks</Term>} />
      <ul className="mini-list">
        <li><b>Your account</b><span className={`tnum ${cls(r.portfolio.changePct)}`}>{pct(r.portfolio.changePct / 100, 2)}</span></li>
        {r.benchmarks.map((b: any) => (
          <li key={b.label}><span className="clip">{b.label}</span>{b.available ? <span className={`tnum ${cls(b.changePct)}`}>{pct((b.changePct ?? 0) / 100, 2)}</span> : <span className="muted">not available</span>}</li>
        ))}
      </ul>
    </section>
  );

  const risk = (
    <section className="card c4" aria-label="Risk">
      <CardHead icon={<Icon name="shield" />} title="Risk at the end of the week" />
      <dl className="kv-list">
        <dt><Term id="leverage">Gross leverage</Term></dt><dd>{r.risk.grossLeverageStart.toFixed(2)}× → {r.risk.grossLeverageEnd.toFixed(2)}×</dd>
        <dt>Share held in cash</dt><dd>{pct(r.risk.cashWeightStart, 0, false)} → {pct(r.risk.cashWeightEnd, 0, false)}</dd>
        <dt><Term id="concentration">Largest holding</Term></dt><dd>{pct(r.risk.maxPositionWeightEnd, 0, false)}</dd>
        <dt><Term id="margin-call">Margin calls</Term></dt><dd>{r.risk.marginCalls}</dd>
      </dl>
    </section>
  );

  const events = (
    <section className="card c4" aria-label="Account events">
      <CardHead icon={<Icon name="list" />} title="Account events" />
      {r.events.length === 0 ? <p className="muted small">No events.</p> : (
        <ul className="events" style={{ marginTop: 0 }}>
          {r.events.map((e: any, i: number) => <li key={i}><span className="d">{fmtDate(e.date)}</span><span className="grow">{e.message}</span></li>)}
        </ul>
      )}
    </section>
  );

  const upcoming = (
    <section className="card c4" aria-label="Scheduled next">
      <CardHead icon={<Icon name="cal" />} title="Scheduled next" />
      {r.upcoming.length === 0 ? <p className="muted small">Nothing scheduled.</p> : (
        <ul className="events" style={{ marginTop: 0 }}>
          {r.upcoming.map((u: any, i: number) => <li key={i}><span className="d">{fmtDate(u.date)}</span><span className="grow">{u.title}</span></li>)}
        </ul>
      )}
    </section>
  );

  const predictions = r.predictionsResolved.length > 0 && (
    <Card title="Predictions resolved this week" icon="target" className="c12">
      <div className="txlist">
        {r.predictionsResolved.map((p: any) => (
          <div className="tx" key={p.id}>
            <span className={`badge ${p.outcome.directionCorrect ? 'status-filled' : 'status-rejected'}`}>{p.outcome.directionCorrect ? 'Right' : 'Wrong'}</span>
            <span className="grow">{p.direction} on {p.symbol ?? p.instrumentId}, {p.confidence} % confident<small>Moved {p.outcome.realizedMovePct} % · Brier score {p.outcome.brier}</small></span>
          </div>
        ))}
      </div>
    </Card>
  );

  const news = (
    <section className="card c12" aria-label="News this week">
      <CardHead icon={<Icon name="news" />} title="News this week">
        <Link to="/news" className="small">All news</Link>
      </CardHead>
      {r.newsCoverage !== 'normal' && <p className="note" style={{ marginTop: 0 }}>Few news items exist in the dataset for this week; prices can move without a clear headline.</p>}
      {r.news.length === 0 ? <p className="muted small">No news items this week.</p> : (
        <ul className="headlines">
          {r.news.map((n: any) => (
            <li key={n.id}>
              <span className="meta"><span>{fmtDate(n.availableDate)}</span><Badge kind={n.provenance} /></span>
              <span className="t">{n.title}</span>
              <span className="small muted">{n.body}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div>
      <PageHead
        title={`Week ${r.weekIndex} review`}
        sub={fmtRange(r.sessions[0], r.to)}
        actions={
          <>
            <button className="small" disabled={r.weekIndex <= 1} onClick={() => setSp({ week: String(r.weekIndex - 1) })} aria-label="Previous week">‹ Previous</button>
            <select value={r.weekIndex} onChange={(e) => setSp({ week: e.target.value })} aria-label="Choose a week">{list.map((x) => <option key={x.weekIndex} value={x.weekIndex}>Week {x.weekIndex} ({x.changePct >= 0 ? '+' : '−'}{Math.abs(x.changePct).toFixed(2)} %)</option>)}</select>
            <button className="small" disabled={r.weekIndex >= latest} onClick={() => setSp({ week: String(r.weekIndex + 1) })} aria-label="Next week">Next ›</button>
          </>
        }
      />
      <div className="bento enter">
        {result}
        {lessons}
        {trades}
        {notExecuted}
        {easy ? (
          <section className="card c12" aria-label="More details">
            <More label="Show details: what moved your portfolio, market, benchmarks, risk, events and news">
              <div className="bento" style={{ marginTop: 12 }}>
                {moved}
                {market}
                {benchmarks}
                {risk}
                {events}
                {upcoming}
                {predictions}
                {news}
              </div>
            </More>
          </section>
        ) : (
          <>
            {moved}
            {market}
            {benchmarks}
            {risk}
            {events}
            {upcoming}
            {predictions}
            {news}
          </>
        )}
      </div>
    </div>
  );
}
