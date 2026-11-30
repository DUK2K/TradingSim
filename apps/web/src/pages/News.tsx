import { useState } from 'react';
import { api, enc } from '../api';
import { Badge, Card, ErrorBox, Loading, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate } from '../format';

export default function News() {
  const { game, refreshKey } = useApp();
  const [days, setDays] = useState(28);
  const [category, setCategory] = useState('');
  const [provenance, setProv] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const feed = useAsync<any>(() => api.get(`/api/games/${game!.id}/news?days=${days}${category ? `&category=${enc(category)}` : ''}${provenance ? `&provenance=${provenance}` : ''}${search ? `&q=${enc(search)}` : ''}`), [game!.id, refreshKey, days, category, provenance, search]);
  return (
    <div className="col">
      <div className="page-title">
        <h1>News and announcements</h1>
        <span className="small muted">Everything here was public by the simulated date. Items are labelled by provenance.</span>
      </div>
      <div className="banner small">
        <b>How to read this feed.</b> <Badge kind="historical_record" /> values as published · <Badge kind="data_derived" /> generated from records without adding facts (filings, releases, rate changes) · <Badge kind="educational_summary" /> written for TradingSim about a major public event · <Badge kind="synthetic" /> fictional training content. Headlines are not trading signals: some matter, many do not, and causes of price moves are often uncertain.
      </div>
      <Card>
        <div className="row">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>This week</option>
            <option value={28}>Last 4 weeks</option>
            <option value={91}>Last 3 months</option>
            <option value={365}>Last year</option>
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {(feed.data?.categories ?? []).map((c: string) => <option key={c} value={c}>{c.replace('-', ' ')}</option>)}
          </select>
          <select value={provenance} onChange={(e) => setProv(e.target.value)}>
            <option value="">All sources</option>
            <option value="data_derived">Data-derived notices</option>
            <option value="educational_summary">Educational summaries</option>
            <option value="historical_record">Historical records</option>
            <option value="synthetic">Synthetic</option>
          </select>
          <input placeholder="Search headlines" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setSearch(q)} />
          <button onClick={() => setSearch(q)}>Search</button>
        </div>
      </Card>
      {feed.loading && !feed.data ? <Loading /> : feed.error ? <ErrorBox error={feed.error} /> : (
        <Card>
          {feed.data.coverage !== 'normal' && <div className="banner warn">Limited news coverage this week: {feed.data.coverage === 'none' ? 'no items' : 'only a few items'} exist in the dataset. Prices can move without a clear headline; no events are invented to fill the gap.</div>}
          {feed.data.items.length === 0 ? <p className="muted">No items match.</p> : feed.data.items.map((e: any) => (
            <article key={e.id} className="news-item">
              <div className="meta">
                <span>{fmtDate(e.availableDate, { weekday: true })}</span>
                <Badge kind={e.provenance} />
                <span className="pill">{e.category.replace('-', ' ')}</span>
                {e.importance === 3 && <span className="badge warn">major</span>}
                {e.sourceName && <span>{e.sourceName}</span>}
                {e.sourceUrl && <a href={e.sourceUrl} target="_blank" rel="noreferrer">primary source ↗</a>}
                {e.instruments.slice(0, 4).map((i: string) => <a key={i} href={`#/asset/${enc(i)}`} className="pill">{i.split(':')[1] ?? i}</a>)}
              </div>
              <h4>{e.title}</h4>
              <p className="small">{e.body}</p>
              {e.perspectives?.length > 0 && (
                <details className="small"><summary className="muted">Perspectives to consider</summary><ul>{e.perspectives.map((p: string) => <li key={p}>{p}</li>)}</ul></details>
              )}
            </article>
          ))}
        </Card>
      )}
    </div>
  );
}
