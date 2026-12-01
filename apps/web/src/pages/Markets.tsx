import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, enc } from '../api';
import { AdvanceButton } from '../components/Advance';
import { Heatmap, PriceChart, Sparkline, type IndicatorSet, type PriceLineSpec } from '../components/charts';
import { OrderTicket } from '../components/OrderTicket';
import { Term } from '../components/Term';
import { Badge, CardHead, Change, DataTable, ErrorBox, IdBadge, Loading, More, Seg, useAsync, WeekRing } from '../components/ui';
import { useApp } from '../context';
import { compactMoney, fmtDate, kindLabel, n, pct, price } from '../format';
import { useMedia, useCountUp } from '../hooks';

const KINDS: Array<[string, string]> = [['all', 'All'], ['stock', 'Stocks'], ['etf', 'ETFs'], ['mutual_fund', 'Mutual funds'], ['money_market', 'Money market'], ['index', 'Indexes']];
const RANGES: Array<[string, string]> = [['31', '1M'], ['92', '3M'], ['183', '6M'], ['366', '1Y'], ['1827', '5Y']];
const I = {
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  movers: 'M4 16l5-5 4 4 7-7M14 8h6v6',
  list: 'M4 6h16M7 12h10M10 18h4',
};
const icon = (d: string, fill = false) => (
  <svg viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const chgText = (v: number | null | undefined, dp = 2) => (v === null || v === undefined ? '—' : pct(v, dp));

/**
 * Markets: one selected instrument drives the chart, its figures and the
 * docked order panel; the watchlist, movers and screener select instruments.
 */
export default function Markets() {
  const { game, refreshKey, profile, updateSettings, openTicket, closeTicket, canTrade, easy, selected, select, ticket, setTicketDocked } = useApp();
  const list = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/instruments`), [game!.id, refreshKey]);
  const state = useAsync<any>(() => api.get(`/api/games/${game!.id}/state`), [game!.id, refreshKey]);
  const wide = useMedia('(min-width: 768px)');
  const docked = canTrade && wide;
  const all = list.data ?? [];
  const positions: any[] = state.data?.positions ?? [];
  const byId = useMemo(() => new Map(all.map((x) => [x.id, x])), [all]);

  // The selection: an order being written (it must not be replaced by a blank one), else what the player
  // picked before, else the largest holding, else the largest company. Picking an instrument here moves the
  // order panel to it, so the two stay in step.
  const known = (id?: string) => !!id && (byId.has(id) || id.includes('|'));
  const selId = useMemo(() => {
    if (known(ticket?.instrumentId)) return ticket!.instrumentId;
    if (known(selected)) return selected;
    const held = [...positions].filter((p) => byId.has(p.id)).sort((a, b) => Number(b.marketValue) - Number(a.marketValue))[0];
    if (held) return held.id;
    return [...all].filter((x) => x.kind === 'stock' && x.status === 'active').sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))[0]?.id;
  }, [selected, byId, positions, all, ticket?.instrumentId]);

  // Dock the order panel in the page (wide screens) and keep it on the selected instrument.
  useEffect(() => {
    setTicketDocked(docked);
    return () => setTicketDocked(false);
  }, [docked, setTicketDocked]);
  useEffect(() => {
    if (!docked || !selId) return;
    if (!ticket) openTicket({ instrumentId: selId });
    else if (ticket.instrumentId !== selId) select(selId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docked, selId, !!ticket]);
  // Leaving Markets with an empty docked order closes it, so no panel pops up elsewhere; an order being written is kept.
  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;
  const closeRef = useRef(closeTicket);
  closeRef.current = closeTicket;
  useEffect(
    () => () => {
      const t = ticketRef.current;
      if (t && !t.quantity && !t.notional) closeRef.current();
    },
    [],
  );

  const hero = useRef<HTMLDivElement>(null);
  const choose = (id: string) => {
    select(id);
    const r = hero.current?.getBoundingClientRect();
    if (r && (r.top < 0 || r.top > window.innerHeight * 0.6)) hero.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const trade = (id: string, action: 'buy' | 'sell' = 'buy') => {
    if (docked) {
      choose(id);
      setTimeout(() => document.getElementById('ticket-qty')?.focus(), 50);
    } else openTicket({ instrumentId: id, action });
  };

  if (list.loading && !list.data) return <Loading label="Computing point-in-time metrics…" />;
  if (list.error) return <ErrorBox error={list.error} onRetry={list.reload} />;
  const sel = selId ? byId.get(selId) : undefined;
  const watch = profile?.settings.watchlists ?? { Default: [] };

  return (
    <div className="markets">
      <div className="page-title" style={{ marginBottom: 12 }}>
        <h1>{easy ? 'Buy and sell' : 'Markets'}</h1>
        <div className="row">
          <span className="small muted">Prices to the close of {fmtDate(game!.decisionDate, { weekday: true })}</span>
          <button className="small" onClick={() => document.getElementById('screener')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Jump to screener</button>
        </div>
      </div>
      <div className="bento enter">
        <div className="c8" ref={hero} style={{ display: 'flex' }}>
          {selId ? <InstrumentHero id={selId} row={sel} position={positions.find((p) => p.id === selId)} watch={watch} onWatch={(lists) => updateSettings({ watchlists: lists })} /> : <section className="card" style={{ flex: 1 }}><p className="muted">No instrument is trading on this date.</p></section>}
        </div>
        {docked ? (
          <div className="c4 trade-col">{ticket && <OrderTicket docked key={ticket.instrumentId} />}</div>
        ) : (
          !canTrade && <section className="card c4"><p className="muted">{game!.status === 'active' ? 'This game is read-only (imported).' : 'This game has finished; orders can no longer be placed.'}</p></section>
        )}
        <WatchCard all={all} positions={positions} watch={watch} selId={selId} onSelect={choose} stateError={state.error} onRetry={state.reload} />
        <NextWeekCard state={state.data} stateError={state.error} onRetry={state.reload} />
        <MoversCard all={all} onSelect={choose} benchId={game!.dataset?.synthetic ? 'SYN:MKT' : 'US:SPY'} />
        <section className="card c12" id="screener" style={{ scrollMarginTop: 'calc(var(--header-h) + 12px)' }}>
          <Screener all={all} selId={selId} onSelect={choose} onTrade={canTrade ? trade : undefined} watch={watch} onWatch={(lists) => updateSettings({ watchlists: lists })} />
        </section>
      </div>
      {!wide && canTrade && sel && !ticket && (
        <div className="fab" role="group" aria-label={`Trade ${sel.symbol}`}>
          <IdBadge symbol={sel.symbol} small />
          <div className="who">
            <b>{sel.symbol}</b> <span className="tnum muted">{price(sel.price)}</span>
          </div>
          <button className="buy" onClick={() => openTicket({ instrumentId: sel.id, action: 'buy' })}>Buy</button>
          {positions.some((p) => p.id === sel.id && p.side === 'long') && <button className="sell" onClick={() => openTicket({ instrumentId: sel.id, action: 'sell' })}>Sell</button>}
        </div>
      )}
    </div>
  );
}

/** Large chart of the selected instrument with its key figures, the next (unplayed) week and the player's orders drawn on it. */
function InstrumentHero({ id, row, position, watch, onWatch }: { id: string; row?: any; position?: any; watch: Record<string, string[]>; onWatch: (w: Record<string, string[]>) => void }) {
  const { game, refreshKey, easy, ticket } = useApp();
  const [range, setRange] = useState('366');
  const [ctype, setCtype] = useState<'candle' | 'line'>(easy ? 'line' : 'candle');
  const [ind, setInd] = useState<IndicatorSet>({ sma50: true, volume: true });
  useEffect(() => setCtype(easy ? 'line' : 'candle'), [easy]);
  const days = Number(range);
  const detail = useAsync<any>(() => api.get(`/api/games/${game!.id}/instruments/${enc(id)}`), [id, game!.id, refreshKey]);
  const bars = useAsync<any>(() => api.get(`/api/games/${game!.id}/instruments/${enc(id)}/bars?days=${days + 300}`), [id, game!.id, refreshKey, days]);
  const orders = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/orders`), [game!.id, refreshKey]);
  const d = detail.data;
  const inst = d?.instrument ?? row;
  const m = d?.metrics ?? {};
  const shown: any[] = bars.data?.bars ?? [];
  const visibleFrom = shown.length ? new Date(Date.parse(shown[shown.length - 1].date) - days * 86_400_000).toISOString().slice(0, 10) : undefined;
  const last = m.price ?? row?.price;
  const animated = useCountUp(last ?? 0, id);
  // The last played week: from its Monday to the decision date.
  const weekBars = useMemo(() => {
    if (!shown.length) return [];
    const dec = new Date(Date.parse(game!.decisionDate + 'T00:00:00Z'));
    const monday = new Date(dec.getTime() - ((dec.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
    return shown.filter((b) => b.date >= monday);
  }, [shown, game!.decisionDate]);
  const lines: PriceLineSpec[] = useMemo(() => {
    const out: PriceLineSpec[] = [];
    for (const o of orders.data ?? []) {
      if (o.instrumentId !== id || !['working', 'partially_filled', 'pending_activation'].includes(o.status)) continue;
      const verb = o.action === 'buy' ? 'Buy' : o.action === 'sell' ? 'Sell' : o.action === 'short' ? 'Short' : 'Cover';
      if (o.limitPrice) out.push({ price: Number(o.limitPrice), title: `${verb} ${o.quantity} limit`, kind: 'order' });
      if (o.stopPrice) out.push({ price: Number(o.stopPrice), title: `${verb} ${o.quantity} stop`, kind: 'stop' });
      if (o.type === 'trailing_stop' && o.trailLevel) out.push({ price: Number(o.trailLevel), title: `${verb} ${o.quantity} trailing stop`, kind: 'stop' });
    }
    if (ticket && ticket.instrumentId === id) {
      const lp = Number(ticket.limitPrice);
      const sp = Number(ticket.stopPrice);
      if ((ticket.type === 'limit' || ticket.type === 'stop_limit') && lp > 0) out.push({ price: lp, title: 'Draft limit', kind: 'order' });
      if ((ticket.type === 'stop' || ticket.type === 'stop_limit') && sp > 0) out.push({ price: sp, title: 'Draft stop', kind: 'stop' });
    }
    if (position && position.side === 'long' && Number(position.averageCost) > 0) out.push({ price: Number(position.averageCost), title: 'Your average cost', kind: 'cost' });
    return out;
  }, [orders.data, id, ticket?.instrumentId, ticket?.type, ticket?.limitPrice, ticket?.stopPrice, position?.averageCost]);
  const next = game!.nextWeek ?? [];
  const future = next.length ? { dates: next, title: `Week of ${fmtDate(next[0])}`, sub: 'Not played yet' } : undefined;
  const lists = Object.keys(watch);
  const listName = lists[0] ?? 'Default';
  const watched = (watch[listName] ?? []).includes(id);
  const toggleWatch = () => onWatch({ ...watch, [listName]: watched ? (watch[listName] ?? []).filter((x) => x !== id) : [...(watch[listName] ?? []), id] });
  const trades = useMemo(() => (d?.fills ?? []).map((f: any) => ({ date: f.date, action: f.action, quantity: f.quantity, price: Number(f.price) })), [d?.fills]);
  const toggle = (k: keyof IndicatorSet) => setInd((s) => ({ ...s, [k]: !s[k] }));

  return (
    <section className="card hero" style={{ flex: 1 }} aria-labelledby="hero-name">
      <div className="hero-head">
        <div className="ident">
          {inst && <IdBadge symbol={inst.symbol} />}
          <div style={{ minWidth: 0 }}>
            <h2 id="hero-name" style={{ margin: 0, fontSize: 20 }}>{inst?.name ?? id}</h2>
            <div className="small muted row tight">
              <span>{inst?.symbol}{inst?.sector ? `, ${inst.sector}` : inst?.kind ? `, ${kindLabel(inst.kind)}` : ''}</span>
              {inst?.status && inst.status !== 'active' && <Badge kind="status-rejected">{String(inst.status).replace('_', ' ')}</Badge>}
            </div>
          </div>
          <button className={`ghost icon-btn ${watched ? 'on' : ''}`} onClick={toggleWatch} aria-pressed={watched} aria-label={watched ? `Remove ${inst?.symbol} from ${listName}` : `Add ${inst?.symbol} to ${listName}`} title={watched ? `In watchlist “${listName}”` : `Add to watchlist “${listName}”`} style={{ color: watched ? 'var(--warn)' : undefined }}>
            {icon(I.star, watched)}
          </button>
        </div>
        <div className="row hero-tools">
          <Seg value={range} onChange={setRange} options={RANGES} label="Chart period" />
          {!easy && <Seg value={ctype} onChange={setCtype} options={[['candle', 'Candles'], ['line', 'Line']]} label="Chart type" />}
        </div>
      </div>
      <div className="price-row">
        <span className="bignum"><span className="cur">$</span>{last !== undefined ? animated.toLocaleString('en-US', { minimumFractionDigits: last < 1 ? 4 : 2, maximumFractionDigits: last < 1 ? 4 : 2 }) : '—'}</span>
        <Change value={m.change1w ?? row?.change1w} text={chgText(m.change1w ?? row?.change1w)} />
        <span className="small muted">last played week</span>
        {!easy && (
          <dl className="hero-stats">
            {weekBars.length > 0 && (
              <>
                <div><dt>Week open</dt><dd>{price(weekBars[0].open)}</dd></div>
                <div><dt>High</dt><dd>{price(Math.max(...weekBars.map((b) => b.high)))}</dd></div>
                <div><dt>Low</dt><dd>{price(Math.min(...weekBars.map((b) => b.low)))}</dd></div>
              </>
            )}
            <div><dt>52-week range</dt><dd>{m.low52 !== undefined ? `${price(m.low52)} to ${price(m.high52)}` : '—'}</dd></div>
          </dl>
        )}
      </div>
      <div className="hero-chart">
        {bars.loading && !bars.data ? <div className="skeleton" style={{ height: '100%' }} /> : bars.error ? <ErrorBox error={bars.error} onRetry={bars.reload} /> : shown.length < 2 ? <p className="muted">Not enough price history at this date.</p> : (
          <PriceChart bars={shown} trades={trades} type={ctype} indicators={easy ? { volume: false } : ind} visibleFrom={visibleFrom} lines={lines} future={future} height={340} />
        )}
      </div>
      <div className="row between hero-foot">
        {!easy ? (
          <div className="chips" role="group" aria-label="Indicators">
            {([['sma20', 'SMA 20'], ['sma50', 'SMA 50'], ['sma200', 'SMA 200'], ['bollinger', 'Bollinger'], ['volume', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD']] as Array<[keyof IndicatorSet, string]>).map(([k, l]) => (
              <button key={k} type="button" className={`chipbtn ${ind[k] ? 'on' : ''}`} aria-pressed={!!ind[k]} onClick={() => toggle(k)}>{l}</button>
            ))}
          </div>
        ) : <span className="small muted">Line shows daily closing prices. The shaded area is the next week, which has not happened yet.</span>}
        <Link to={`/asset/${enc(id)}`} className="small">Research {inst?.symbol}: financials, news and filings</Link>
      </div>
      {position && (
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          You {position.side === 'short' ? 'are short' : 'hold'} {position.quantity} {inst?.symbol}, average cost {price(position.averageCost)}, {pct(position.weight, 1, false)} of your account.
        </p>
      )}
    </section>
  );
}

function WatchCard({ all, positions, watch, selId, onSelect, stateError, onRetry }: { all: any[]; positions: any[]; watch: Record<string, string[]>; selId?: string; onSelect: (id: string) => void; stateError?: Error; onRetry: () => void }) {
  const [tab, setTab] = useState<string>('holdings');
  const byId = new Map(all.map((x) => [x.id, x]));
  const ids = tab === 'holdings' ? positions.filter((p) => byId.has(p.id)).map((p) => p.id) : (watch[tab] ?? []).filter((id) => byId.has(id));
  const tabs: Array<[string, string]> = [['holdings', 'Holdings'], ...Object.keys(watch).map((k): [string, string] => [k, Object.keys(watch).length === 1 ? 'Watchlist' : k])];
  return (
    <section className="card c4" aria-label="Watchlist">
      <CardHead icon={icon(I.star)} title="Watchlist">
        <Seg value={tab} onChange={setTab} options={tabs} label="List" />
      </CardHead>
      {tab === 'holdings' && stateError ? (
        <ErrorBox error={stateError} onRetry={onRetry} />
      ) : ids.length === 0 ? (
        <p className="muted small">{tab === 'holdings' ? 'You hold nothing yet. Pick an instrument in the screener to research or buy it.' : 'Add instruments with the star next to an instrument’s name.'}</p>
      ) : (
        <div className="rows">
          {ids.slice(0, 8).map((id) => {
            const x = byId.get(id);
            return (
              <button key={id} type="button" className={`irow ${id === selId ? 'on' : ''}`} onClick={() => onSelect(id)} aria-pressed={id === selId}>
                <IdBadge symbol={x.symbol} />
                <span className="nm"><b>{x.symbol}</b><span>{x.name}</span></span>
                <Sparkline values={x.spark ?? []} width={72} height={28} />
                <span className="px"><b>{price(x.price)}</b><Change value={x.change1w} text={chgText(x.change1w)} /></span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** What happens next: the unplayed week, what is already scheduled, what is waiting, and how past weeks went. */
function NextWeekCard({ state, stateError, onRetry }: { state: any; stateError?: Error; onRetry: () => void }) {
  const { game, refreshKey } = useApp();
  const next: string[] = game!.nextWeek ?? [];
  const cal = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/calendar?days=10`), [game!.id, refreshKey]);
  const reviews = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/reviews`), [game!.id, refreshKey]);
  const played = game!.weekIndex;
  const total = game!.durationWeeks;
  const events = (cal.data ?? []).filter((e) => next.length && e.date >= next[0] && e.date <= next[next.length - 1]).slice(0, 4);
  const waiting = (state?.openOrders ?? []).length;
  const weeks: any[] = reviews.data ?? [];
  const maxAbs = Math.max(0.5, ...weeks.map((w) => Math.abs(w.changePct ?? 0)));
  const [hover, setHover] = useState<any>();
  const lastReview = weeks[weeks.length - 1];
  return (
    <section className="card c4" aria-label="Next week">
      <CardHead icon={icon(I.cal)} title="Next week">
        {state && <span className="badge status-working">{waiting} {waiting === 1 ? 'order' : 'orders'} waiting</span>}
      </CardHead>
      {(stateError || cal.error || reviews.error) && (
        <ErrorBox error={(stateError ?? cal.error ?? reviews.error)!} onRetry={() => { onRetry(); cal.reload(); reviews.reload(); }} />
      )}
      <div className="row" style={{ flexWrap: 'nowrap', gap: 16 }}>
        <WeekRing played={played} total={total} active={game!.status === 'active'} />
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0 }}>{game!.status !== 'active' ? 'The game has finished' : next.length ? `Week of ${fmtDate(next[0])}` : 'Next week'}</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {game!.status !== 'active' ? 'See the report for how it went.' : `Prices for this week are unknown until you play it. Waiting orders are checked on each trading day of it (exchange holidays are known in advance; unexpected closures are not).`}
          </p>
        </div>
      </div>
      {events.length > 0 && (
        <ul className="events">
          {events.map((e, i) => <li key={i}><span className="d">{fmtDate(e.date, { weekday: true }).replace(/ \d{4}$/, '')}</span><span className="grow">{e.title}</span><span className="badge">Scheduled</span></li>)}
        </ul>
      )}
      {weeks.length > 0 && (
        <div className="weekbars" role="img" aria-label="Your result in each week played" onMouseLeave={() => setHover(undefined)}>
          {weeks.map((w) => (
            <i key={w.weekIndex} onMouseEnter={() => setHover(w)} title={`Week ${w.weekIndex}: ${pct((w.changePct ?? 0) / 100)}`} style={{ height: `${6 + (Math.abs(w.changePct ?? 0) / maxAbs) * 34}px`, background: (w.changePct ?? 0) >= 0 ? 'var(--pos)' : 'var(--neg)' }} />
          ))}
          {game!.status === 'active' && <i className="next" />}
          {total ? Array.from({ length: Math.max(0, total - weeks.length - 1) }, (_, k) => <i key={`f${k}`} className="later" />) : null}
        </div>
      )}
      <div className="row between" style={{ marginTop: 12 }}>
        {hover ? <span className="small">Week {hover.weekIndex}: <b className={(hover.changePct ?? 0) >= 0 ? 'pos' : 'neg'}>{pct((hover.changePct ?? 0) / 100)}</b></span> : lastReview ? <Link className="small" to={`/review?week=${lastReview.weekIndex}`}>Open the week {lastReview.weekIndex} review</Link> : <span className="small muted">Your first review appears after you play a week.</span>}
        <AdvanceButton label="Play week" compact />
      </div>
    </section>
  );
}

function MoversCard({ all, onSelect, benchId }: { all: any[]; onSelect: (id: string) => void; benchId: string }) {
  const stocks = all.filter((x) => x.kind === 'stock' && x.change1w !== null && x.change1w !== undefined);
  const byChange = [...stocks].sort((a, b) => b.change1w - a.change1w);
  const tiles: Array<[string, any]> = [
    ['Top gainer', byChange[0]],
    ['Top loser', byChange[byChange.length - 1]],
    ['Most traded (dollar volume)', [...stocks].sort((a, b) => (b.avgDollarVolume ?? 0) - (a.avgDollarVolume ?? 0))[0]],
    ['Market', all.find((x) => x.id === benchId)],
  ];
  return (
    <section className="card c4" aria-label="Last week's movers">
      <CardHead icon={icon(I.movers)} title="Last week’s movers" />
      <div className="tiles">
        {tiles.map(([label, x], k) =>
          x ? (
            <button key={label} type="button" className={`tile ${k === 0 ? 'feature' : ''}`} onClick={() => onSelect(x.id)}>
              <span className="lab">{label}</span>
              <span className={`v ${k === 0 ? '' : x.change1w >= 0 ? 'pos' : 'neg'}`}>{chgText(x.change1w)}</span>
              <span className="s"><IdBadge symbol={x.symbol} small /> {x.symbol}{x.status && x.status !== 'active' ? <Badge kind="status-rejected">{String(x.status).replace('_', ' ')}</Badge> : null}</span>
            </button>
          ) : null,
        )}
      </div>
    </section>
  );
}

function Screener({ all, selId, onSelect, onTrade, watch, onWatch }: { all: any[]; selId?: string; onSelect: (id: string) => void; onTrade?: (id: string) => void; watch: Record<string, string[]>; onWatch: (w: Record<string, string[]>) => void }) {
  const { easy } = useApp();
  const [tab, setTab] = useState<'screener' | 'heatmap' | 'watchlists'>('screener');
  const [kind, setKind] = useState('all');
  const [sector, setSector] = useState('');
  const [assetClass, setAssetClass] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ minCap: '', maxPe: '', minYield: '', maxVol: '', minRet: '' });
  const [wl, setWl] = useState(Object.keys(watch)[0] ?? 'Default');
  const rows = useMemo(() => {
    let r = all;
    if (kind !== 'all') r = r.filter((x) => x.kind === kind);
    if (sector) r = r.filter((x) => x.sector === sector);
    if (assetClass) r = r.filter((x) => x.assetClass === assetClass);
    if (q) r = r.filter((x) => x.symbol.toLowerCase().includes(q.toLowerCase()) || x.name.toLowerCase().includes(q.toLowerCase()));
    if (filters.minCap) r = r.filter((x) => (x.marketCap ?? 0) >= Number(filters.minCap) * 1e9);
    if (filters.maxPe) r = r.filter((x) => x.pe !== null && x.pe <= Number(filters.maxPe));
    if (filters.minYield) r = r.filter((x) => (x.dividendYield ?? 0) >= Number(filters.minYield) / 100);
    if (filters.maxVol) r = r.filter((x) => x.volatility1y !== null && x.volatility1y <= Number(filters.maxVol) / 100);
    if (filters.minRet) r = r.filter((x) => x.return1y !== null && x.return1y >= Number(filters.minRet) / 100);
    return r;
  }, [all, kind, sector, assetClass, q, filters]);
  const sectors = [...new Set(all.map((x) => x.sector).filter(Boolean))].sort();
  const classes = [...new Set(all.map((x) => x.assetClass))].sort();
  const toggleWatch = (id: string) => {
    const cur = watch[wl] ?? [];
    onWatch({ ...watch, [wl]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };
  const nameCol = { key: 'sym', label: 'Name', render: (x: any) => <div className="who"><IdBadge symbol={x.symbol} small /><div style={{ minWidth: 0 }}><b>{x.symbol}</b>{x.status !== 'active' && <> <span className="badge status-rejected">{x.status.replace('_', ' ')}</span></>}<span className="sub clip">{x.name}</span></div></div>, sort: (x: any) => x.symbol };
  const tradeCol = { key: 't', label: <span className="visually-hidden">Actions</span>, render: (x: any) => (onTrade && x.tradable && x.status === 'active' ? <button className="small" onClick={(e) => { e.stopPropagation(); onTrade(x.id); }}>Trade</button> : x.status !== 'active' ? <span className="small muted">Not trading</span> : null) };
  const columns = [
    { key: 'w', label: <span className="visually-hidden">Watchlist</span>, render: (x: any) => { const on = (watch[wl] ?? []).includes(x.id); return <button className="small ghost icon-btn" title={on ? 'Remove from watchlist' : 'Add to watchlist'} aria-label={on ? `Remove ${x.symbol} from watchlist` : `Add ${x.symbol} to watchlist`} aria-pressed={on} style={{ color: on ? 'var(--warn)' : 'var(--text-3)' }} onClick={(e) => { e.stopPropagation(); toggleWatch(x.id); }}>{icon(I.star, on)}</button>; } },
    nameCol,
    { key: 'sector', label: 'Sector / class', render: (x: any) => <span className="small muted">{x.sector ?? x.assetClass.replace('_', ' ')}</span>, sort: (x: any) => x.sector ?? x.assetClass },
    { key: 'price', label: 'Price', render: (x: any) => price(x.price), num: true, sort: (x: any) => x.price },
    { key: 'wk', label: 'Week', render: (x: any) => <Change value={x.change1w} text={chgText(x.change1w)} />, num: true, sort: (x: any) => x.change1w },
    { key: 'm', label: '1M', render: (x: any) => <span className={x.return1m > 0 ? 'pos' : x.return1m < 0 ? 'neg' : ''}>{chgText(x.return1m, 1)}</span>, num: true, sort: (x: any) => x.return1m },
    { key: 'y', label: '1Y', render: (x: any) => <span className={x.return1y > 0 ? 'pos' : x.return1y < 0 ? 'neg' : ''}>{chgText(x.return1y, 1)}</span>, num: true, sort: (x: any) => x.return1y },
    { key: 'spark', label: 'Past 2 months', render: (x: any) => <Sparkline values={x.spark ?? []} width={96} height={26} /> },
    { key: 'cap', label: <Term id="market-cap">Mkt cap</Term>, render: (x: any) => compactMoney(x.marketCap), num: true, sort: (x: any) => x.marketCap },
    { key: 'pe', label: <Term id="pe">P/E</Term>, render: (x: any) => n(x.pe, 1), num: true, sort: (x: any) => x.pe },
    { key: 'yld', label: <Term id="dividend-yield">Yield</Term>, render: (x: any) => pct(x.dividendYield, 2, false), num: true, sort: (x: any) => x.dividendYield },
    { key: 'vol', label: <Term id="volatility">Vol 1Y</Term>, render: (x: any) => pct(x.volatility1y, 0, false), num: true, sort: (x: any) => x.volatility1y },
    { key: 'beta', label: <Term id="beta">Beta</Term>, render: (x: any) => n(x.beta1y, 2), num: true, sort: (x: any) => x.beta1y },
    tradeCol,
  ];
  const easyColumns = [
    nameCol,
    { key: 'kind', label: 'Type', render: (x: any) => <span className="muted small">{KINDS.find((k) => k[0] === x.kind)?.[1].replace(/s$/, '') ?? x.kind}{x.sector ? `, ${x.sector}` : ''}</span>, sort: (x: any) => x.kind },
    { key: 'price', label: 'Price', render: (x: any) => price(x.price), num: true, sort: (x: any) => x.price },
    { key: 'wk', label: 'Last week', render: (x: any) => <Change value={x.change1w} text={chgText(x.change1w)} />, num: true, sort: (x: any) => x.change1w },
    { key: 'y', label: 'Past year', render: (x: any) => <span className={x.return1y > 0 ? 'pos' : x.return1y < 0 ? 'neg' : ''}>{chgText(x.return1y, 1)}</span>, num: true, sort: (x: any) => x.return1y },
    tradeCol,
  ];
  const filtersRow = (
    <div className="row">
      <select value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Sector"><option value="">All sectors</option>{sectors.map((s) => <option key={s}>{s}</option>)}</select>
      <select value={assetClass} onChange={(e) => setAssetClass(e.target.value)} aria-label="Asset class"><option value="">All asset classes</option>{classes.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select>
      <input style={{ width: 130 }} placeholder="Min cap $B" aria-label="Minimum market cap in billions" value={filters.minCap} onChange={(e) => setFilters({ ...filters, minCap: e.target.value })} />
      <input style={{ width: 110 }} placeholder="Max P/E" aria-label="Maximum P/E" value={filters.maxPe} onChange={(e) => setFilters({ ...filters, maxPe: e.target.value })} />
      <input style={{ width: 120 }} placeholder="Min yield %" aria-label="Minimum dividend yield" value={filters.minYield} onChange={(e) => setFilters({ ...filters, minYield: e.target.value })} />
      <input style={{ width: 120 }} placeholder="Max vol %" aria-label="Maximum volatility" value={filters.maxVol} onChange={(e) => setFilters({ ...filters, maxVol: e.target.value })} />
      <input style={{ width: 140 }} placeholder="Min 1Y return %" aria-label="Minimum one-year return" value={filters.minRet} onChange={(e) => setFilters({ ...filters, minRet: e.target.value })} />
    </div>
  );
  return (
    <>
      <CardHead icon={icon(I.list)} title={<>{easy ? 'Things you can trade' : 'Screener'} <span className="small muted" style={{ fontWeight: 400 }}>{rows.length} of {all.length}</span></>}>
        {!easy && <Seg value={tab} onChange={setTab} options={[['screener', 'Table'], ['heatmap', 'Heatmap'], ['watchlists', 'Watchlists']]} label="View" />}
      </CardHead>
      {(easy || tab === 'screener') && (
        <div className="col tight">
          <div className="row">
            <input placeholder="Search by name or symbol" aria-label="Search instruments" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260, maxWidth: '100%' }} />
            <Seg value={kind} onChange={setKind} options={easy ? KINDS.slice(0, 3) : KINDS} label="Type" />
          </div>
          {easy ? <More label="Show filters (sector, size, valuation, risk)">{filtersRow}</More> : filtersRow}
          <div className="table-wrap">
            <DataTable rows={rows} columns={easy ? easyColumns : columns} onRow={(x) => onSelect(x.id)} rowClass={(x) => (x.id === selId ? 'selected' : '')} initialSort={easy ? { key: 'sym', dir: 1 } : { key: 'cap', dir: -1 }} maxRows={300} empty="No instrument matches these filters. Clear a filter to see more." />
          </div>
        </div>
      )}
      {!easy && tab === 'heatmap' && (
        <div className="col">
          {sectors.map((s) => (
            <div key={s}>
              <h4>{s} <span className="small muted">(last week)</span></h4>
              <Heatmap items={all.filter((x) => x.kind === 'stock' && x.sector === s && x.status === 'active').map((x) => ({ id: x.id, label: x.symbol, value: x.change1w, group: x.name }))} onClick={onSelect} />
            </div>
          ))}
          <div>
            <h4>Funds and ETFs <span className="small muted">(1 month)</span></h4>
            <Heatmap items={all.filter((x) => x.kind !== 'stock' && x.kind !== 'index').map((x) => ({ id: x.id, label: x.symbol, value: x.return1m, group: x.name }))} onClick={onSelect} />
          </div>
        </div>
      )}
      {!easy && tab === 'watchlists' && (
        <div className="col tight">
          <div className="row">
            <select value={wl} onChange={(e) => setWl(e.target.value)} aria-label="Watchlist">{Object.keys(watch).map((k) => <option key={k}>{k}</option>)}</select>
            <button className="small" onClick={() => { const name = prompt('Watchlist name'); if (name) { onWatch({ ...watch, [name]: [] }); setWl(name); } }}>New list</button>
          </div>
          <DataTable rows={all.filter((x) => (watch[wl] ?? []).includes(x.id))} columns={columns} onRow={(x) => onSelect(x.id)} rowClass={(x) => (x.id === selId ? 'selected' : '')} empty="Add instruments with the star in the table." />
        </div>
      )}
    </>
  );
}
