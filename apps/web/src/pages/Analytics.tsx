import { api } from '../api';
import { BarsH, LineChart } from '../components/charts';
import { Term } from '../components/Term';
import { Card, DataTable, ErrorBox, Figure, Figures, Loading, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, money, n, pct } from '../format';

const COLORS = ['#f59e0b', '#a78bfa', '#22d3ee', '#f472b6', '#94a3b8', '#84cc16', '#fb923c'];

export function MetricsGrid({ m }: { m: any }) {
  return (
    <Figures label="Return and risk statistics">
      <Figure label="Total return" value={<span className={cls(m.totalReturn)}>{pct(m.totalReturn)}</span>} sub={`${m.sessions} trading days`} />
      <Figure label="Annualised return" value={m.annualizedReturn === null ? '—' : <span className={cls(m.annualizedReturn)}>{pct(m.annualizedReturn)}</span>} sub={m.annualizedReturn === null ? 'Not shown: needs about a year' : 'per year'} />
      <Figure label={<Term id="volatility">Volatility</Term>} value={pct(m.volatility, 1, false)} sub={m.volatility === null ? 'Not available for this sample' : 'annualised'} />
      <Figure label={<Term id="drawdown">Largest fall from a peak</Term>} value={<span className={cls(m.maxDrawdown)}>{pct(m.maxDrawdown, 1)}</span>} sub="max drawdown" />
      <Figure label={<Term id="sharpe">Sharpe ratio</Term>} value={n(m.sharpe, 2)} sub={m.sharpe === null ? 'Not available for this sample' : <>Sortino {n(m.sortino, 2)} · <Term id="calmar">Calmar</Term> {n(m.calmar, 2)}</>} />
      <Figure label={<><Term id="beta">Beta</Term> / <Term id="alpha">alpha</Term></>} value={`${n(m.beta, 2)} / ${m.alpha === null ? '—' : pct(m.alpha, 1)}`} sub={m.beta === null ? 'Not available for this sample' : 'vs S&P 500 proxy'} />
    </Figures>
  );
}

