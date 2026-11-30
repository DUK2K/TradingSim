import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, enc } from '../api';
import { PriceChart, type IndicatorSet } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Seg, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, compactMoney, fmtDate, money, n, pct, price, provenanceLabel } from '../format';
import { resample } from '../indicators';

const RANGES: Array<[string, number]> = [['3M', 92], ['6M', 183], ['1Y', 366], ['3Y', 1096], ['5Y', 1827], ['Max', 12000]];

export default function AssetPage() {
  const { id: raw } = useParams();
  const id = decodeURIComponent(raw ?? '');
  const { game, refreshKey, openTicket, canTrade } = useApp();
  const nav = useNavigate();
  const [range, setRange] = useState('1Y');
  const [tf, setTf] = useState<'D' | 'W' | 'M'>('D');
  const [ctype, setCtype] = useState<'candle' | 'line'>('candle');
  const [ind, setInd] = useState<IndicatorSet>({ sma50: true, volume: true });
  const [compare, setCompare] = useState(false);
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
  return (
    <div className="col">
      <div className="page-title">
        <div>
          <h1>
            {i.symbol} <span className="muted" style={{ fontWeight: 400 }}>{i.name}</span>
          </h1>
          <div className="row small">
            <Badge kind={i.provenance} />
            <span className="pill">{i.kind.replace('_', ' ')}</span>
            {i.sector && <span className="pill">{i.sector}</span>}
            {i.industry && <span className="pill">{i.industry}</span>}
            {i.region && i.region !== 'United States' && <span className="pill">{i.region}</span>}
            {i.status !== 'active' && <span className="badge warn">{i.status.replace('_', ' ')}{i.delistedOn ? ` ${fmtDate(i.delistedOn)}` : ''}</span>}
          </div>
        </div>
        <div className="row">
          <div className="stat right">
            <span className="value">{price(m.price)}</span>
            <span className={`sub ${cls(m.change1d)}`}>{pct(m.change1d)} last session</span>
          </div>
          {canTrade && i.tradable && i.status === 'active' && i.kind !== 'index' && (
            <>
              <button className="buy" onClick={() => openTicket({ instrumentId: id, action: d.position?.side === 'short' ? 'cover' : 'buy' })}>{d.position?.side === 'short' ? 'Cover' : 'Buy'}</button>
              {d.position && <button className="sell" onClick={() => openTicket({ instrumentId: id, action: d.position.side === 'long' ? 'sell' : 'short' })}>{d.position.side === 'long' ? 'Sell' : 'Short more'}</button>}
              {!d.position && game!.config.accountType === 'margin' && game!.config.allowShort && i.shortable && <button className="sell" onClick={() => openTicket({ instrumentId: id, action: 'short' })}>Short</button>}
            </>
          )}
          {d.optionsAvailable && <button onClick={() => nav(`/derivatives?underlying=${enc(id)}`)}>Options chain</button>}
        </div>
      </div>
      {i.description && <p className="muted">{i.description}</p>}
      <Card>
        <div className="row" style={{ marginBottom: 8 }}>
          <Seg value={range} onChange={setRange} options={RANGES.map(([k]) => [k, k])} />
          <Seg value={tf} onChange={setTf} options={[['D', 'Daily'], ['W', 'Weekly'], ['M', 'Monthly']]} />
          <Seg value={ctype} onChange={setCtype} options={[['candle', 'Candles'], ['line', 'Line']]} />
          <span className="small muted">Indicators:</span>
          {([['sma20', 'SMA 20'], ['sma50', 'SMA 50'], ['sma200', 'SMA 200'], ['ema20', 'EMA 20'], ['bollinger', 'Bollinger'], ['volume', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD'], ['atr', 'ATR'], ['obv', 'OBV']] as Array<[keyof IndicatorSet, string]>).map(([k, l]) => (
            <label key={k} className="check small"><input type="checkbox" checked={!!ind[k]} onChange={() => toggle(k)} />{l}</label>
          ))}
          <label className="check small"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Compare with market</label>
        </div>
        {bars.loading && !bars.data ? <Loading /> : shown.length ? (
          <PriceChart bars={shown} trades={bars.data.trades} type={ctype} indicators={ind} compare={compare && benchBars.data ? [{ label: 'Market', color: '#f59e0b', bars: benchBars.data.bars }] : []} height={ind.rsi || ind.macd || ind.atr || ind.obv ? 520 : 400} visibleFrom={visibleFrom} />
        ) : <p className="muted">No price history yet.</p>}
        <p className="small muted" style={{ marginTop: 6 }}>Prices are adjusted for splits known at the simulated date so history is comparable; trades are shown as arrows. Indicators use only data available at the simulated date. {bars.data?.splits?.length ? `Splits: ${bars.data.splits.map((s: any) => `${s.ratioTo}:${s.ratioFrom} on ${fmtDate(s.exDate)}`).join(', ')}.` : ''}</p>
      </Card>
      <div className="grid g3">
        <Card title="Price and risk">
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
          <Card title="Valuation and fundamentals">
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
        <Card title="Your position">
          {d.position ? (
            <dl className="kv-list">
              <dt>Quantity</dt><dd>{d.position.side === 'short' ? '−' : ''}{d.position.quantity}</dd>
              <dt><Term id="cost-basis">Average cost</Term></dt><dd>{price(d.position.averageCost)}</dd>
              <dt>Market value</dt><dd>{money(d.position.marketValue)}</dd>
              <dt><Term id="realized-pnl">Unrealised P&L</Term></dt><dd className={cls(d.position.unrealizedPnl)}>{money(d.position.unrealizedPnl)}</dd>
              <dt>Weight</dt><dd>{pct(d.position.weight, 1, false)}</dd>
            </dl>
          ) : <p className="muted">No position.</p>}
          {d.fills.length > 0 && <><h4 style={{ marginTop: 10 }}>Your trades</h4><table><tbody>{d.fills.slice(-8).reverse().map((f: any) => <tr key={f.id}><td className="small">{fmtDate(f.date)}</td><td className="small">{f.action} {f.quantity}</td><td className="num small">{price(f.price)}</td></tr>)}</tbody></table></>}
        </Card>
      </div>
      {m.notes?.length > 0 && <p className="small muted">{m.notes.join(' ')}</p>}
      {isEquity && m.quarters?.length > 0 && (
        <Card title="Reported quarters (as filed by the simulated date)" flush>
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
      <div className="grid g2">
        <Card title="News and filings">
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
        <Card title="Corporate actions">
          {d.announced.length > 0 && <div className="banner">Announced: {d.announced.map((a: any) => `${a.type.replace('_', ' ')} on ${fmtDate(a.exDate)}`).join('; ')}</div>}
          {d.actions.length === 0 ? <p className="muted">No splits, dividends or delistings in the last three years.</p> : (
            <table><tbody>{d.actions.slice(0, 20).map((a: any) => (
              <tr key={a.id}><td className="small nowrap">{fmtDate(a.exDate)}</td><td className="small">{a.type === 'cash_dividend' ? <><Term id="dividend">Dividend</Term> ${a.amount}</> : a.type === 'split' ? <><Term id="split">Split</Term> {a.ratioTo}-for-{a.ratioFrom}</> : <><Term id="delisting">Delisting</Term> ({a.reason})</>}</td><td className="small muted">{provenanceLabel(i.provenance)}</td></tr>
            ))}</tbody></table>
          )}
        </Card>
      </div>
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
