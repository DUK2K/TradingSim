import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, enc, gameCmd } from '../api';
import { useApp, type TicketDraft } from '../context';
import { cls, fmtDate, kindLabel, money, pct, price, qty as fmtQty, signedMoney } from '../format';
import { Term } from './Term';
import { Badge, CardHead, CloseIcon, Modal } from './ui';

type Action = TicketDraft['action'];
type OType = TicketDraft['type'];

/** Share shortcuts; contracts (options, futures) use small contract steps instead. */
const SHARE_STEPS = [-1000, -100, 100, 1000];
const CONTRACT_STEPS = [-10, -1, 1, 10];

const fmtStep = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toLocaleString('en-US')}`;

type Estimate =
  | { state: 'idle' }
  | { state: 'invalid'; message: string }
  | { state: 'loading'; key: string; previous?: any }
  | { state: 'ok'; key: string; preview: any }
  | { state: 'error'; key: string; message: string };

/** Quick sizes: a share of the largest quantity the engine would accept now (or of the position, when closing). */
const QUICK: Array<[string, number]> = [['10%', 0.1], ['25%', 0.25], ['50%', 0.5], ['Max', 1]];

/**
 * Order panel. On Markets it is docked in the page (`docked`); elsewhere it is
 * a non-modal side sheet (a bottom sheet on phones), so the market and the
 * Easy/Full switch stay usable. The estimate is the simulation's own order
 * preview, recalculated as the order is edited; nothing is placed until the
 * order has been reviewed in "Check your order" and confirmed there.
 */
export function OrderTicket({ docked = false }: { docked?: boolean }) {
  const { game, ticket: d, updateTicket: set, closeTicket, refresh, refreshKey, easy } = useApp();
  const [confirming, setConfirming] = useState(false);
  const [max, setMax] = useState<{ key: string; quantity: number } | undefined>();
  const [instruments, setInstruments] = useState<any[]>([]);
  const [st, setSt] = useState<any>();
  const [search, setSearch] = useState('');
  const [est, setEst] = useState<Estimate>({ state: 'idle' });
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string>();
  const [done, setDone] = useState<any>();
  const qtyRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!game) return;
    api.get(`/api/games/${game.id}/instruments`).then(setInstruments).catch(() => undefined);
    api.get(`/api/games/${game.id}/state`).then(setSt).catch(() => undefined);
  }, [game?.id, refreshKey]);
  useEffect(() => {
    // Focus once when the sheet opens. The docked panel is part of the page: taking focus
    // there would scroll the page away from what the player was looking at.
    if (!docked) (d?.instrumentId ? qtyRef : searchRef).current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const instrumentId = d?.instrumentId ?? '';
  const isOption = instrumentId.startsWith('OPT|');
  const isContract = isOption || instrumentId.startsWith('FUT|');
  const inst = instruments.find((i) => i.id === instrumentId);
  const pos = st?.positions?.find((p: any) => p.id === instrumentId);
  const held = pos ? Math.abs(Number(pos.quantity)) : 0;
  const config = game?.config ?? {};
  const isFund = inst?.kind === 'mutual_fund' || inst?.kind === 'money_market';
  const unit = isContract ? 'contracts' : 'shares';
  const unit1 = isContract ? 'contract' : 'share';
  const wholeOnly = !config.allowFractional || isContract;
  const canDollar = (config.allowFractional || isFund) && d?.action === 'buy' && d?.type === 'market' && !isContract;
  const dollars = canDollar && d?.sizeMode === 'dollars';

  // Actions that make sense for this position; existing short positions stay manageable in Easy view.
  const actions: Action[] = useMemo(() => {
    if (pos) return pos.side === 'long' ? ['buy', 'sell'] : ['cover', 'short'];
    const canShort = (config.accountType === 'margin' && config.allowShort && !isContract) || (isOption && config.optionsLevel > 0) || (instrumentId.startsWith('FUT|') && config.allowFutures);
    return canShort ? ['buy', 'short'] : ['buy'];
  }, [pos?.side, config, isContract, isOption, instrumentId, easy]);
  useEffect(() => {
    // Only once holdings are known, so a prefilled Sell is not mistaken for an impossible action.
    if (d && st && !actions.includes(d.action)) set({ action: actions[0] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions.join(), d?.action, !!st]);

  const matches = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return [];
    return instruments.filter((i) => i.tradable && (i.symbol.toLowerCase().includes(s) || i.name.toLowerCase().includes(s))).slice(0, 8);
  }, [search, instruments]);

  /** Checks that need no server: catches empty, non-numeric, zero, fractional and over-selling input. */
  const localCheck = (): string | undefined => {
    if (!d) return 'No order';
    if (!instrumentId) return 'Choose what to buy or sell.';
    if (dollars) {
      const t = d.notional.trim().replace(/,/g, '');
      if (!t) return 'Enter a dollar amount.';
      if (!/^\d+(\.\d+)?$/.test(t)) return 'Enter an amount in dollars, like 500.';
      if (Number(t) <= 0) return 'Enter an amount greater than $0.';
      return undefined;
    }
    const t = d.quantity.trim().replace(/,/g, '');
    if (!t) return `Enter the number of ${unit}.`;
    if (!/^\d+(\.\d+)?$/.test(t)) return `Enter a number of ${unit}, like 100.`;
    const q = Number(t);
    if (q <= 0) return `Enter more than 0 ${unit}.`;
    if (wholeOnly && !Number.isInteger(q)) return isContract ? 'Contracts must be whole numbers.' : 'This game uses whole shares only (fractional shares are switched off).';
    if ((t.split('.')[1] ?? '').length > 6) return 'Use at most 6 decimal places.';
    if ((d.action === 'sell' || d.action === 'cover') && q > held) {
      return held === 0
        ? `You have no ${d.action === 'sell' ? 'holding' : 'short position'} to ${d.action === 'sell' ? 'sell' : 'cover'}.`
        : `You ${d.action === 'sell' ? 'hold' : 'are short'} ${fmtQty(held)} ${held === 1 ? unit1 : unit}, so you can ${d.action === 'sell' ? 'sell' : 'cover'} at most ${fmtQty(held)}. Selling more would open a short position, which this panel never does.`;
    }
    return undefined;
  };

  const spec = () => ({
    instrumentId,
    action: d!.action,
    type: d!.type,
    quantity: dollars ? undefined : d!.quantity.trim().replace(/,/g, '') || undefined,
    notional: dollars ? d!.notional.trim().replace(/,/g, '') || undefined : undefined,
    limitPrice: d!.type === 'limit' || d!.type === 'stop_limit' ? d!.limitPrice : undefined,
    stopPrice: d!.type === 'stop' || d!.type === 'stop_limit' ? d!.stopPrice : undefined,
    trail: d!.type === 'trailing_stop' ? { kind: d!.trailKind, value: d!.trailValue } : undefined,
    tif: d!.tif,
    gtdDate: d!.tif === 'gtd' ? d!.gtdDate : undefined,
    takeProfit: d!.takeProfit || undefined,
    stopLoss: d!.stopLoss || undefined,
    note: d!.note || undefined,
  });
  const key = d ? JSON.stringify({ ...spec(), note: undefined, held, refreshKey }) : '';
  // Inputs that change the largest acceptable quantity (not the quantity itself).
  const maxKey = d ? JSON.stringify({ ...spec(), quantity: undefined, notional: undefined, note: undefined, takeProfit: undefined, stopLoss: undefined, held, refreshKey }) : '';
  useEffect(() => {
    if (!d || !game || !instrumentId || done) return;
    let live = true;
    const t = setTimeout(() => {
      api
        .post(`/api/games/${game.id}/orders/max`, spec())
        .then((r) => live && setMax({ key: maxKey, quantity: Number(r.quantity) }))
        .catch(() => live && setMax(undefined));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxKey, game?.id, done]);

  // Live estimate: the engine's own preview, re-run (debounced) whenever the order changes.
  const seq = useRef(0);
  useEffect(() => {
    if (!d || !game || done || !st) return;
    const bad = localCheck();
    if (bad) {
      seq.current++;
      setEst({ state: 'invalid', message: bad });
      return;
    }
    const my = ++seq.current;
    setEst((e) => ({ state: 'loading', key, previous: e.state === 'ok' ? e.preview : e.state === 'loading' ? e.previous : undefined }));
    const t = setTimeout(async () => {
      try {
        const p = await api.post(`/api/games/${game.id}/orders/preview`, spec());
        if (my === seq.current) setEst({ state: 'ok', key, preview: p });
      } catch (e) {
        if (my === seq.current) setEst({ state: 'error', key, message: explain(e as Error) });
      }
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, game?.id, done, !!st]);

  const explain = (e: Error) => {
    if (e instanceof ApiError) {
      const det = e.details as { required?: string; available?: string } | undefined;
      if (e.code === 'insufficient_buying_power' && det?.required)
        return `Not enough funds. This order would set aside about ${money(det.required)} (cost plus a small reserve for price changes), but ${money(det.available)} is available. Lower the quantity to continue.`;
      if (e.code === 'data_unavailable') return `There is no price for this instrument at this date yet, so the order can't be estimated.`;
      return e.message.replace(/\bunits\b/g, unit);
    }
    return e.message;
  };

  if (!game || !d) return null;

  const step = (delta: number) => {
    const cur = Number(d.quantity.trim().replace(/,/g, ''));
    const base = Number.isFinite(cur) && cur > 0 ? cur : 0;
    const next = Math.max(0, Math.round((base + delta) * 1e6) / 1e6);
    set({ quantity: String(next) });
  };
  const place = async () => {
    if (busy) return;
    setBusy(true);
    setSubmitError(undefined);
    try {
      const r = await api.post(gameCmd(game, 'orders'), spec());
      setDone(r);
      setConfirming(false);
      refresh();
    } catch (e) {
      setSubmitError(explain(e as Error));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };
  const quick = (f: number) => {
    if (!max || max.key !== maxKey) return;
    const raw = max.quantity * f;
    const q = wholeOnly ? Math.floor(raw) : Math.floor(raw * 1e6) / 1e6;
    set({ quantity: String(Math.max(0, q)) });
  };
  const closing = d.action === 'sell' || d.action === 'cover';
  const verb: Record<Action, string> = isContract
    ? { buy: 'Buy to open', sell: 'Sell to close', short: 'Sell to open (write)', cover: 'Buy to close' }
    : { buy: 'Buy', sell: 'Sell', short: 'Sell short', cover: 'Buy to cover' };
  const orderTypes: Array<[OType, string]> = isFund ? [['market', 'Market (at the day’s NAV)']] : isOption ? [['market', 'Market'], ['limit', 'Limit']] : [['market', 'Market'], ['limit', 'Limit'], ['stop', 'Stop'], ['stop_limit', 'Stop-limit'], ['trailing_stop', 'Trailing stop']];
  const buySide = d.action === 'buy' || d.action === 'cover';
  const fresh = est.state === 'ok' && est.key === key;
  const shown = est.state === 'ok' ? est.preview : est.state === 'loading' ? est.previous : undefined;
  const symbol = inst?.symbol ?? shown?.symbol ?? (isContract ? instrumentId.split('|').slice(1).join(' ') : '');
  const nextSession = st?.nextWeek?.[0] as string | undefined;
  const optionsOpen = d.type !== 'market' || d.tif !== 'gtc' || !!d.takeProfit || !!d.stopLoss || !!d.note;

  const orderOptions = (
    <div className="col tight">
      <div className="grid fields-fit">
        <label className="field">
          <span>
            Order type <span className="faint">(<Term id={d.type === 'market' ? 'market-order' : d.type === 'limit' ? 'limit-order' : d.type === 'stop' ? 'stop-order' : d.type === 'stop_limit' ? 'stop-limit' : 'trailing-stop'}>what is this?</Term>)</span>
          </span>
          <select value={d.type} onChange={(e) => set({ type: e.target.value as OType })}>
            {orderTypes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="field">
          <span><Term id="tif">Time in force</Term></span>
          <select value={d.tif} onChange={(e) => set({ tif: e.target.value as TicketDraft['tif'] })}>
            <option value="day">Next trading day only</option>
            <option value="gtc">Until filled or cancelled</option>
            <option value="gtd">Until a date</option>
          </select>
        </label>
        {(d.type === 'limit' || d.type === 'stop_limit') && <label className="field">Limit price<input inputMode="decimal" value={d.limitPrice} onChange={(e) => set({ limitPrice: e.target.value })} /></label>}
        {(d.type === 'stop' || d.type === 'stop_limit') && <label className="field">Stop price<input inputMode="decimal" value={d.stopPrice} onChange={(e) => set({ stopPrice: e.target.value })} /></label>}
        {d.type === 'trailing_stop' && (
          <>
            <label className="field">Trail by<select value={d.trailKind} onChange={(e) => set({ trailKind: e.target.value as 'amount' | 'percent' })}><option value="percent">Percent</option><option value="amount">Dollars</option></select></label>
            <label className="field">Trail value<input inputMode="decimal" value={d.trailValue} onChange={(e) => set({ trailValue: e.target.value })} /></label>
          </>
        )}
        {d.tif === 'gtd' && <label className="field">Expires on<input type="date" value={d.gtdDate} onChange={(e) => set({ gtdDate: e.target.value })} /></label>}
      </div>
      {(d.action === 'buy' || d.action === 'short') && !isFund && !isOption && (
        <details className="more" open={!!(d.takeProfit || d.stopLoss) || undefined}>
          <summary><Term id="bracket">Add take-profit / stop-loss</Term></summary>
          <div className="grid g2 more-body">
            <label className="field">Take-profit (limit)<input inputMode="decimal" value={d.takeProfit} onChange={(e) => set({ takeProfit: e.target.value })} /></label>
            <label className="field">Stop-loss (stop)<input inputMode="decimal" value={d.stopLoss} onChange={(e) => set({ stopLoss: e.target.value })} /></label>
          </div>
        </details>
      )}
      <label className="field">Note for your journal (optional)<input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Why this order?" /></label>
    </div>
  );

  const Wrapper = docked ? 'section' : 'aside';
  return (
    <Wrapper className={docked ? 'card trade' : 'sheet'} aria-labelledby="ticket-title" onKeyDown={docked ? undefined : (e) => e.key === 'Escape' && !confirming && closeTicket()}>
      {docked ? (
        <CardHead icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>} title={<span id="ticket-title">{done ? 'Order placed' : <>Trade {symbol && <span className="pill">{symbol}</span>}</>}</span>}>
          {st?.account && <span className="small muted">Cash <b className="tnum" style={{ color: 'var(--text)' }}>{money(st.account.cash)}</b></span>}
        </CardHead>
      ) : (
        <header>
          <h2 id="ticket-title">{done ? 'Order placed' : 'Buy or sell'}</h2>
          <button className="ghost icon-btn" onClick={closeTicket} aria-label="Close order panel"><CloseIcon /></button>
        </header>
      )}
      <div className={docked ? 'trade-body' : 'body'}>
        {done ? (
          <div className="col">
            <div className="banner ok" role="status">
              <b>Order {done.order.id} is waiting to execute.</b> {done.order.description}. It is processed on the next trading day ({fmtDate(done.order.activeFrom)}) when you move to the next week; the final price can differ from the estimate.
            </div>
            {done.warnings?.length > 0 && <ul className="small warn">{done.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>}
            <div className="row">
              <button className="primary" onClick={() => (docked ? (setDone(undefined), set({ quantity: '', notional: '' })) : closeTicket())}>Done</button>
              {!docked && <button onClick={() => { setDone(undefined); set({ quantity: '', notional: '' }); }}>Place another order</button>}
              <a href="#/portfolio?tab=orders" className="small">See waiting orders</a>
            </div>
          </div>
        ) : (
          <div className="col">
            {/* 1. What */}
            {isContract ? (
              <div>
                <div className="row tight"><b>{symbol}</b><Badge kind="model">Model-priced</Badge></div>
                {pos && <div className="small muted">You hold {fmtQty(held)} {held === 1 ? unit1 : unit} ({pos.side}).</div>}
              </div>
            ) : (
              <div>
                <label className="field">
                  Instrument
                  <input
                    ref={searchRef}
                    placeholder="Search by symbol or name"
                    value={search || (inst ? `${inst.symbol} · ${inst.name}` : '')}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      set({ instrumentId: '' });
                    }}
                    aria-describedby="inst-info"
                  />
                </label>
                {matches.length > 0 && !instrumentId && (
                  <div className="instrument-pick" role="listbox" aria-label="Matching instruments">
                    {matches.map((m) => (
                      <button key={m.id} type="button" role="option" aria-selected={false} onClick={() => { set({ instrumentId: m.id }); setSearch(''); setTimeout(() => qtyRef.current?.focus()); }}>
                        <span><b>{m.symbol}</b> <span className="muted">{m.name}</span></span>
                        <span className="tnum">{price(m.price)}</span>
                      </button>
                    ))}
                  </div>
                )}
                {inst && (
                  <div id="inst-info" className="small muted" style={{ marginTop: 6 }}>
                    Last close {price(inst.price)} · {kindLabel(inst.kind)}
                    {pos ? ` · you hold ${fmtQty(held)} ${held === 1 ? unit1 : unit}${pos.side === 'short' ? ' short' : ''}` : ''}
                  </div>
                )}
              </div>
            )}

            {/* 2. Direction */}
            {instrumentId && (
              <div className={`seg ${actions.length === 2 ? `side ${buySide ? 'buy' : 'sell'}` : ''}`} role="radiogroup" aria-label="Order direction" style={{ alignSelf: actions.length === 2 ? 'stretch' : 'flex-start' }}>
                {actions.map((a) => (
                  <button key={a} type="button" role="radio" aria-checked={d.action === a} className={d.action === a ? 'on' : ''} onClick={() => set({ action: a })}>
                    {verb[a]}
                  </button>
                ))}
              </div>
            )}

            {/* 3. How many, with the live estimate right below */}
            {instrumentId && (
              <div>
                {canDollar && (
                  <div className="seg" role="radiogroup" aria-label="Size the order by" style={{ marginBottom: 8 }}>
                    <button type="button" role="radio" aria-checked={!dollars} className={!dollars ? 'on' : ''} onClick={() => set({ sizeMode: 'qty' })}>Shares</button>
                    <button type="button" role="radio" aria-checked={dollars} className={dollars ? 'on' : ''} onClick={() => set({ sizeMode: 'dollars' })}>Dollar amount</button>
                  </div>
                )}
                {dollars ? (
                  <label className="field">
                    Amount in dollars
                    <input inputMode="decimal" value={d.notional} onChange={(e) => set({ notional: e.target.value })} aria-invalid={est.state === 'invalid' || est.state === 'error'} aria-describedby="est-msg" />
                  </label>
                ) : (
                  <>
                    <label htmlFor="ticket-qty" className="field" style={{ marginBottom: 5 }}>
                      Number of {unit}
                    </label>
                    <div className="stepper" role="group" aria-label={`Number of ${unit}`}>
                      {(isContract ? CONTRACT_STEPS : SHARE_STEPS).slice(0, 2).map((s) => (
                        <button key={s} type="button" onClick={() => step(s)} aria-label={`Subtract ${Math.abs(s).toLocaleString('en-US')} ${Math.abs(s) === 1 ? unit1 : unit}`} title={`${fmtStep(s)} ${unit}`}>
                          {fmtStep(s)}
                        </button>
                      ))}
                      <input
                        id="ticket-qty"
                        ref={qtyRef}
                        inputMode={wholeOnly ? 'numeric' : 'decimal'}
                        value={d.quantity}
                        onChange={(e) => set({ quantity: e.target.value })}
                        aria-invalid={est.state === 'invalid' || est.state === 'error'}
                        aria-describedby="est-msg"
                        placeholder="0"
                      />
                      {(isContract ? CONTRACT_STEPS : SHARE_STEPS).slice(2).map((s) => (
                        <button key={s} type="button" onClick={() => step(s)} aria-label={`Add ${s.toLocaleString('en-US')} ${s === 1 ? unit1 : unit}`} title={`${fmtStep(s)} ${unit}`}>
                          {fmtStep(s)}
                        </button>
                      ))}
                    </div>
                    <div className="row small muted" style={{ marginTop: 6 }}>
                      <span>Buttons change the {isContract ? 'contract' : 'share'} count only; nothing is ordered until you review and place the order.</span>
                      {(d.action === 'sell' || d.action === 'cover') && held > 0 && (
                        <button type="button" className="link small" onClick={() => set({ quantity: String(held) })}>
                          Use all {fmtQty(held)}
                        </button>
                      )}
                    </div>
                    <div className="chips" role="group" aria-label={closing ? `Size as a share of your ${d.action === 'sell' ? 'holding' : 'short position'}` : 'Size as a share of the most you can buy now'} style={{ marginTop: 8 }}>
                      {QUICK.map(([l, f]) => (
                        <button key={l} type="button" className="chipbtn" disabled={!max || max.key !== maxKey || max.quantity <= 0} onClick={() => quick(f)} title={closing ? `${l} of the ${fmtQty(held)} ${unit} you ${d.action === 'sell' ? 'hold' : 'are short'}` : `${l} of the most the simulation would accept now${max && max.key === maxKey ? ` (${fmtQty(max.quantity)} ${unit})` : ''}, after reserves and costs`}>
                          {l}
                        </button>
                      ))}
                    </div>
                    {isContract && shown && <div className="small muted">One contract covers {fmtQty(shown.multiplier)} units of the underlying; prices are per unit.</div>}
                  </>
                )}
              </div>
            )}

            {instrumentId && (
              <EstimatePanel
                pristine={!d.quantity.trim() && !d.notional.trim()}
                est={est}
                fresh={fresh}
                shown={shown}
                action={d.action}
                verb={verb[d.action]}
                unit={unit}
                unit1={unit1}
                symbol={symbol}
                decisionDate={game.decisionDate}
                nextSession={nextSession}
                buySide={buySide}
                easy={easy}
              />
            )}

            {instrumentId && (easy ? <details className="more" open={optionsOpen || undefined}><summary>More order options (order type, timing, note)</summary><div className="more-body">{orderOptions}</div></details> : orderOptions)}

            {submitError && <div className="banner error" role="alert"><b>The order was not placed.</b> {submitError}</div>}
            {instrumentId && (
              <div className="row ticket-actions">
                <button className="primary grow" onClick={() => setConfirming(true)} disabled={!fresh || busy} aria-describedby="est-msg">
                  {fresh ? `Review order: ${verb[d.action].toLowerCase()} ${fmtQty(Number(est.preview.quantity))} ${symbol}` : 'Review order'}
                </button>
                {!docked && <button className="ghost" onClick={closeTicket}>Cancel</button>}
              </div>
            )}
            {confirming && fresh && (
              <ConfirmOrder
                preview={est.preview}
                draft={d}
                verb={verb[d.action]}
                unit={unit}
                unit1={unit1}
                symbol={symbol}
                buySide={buySide}
                opening={d.action === 'buy' || d.action === 'short'}
                nextSession={nextSession}
                busy={busy}
                onBack={() => setConfirming(false)}
                onPlace={place}
              />
            )}
          </div>
        )}
      </div>
    </Wrapper>
  );
}

