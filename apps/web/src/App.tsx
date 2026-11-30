import React, { useEffect, useState } from 'react';
import { HashRouter, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { api, storageWarning } from './api';
import { OrderTicket } from './components/OrderTicket';
import { TermDrawer } from './components/Term';
import { Badge, Loading } from './components/ui';
import { AppProvider, useApp } from './context';
import { fmtDate, money, pct } from './format';
import Analytics from './pages/Analytics';
import AssetPage from './pages/Asset';
import Compare from './pages/Compare';
import Dashboard from './pages/Dashboard';
import Derivatives from './pages/Derivatives';
import Home from './pages/Home';
import Journal from './pages/Journal';
import Learn from './pages/Learn';
import Macro from './pages/Macro';
import Markets from './pages/Markets';
import News from './pages/News';
import Portfolio from './pages/Portfolio';
import Report from './pages/Report';
import Review from './pages/Review';
import Settings from './pages/Settings';

const Logo = () => (
  <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
    <rect width="32" height="32" rx="6" fill="#0f172a" />
    <path d="M5 22l7-7 5 4 10-11" stroke="#22c55e" strokeWidth="3" fill="none" />
  </svg>
);

function Sidebar() {
  const { game } = useApp();
  const link = (to: string, label: string) => (
    <NavLink to={to} className={({ isActive }) => (isActive ? 'active' : '')}>
      {label}
    </NavLink>
  );
  return (
    <nav className="sidebar nav" aria-label="Main">
      <div className="brand">
        <Logo /> TradingSim
      </div>
      {link('/', 'Games')}
      {game && (
        <>
          <div className="label">Trade</div>
          {link('/dashboard', 'Dashboard')}
          {link('/markets', 'Markets')}
          {link('/portfolio', 'Portfolio')}
          {game.config?.optionsLevel > 0 || game.config?.allowFutures ? link('/derivatives', 'Options & futures') : null}
          <div className="label">Research</div>
          {link('/news', 'News')}
          {link('/macro', 'Economy')}
          <div className="label">Learn & review</div>
          {link('/journal', 'Journal')}
          {link('/review', 'Weekly review')}
          {link('/analytics', 'Performance')}
          {link('/report', 'Report')}
        </>
      )}
      <div className="sep" />
      {link('/compare', 'Compare players')}
      {link('/learn', 'Learn')}
      {link('/settings', 'Settings & saves')}
    </nav>
  );
}

function TopBar() {
  const { game, refresh, openTicket } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const nav = useNavigate();
  if (!game) return null;
  const advance = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const r = await api.post(`/api/games/${game.id}/advance`);
      refresh();
      nav(`/review?week=${r.weekIndex}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const finished = game.status !== 'active';
  return (
    <header className="topbar">
      <div className="kv">
        <span>{game.title}</span>
        <span>
          {fmtDate(game.decisionDate, { weekday: true })} <span className="muted small">after close</span>
        </span>
      </div>
      <div className="kv">
        <span>Week</span>
        <span>
          {game.weekIndex}
          {game.durationWeeks ? ` / ${game.durationWeeks}` : ''}
        </span>
      </div>
      <TopAccount />
      {game.dataset?.synthetic && <Badge kind="synthetic">Synthetic training market</Badge>}
      {game.mystery && <Badge kind="educational_summary">Mystery mode</Badge>}
      {game.imported && <Badge kind="historical">Imported (read-only)</Badge>}
      <span className="grow" />
      {err && <span className="neg small">{err}</span>}
      {!finished && !game.imported && (
        <>
          <button onClick={() => openTicket({})}>New order</button>
          <button className="primary" onClick={advance} disabled={busy} title="Process every trading session of the next calendar week">
            {busy ? <span className="spinner" /> : null} Advance one week ▸
          </button>
        </>
      )}
      {finished && (
        <button className="primary" onClick={() => nav('/report')}>
          Game over — view report
        </button>
      )}
    </header>
  );
}

function TopAccount() {
  const { game, refreshKey } = useApp();
  const [acct, setAcct] = useState<any>();
  useEffect(() => {
    if (game) api.get(`/api/games/${game.id}/account`).then(setAcct).catch(() => undefined);
  }, [game?.id, game?.decisionDate, refreshKey]);
  if (!acct) return null;
  return (
    <>
      <div className="kv">
        <span>Equity</span>
        <span>{money(acct.equity)}</span>
      </div>
      <div className="kv">
        <span>Return</span>
        <span className={Number(acct.totalReturn) >= 0 ? 'pos' : 'neg'}>{pct(acct.totalReturn)}</span>
      </div>
      <div className="kv">
        <span>Buying power</span>
        <span>{money(acct.buyingPower)}</span>
      </div>
    </>
  );
}

function Shell() {
  const { game, gameId, ticket } = useApp();
  const need = (el: React.ReactElement) => (game ? el : gameId ? <Loading label="Loading game…" /> : <Navigate to="/" replace />);
  return (
    <div className="app">
      <Sidebar />
      <div className="main">
        <TopBar />
        <main className="content">
          {storageWarning() && <div className="banner warn small" role="alert">{storageWarning()}</div>}
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/dashboard" element={need(<Dashboard />)} />
            <Route path="/markets" element={need(<Markets />)} />
            <Route path="/asset/:id" element={need(<AssetPage />)} />
            <Route path="/portfolio" element={need(<Portfolio />)} />
            <Route path="/derivatives" element={need(<Derivatives />)} />
            <Route path="/news" element={need(<News />)} />
            <Route path="/macro" element={need(<Macro />)} />
            <Route path="/journal" element={need(<Journal />)} />
            <Route path="/review" element={need(<Review />)} />
            <Route path="/analytics" element={need(<Analytics />)} />
            <Route path="/report" element={need(<Report />)} />
            <Route path="/compare" element={<Compare />} />
            <Route path="/learn" element={<Learn />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      {ticket && <OrderTicket key={JSON.stringify(ticket)} />}
      <TermDrawer />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <HashRouter>
        <Shell />
      </HashRouter>
    </AppProvider>
  );
}
