import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, enc } from '../api';
import { Heatmap } from '../components/charts';
import { Term } from '../components/Term';
import { Badge, Card, DataTable, ErrorBox, Loading, Tabs, useAsync } from '../components/ui';
import { useApp } from '../context';
import { cls, compactMoney, n, pct, price } from '../format';

const KINDS: Array<[string, string]> = [['all', 'All'], ['stock', 'Stocks'], ['etf', 'ETFs'], ['mutual_fund', 'Mutual funds'], ['money_market', 'Money market'], ['index', 'Indexes']];

export default function Markets() {
  const { game, refreshKey, profile, updateSettings, openTicket, canTrade } = useApp();
  const nav = useNavigate();
  const list = useAsync<any[]>(() => api.get(`/api/games/${game!.id}/instruments`), [game!.id, refreshKey]);
  const [tab, setTab] = useState<'screener' | 'heatmap' | 'watchlists'>('screener');
  const [kind, setKind] = useState('all');
  const [sector, setSector] = useState('');
  const [assetClass, setAssetClass] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ minCap: '', maxPe: '', minYield: '', maxVol: '', minRet: '' });
  const watch = profile?.settings.watchlists ?? { Default: [] };
  const [wl, setWl] = useState(Object.keys(watch)[0] ?? 'Default');
  const rows = useMemo(() => {
    let r = list.data ?? [];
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
  }, [list.data, kind, sector, assetClass, q, filters]);
  if (list.loading && !list.data) return <Loading label="Computing point-in-time metrics…" />;
  if (list.error) return <ErrorBox error={list.error} onRetry={list.reload} />;
  const all = list.data ?? [];
  const sectors = [...new Set(all.map((x) => x.sector).filter(Boolean))].sort();
  const classes = [...new Set(all.map((x) => x.assetClass))].sort();
  const toggleWatch = (id: string) => {
    const cur = watch[wl] ?? [];
    updateSettings({ watchlists: { ...watch, [wl]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } });
  };
  const columns = [
    { key: 'w', label: '★', render: (x: any) => <button className="small ghost" title="Add to watchlist" onClick={(e) => { e.stopPropagation(); toggleWatch(x.id); }}>{(watch[wl] ?? []).includes(x.id) ? '★' : '☆'}</button> },
    { key: 'sym', label: 'Symbol', render: (x: any) => <><b>{x.symbol}</b>{x.status !== 'active' && <span className="badge">{x.status.replace('_', ' ')}</span>}</>, sort: (x: any) => x.symbol },
    { key: 'name', label: 'Name', render: (x: any) => <span className="small">{x.name}{x.provenance === 'synthetic' && <> <Badge kind="synthetic" /></>}</span>, sort: (x: any) => x.name },
    { key: 'sector', label: 'Sector / class', render: (x: any) => <span className="small muted">{x.sector ?? x.assetClass.replace('_', ' ')}</span>, sort: (x: any) => x.sector ?? x.assetClass },
    { key: 'price', label: 'Price', render: (x: any) => price(x.price), num: true, sort: (x: any) => x.price },
    { key: 'd', label: '1D', render: (x: any) => <span className={cls(x.change1d)}>{pct(x.change1d, 1)}</span>, num: true, sort: (x: any) => x.change1d },
    { key: 'm', label: '1M', render: (x: any) => <span className={cls(x.return1m)}>{pct(x.return1m, 1)}</span>, num: true, sort: (x: any) => x.return1m },
    { key: 'y', label: '1Y', render: (x: any) => <span className={cls(x.return1y)}>{pct(x.return1y, 1)}</span>, num: true, sort: (x: any) => x.return1y },
    { key: 'cap', label: <Term id="market-cap">Mkt cap</Term>, render: (x: any) => compactMoney(x.marketCap), num: true, sort: (x: any) => x.marketCap },
    { key: 'pe', label: <Term id="pe">P/E</Term>, render: (x: any) => n(x.pe, 1), num: true, sort: (x: any) => x.pe },
    { key: 'yld', label: <Term id="dividend-yield">Yield</Term>, render: (x: any) => pct(x.dividendYield, 2, false), num: true, sort: (x: any) => x.dividendYield },
    { key: 'vol', label: <Term id="volatility">Vol 1Y</Term>, render: (x: any) => pct(x.volatility1y, 0, false), num: true, sort: (x: any) => x.volatility1y },
    { key: 'beta', label: <Term id="beta">Beta</Term>, render: (x: any) => n(x.beta1y, 2), num: true, sort: (x: any) => x.beta1y },
    { key: 't', label: '', render: (x: any) => (canTrade && x.tradable && x.status === 'active' ? <button className="small" onClick={(e) => { e.stopPropagation(); openTicket({ instrumentId: x.id }); }}>Trade</button> : null) },
  ];
  return (
    <div className="col">
      <div className="page-title">
        <h1>Markets</h1>
        <span className="small muted">Only instruments trading on the simulated date are listed. Metrics use data available at that date.</span>
      </div>
      <Tabs value={tab} onChange={setTab} options={[['screener', 'Screener'], ['heatmap', 'Heatmap'], ['watchlists', 'Watchlists']]} />
      {tab === 'screener' && (
        <>
          <Card>
            <div className="row">
              <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={sector} onChange={(e) => setSector(e.target.value)}><option value="">All sectors</option>{sectors.map((s) => <option key={s}>{s}</option>)}</select>
              <select value={assetClass} onChange={(e) => setAssetClass(e.target.value)}><option value="">All asset classes</option>{classes.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select>
              <input style={{ width: 110 }} placeholder="Min cap $B" value={filters.minCap} onChange={(e) => setFilters({ ...filters, minCap: e.target.value })} />
              <input style={{ width: 90 }} placeholder="Max P/E" value={filters.maxPe} onChange={(e) => setFilters({ ...filters, maxPe: e.target.value })} />
              <input style={{ width: 100 }} placeholder="Min yield %" value={filters.minYield} onChange={(e) => setFilters({ ...filters, minYield: e.target.value })} />
              <input style={{ width: 100 }} placeholder="Max vol %" value={filters.maxVol} onChange={(e) => setFilters({ ...filters, maxVol: e.target.value })} />
              <input style={{ width: 110 }} placeholder="Min 1Y ret %" value={filters.minRet} onChange={(e) => setFilters({ ...filters, minRet: e.target.value })} />
              <span className="muted small">{rows.length} of {all.length}</span>
            </div>
          </Card>
          <Card flush>
            <DataTable rows={rows} columns={columns} onRow={(x) => nav(`/asset/${enc(x.id)}`)} initialSort={{ key: 'cap', dir: -1 }} maxRows={300} />
          </Card>
        </>
      )}
      {tab === 'heatmap' && (
        <Card title="Stocks by sector (1-day change)">
          {sectors.map((s) => (
            <div key={s} style={{ marginBottom: 10 }}>
              <h4>{s}</h4>
              <Heatmap items={all.filter((x) => x.kind === 'stock' && x.sector === s && x.status === 'active').map((x) => ({ id: x.id, label: x.symbol, value: x.change1d, group: x.name }))} onClick={(id) => nav(`/asset/${enc(id)}`)} />
            </div>
          ))}
          <h4>Funds and ETFs (1-month change)</h4>
          <Heatmap items={all.filter((x) => x.kind !== 'stock' && x.kind !== 'index').map((x) => ({ id: x.id, label: x.symbol, value: x.return1m, group: x.name }))} onClick={(id) => nav(`/asset/${enc(id)}`)} />
        </Card>
      )}
      {tab === 'watchlists' && (
        <Card title="Watchlists" actions={<>
          <select value={wl} onChange={(e) => setWl(e.target.value)}>{Object.keys(watch).map((k) => <option key={k}>{k}</option>)}</select>
          <button className="small" onClick={() => { const name = prompt('Watchlist name'); if (name) { updateSettings({ watchlists: { ...watch, [name]: [] } }); setWl(name); } }}>New list</button>
        </>}>
          <DataTable rows={all.filter((x) => (watch[wl] ?? []).includes(x.id))} columns={columns} onRow={(x) => nav(`/asset/${enc(x.id)}`)} empty="Add instruments with ☆ in the screener." />
        </Card>
      )}
    </div>
  );
}