const TIF_TEXT: Record<TicketDraft['tif'], string> = {
  day: 'It is valid for that first trading day only; if it does not fill then, it expires.',
  gtc: 'If it does not fill, it stays open week after week until it fills or you cancel it.',
  gtd: 'If it does not fill, it stays open until the date you chose, then expires.',
};

/** "Check your order": what will happen, when, and under which conditions, before anything is placed. */
function ConfirmOrder(p: { preview: any; draft: TicketDraft; verb: string; unit: string; unit1: string; symbol: string; buySide: boolean; opening: boolean; nextSession?: string; busy: boolean; onBack: () => void; onPlace: () => void }) {
  const { preview: v, draft: d } = p;
  const q = Number(v.quantity);
  // Focus starts on the safe choice (a repeated Enter cannot place the order unread) without scrolling
  // the dialog: it opens at the top, on the order itself.
  const editRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    editRef.current?.focus({ preventScroll: true });
    editRef.current?.closest('.modal')?.scrollTo({ top: 0 });
  }, []);
  const typeText: Record<TicketDraft['type'], string> = {
    market: `Market order: it fills at the opening price of that day, plus the modelled spread and slippage. The price is not known in advance.`,
    limit: `Limit ${price(d.limitPrice)}: it fills only if the price trades at ${price(d.limitPrice)} or ${p.buySide ? 'lower' : 'higher'} after allowing for the spread. Touching the limit is not enough, and the simulation assumes the less favourable order of events within a day.`,
    stop: `Stop ${price(d.stopPrice)}: once the price reaches ${price(d.stopPrice)}, it becomes a market order and fills at about that price or worse (gaps fill at the open).`,
    stop_limit: `Stop-limit: once the price reaches ${price(d.stopPrice)}, it becomes a limit order at ${price(d.limitPrice)}, which may still not fill.`,
    trailing_stop: `Trailing stop: the trigger follows the best price by ${d.trailKind === 'percent' ? `${d.trailValue} %` : price(d.trailValue)}; when it is reached, it becomes a market order.`,
  };
  const weight = v.positionWeightAfter !== null && v.positionWeightAfter !== undefined;
  return (
    <Modal title="Check your order" onClose={p.onBack} narrow>
      <p className="muted" style={{ textAlign: 'center' }}>Nothing is bought or sold until you play the next week. You can still change or cancel the order before then.</p>
      <div className="confirm-slip">
        <span className="tagx">{p.verb} {p.symbol}</span>
        <div><small>Quantity</small><b>{fmtQty(q)} {q === 1 ? p.unit1 : p.unit}</b></div>
        <div><small>Order</small><b>{d.type === 'market' ? 'Market' : d.type === 'limit' ? `Limit ${price(d.limitPrice)}` : d.type === 'stop' ? `Stop ${price(d.stopPrice)}` : d.type === 'stop_limit' ? 'Stop-limit' : 'Trailing stop'}</b></div>
        <div><small>{p.buySide ? 'Estimated total cost' : 'Estimated proceeds'}</small><b>{money(v.estimatedTotal)}</b></div>
        <div><small>{p.opening ? 'Buying power after' : 'Buying power now'}</small><b>{money(p.opening ? v.buyingPowerAfter : v.buyingPowerBefore)}</b></div>
        {weight && <div><small>{p.symbol} share of account</small><b>{pct(v.positionWeightBefore, 1, false)} to {pct(v.positionWeightAfter, 1, false)}</b></div>}
        {Number(v.marginRequirement) > 0 && <div><small>Margin requirement</small><b>{money(v.marginRequirement)}</b></div>}
        {v.leverage && <div><small>Leverage after (limit {Number(v.leverage.maxLeverage).toFixed(1)}×)</small><b>{Number(v.leverage.leverageAfter).toFixed(2)}×</b></div>}
        {v.leverage?.marginCallPrice && <div><small>Margin call if the price {v.leverage.side === 'short' ? 'rises' : 'falls'} to</small><b>{price(v.leverage.marginCallPrice)}</b></div>}
        <div className="note">
          <p>First checked on the next trading day{p.nextSession ? ` (${fmtDate(p.nextSession, { weekday: true })})` : ''}, when you play the week. The reference price is the last close, {price(v.referencePrice)}; these figures are estimates, not guaranteed execution values.</p>
          <p>{typeText[d.type]}</p>
          <p>{TIF_TEXT[d.tif]} You can cancel or change it on Portfolio until then.</p>
        </div>
      </div>
      {v.warnings?.length > 0 && <ul className="small warn" style={{ margin: '12px 0 0' }}>{v.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>}
      <div className="grid g2" style={{ marginTop: 16 }}>
        {/* Focus starts on the safe choice, so a repeated Enter cannot place the order unread. */}
        <button ref={editRef} onClick={p.onBack}>Edit order</button>
        <button className={p.buySide ? 'buy' : 'sell'} onClick={p.onPlace} disabled={p.busy}>
          {p.busy ? <span className="spinner" /> : null}
          {p.busy ? 'Placing…' : `Place ${p.verb.toLowerCase()} order`}
        </button>
      </div>
    </Modal>
  );
}

