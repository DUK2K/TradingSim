import { api } from '../api';
import { BarsH, LineChart } from '../components/charts';
import { ExportLink } from '../components/ExportLink';
import { Term } from '../components/Term';
import { DataTable, ErrorBox, Loading, More, PageHead, Section, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, fmtDate, money, n, pct, signedMoney } from '../format';
import { MetricsGrid } from './Analytics';

const pp = (x: number) => `${Math.abs(x * 100).toFixed(2)} percentage points`;

/** End-of-game (or interim) report: the outcome first, the statistics after. */
export default function Report() {
  const { game, refreshKey, easy } = useApp();
  const r = useAsync<any>(() => api.get(`/api/games/${game!.id}/report`), [game!.id, refreshKey]);
  if (r.loading && !r.data) return <Loading label="Building report…" />;
  if (r.error) return <ErrorBox error={r.error} />;
  const d = r.data;
  // Every figure here comes from the report the engine builds; this page only words and formats it.
  const change = d.gain as number;
  const ret = d.performance.totalReturn as number;
  const primary = d.primaryBenchmark;
  const cash = d.benchmarks.find((b: any) => /^Cash/.test(b.label) && b.available);
  const diff = primary ? (primary.excessReturn as number) : null;
  const finished = game!.status !== 'active';
  const costs = d.costs.total as number;
  const income = d.income.received as number;
  const charges = d.income.charges as number;
  const tr = d.trades;

  // Factual statements only: what happened, never why.
  const summary: string[] = [
    `Over ${d.weeks} weeks your portfolio ${change >= 0 ? 'gained' : 'lost'} ${money(Math.abs(change))} (${pct(Math.abs(ret), 2, false)}), ending at ${money(d.endingEquity)}.`,
    primary
      ? `Over the same period the ${primary.label} returned ${pct(primary.totalReturn)}, so you finished ${diff! >= 0 ? 'ahead of' : 'behind'} it by ${pp(diff!)}.`
      : 'No benchmark had data for the whole period, so no benchmark comparison is shown.',
    d.performance.maxDrawdown !== null ? `The largest fall from a previous high was ${pct(Math.abs(d.performance.maxDrawdown), 1, false)}.` : '',
    `${d.costs.tradeCount} ${d.costs.tradeCount === 1 ? 'trade was' : 'trades were'} executed, costing ${money(costs)} in commissions, fees and spreads; dividends and interest added ${money(income)}${charges > 0 ? `, and borrowing charges took ${money(charges)}` : ''}.`,
    tr.closedTrades > 0 ? `${tr.closedTrades} ${tr.closedTrades === 1 ? 'position was' : 'positions were'} closed, ${tr.wins} with a gain and ${tr.losses} with a loss.` : 'No positions were closed, so there are no completed trades to evaluate yet.',
  ].filter(Boolean);

  const details = (
    <>
      <Section className="card" title="Return and risk statistics" aside={<Term id="sharpe">How to read these</Term>}>
        {d.performance.warnings.length > 0 && <p className="note">{d.performance.warnings.join(' ')}</p>}
        <MetricsGrid m={d.performance} />
        <h3 style={{ marginTop: 20 }}>All benchmarks</h3>
        <p className="note">Each benchmark starts with the same money, on the same dates, through the same engine and costs. They are proxies built from funds in the dataset.</p>
        <div className="card flush">
          <DataTable rows={d.benchmarks} columns={[
            { key: 'l', label: 'Benchmark', render: (b: any) => <>{b.label}{!b.available && <span className="sub">{b.reason ?? 'Not available for this period'}</span>}</> },
            { key: 'r', label: 'Return', render: (b: any) => pct(b.totalReturn), num: true },
            { key: 'x', label: 'You minus benchmark', render: (b: any) => (b.excessReturn === null ? '—' : <span className={cls(b.excessReturn)}>{pct(b.excessReturn)}</span>), num: true },
            { key: 'v', label: <Term id="volatility">Volatility</Term>, render: (b: any) => pct(b.volatility, 1, false), num: true },
            { key: 'dd', label: <Term id="drawdown">Max drawdown</Term>, render: (b: any) => pct(b.maxDrawdown, 1), num: true },
            { key: 's', label: <Term id="sharpe">Sharpe</Term>, render: (b: any) => n(b.sharpe, 2), num: true },
          ]} />
        </div>
      </Section>

      <Section className="card" title="Where gains and losses came from">
        <div className="grid g2">
          <div className="plain"><h3>By holding</h3><BarsH rows={d.attribution.instrument.slice(0, 10).map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => signedMoney(v, 0)} /></div>
          <div className="plain"><h3>By sector</h3><BarsH rows={d.attribution.sector.map((x: any) => ({ label: x.label, value: x.pnl }))} format={(v) => signedMoney(v, 0)} /></div>
        </div>
      </Section>

      <Section className="card" title="Risk and exposure">
        <div className="grid g3">
          <dl className="kv-list">
            <dt>Average share held in cash</dt><dd>{pct(d.exposure.averageCashWeight, 0, false)}</dd>
            <dt><Term id="leverage">Highest leverage</Term></dt><dd>{n(d.exposure.maxGrossLeverage, 2)}×</dd>
            <dt><Term id="concentration">Average concentration (HHI)</Term></dt><dd>{n(d.exposure.averageHHI, 3)}</dd>
            <dt>Largest holding at the end</dt><dd>{pct(d.exposure.latestMaxWeight, 0, false)}</dd>
          </dl>
          <div className="span2">
            <LineChart money height={200} series={[
              { label: 'Invested (long)', color: 'var(--pos)', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.long })) },
              { label: 'Cash', color: 'var(--text-3)', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.cash })) },
              { label: 'Short', color: 'var(--neg)', data: d.allocationHistory.map((x: any) => ({ time: x.date, value: x.short })) },
            ]} />
          </div>
        </div>
        <h3 style={{ marginTop: 20 }}>Major events during the game</h3>
        {d.majorEvents.length === 0 ? <p className="muted">No major curated events during this period.</p> : (
          <div className="table-wrap">
            <table><thead><tr><th>Date</th><th>Event</th><th className="num">Your week</th><th className="num">Benchmark week</th></tr></thead>
              <tbody>{d.majorEvents.map((e: any, i: number) => <tr key={i}><td className="nowrap">{fmtDate(e.date)}</td><td>{e.title}</td><td className={`num ${cls(e.portfolioWeekChangePct)}`}>{e.portfolioWeekChangePct === null ? '—' : pct(e.portfolioWeekChangePct / 100, 1)}</td><td className={`num ${cls(e.benchmarkWeekChangePct)}`}>{e.benchmarkWeekChangePct === null ? '—' : pct(e.benchmarkWeekChangePct / 100, 1)}</td></tr>)}</tbody></table>
          </div>
        )}
      </Section>

      <Section className="card" title="Your decisions">
        {tr.smallSample && tr.closedTrades > 0 && <p className="note">Fewer than 10 closed trades: these trade statistics are a small sample.</p>}
        <div className="grid g3">
          <div className="plain">
            <h3>Best closed trades</h3>
            {d.bestTrades.length === 0 ? <p className="muted">{tr.closedTrades === 0 ? 'No positions were closed.' : 'No closed trade made a gain.'}</p> : <table><tbody>{d.bestTrades.map((t: any, i: number) => <tr key={i}><td>{t.symbol}</td><td className="muted">{fmtDate(t.date)}</td><td className={`num ${cls(t.pnl)}`}>{signedMoney(t.pnl)}</td></tr>)}</tbody></table>}
          </div>
          <div className="plain">
            <h3>Worst closed trades</h3>
            {d.worstTrades.length === 0 ? <p className="muted">{tr.closedTrades === 0 ? 'No positions were closed.' : 'No closed trade made a loss.'}</p> : <table><tbody>{d.worstTrades.map((t: any, i: number) => <tr key={i}><td>{t.symbol}</td><td className="muted">{fmtDate(t.date)}</td><td className={`num ${cls(t.pnl)}`}>{signedMoney(t.pnl)}</td></tr>)}</tbody></table>}
          </div>
          <dl className="kv-list">
            <dt>Journal entries</dt><dd>{d.journal.entries}</dd>
            <dt>With exit plans / risks noted</dt><dd>{d.journal.withExitPlan} / {d.journal.withRisks}</dd>
            <dt>Opening trades with a written reason</dt><dd>{d.journal.tradesWithRationale} / {d.journal.openingTrades}</dd>
            <dt>Predictions resolved</dt><dd>{d.predictions.resolved} / {d.predictions.total}</dd>
            <dt>Direction right</dt><dd>{pct(d.predictions.directionAccuracy, 0, false)}</dd>
            <dt><Term id="brier">Mean Brier score</Term></dt><dd>{n(d.predictions.meanBrier, 3)}</dd>
          </dl>
        </div>
        <div className="grid g3" style={{ marginTop: 20 }}>
          <div className="plain"><h3>Strengths shown</h3>{d.strengths.length ? <ul>{d.strengths.map((s: string) => <li key={s}>{s}</li>)}</ul> : <p className="muted">None identified by the rules below.</p>}</div>
          <div className="plain"><h3>Things to work on</h3>{d.weaknesses.length ? <ul>{d.weaknesses.map((s: string) => <li key={s}>{s}</li>)}</ul> : <p className="muted">None identified.</p>}</div>
          <div className="plain"><h3>Suggested topics</h3><ul>{d.studyTopics.map((s: string) => <li key={s}>{s}</li>)}</ul><a href="#/learn">Open the glossary</a></div>
        </div>
      </Section>

      <Section className="card" title={`Educational score: ${d.score.total} / 100`}>
        <p className="note">{d.score.disclaimer}</p>
        <div className="table-wrap">
          <table><thead><tr><th>Component</th><th className="num">Score</th><th className="num">Weight</th><th>How it is computed</th></tr></thead>
            <tbody>{d.score.components.map((c: any) => <tr key={c.name}><td>{c.name}</td><td className="num">{c.score}</td><td className="num">{pct(c.weight, 0, false)}</td><td className="muted">{c.explanation}</td></tr>)}</tbody></table>
        </div>
      </Section>
    </>
  );

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <PageHead
        title={finished ? 'Results' : 'Results so far'}
        sub={<>{d.title} · {fmtDate(d.from)} – {fmtDate(d.to)} · {d.weeks} weeks{finished && d.finishReason ? ` · ${d.finishReason}` : ''}{!finished ? ' · the game is still running' : ''}</>}
      />

      <div className="card glow">
        <div className="outcome">
          <div>
            <div className="muted">{finished ? 'Ending portfolio value' : 'Portfolio value now'}</div>
            <div className="big">{money(d.endingEquity)}</div>
            <div className={`change ${cls(change)}`}>
              {change >= 0 ? 'Gain' : 'Loss'} of {money(Math.abs(change))} ({pct(ret)})
            </div>
            <div className="note">Started with {money(d.startingCapital)}</div>
          </div>
          <div>
            <div className="muted">Compared with the benchmark</div>
            {primary ? (
              <>
                <dl className="kv-list" style={{ marginTop: 6, fontSize: 15 }}>
                  <dt>You</dt><dd className={cls(ret)}>{pct(ret)}</dd>
                  <dt>{primary.label}</dt><dd className={cls(primary.totalReturn)}>{pct(primary.totalReturn)}</dd>
                  {cash && <><dt>Holding only cash</dt><dd>{pct(cash.totalReturn)}</dd></>}
                </dl>
                <p style={{ marginTop: 8, marginBottom: 0 }}>
                  <b className={cls(diff)}>{diff! >= 0 ? 'Ahead' : 'Behind'} by {pp(diff!)}</b>
                </p>
                <p className="note" style={{ margin: '2px 0 0' }}>Benchmark: same starting money and dates, invested and held, after the same costs.</p>
              </>
            ) : (
              <p className="note" style={{ marginTop: 6 }}>No benchmark has data for this period, so there is nothing to compare against. This is not a 0 % return.</p>
            )}
          </div>
        </div>
      </div>

      <Section className="card" title="Summary">
        <ul className="lead" style={{ paddingLeft: 20 }}>
          {summary.map((s) => <li key={s} style={{ marginBottom: 4 }}>{s}</li>)}
        </ul>
        <p className="note">A single historical path includes a large element of luck; this report describes what happened, not how skilful the decisions were.</p>
      </Section>

      {easy ? (
        <Section className="card">
          <More label="Show detailed statistics, risk and trade analysis">{details}</More>
        </Section>
      ) : (
        details
      )}

      <Section className="card no-print" title="Export">
        <div className="row small">
          <ExportLink url={`/api/games/${game!.id}/export?format=json`}>Session log (JSON)</ExportLink>
          <span aria-hidden className="faint">·</span>
          <ExportLink url={`/api/games/${game!.id}/export?format=csv&table=statistics`}>Statistics (CSV)</ExportLink>
          <span aria-hidden className="faint">·</span>
          <button className="link small" onClick={() => window.print()}>Print</button>
        </div>
        <p className="note" style={{ marginTop: 6 }}>The session log lets others replay and verify this game on the Compare players page.</p>
      </Section>
    </div>
  );
}