export default function Analytics() {
  const { game, refreshKey } = useApp();
  const a = useAsync<any>(() => api.get(`/api/games/${game!.id}/analytics`), [game!.id, refreshKey]);
  if (a.loading && !a.data) return <Loading />;
  if (a.error) return <ErrorBox error={a.error} onRetry={a.reload} />;
  const d = a.data;
  const start = d.equity[0]?.equity ?? 1;
  const norm = (s: any[]) => s.map((x) => ({ time: x.date, value: (x.equity / (s[0]?.equity || 1) - 1) * 100 }));
  return (
    <div className="col">
      <div className="page-title"><h1>Performance</h1><span className="small muted">Benchmarks start with the same capital and pay the same costs, run by the same engine.</span></div>
      {d.metrics.warnings.length > 0 && <div className="banner warn small">{d.metrics.warnings.join(' ')}</div>}
      <MetricsGrid m={d.metrics} />
      <Card title="Return vs. benchmarks (%)">
        <LineChart percent height={300} series={[{ label: 'You', color: 'var(--accent)', data: norm(d.equity), width: 3 }, ...d.benchmarks.filter((b: any) => b.available).map((b: any, i: number) => ({ label: b.label, color: COLORS[i % COLORS.length], data: norm(b.series), width: 1 }))]} />
      </Card>
      <div className="grid g2">
        <Card title={<Term id="drawdown">Drawdown</Term>}><LineChart percent height={200} series={[{ label: 'Drawdown', color: 'var(--neg)', data: d.drawdown.map((x: any) => ({ time: x.date, value: x.drawdown * 100 })) }]} /></Card>
        <Card title="Exposure over time ($)">
          <LineChart height={200} series={[
            { label: 'Long', color: '#22c55e', data: d.equity.map((x: any) => ({ time: x.date, value: x.long })) },
            { label: 'Short', color: '#ef4444', data: d.equity.map((x: any) => ({ time: x.date, value: x.short })) },
            { label: 'Cash', color: '#94a3b8', data: d.equity.map((x: any) => ({ time: x.date, value: x.cash })) },
          ]} />
        </Card>
      </div>
      <Card title="Benchmark comparison" flush>
        <DataTable rows={[{ label: 'Your account', metrics: d.metrics, available: true }, ...d.benchmarks]} columns={[
          { key: 'l', label: 'Strategy', render: (b: any) => <><b>{b.label}</b>{!b.available && <div className="small muted">{b.reason}</div>}</> },
          { key: 'r', label: 'Total return', render: (b: any) => (b.metrics ? <span className={cls(b.metrics.totalReturn)}>{pct(b.metrics.totalReturn)}</span> : '—'), num: true },
          { key: 'rel', label: 'You minus', render: (b: any) => (b.metrics && b.label !== 'Your account' ? <span className={cls(d.metrics.totalReturn - b.metrics.totalReturn)}>{pct(d.metrics.totalReturn - b.metrics.totalReturn)}</span> : ''), num: true },
          { key: 'v', label: 'Volatility', render: (b: any) => pct(b.metrics?.volatility, 1, false), num: true },
          { key: 'dd', label: 'Max drawdown', render: (b: any) => pct(b.metrics?.maxDrawdown, 1), num: true },
          { key: 's', label: 'Sharpe', render: (b: any) => n(b.metrics?.sharpe, 2), num: true },
        ]} />
        <p className="small muted" style={{ padding: '0 14px 10px' }}>Buy-and-hold benchmarks invest at the first open and reinvest dividends; the 60/40 portfolio rebalances quarterly; T-bills accrue the 3-month bill rate. When a proxy has no data for the period it is shown as unavailable rather than approximated.</p>
      </Card>
      <div className="grid g3">
        <Card title="Attribution by instrument"><BarsH rows={d.attribution.instrument.slice(0, 12).map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="By sector"><BarsH rows={d.attribution.sector.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="By asset class"><BarsH rows={d.attribution.assetClass.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
      </div>
      <div className="grid g3">
        <Card title="Trades">
          <dl className="kv-list">
            <dt>Closed trades</dt><dd>{d.trades.closedTrades}</dd>
            <dt>Win rate</dt><dd>{pct(d.trades.winRate, 0, false)}</dd>
            <dt>Profit factor</dt><dd>{n(d.trades.profitFactor, 2)}</dd>
            <dt>Average win / loss</dt><dd>{money(d.trades.averageWin)} / {money(d.trades.averageLoss)}</dd>
            <dt>Largest win / loss</dt><dd>{money(d.trades.largestWin)} / {money(d.trades.largestLoss)}</dd>
          </dl>
          {d.trades.smallSample && <p className="small warn">Fewer than 10 closed trades: a small sample.</p>}
        </Card>
        <Card title="Costs and turnover">
          <dl className="kv-list">
            <dt>Commissions</dt><dd>{money(d.costs.commissions)}</dd>
            <dt>Regulatory fees</dt><dd>{money(d.costs.fees)}</dd>
            <dt><Term id="spread">Spread &amp; slippage</Term></dt><dd>{money(d.costs.implicit)}</dd>
            <dt>Total</dt><dd>{money(d.costs.total)} ({pct(d.costs.total / start, 2, false)})</dd>
            <dt><Term id="turnover">Turnover</Term></dt><dd>{d.costs.turnover === null ? '—' : `${n(d.costs.turnover, 1)}× / yr`}</dd>
            <dt>Executions</dt><dd>{d.costs.tradeCount}</dd>
          </dl>
        </Card>
        <Card title="Risk habits">
          <dl className="kv-list">
            <dt>Average cash</dt><dd>{pct(d.exposure.averageCashWeight, 0, false)}</dd>
            <dt>Average / max gross leverage</dt><dd>{n(d.exposure.averageGrossLeverage, 2)}× / {n(d.exposure.maxGrossLeverage, 2)}×</dd>
            <dt><Term id="concentration">Average HHI</Term></dt><dd>{n(d.exposure.averageHHI, 3)}</dd>
            <dt>Prediction accuracy</dt><dd>{pct(d.predictions.directionAccuracy, 0, false)} ({d.predictions.resolved})</dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}