function EstimatePanel(p: { pristine: boolean; est: Estimate; fresh: boolean; shown: any; action: Action; verb: string; unit: string; unit1: string; symbol: string; decisionDate: string; nextSession?: string; buySide: boolean; easy: boolean }) {
  const { est, fresh, shown } = p;
  if (est.state === 'idle') return null;
  if (est.state === 'invalid' && p.pristine) {
    // Nothing typed yet: a prompt, not an error.
    return (
      <div className="estimate" id="est-msg" role="status" aria-live="polite">
        <div className="field-msg" style={{ marginTop: 0, color: 'var(--text-2)' }}>{est.message} The estimate appears here as you type.</div>
      </div>
    );
  }
  if (est.state === 'invalid' || est.state === 'error') {
    return (
      <div className="estimate" id="est-msg" role="status" aria-live="polite">
        <div className="field-msg error" style={{ marginTop: 0 }}>{est.message}</div>
        <div className="small muted" style={{ marginTop: 4 }}>No estimate is shown until the order is valid.</div>
      </div>
    );
  }
  if (!shown) {
    return (
      <div className="estimate" id="est-msg" aria-busy="true">
        <span className="spinner" /> Calculating estimate…
      </div>
    );
  }
  const q = Number(shown.quantity);
  const costs = Number(shown.estimatedCharges);
  const total = Number(shown.estimatedTotal);
  const reserve = Number(shown.buyingPowerUsed);
  const opening = p.action === 'buy' || p.action === 'short';
  const samePrice = Math.abs(Number(shown.estimatedPrice) - Number(shown.referencePrice)) < 0.00005;
  return (
    <div className="estimate" id="est-msg" role="status" aria-live="polite" aria-busy={!fresh}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <b>Estimate</b>
        <span className="small muted">{fresh ? 'not yet executed' : 'updating…'}</span>
      </div>
      <dl className="kv-list">
        <dt>Order</dt>
        <dd>
          {p.verb} {fmtQty(q)} {q === 1 ? p.unit1 : p.unit} of {p.symbol}
        </dd>
        <dt>Reference price</dt>
        <dd>
          {price(shown.referencePrice)}
          <span className="sub small muted">last close, {fmtDate(p.decisionDate, { weekday: true })}</span>
        </dd>
        {!samePrice && (
          <>
            <dt>
              Estimated price incl. <Term id="spread">spread</Term> and <Term id="slippage">slippage</Term>
            </dt>
            <dd>{price(shown.estimatedPrice)}</dd>
          </>
        )}
        <dt>Trade value</dt>
        <dd>{money(shown.estimatedNotional)}</dd>
        <dt>Commission and fees</dt>
        <dd>{costs > 0 ? `${p.buySide ? '+' : '−'}${money(costs)}` : money(0)}</dd>
        {Number(shown.estimatedImplicitCost) > 0 && (
          <>
            <dt className="small">Spread and slippage (already in the price above)</dt>
            <dd className="small muted">{money(shown.estimatedImplicitCost)}</dd>
          </>
        )}
        {Number(shown.marginRequirement) > 0 && (
          <>
            <dt><Term id="margin">Margin requirement</Term></dt>
            <dd>{money(shown.marginRequirement)}</dd>
          </>
        )}
      </dl>
      <div className="total">
        <span>{p.buySide ? 'Estimated total cost' : 'Estimated proceeds after costs'}</span>
        <b>{money(total)}</b>
      </div>
      <dl className="kv-list" style={{ marginTop: 8 }}>
        {opening ? (
          <>
            <dt><Term id="buying-power">Buying power</Term> after this order</dt>
            <dd>{money(shown.buyingPowerAfter)}</dd>
            {Number(shown.buyingPowerFromSales) > 0 && (
              <dd className="small muted" style={{ gridColumn: '1 / -1', textAlign: 'left' }}>
                Includes {money(shown.buyingPowerFromSales)} from your waiting sales. Sales execute before purchases on the same day; if a sale raises less, this order is reduced.
              </dd>
            )}
          </>
        ) : (
          <>
            <dt><Term id="buying-power">Buying power</Term> now</dt>
            <dd>{money(shown.buyingPowerBefore)}</dd>
          </>
        )}
      </dl>
      <p className="small muted" style={{ margin: '8px 0 0' }}>
        {opening && reserve > total + 0.005 ? `${money(reserve)} is set aside until the order executes, including a reserve in case the price moves. ` : ''}
        {!opening ? 'Proceeds are added once the sale executes. ' : ''}
        Executes on the next trading day{p.nextSession ? ` (${fmtDate(p.nextSession)})` : ''}, after you move to the next week; the actual price will differ from this estimate. {shown.executionNote}
      </p>
      {shown.leverage && <LeveragePanel lv={shown.leverage} symbol={p.symbol} />}
      {shown.warnings?.length > 0 && (
        <ul className="small warn" style={{ margin: '6px 0 0' }}>
          {shown.warnings.map((w: string) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </div>
  );
}

export function useTradeLink() {
  const { openTicket } = useApp();
  return (instrumentId: string, action: Action = 'buy') => openTicket({ instrumentId, action });
}

export function linkFor(id: string) {
  return `#/asset/${enc(id)}`;
}

/**
 * Borrowing at a glance, as brokerage order tickets show it: how much the account would control
 * against the player's own money, leverage against the limit, what a price move would do to the
 * account, and where a margin call would start. Every figure comes from the engine's preview.
 */
function LeveragePanel({ lv, symbol }: { lv: any; symbol: string }) {
  const gross = Number(lv.grossExposure);
  const equity = Number(lv.equity);
  const borrowed = Number(lv.borrowed);
  // Bar geometry only: the shares of the bar that are own money and borrowed.
  const ownShare = gross > 0 ? Math.min(1, equity / gross) : 1;
  const levShare = (x: string) => Math.min(1, Number(x) / Math.max(1, Number(lv.maxLeverage)));
  const short = lv.side === 'short';
  const closed = Number(lv.positionValue) === 0;
  return (
    <section className="lev" aria-label="Leverage after this order">
      <div className="row between" style={{ marginBottom: 8 }}>
        <b><Term id="leverage">Leverage</Term> after this order</b>
        <span className="tnum"><span className="muted">{Number(lv.leverageBefore).toFixed(2)}× →</span> <b>{Number(lv.leverageAfter).toFixed(2)}×</b></span>
      </div>
      <div className="lev-meter" role="img" aria-label={`Leverage ${lv.leverageAfter} times of a ${lv.maxLeverage} times limit`}>
        <i className="fill" style={{ width: `${levShare(lv.leverageAfter) * 100}%` }} />
        <i className="before" style={{ left: `${levShare(lv.leverageBefore) * 100}%` }} />
        <span className="one" style={{ left: `${levShare('1') * 100}%` }}>1×</span>
        <span className="max">limit {Number(lv.maxLeverage).toFixed(1)}×</span>
      </div>
      <div className="lev-bar" role="img" aria-label={`Positions ${money(gross)}: own money ${money(Math.min(equity, gross))}, borrowed ${money(borrowed)}`}>
        <i className="own" style={{ width: `${ownShare * 100}%` }} />
        {borrowed > 0 && <i className="borrowed" style={{ width: `${(1 - ownShare) * 100}%` }} />}
      </div>
      <ul className="lev-legend">
        <li><i className="own" />Your money <b className="tnum">{money(lv.equity)}</b></li>
        <li><i className="borrowed" />Borrowed <b className="tnum">{money(lv.borrowed)}</b></li>
        <li>Positions you control <b className="tnum">{money(lv.grossExposure)}</b></li>
      </ul>
      {!closed && <table className="lev-table">
        <caption className="small muted">If {symbol} moves by…</caption>
        <tbody>
          {lv.scenarios.map((x: any) => (
            <tr key={x.move}>
              <th scope="row">{x.move > 0 ? '+' : '−'}{Math.abs(x.move * 100)} %</th>
              <td className={`tnum ${cls(x.accountChange)}`}>{signedMoney(x.accountChange)}</td>
              <td className={`tnum ${cls(x.accountChangePct)}`}>{pct(x.accountChangePct, 1)} of your account</td>
            </tr>
          ))}
        </tbody>
      </table>}
      <p className="small" style={{ margin: '8px 0 0' }}>
        {closed
          ? <>After this order you hold no {symbol}, so its price no longer affects your account.</>
          : lv.marginCallPrice
          ? <>Margin call if {symbol} {short ? 'rises' : 'falls'} to <b className="tnum">{price(lv.marginCallPrice)}</b> ({pct(lv.marginCallMove, 0)} from {price(lv.price)}), other holdings unchanged. Positions can then be sold for you.</>
          : <>No margin call from this position alone: even at a price of zero your equity would cover the requirement.</>}
      </p>
    </section>
  );
}
