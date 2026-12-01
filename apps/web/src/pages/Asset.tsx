import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, enc } from '../api';
import { PriceChart, type IndicatorSet } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, Change, DataTable, ErrorBox, IdBadge, Loading, More, Seg, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, compactMoney, fmtDate, kindLabel, money, n, pct, price, signedMoney } from '../format';
import { resample } from '../indicators';

const RANGES: Array<[string, number]> = [['3M', 92], ['6M', 183], ['1Y', 366], ['3Y', 1096], ['5Y', 1827], ['Max', 12000]];

export default function AssetPage() {
  const { id: raw } = useParams();
  const id = decodeURIComponent(raw ?? '');
  const { game, refreshKey, openTicket, canTrade, easy } = useApp();
  const nav = useNavigate();
  const [range, setRange] = useState('1Y');
  const [tf, setTf] = useState<'D' | 'W' | 'M'>('D');
  const [ctype, setCtype] = useState<'candle' | 'line'>('candle');
  const [ind, setInd] = useState<IndicatorSet>({ sma50: true, volume: true });
  const [compare, setCompare] = useState(false);
  const [chartOpts, setChartOpts] = useState(false);
  const days = RANGES.find((r) => r[0] === range)![1];
  const detail = useAsync<any>(() => api.get(`/api/games/${game!.id}/instruments/${enc(id)}`), [id, game!.id, refreshKey]);
  const bars = useAsync<any>(() => api.get(`/api/games/${game!.id}/instruments/${enc(id)}/bars?days=${days + 300}`), [id, game!.id, refreshKey, days]);
  const benchId = game!.dataset?.synthetic ? 'SYN:MKT' : 'US:SPY';
  const benchBars = useAsync<any>(() => (compare ? api.get(`/api/games/${game!.id}/instruments/${enc(benchId)}/bars?days=${days}`) : Promise.resolve(null)), [compare, days, game!.id, refreshKey]);
  // Extra history is loaded so long moving averages are defined at the left edge of the visible range.
  const shown = useMemo(() => resample(bars.data?.bars ?? [], tf), [bars.data, tf]);
  const visibleFrom = shown.length ? new Date(Date.parse(shown[shown.length - 1].date) - days * 86_400_000).toISOString().slice(0, 10) : undefined;
  if (detail.loading && !detail.data) return <Loading />;
  if (detail.error) return <ErrorBox error={detail.error} onRetry={detail.reload} />;
  const d = detail.data;
  if (d.derived) return <DerivedDetail d={d} />;
  const i = d.instrument;
  const m = d.metrics;
  const isEquity = i.kind === 'stock';
  const isFund = i.kind === 'etf' || i.kind === 'mutual_fund' || i.kind === 'money_market';
  const toggle = (k: keyof IndicatorSet) => setInd((s) => ({ ...s, [k]: !s[k] }));
  const posBlock = (span: string) => (
    <Card title="Your position" icon="wallet" className={span}>
      {d.position ? (
        <dl className="kv-list">
          <dt>{d.position.side === 'short' ? 'Shares (short)' : 'Shares'}</dt><dd>{d.position.side === 'short' ? '−' : ''}{d.position.quantity}</dd>
          <dt><Term id="cost-basis">Average cost</Term></dt><dd>{price(d.position.averageCost)}</dd>
          <dt>Value now</dt><dd>{money(d.position.marketValue)}</dd>
          <dt><Term id="realized-pnl">Gain or loss (not yet sold)</Term></dt><dd className={cls(d.position.unrealizedPnl)}>{signedMoney(d.position.unrealizedPnl)}</dd>
          <dt>Share of your portfolio</dt><dd>{pct(d.position.weight, 1, false)}</dd>
        </dl>
      ) : <p className="muted">You don’t hold {i.symbol}.</p>}
      {d.fills.length > 0 && <><h3 className="small muted" style={{ margin: '14px 0 6px', fontWeight: 600 }}>Your trades</h3><ul className="mini-list">{d.fills.slice(-8).reverse().map((f: any) => <li key={f.id}><span>{fmtDate(f.date)} · {f.action} {f.quantity}</span><span className="tnum">{price(f.price)}</span></li>)}</ul></>}
    </Card>
  );
  const details = (
    <>
        <Card title="Price and risk" icon="chart" className="c4">
          <dl className="kv-list">
            <dt>52-week range</dt><dd>{price(m.low52)} – {price(m.high52)}</dd>
            <dt>1 month</dt><dd className={cls(m.return1m)}>{pct(m.return1m)}</dd>
            <dt>1 year</dt><dd className={cls(m.return1y)}>{pct(m.return1y)}</dd>
            <dt>Year to date</dt><dd className={cls(m.ytd)}>{pct(m.ytd)}</dd>
            <dt><Term id="volatility">Volatility (30d / 1y)</Term></dt><dd>{pct(m.volatility30, 0, false)} / {pct(m.volatility1y, 0, false)}</dd>
            <dt><Term id="beta">Beta (1y)</Term></dt><dd>{n(m.beta1y, 2)}</dd>
            <dt><Term id="volume">Avg volume (20d)</Term></dt><dd>{n(m.avgVolume20, 0)}</dd>
            <dt><Term id="liquidity">Avg $ volume</Term></dt><dd>{compactMoney(m.avgDollarVolume20)}</dd>
            <dt><Term id="dividend-yield">Dividend yield (TTM)</Term></dt><dd>{pct(m.dividendYieldTTM, 2, false)}</dd>
            {isFund && <><dt>Expense ratio</dt><dd>{i.expenseRatio !== undefined ? pct(i.expenseRatio, 2, false) : '—'}</dd></>}
          </dl>
        </Card>
        {isEquity && (
          <Card title="Valuation and fundamentals" icon="layers" className="c4">
            <dl className="kv-list">
              <dt><Term id="market-cap">Market cap</Term></dt><dd>{compactMoney(m.marketCap)}</dd>
              <dt><Term id="pe">P/E (TTM)</Term></dt><dd>{n(m.pe, 1)}</dd>
              <dt><Term id="forward-pe">Forward P/E</Term></dt><dd className="muted">not available</dd>
              <dt><Term id="pb">P/B</Term></dt><dd>{n(m.pb, 2)}</dd>
              <dt><Term id="eps">EPS (TTM)</Term></dt><dd>{m.epsTTM !== undefined ? money(m.epsTTM) : '—'}</dd>
              <dt><Term id="revenue">Revenue (TTM)</Term></dt><dd>{compactMoney(m.revenueTTM)}</dd>
              <dt>Net income (TTM)</dt><dd className={cls(m.netIncomeTTM)}>{compactMoney(m.netIncomeTTM)}</dd>
              <dt><Term id="net-margin">Net margin</Term></dt><dd>{pct(m.netMargin, 1, false)}</dd>
              <dt><Term id="fcf">Free cash flow (TTM)</Term></dt><dd>{compactMoney(m.freeCashFlowTTM)}</dd>
              <dt>Equity / debt</dt><dd>{compactMoney(m.equity)} / {compactMoney(m.longTermDebt)}</dd>
              <dt><Term id="debt-equity">Debt / equity</Term></dt><dd>{n(m.debtToEquity, 2)}</dd>
            </dl>
            {m.lastFiling && <p className="small muted" style={{ marginTop: 6 }}>Latest filing used: {m.lastFiling.form} filed {fmtDate(m.lastFiling.filed)} (period ending {fmtDate(m.lastFiling.periodEnd)}).</p>}
          </Card>
        )}
        {posBlock(isEquity ? 'c4' : 'c8')}
      {m.notes?.length > 0 && <p className="small muted c12" style={{ margin: 0 }}>{m.notes.join(' ')}</p>}
      {isEquity && m.quarters?.length > 0 && (
        <Card title="Reported quarters (as filed by the simulated date)" icon="list" className="c12" flush>
          <DataTable rows={[...m.quarters].reverse()} columns={[
            { key: 'p', label: 'Period end', render: (q: any) => <>{fmtDate(q.periodEnd)} <span className="muted small">{q.fiscalPeriod ?? ''}</span></> },
            { key: 'f', label: 'Filed', render: (q: any) => fmtDate(q.filed) },
            { key: 'r', label: 'Revenue', render: (q: any) => compactMoney(q.revenue), num: true },
            { key: 'ni', label: 'Net income', render: (q: any) => <span className={cls(q.netIncome)}>{compactMoney(q.netIncome)}</span>, num: true },
            { key: 'e', label: 'Diluted EPS', render: (q: any) => (q.eps !== undefined ? money(q.eps) : '—'), num: true },
            { key: 'd', label: '', render: (q: any) => (q.derived ? <span className="small muted" title="Annual minus nine-month year-to-date">derived Q4</span> : null) },
          ]} />
        </Card>
      )}
        <Card title="News and filings" icon="news" className="c8">
          {d.news.length === 0 && d.filings.length === 0 ? <p className="muted">No news or filings for this instrument in the dataset for recent months.</p> : (
            <>
              {d.news.map((e: any) => (
                <div key={e.id} className="news-item">
                  <div className="meta"><span>{fmtDate(e.availableDate)}</span><Badge kind={e.provenance} />{e.sourceUrl && <a href={e.sourceUrl} target="_blank" rel="noreferrer">source</a>}</div>
                  <h4>{e.title}</h4>
                  <p className="small">{e.body}</p>
                </div>
              ))}
              {d.filings.slice(0, 10).map((f: any) => <div key={f.accession} className="small row between"><span>{fmtDate(f.filedDate)} · Form {f.form}{f.items ? ` · items ${f.items}` : ''}</span><Badge kind="historical_record" /></div>)}
            </>
          )}
        </Card>
        <Card title="Corporate actions" icon="cal" className="c4" actions={<Badge kind={i.provenance} />}>
          {d.announced.length > 0 && <div className="banner">Announced: {d.announced.map((a: any) => `${a.type.replace('_', ' ')} on ${fmtDate(a.exDate)}`).join('; ')}</div>}
          {d.actions.length === 0 ? <p className="muted">No splits, dividends or delistings in the last three years.</p> : (
            <table><tbody>{d.actions.slice(0, 20).map((a: any) => (
              <tr key={a.id}><td className="small nowrap">{fmtDate(a.exDate)}</td><td className="small">{a.type === 'cash_dividend' ? <><Term id="dividend">Dividend</Term> ${a.amount}</> : a.type === 'split' ? <><Term id="split">Split</Term> {a.ratioTo}-for-{a.ratioFrom}</> : <><Term id="delisting">Delisting</Term> ({a.reason})</>}</td></tr>
            ))}</tbody></table>
          )}
        </Card>
    </>
  );
  const factsBlock = (
    <Card title="Key facts" icon="target" className="c6">
      <dl className="kv-list">
        <dt>Price range over the past year</dt><dd>{price(m.low52)} – {price(m.high52)}</dd>
        <dt>Change over the past year</dt><dd className={cls(m.return1y)}>{pct(m.return1y)}</dd>
        <dt><Term id="volatility">How much it moves (volatility)</Term></dt><dd>{pct(m.volatility1y, 0, false)} a year</dd>
        <dt><Term id="dividend-yield">Dividend yield</Term></dt><dd>{pct(m.dividendYieldTTM, 2, false)}</dd>
        {isFund && <><dt><Term id="expense-ratio">Yearly fund fee</Term></dt><dd>{i.expenseRatio !== undefined ? pct(i.expenseRatio, 2, false) : '—'}</dd></>}
      </dl>
    </Card>
  );
  const ranges = (easy ? RANGES.filter((r) => r[0] !== 'Max') : RANGES).map(([k]) => [k, k] as [string, string]);
  const chartControls = (
    <div className="row">
      <Seg value={tf} onChange={setTf} options={[['D', 'Daily'], ['W', 'Weekly'], ['M', 'Monthly']]} />
      <Seg value={ctype} onChange={setCtype} options={[['candle', 'Candles'], ['line', 'Line']]} />
      {([['sma20', 'SMA 20'], ['sma50', 'SMA 50'], ['sma200', 'SMA 200'], ['ema20', 'EMA 20'], ['bollinger', 'Bollinger'], ['volume', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD'], ['atr', 'ATR'], ['obv', 'OBV']] as Array<[keyof IndicatorSet, string]>).map(([k, l]) => (
        <label key={k} className="check small"><input type="checkbox" checked={!!ind[k]} onChange={() => toggle(k)} />{l}</label>
      ))}
      <label className="check small"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Compare with market</label>
    </div>
  );
  const effType = easy && !chartOpts ? 'line' : ctype;
  const effInd: IndicatorSet = easy && !chartOpts ? {} : ind;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="row tight" style={{ flexWrap: 'nowrap' }}>
            <IdBadge symbol={i.symbol} />
            <span>{i.symbol} <span className="muted" style={{ fontWeight: 400 }}>{i.name}</span></span>
          </h1>
          <div className="sub">
            {[kindLabel(i.kind), i.sector, i.industry, i.region && i.region !== 'United States' ? i.region : null].filter(Boolean).join(' · ')}
            {i.provenance !== 'historical' && !game!.dataset?.synthetic && <> · <Badge kind={i.provenance} /></>}
            {i.status !== 'active' && <> · <span className="warn">{i.status.replace('_', ' ')}{i.delistedOn ? ` ${fmtDate(i.delistedOn)}` : ''}</span></>}
          </div>
        </div>
        <div className="row" style={{ alignItems: 'center', gap: 18 }}>
          <div className="right">
            <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }} className="tnum">{price(m.price)}</div>
            <div className="row tight" style={{ justifyContent: 'flex-end' }}><Change value={m.change1d} text={pct(m.change1d)} /><span className="small muted">last trading day</span></div>
          </div>
          {canTrade && i.tradable && i.status === 'active' && i.kind !== 'index' && (
            <div className="row tight">
              <button className="buy" onClick={() => openTicket({ instrumentId: id, action: d.position?.side === 'short' ? 'cover' : 'buy' })}>{d.position?.side === 'short' ? 'Buy to cover' : 'Buy'}</button>
              {d.position && d.position.side === 'long' && <button className="sell" onClick={() => openTicket({ instrumentId: id, action: 'sell' })}>Sell</button>}
              {!easy && d.position?.side === 'short' && <button className="sell" onClick={() => openTicket({ instrumentId: id, action: 'short' })}>Short more</button>}
              {!easy && !d.position && game!.config.accountType === 'margin' && game!.config.allowShort && i.shortable && <button className="sell" onClick={() => openTicket({ instrumentId: id, action: 'short' })}>Short</button>}
            </div>
          )}
          {d.optionsAvailable && <button onClick={() => nav(`/derivatives?underlying=${enc(id)}`)}>Options</button>}
        </div>
      </div>
      {i.description && <p className="lead" style={{ fontSize: 14.5 }}>{i.description}</p>}
      <div className="card" style={{ marginTop: 12 }}>
        <div className="row between" style={{ marginBottom: 10 }}>
          <Seg value={range} onChange={setRange} options={ranges} label="Chart period" />
          {easy && <button className="link small" onClick={() => setChartOpts((v) => !v)} aria-expanded={chartOpts}>{chartOpts ? 'Hide chart options' : 'Chart options (candles, indicators)'}</button>}
        </div>
        {(!easy || chartOpts) && <div style={{ marginBottom: 10 }}>{chartControls}</div>}
        {bars.loading && !bars.data ? <Loading /> : shown.length ? (
          <PriceChart bars={shown} trades={bars.data.trades} type={effType} indicators={effInd} compare={compare && benchBars.data && (!easy || chartOpts) ? [{ label: 'Market', color: 'var(--series-4)', bars: benchBars.data.bars }] : []} height={effInd.rsi || effInd.macd || effInd.atr || effInd.obv ? 520 : easy ? 320 : 400} visibleFrom={visibleFrom} />
        ) : <p className="muted">No price history yet.</p>}
        <p className="note" style={{ marginTop: 8, marginBottom: 0 }}>Prices are adjusted for splits known at the simulated date; your trades are marked with arrows.{!easy || chartOpts ? ' Indicators use only data available at the simulated date.' : ''} {bars.data?.splits?.length ? `Splits: ${bars.data.splits.map((s: any) => `${s.ratioTo}:${s.ratioFrom} on ${fmtDate(s.exDate)}`).join(', ')}.` : ''}</p>
      </div>
      {easy ? (
        <div className="bento section">
          {posBlock('c6')}
          {factsBlock}
          <section className="card c12" aria-label="More details">
            <More label="Show details: risk, fundamentals, news and corporate actions">
              <div className="bento" style={{ marginTop: 12 }}>{details}</div>
            </More>
          </section>
        </div>
      ) : (
        <div className="bento section">{details}</div>
      )}
    </div>
  );
}

function DerivedDetail({ d }: { d: any }) {
  const { openTicket, canTrade } = useApp();
  const i = d.instrument;
  return (
    <div className="col">
      <h1>{i.symbol} <Badge kind="model">Synthetic (model-priced)</Badge></h1>
      <p className="muted">{i.name}. {i.source}.</p>
      <Card>
        <dl className="kv-list">
          <dt>Model price</dt><dd>{price(d.quote?.price)}</dd>
          <dt>Multiplier</dt><dd>{i.multiplier}</dd>
          {d.quote?.model && <><dt><Term id="iv">Model volatility</Term></dt><dd>{pct(d.quote.model.sigma, 1, false)}</dd><dt>Underlying</dt><dd>{price(d.quote.model.S)}</dd></>}
        </dl>
        {canTrade && <div className="row" style={{ marginTop: 8 }}>
          <button className="buy" onClick={() => openTicket({ instrumentId: i.id, action: 'buy' })}>Buy</button>
          <button className="sell" onClick={() => openTicket({ instrumentId: i.id, action: 'sell' })}>Sell / close</button>
        </div>}
      </Card>
    </div>
  );
}
