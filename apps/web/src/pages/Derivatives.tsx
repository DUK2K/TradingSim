import { analyzePayoff, type PayoffLeg } from '@tradingsim/engine';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, enc } from '../api';
import { PayoffChart } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, CloseIcon, DataTable, ErrorBox, Loading, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate, money, n, pct, price } from '../format';

interface Leg extends PayoffLeg {
  id: string;
  label: string;
}

export default function Derivatives() {
  const { game, refreshKey, openTicket, canTrade } = useApp();
  const [sp, setSp] = useSearchParams();
  const cfg = game!.config;
  const [tab, setTab] = useState<'options' | 'futures'>(cfg.optionsLevel > 0 ? 'options' : 'futures');
  const insts = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/instruments`), [game!.id, refreshKey]);
  const underlying = sp.get('underlying') ?? (game!.dataset?.synthetic ? 'SYN:MKT' : 'US:SPY');
  const [expiry, setExpiry] = useState<string>();
  const chain = useAsync<any>(() => (tab === 'options' && cfg.optionsLevel > 0 ? api.get(`/api/games/${game!.id}/options/${enc(underlying)}${expiry ? `?expiry=${expiry}` : ''}`) : Promise.resolve(null)), [game!.id, refreshKey, underlying, expiry, tab]);
  const futures = useAsync<any>(() => (tab === 'futures' && cfg.allowFutures ? api.get(`/api/games/${game!.id}/futures`) : Promise.resolve(null)), [game!.id, refreshKey, tab]);
  const [legs, setLegs] = useState<Leg[]>([]);
  const payoff = useMemo(() => (legs.length && chain.data ? analyzePayoff(legs, chain.data.underlying.price) : null), [legs, chain.data]);
  const addLeg = (row: any, right: 'C' | 'P', side: 1 | -1) => {
    const q = right === 'C' ? row.call : row.put;
    setLegs((l) => [...l, { id: q.id, label: `${side > 0 ? 'Long' : 'Short'} ${row.strike} ${right === 'C' ? 'call' : 'put'}`, kind: 'option', right, strike: row.strike, quantity: side, entryPrice: side > 0 ? q.ask : q.bid, multiplier: 100 }]);
  };
  const optionable = (insts.data ?? []).filter((i) => i.optionable && i.status === 'active');
  return (
    <div className="col">
      <div className="page-title"><h1>Options and futures</h1><Badge kind="model">Model-priced</Badge></div>
      {!game?.dataset?.synthetic && <div className="banner synthetic small">Free historical option chains and individual futures contract prices are not available, so these derivatives are <b>model-priced</b>: priced each week from the underlying's price history, the Treasury bill rate and dividends using documented models (Simulation rules §10–11). Real market prices would have differed, especially in volatile periods.</div>}
      <Tabs value={tab} onChange={setTab} options={[...(cfg.optionsLevel > 0 ? ([['options', 'Options chain']] as Array<['options', string]>) : []), ...(cfg.allowFutures ? ([['futures', 'Futures']] as Array<['futures', string]>) : [])]} />
      {tab === 'options' && (
        <>
          <Card>
            <div className="row">
              <label className="field">Underlying<select value={underlying} onChange={(e) => { setSp({ underlying: e.target.value }); setExpiry(undefined); setLegs([]); }}>{optionable.map((i) => <option key={i.id} value={i.id}>{i.symbol} — {i.name}</option>)}</select></label>
              {chain.data && <label className="field">Expiration<select value={expiry ?? chain.data.chains[0].expiry} onChange={(e) => setExpiry(e.target.value)}>{chain.data.expirations.map((x: string) => <option key={x} value={x}>{fmtDate(x)}</option>)}</select></label>}
              {chain.data && <span className="small">Spot <b className="mono">{price(chain.data.underlying.price)}</b> · {chain.data.chains[0].daysToExpiry} days to expiry · options level {cfg.optionsLevel}</span>}
            </div>
          </Card>
          {chain.loading && !chain.data ? <Loading label="Pricing the chain…" /> : chain.error ? <ErrorBox error={chain.error} /> : chain.data && (
            <Card flush title={<>Chain · <Term id="iv">model vol</Term> {pct(chain.data.chains[0].rows.find((r: any) => r.call)?.call.iv, 0, false)}</>}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th colSpan={6} style={{ textAlign: 'center' }}>Calls</th><th></th><th colSpan={6} style={{ textAlign: 'center' }}>Puts</th></tr>
                    <tr><th className="num"><Term id="vega">Vega</Term></th><th className="num"><Term id="theta">Theta/day</Term></th><th className="num"><Term id="delta">Delta</Term></th><th className="num">Bid</th><th className="num">Ask</th><th></th><th className="num"><Term id="strike">Strike</Term></th><th></th><th className="num">Bid</th><th className="num">Ask</th><th className="num">Delta</th><th className="num">Theta/day</th><th className="num">Vega</th></tr>
                  </thead>
                  <tbody>
                    {chain.data.chains[0].rows.map((r: any) => (
                      <tr key={r.strike} style={{ background: r.call?.moneyness === 'ATM' ? 'var(--panel-2)' : undefined }}>
                        <td className="num">{n(r.call?.vega, 3)}</td><td className="num">{n(r.call?.theta, 3)}</td><td className="num">{n(r.call?.delta, 2)}</td><td className="num">{n(r.call?.bid, 2)}</td><td className="num">{n(r.call?.ask, 2)}</td>
                        <td className="nowrap">{canTrade && <><button className="small" onClick={() => openTicket({ instrumentId: r.call.id, action: 'buy' })}>Buy</button> <button className="small" onClick={() => openTicket({ instrumentId: r.call.id, action: 'short' })}>Write</button> </>}<button className="small ghost" title="Add to payoff" onClick={() => addLeg(r, 'C', 1)}>+</button></td>
                        <td className="num"><b>{r.strike}</b><div className="small muted">{r.call?.moneyness === 'ITM' ? 'call ITM' : r.put?.moneyness === 'ITM' ? 'put ITM' : 'ATM'}</div></td>
                        <td className="nowrap">{canTrade && <><button className="small" onClick={() => openTicket({ instrumentId: r.put.id, action: 'buy' })}>Buy</button> <button className="small" onClick={() => openTicket({ instrumentId: r.put.id, action: 'short' })}>Write</button> </>}<button className="small ghost" title="Add to payoff" onClick={() => addLeg(r, 'P', 1)}>+</button></td>
                        <td className="num">{n(r.put?.bid, 2)}</td><td className="num">{n(r.put?.ask, 2)}</td><td className="num">{n(r.put?.delta, 2)}</td><td className="num">{n(r.put?.theta, 3)}</td><td className="num">{n(r.put?.vega, 3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted" style={{ padding: '6px 14px' }}>Prices per share; one contract = 100 shares. {chain.data.notes.join(' ')} Learn: <Term id="covered-call">covered calls</Term>, <Term id="protective-put">protective puts</Term>, <Term id="cash-secured-put">cash-secured puts</Term>, <Term id="spread-options">spreads</Term>, <Term id="assignment">assignment</Term>.</p>
            </Card>
          )}
          <Card title="Strategy payoff at expiration" icon="chart" actions={legs.length > 0 && <button className="small" onClick={() => setLegs([])}>Clear</button>}>
            {legs.length === 0 ? <p className="muted">Add legs with “+” in the chain to see the payoff, maximum profit and loss and break-even prices. Toggle a leg between long and short below.</p> : (
              <div className="grid g3">
                <div>
                  <table><tbody>{legs.map((l, i) => (
                    <tr key={i}><td className="small">{l.label}</td><td className="num small">@ {price(l.entryPrice)}</td>
                      <td><button className="small" onClick={() => setLegs((ls) => ls.map((x, j) => (j === i ? { ...x, quantity: -x.quantity, label: x.label.replace(x.quantity > 0 ? 'Long' : 'Short', x.quantity > 0 ? 'Short' : 'Long') } : x)))}>flip</button> <button className="small ghost icon-btn" aria-label={`Remove leg ${i + 1}`} title="Remove" onClick={() => setLegs((ls) => ls.filter((_, j) => j !== i))}><CloseIcon /></button></td></tr>
                  ))}</tbody></table>
                  {payoff && (
                    <dl className="kv-list small" style={{ marginTop: 8 }}>
                      <dt>Max profit</dt><dd className="pos">{payoff.maxProfit === 'unlimited' ? 'Unlimited' : money(payoff.maxProfit)}</dd>
                      <dt>Max loss</dt><dd className="neg">{payoff.maxLoss === 'unlimited' ? 'Unlimited' : money(payoff.maxLoss)}</dd>
                      <dt>Break-even</dt><dd>{payoff.breakevens.map((b) => price(b)).join(', ') || '—'}</dd>
                    </dl>
                  )}
                </div>
                <div className="span2">{payoff && <PayoffChart points={payoff.points} spot={chain.data.underlying.price} breakevens={payoff.breakevens} />}</div>
              </div>
            )}
          </Card>
        </>
      )}
      {tab === 'futures' && (futures.loading ? <Loading /> : futures.error ? <ErrorBox error={futures.error} /> : futures.data && (
        <Card flush icon="layers" title={<>Equity index <Term id="future">futures</Term></>}>
          <DataTable rows={futures.data.contracts} empty="No index data in this dataset for synthetic futures." columns={[
            { key: 'c', label: 'Contract', render: (f: any) => <><b>{f.code}</b> <span className="small muted">{f.name}</span></> },
            { key: 'e', label: 'Expires', render: (f: any) => fmtDate(f.expiry) },
            { key: 'p', label: 'Price', render: (f: any) => n(f.price, 2), num: true },
            { key: 's', label: 'Index', render: (f: any) => n(f.spot, 2), num: true },
            { key: 'b', label: <Term id="contango">Basis</Term>, render: (f: any) => <>{n(f.basis, 2)} <span className="small muted">{f.structure}</span></>, num: true },
            { key: 'm', label: 'Multiplier', render: (f: any) => `$${f.multiplier}`, num: true },
            { key: 'n', label: 'Notional', render: (f: any) => money(f.notional, 0), num: true },
            { key: 'im', label: 'Initial / maint. margin', render: (f: any) => `${money(f.initialMargin, 0)} / ${money(f.maintenanceMargin, 0)}`, num: true },
            { key: 'x', label: '', render: (f: any) => canTrade && <span className="row"><button className="small buy" onClick={() => openTicket({ instrumentId: f.id, action: 'buy' })}>Long</button><button className="small sell" onClick={() => openTicket({ instrumentId: f.id, action: 'short' })}>Short</button></span> },
          ]} />
          <p className="small muted" style={{ padding: '6px 14px' }}>{futures.data.notes.join(' ')} Gains and losses are settled to cash every session (<Term id="mark-to-market">daily settlement</Term>); contracts are cash-settled at expiry. To keep exposure, <Term id="roll">roll</Term> by closing the front contract and opening the next.</p>
        </Card>
      ))}
    </div>
  );
}
