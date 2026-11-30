import { useEffect, useMemo, useState } from 'react';
import { api, enc } from '../api';
import { useApp } from '../context';
import { money, price } from '../format';
import { Term } from './Term';
import { Badge, Modal } from './ui';

type Action = 'buy' | 'sell' | 'short' | 'cover';
type OType = 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop';

export function OrderTicket() {
  const { game, ticket, closeTicket, refresh } = useApp();
  const [instruments, setInstruments] = useState<any[]>([]);
  const [positions, setPositions] = useState<any[]>([]);
  const [instrumentId, setInstrumentId] = useState(ticket?.instrumentId ?? '');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action>(ticket?.action ?? 'buy');
  const [type, setType] = useState<OType>((ticket?.type as OType) ?? 'market');
  const [sizeMode, setSizeMode] = useState<'qty' | 'dollars'>('qty');
  const [quantity, setQuantity] = useState(ticket?.quantity ?? '');
  const [notional, setNotional] = useState('');
  const [limitPrice, setLimit] = useState('');
  const [stopPrice, setStop] = useState('');
  const [trailKind, setTrailKind] = useState<'amount' | 'percent'>('percent');
  const [trailValue, setTrailValue] = useState('5');
  const [tif, setTif] = useState<'day' | 'gtc' | 'gtd'>('gtc');
  const [gtdDate, setGtdDate] = useState('');
  const [takeProfit, setTP] = useState('');
  const [stopLoss, setSL] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<any>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>();

  useEffect(() => {
    if (!game) return;
    api.get(`/api/games/${game.id}/instruments`).then(setInstruments).catch(() => undefined);
    api.get(`/api/games/${game.id}/state`).then((s) => setPositions(s.positions)).catch(() => undefined);
  }, [game]);
  useEffect(() => setPreview(undefined), [instrumentId, action, type, quantity, notional, limitPrice, stopPrice, trailKind, trailValue, tif, gtdDate, takeProfit, stopLoss]);

  const isDerived = instrumentId.startsWith('OPT|') || instrumentId.startsWith('FUT|');
  const inst = instruments.find((i) => i.id === instrumentId);
  const pos = positions.find((p) => p.id === instrumentId);
  const config = game?.config;
  const isFund = inst?.kind === 'mutual_fund' || inst?.kind === 'money_market';
  const canDollar = (config?.allowFractional || isFund) && action === 'buy' && type === 'market' && !isDerived;
  const matches = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return [];
    return instruments.filter((i) => i.tradable && (i.symbol.toLowerCase().includes(s) || i.name.toLowerCase().includes(s))).slice(0, 8);
  }, [search, instruments]);
  const actions: Action[] = pos ? (pos.side === 'long' ? ['buy', 'sell'] : ['short', 'cover']) : config?.accountType === 'margin' && (config?.allowShort || isDerived) ? ['buy', 'short'] : isDerived && config?.optionsLevel > 0 ? ['buy', 'short'] : ['buy'];
  useEffect(() => {
    if (!actions.includes(action)) setAction(actions[0]);
  }, [instrumentId, pos?.side]);

  if (!game || !ticket) return null;
  const spec = () => ({
    instrumentId,
    action,
    type,
    quantity: sizeMode === 'dollars' && canDollar ? undefined : quantity || undefined,
    notional: sizeMode === 'dollars' && canDollar ? notional || undefined : undefined,
    limitPrice: type === 'limit' || type === 'stop_limit' ? limitPrice : undefined,
    stopPrice: type === 'stop' || type === 'stop_limit' ? stopPrice : undefined,
    trail: type === 'trailing_stop' ? { kind: trailKind, value: trailValue } : undefined,
    tif,
    gtdDate: tif === 'gtd' ? gtdDate : undefined,
    takeProfit: takeProfit || undefined,
    stopLoss: stopLoss || undefined,
    note: note || undefined,
  });
  const doPreview = async () => {
    setError(undefined);
    setBusy(true);
    try {
      setPreview(await api.post(`/api/games/${game.id}/orders/preview`, spec()));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.post(`/api/games/${game.id}/orders`, spec());
      setDone(r);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const verb = { buy: isDerived ? 'Buy to open' : 'Buy', sell: isDerived ? 'Sell to close' : 'Sell', short: isDerived ? 'Sell to open (write)' : 'Sell short', cover: isDerived ? 'Buy to close' : 'Buy to cover' };
  const orderTypes: Array<[OType, string]> = isFund ? [['market', 'Market (NAV)']] : instrumentId.startsWith('OPT|') ? [['market', 'Market'], ['limit', 'Limit']] : [['market', 'Market'], ['limit', 'Limit'], ['stop', 'Stop'], ['stop_limit', 'Stop-limit'], ['trailing_stop', 'Trailing stop']];

  return (
    <Modal title="Order ticket" onClose={closeTicket}>
      {done ? (
        <div className="col">
          <div className="banner">
            <b>Order {done.order.id} placed.</b> {done.order.description}. It becomes active at the next session ({done.order.activeFrom}).
          </div>
          {done.warnings?.length > 0 && <ul className="small muted">{done.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>}
          <div className="row">
            <button className="primary" onClick={closeTicket}>Done</button>
            <button onClick={() => { setDone(undefined); setQuantity(''); setPreview(undefined); }}>Another order</button>
          </div>
        </div>
      ) : (
        <div className="col">
          {!isDerived && (
            <label className="field">
              Instrument
              <input placeholder="Search symbol or name…" value={search || (inst ? `${inst.symbol} — ${inst.name}` : '')} onChange={(e) => { setSearch(e.target.value); setInstrumentId(''); }} autoFocus={!instrumentId} />
            </label>
          )}
          {isDerived && <div className="row"><b>{instrumentId.split('|').slice(1).join(' ')}</b><Badge kind="model">Synthetic (model-priced)</Badge></div>}
          {matches.length > 0 && !instrumentId && (
            <div className="card" style={{ padding: 4 }}>
              {matches.map((m) => (
                <div key={m.id} className="row between clickable" style={{ padding: '4px 8px', cursor: 'pointer' }} onClick={() => { setInstrumentId(m.id); setSearch(''); }}>
                  <span><b>{m.symbol}</b> <span className="muted">{m.name}</span></span>
                  <span className="mono">{price(m.price)}</span>
                </div>
              ))}
            </div>
          )}
          {inst && (
            <div className="row small muted">
              <span>Last close <b className="mono">{price(inst.price)}</b></span>
              <span>{inst.kind.replace('_', ' ')}</span>
              {inst.provenance !== 'historical' && <Badge kind={inst.provenance} />}
              {pos && <span>Position: {pos.quantity} ({pos.side})</span>}
            </div>
          )}
          <div className="row">
            <div className="seg">
              {actions.map((a) => (
                <button key={a} className={action === a ? 'on' : ''} onClick={() => setAction(a)}>
                  {verb[a]}
                </button>
              ))}
            </div>
            <select value={type} onChange={(e) => setType(e.target.value as OType)} aria-label="Order type">
              {orderTypes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <span className="small muted"><Term id={type === 'market' ? 'market-order' : type === 'limit' ? 'limit-order' : type === 'stop' ? 'stop-order' : type === 'stop_limit' ? 'stop-limit' : 'trailing-stop'}>What is this?</Term></span>
          </div>
          <div className="grid g3">
            {canDollar && (
              <label className="field">
                Size by
                <select value={sizeMode} onChange={(e) => setSizeMode(e.target.value as 'qty' | 'dollars')}>
                  <option value="qty">{isDerived ? 'Contracts' : 'Shares'}</option>
                  <option value="dollars">Dollar amount</option>
                </select>
              </label>
            )}
            {sizeMode === 'dollars' && canDollar ? (
              <label className="field">Amount ($)<input inputMode="decimal" value={notional} onChange={(e) => setNotional(e.target.value)} /></label>
            ) : (
              <label className="field">{isDerived ? 'Contracts' : 'Quantity'}<input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
            )}
            {(type === 'limit' || type === 'stop_limit') && <label className="field">Limit price<input inputMode="decimal" value={limitPrice} onChange={(e) => setLimit(e.target.value)} /></label>}
            {(type === 'stop' || type === 'stop_limit') && <label className="field">Stop price<input inputMode="decimal" value={stopPrice} onChange={(e) => setStop(e.target.value)} /></label>}
            {type === 'trailing_stop' && (
              <>
                <label className="field">Trail by<select value={trailKind} onChange={(e) => setTrailKind(e.target.value as 'amount' | 'percent')}><option value="percent">Percent</option><option value="amount">Dollars</option></select></label>
                <label className="field">Trail value<input inputMode="decimal" value={trailValue} onChange={(e) => setTrailValue(e.target.value)} /></label>
              </>
            )}
            <label className="field">
              <span><Term id="tif">Time in force</Term></span>
              <select value={tif} onChange={(e) => setTif(e.target.value as 'day')}>
                <option value="day">Day (next session only)</option>
                <option value="gtc">Good till cancelled</option>
                <option value="gtd">Good till date</option>
              </select>
            </label>
            {tif === 'gtd' && <label className="field">Expires on<input type="date" value={gtdDate} onChange={(e) => setGtdDate(e.target.value)} /></label>}
          </div>
          {(action === 'buy' || action === 'short') && !isFund && !instrumentId.startsWith('OPT|') && (
            <details>
              <summary className="small"><Term id="bracket">Attach take-profit / stop-loss (bracket)</Term></summary>
              <div className="grid g2" style={{ marginTop: 8 }}>
                <label className="field">Take-profit (limit)<input inputMode="decimal" value={takeProfit} onChange={(e) => setTP(e.target.value)} /></label>
                <label className="field">Stop-loss (stop)<input inputMode="decimal" value={stopLoss} onChange={(e) => setSL(e.target.value)} /></label>
              </div>
            </details>
          )}
          <label className="field">Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why this order?" /></label>
          {error && <div className="banner error">{error}</div>}
          {preview && (
            <div className="card" style={{ background: 'var(--panel-2)' }}>
              <h3>Preview <Badge kind={preview.provenance} /></h3>
              <dl className="kv-list">
                <dt>Quantity</dt><dd>{preview.quantity}</dd>
                <dt>Reference (last close)</dt><dd>{price(preview.referencePrice)}</dd>
                <dt>Estimated fill price</dt><dd>{price(preview.estimatedPrice)}</dd>
                <dt>Estimated value</dt><dd>{money(preview.estimatedNotional)}</dd>
                <dt>Commission</dt><dd>{money(preview.estimatedCommission)}</dd>
                <dt>Regulatory fees</dt><dd>{money(preview.estimatedFees)}</dd>
                <dt><Term id="spread">Spread</Term> &amp; <Term id="slippage">slippage</Term> (est.)</dt><dd>{money(preview.estimatedImplicitCost)}</dd>
                <dt>{action === 'buy' || action === 'cover' ? 'Estimated total cost' : 'Estimated proceeds'}</dt><dd><b>{money(preview.estimatedTotal)}</b></dd>
                <dt><Term id="buying-power">Buying power</Term></dt><dd>{money(preview.buyingPowerBefore)} → {money(preview.buyingPowerAfter)}</dd>
                {Number(preview.marginRequirement) > 0 && <><dt><Term id="margin">Margin requirement</Term></dt><dd>{money(preview.marginRequirement)}</dd></>}
              </dl>
              <p className="small muted" style={{ marginTop: 8 }}>{preview.executionNote}</p>
              {preview.warnings.length > 0 && (
                <ul className="small warn" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {preview.warnings.map((w: string) => <li key={w}>{w}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="row">
            <button onClick={doPreview} disabled={!instrumentId || busy}>Preview</button>
            <button className={action === 'buy' || action === 'cover' ? 'buy' : 'sell'} onClick={submit} disabled={!preview || busy}>
              {busy ? <span className="spinner" /> : null} Place {verb[action].toLowerCase()} order
            </button>
            <span className="small muted">Orders execute from the next session; see <a href="#/learn?tab=rules">execution rules</a>.</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function useTradeLink() {
  const { openTicket } = useApp();
  return (instrumentId: string, action: Action = 'buy') => openTicket({ instrumentId, action });
}

export function linkFor(id: string) {
  return `#/asset/${enc(id)}`;
}
