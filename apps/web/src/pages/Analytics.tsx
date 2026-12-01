import { api } from '../api';
import { BarsH, LineChart } from '../components/charts';
import { Term } from '../components/Term';
import { Card, DataTable, ErrorBox, Figure, Figures, Loading, PageHead, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, money, n, pct } from '../format';

// Benchmarks; the account itself is drawn in --series-1.
const COLORS = ['var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--accent-2)', 'var(--pos)', 'var(--warn)'];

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
  const norm = (s: any[]) => s.map((x) => ({ time: x.date, value: x.ret * 100 }));
  return (
    <div className="col">
      <PageHead title="Performance" sub="Benchmarks start with the same capital and pay the same costs, run by the same engine." />
      {d.metrics.warnings.length > 0 && <div className="banner warn small">{d.metrics.warnings.join(' ')}</div>}
      <MetricsGrid m={d.metrics} />
      <div className="bento enter">
      <Card title="Return vs. benchmarks (%)" icon="chart" className="c12">
        <LineChart percent height={300} series={[{ label: 'You', color: 'var(--series-1)', data: norm(d.equity), width: 3 }, ...d.benchmarks.filter((b: any) => b.available).map((b: any, i: number) => ({ label: b.label, color: COLORS[i % COLORS.length], data: norm(b.series), width: 1 }))]} />
      </Card>
        <Card title={<Term id="drawdown">Drawdown</Term>} icon="movers" className="c6"><LineChart percent height={200} series={[{ label: 'Drawdown', color: 'var(--neg)', data: d.drawdown.map((x: any) => ({ time: x.date, value: x.drawdown * 100 })) }]} /></Card>
        <Card title="Exposure over time ($)" icon="layers" className="c6">
          <LineChart money height={200} series={[
            { label: 'Long', color: 'var(--pos)', data: d.equity.map((x: any) => ({ time: x.date, value: x.long })) },
            { label: 'Short', color: 'var(--neg)', data: d.equity.map((x: any) => ({ time: x.date, value: x.short })) },
            { label: 'Cash', color: 'var(--series-5)', data: d.equity.map((x: any) => ({ time: x.date, value: x.cash })) },
          ]} />
        </Card>
      <Card title="Benchmark comparison" icon="target" className="c12" flush>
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
        <Card title="Attribution by instrument" icon="list" className="c4"><BarsH rows={d.attribution.instrument.slice(0, 12).map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="By sector" icon="pie" className="c4"><BarsH rows={d.attribution.sector.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="By asset class" icon="pie" className="c4"><BarsH rows={d.attribution.assetClass.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="Trades" icon="swap" className="c4">
          <dl className="kv-list">
            <dt>Closed trades</dt><dd>{d.trades.closedTrades}</dd>
            <dt>Win rate</dt><dd>{pct(d.trades.winRate, 0, false)}</dd>
            <dt>Profit factor</dt><dd>{n(d.trades.profitFactor, 2)}</dd>
            <dt>Average win / loss</dt><dd>{money(d.trades.averageWin)} / {money(d.trades.averageLoss)}</dd>
            <dt>Largest win / loss</dt><dd>{money(d.trades.largestWin)} / {money(d.trades.largestLoss)}</dd>
          </dl>
          {d.trades.smallSample && <p className="small warn">Fewer than 10 closed trades: a small sample.</p>}
        </Card>
        <Card title="Costs and turnover" icon="wallet" className="c4">
          <dl className="kv-list">
            <dt>Commissions</dt><dd>{money(d.costs.commissions)}</dd>
            <dt>Regulatory fees</dt><dd>{money(d.costs.fees)}</dd>
            <dt><Term id="spread">Spread &amp; slippage</Term></dt><dd>{money(d.costs.implicit)}</dd>
            <dt>Total</dt><dd>{money(d.costs.total)} ({pct(d.costs.totalPctOfStart, 2, false)})</dd>
            <dt><Term id="turnover">Turnover</Term></dt><dd>{d.costs.turnover === null ? '—' : `${n(d.costs.turnover, 1)}× / yr`}</dd>
            <dt>Executions</dt><dd>{d.costs.tradeCount}</dd>
          </dl>
        </Card>
        <Card title="Risk habits" icon="shield" className="c4">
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
