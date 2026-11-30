import { api } from '../api';
import { BarsH, LineChart } from '../components/charts';
import { Card, DataTable, ErrorBox, Loading, Stat, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, n, pct } from '../format';
import { MetricsGrid } from './Analytics';
import { ExportLink } from '../components/ExportLink';

export default function Report() {
  const { game, refreshKey } = useApp();
  const r = useAsync<any>(() => api.get(`/api/games/${game!.id}/report`), [game!.id, refreshKey]);
  if (r.loading && !r.data) return <Loading label="Building report…" />;
  if (r.error) return <ErrorBox error={r.error} />;
  const d = r.data;
  return (
    <div className="col" style={{ maxWidth: 1200 }}>
      <div className="page-title">
        <h1>{game!.status === 'active' ? 'Interim report' : 'End-of-game report'}: {d.title}</h1>
        <div className="row">
          <ExportLink className="btn" url={`/api/games/${game!.id}/export?format=json`}>Export session log (JSON)</ExportLink>
          <ExportLink className="btn" url={`/api/games/${game!.id}/export?format=csv&table=statistics`}>Statistics (CSV)</ExportLink>
          <button onClick={() => window.print()}>Print</button>
        </div>
      </div>
      <p className="muted">{fmtDate(d.from)} – {fmtDate(d.to)} · {d.weeks} weeks · {d.sessions} sessions{d.finishReason ? ` · ${d.finishReason}` : ''}</p>
      {d.warnings.length > 0 && <div className="banner warn small">{d.warnings.join(' ')}</div>}
      <div className="grid g4">
        <Card><Stat label="Starting capital" value={money(d.startingCapital)} /></Card>
        <Card><Stat label="Ending equity" value={money(d.endingEquity)} sub={<span className={cls(d.endingEquity - d.startingCapital)}>{money(d.endingEquity - d.startingCapital)}</span>} /></Card>
        <Card><Stat label="Dividends + interest" value={money(d.income.dividends + d.income.interest)} sub={`Borrow/margin charges ${money(d.income.borrowFees + d.income.marginInterest + d.income.shortDividends)}`} /></Card>
        <Card><Stat label="Trading costs" value={money(d.costs.total)} sub={`${d.costs.tradeCount} executions`} /></Card>
      </div>
      <h2>1. Returns</h2>
      <MetricsGrid m={d.performance} />
      <Card title="Benchmarks" flush>
        <DataTable rows={d.benchmarks} columns={[
          { key: 'l', label: 'Benchmark', render: (b: any) => <>{b.label}{!b.available && <div className="small muted">{b.reason ?? 'unavailable'}</div>}</> },
          { key: 'r', label: 'Return', render: (b: any) => pct(b.totalReturn), num: true },
          { key: 'x', label: 'You minus benchmark', render: (b: any) => (b.totalReturn === null ? '—' : <span className={cls(d.performance.totalReturn - b.totalReturn)}>{pct(d.performance.totalReturn - b.totalReturn)}</span>), num: true },
          { key: 'v', label: 'Volatility', render: (b: any) => pct(b.volatility, 1, false), num: true },
          { key: 'dd', label: 'Max drawdown', render: (b: any) => pct(b.maxDrawdown, 1), num: true },
          { key: 's', label: 'Sharpe', render: (b: any) => n(b.sharpe, 2), num: true },
        ]} />
      </Card>
      <h2>2. Risk management</h2>
      <div className="grid g3">
        <Card title="Exposure">
          <dl className="kv-list">
            <dt>Average cash weight</dt><dd>{pct(d.exposure.averageCashWeight, 0, false)}</dd>
            <dt>Max gross leverage</dt><dd>{n(d.exposure.maxGrossLeverage, 2)}×</dd>
            <dt>Average concentration (HHI)</dt><dd>{n(d.exposure.averageHHI, 3)}</dd>
            <dt>Largest final weight</dt><dd>{pct(d.exposure.latestMaxWeight, 0, false)}</dd>
          </dl>
        </Card>
        <Card title="Allocation history" className="span2">
          <LineChart height={200} series={[
            { label: 'Long', color: '#22c55e', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.long })) },
            { label: 'Cash', color: '#94a3b8', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.cash })) },
            { label: 'Short', color: '#ef4444', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.short })) },
          ]} />
        </Card>
      </div>
      <Card title="Exposure to major events">
        {d.majorEvents.length === 0 ? <p className="muted">No major curated events during this period.</p> : (
          <table><thead><tr><th>Date</th><th>Event</th><th className="num">Your week</th><th className="num">Benchmark week</th></tr></thead>
            <tbody>{d.majorEvents.map((e: any, i: number) => <tr key={i}><td className="small nowrap">{fmtDate(e.date)}</td><td className="small">{e.title}</td><td className={`num ${cls(e.portfolioWeekChangePct)}`}>{e.portfolioWeekChangePct === null ? '—' : pct(e.portfolioWeekChangePct / 100, 1)}</td><td className={`num ${cls(e.benchmarkWeekChangePct)}`}>{e.benchmarkWeekChangePct === null ? '—' : pct(e.benchmarkWeekChangePct / 100, 1)}</td></tr>)}</tbody></table>
        )}
      </Card>
      <h2>3. Decisions</h2>
      <div className="grid g3">
        <Card title="Best trades">{d.bestTrades.length === 0 && <p className="muted small">{d.trades.closedTrades === 0 ? 'No positions were closed.' : 'No closed trade made a profit.'}</p>}<table><tbody>{d.bestTrades.map((t: any, i: number) => <tr key={i}><td>{t.symbol}</td><td className="small">{fmtDate(t.date)}</td><td className={`num ${cls(t.pnl)}`}>{money(t.pnl)}</td></tr>)}</tbody></table></Card>
        <Card title="Worst trades">{d.worstTrades.length === 0 && <p className="muted small">{d.trades.closedTrades === 0 ? 'No positions were closed.' : 'No closed trade made a loss.'}</p>}<table><tbody>{d.worstTrades.map((t: any, i: number) => <tr key={i}><td>{t.symbol}</td><td className="small">{fmtDate(t.date)}</td><td className={`num ${cls(t.pnl)}`}>{money(t.pnl)}</td></tr>)}</tbody></table></Card>
        <Card title="Journal and predictions">
          <dl className="kv-list">
            <dt>Journal entries</dt><dd>{d.journal.entries}</dd>
            <dt>With exit plans / risks</dt><dd>{d.journal.withExitPlan} / {d.journal.withRisks}</dd>
            <dt>Opening trades with a rationale</dt><dd>{d.journal.tradesWithRationale} / {d.journal.openingTrades}</dd>
            <dt>Predictions resolved</dt><dd>{d.predictions.resolved} / {d.predictions.total}</dd>
            <dt>Direction accuracy</dt><dd>{pct(d.predictions.directionAccuracy, 0, false)}</dd>
            <dt>Mean Brier score</dt><dd>{n(d.predictions.meanBrier, 3)}</dd>
          </dl>
        </Card>
      </div>
      <div className="grid g2">
        <Card title="Sources of gains and losses"><BarsH rows={d.attribution.instrument.slice(0, 10).map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
        <Card title="By sector"><BarsH rows={d.attribution.sector.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => money(v, 0)} /></Card>
      </div>
      <div className="grid g3">
        <Card title="Strengths shown">{d.strengths.length ? <ul>{d.strengths.map((s: string) => <li key={s}>{s}</li>)}</ul> : <p className="muted">No clear strengths identified by the rules below.</p>}</Card>
        <Card title="Weaknesses shown">{d.weaknesses.length ? <ul>{d.weaknesses.map((s: string) => <li key={s}>{s}</li>)}</ul> : <p className="muted">No clear weaknesses identified.</p>}</Card>
        <Card title="Suggested study topics"><ul>{d.studyTopics.map((s: string) => <li key={s}>{s}</li>)}</ul><a href="#/learn" className="small">Open the glossary →</a></Card>
      </div>
      <Card title={`Educational score: ${d.score.total} / 100`}>
        <table><thead><tr><th>Component</th><th className="num">Score</th><th className="num">Weight</th><th>How it is computed</th></tr></thead>
          <tbody>{d.score.components.map((c: any) => <tr key={c.name}><td>{c.name}</td><td className="num">{c.score}</td><td className="num">{pct(c.weight, 0, false)}</td><td className="small muted">{c.explanation}</td></tr>)}</tbody></table>
        <p className="small muted" style={{ marginTop: 8 }}>{d.score.disclaimer}</p>
      </Card>
    </div>
  );
}
