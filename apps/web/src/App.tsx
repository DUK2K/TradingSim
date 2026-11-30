import React, { useEffect, useState } from 'react';
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, storageWarning } from './api';
import { AdvanceButton } from './components/Advance';
import { ModeSwitch } from './components/ModeSwitch';
import { OrderTicket } from './components/OrderTicket';
import { TermDrawer } from './components/Term';
import { Loading } from './components/ui';
import { AppProvider, useApp, type GameSummary } from './context';
import { cls, fmtDate, money, pct } from './format';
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
  <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden>
    <rect width="32" height="32" rx="7" fill="var(--accent)" />
    <path d="M7 21.5l6-6 4.5 3.5L25 11" stroke="var(--accent-ink)" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

interface NavItem {
  to: string;
  label: string;
  /** Plain-language label used in Easy view. */
  easy?: string;
}

const derivativesOn = (g?: GameSummary) => !!g && (g.config?.optionsLevel > 0 || g.config?.allowFutures);

/** Navigation: Easy shows the everyday destinations and keeps the rest one click away under "More tools". */
function navModel(game: GameSummary | undefined, easy: boolean) {
  const trade: NavItem[] = game
    ? [
        { to: '/dashboard', label: 'Overview' },
        { to: '/markets', label: 'Markets', easy: 'Buy and sell' },
        { to: '/portfolio', label: 'Portfolio', easy: 'My portfolio' },
        ...(derivativesOn(game) ? [{ to: '/derivatives', label: 'Options & futures' }] : []),
      ]
    : [];
  const research: NavItem[] = game ? [{ to: '/news', label: 'News' }, { to: '/macro', label: 'Economy' }] : [];
  const review: NavItem[] = game
    ? [
        { to: '/review', label: 'Weekly review' },
        { to: '/journal', label: 'Journal' },
        { to: '/analytics', label: 'Performance' },
        { to: '/report', label: 'Report' },
      ]
    : [];
  const general: NavItem[] = [
    { to: '/compare', label: 'Compare players' },
    { to: '/learn', label: 'Learn' },
    { to: '/settings', label: 'Settings & saves' },
  ];
  if (!easy) return { groups: [{ label: '', items: [{ to: '/', label: 'Games' }] }, { label: 'Trade', items: trade }, { label: 'Research', items: research }, { label: 'Review', items: review }, { label: 'General', items: general }].filter((g) => g.items.length), more: [] as NavItem[] };
  const primary: NavItem[] = game
    ? [trade[0], trade[1], trade[2], { to: '/news', label: 'News' }, { to: '/review', label: 'Weekly review', easy: 'This week’s review' }, { to: '/', label: 'Games', easy: 'My games' }]
    : [{ to: '/', label: 'Games', easy: 'My games' }, { to: '/learn', label: 'Learn' }];
  const more: NavItem[] = game
    ? [...trade.slice(3), { to: '/macro', label: 'Economy' }, ...review.slice(1), ...general]
    : [{ to: '/compare', label: 'Compare players' }, { to: '/settings', label: 'Settings & saves' }];
  return { groups: [{ label: '', items: primary }], more };
}

function Sidebar() {
  const { game, easy } = useApp();
  const { groups, more } = navModel(game, easy);
  const loc = useLocation();
  const moreActive = more.some((m) => m.to === loc.pathname);
  const link = (i: NavItem) => (
    <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
      {easy ? i.easy ?? i.label : i.label}
    </NavLink>
  );
  return (
    <nav className="sidebar nav" aria-label="Main">
      <a className="brand" href="#/">
        <Logo /> TradingSim
      </a>
      {groups.map((g) => (
        <React.Fragment key={g.label || 'top'}>
          {g.label && <div className="group">{g.label}</div>}
          {g.items.map(link)}
        </React.Fragment>
      ))}
      {more.length > 0 && (
        <details className="more" open={moreActive || undefined} style={{ marginTop: 14 }}>
          <summary style={{ padding: '4px 10px' }}>More tools</summary>
          <div className="more-list">{more.map(link)}</div>
        </details>
      )}
    </nav>
  );
}

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const ICONS: Record<string, string> = {
  '/dashboard': 'M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 4v4h6V4z',
  '/markets': 'M4 17l5-5 4 3 7-8M15 7h5v5',
  '/portfolio': 'M4 7h16v12H4zM9 7V5h6v2',
  '/news': 'M5 5h11v14H7a2 2 0 0 1-2-2zM16 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5',
  '/': 'M4 5h16M4 12h16M4 19h16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

/** Phone navigation: four destinations plus "More", which lists everything else. */
function BottomNav() {
  const { game, easy } = useApp();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const { groups, more } = navModel(game, easy);
  const all = [...groups.flatMap((g) => g.items), ...more];
  const main: NavItem[] = game
    ? [{ to: '/dashboard', label: 'Overview' }, { to: '/markets', label: 'Markets', easy: 'Trade' }, { to: '/portfolio', label: 'Portfolio' }, { to: '/news', label: 'News' }]
    : [{ to: '/', label: 'Games' }, { to: '/learn', label: 'Learn' }, { to: '/compare', label: 'Compare' }, { to: '/settings', label: 'Settings' }];
  const rest = all.filter((i) => !main.some((m) => m.to === i.to));
  return (
    <>
      <nav className="bottom-nav" aria-label="Main">
        {main.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
            {icon(ICONS[i.to] ?? ICONS.more)}
            {easy ? i.easy ?? i.label : i.label}
          </NavLink>
        ))}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {icon(ICONS.more)}
          More
        </button>
      </nav>
      {open && (
        <>
          <div className="overlay" onClick={() => setOpen(false)} />
          <div className="sheet" role="dialog" aria-label="All pages">
            <header>
              <h2>All pages</h2>
              <button className="ghost" onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </header>
            <div className="body nav">
              {rest.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
                  {easy ? i.easy ?? i.label : i.label}
                </NavLink>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function TopBar() {
  const { game, openTicket, canTrade, refreshKey } = useApp();
  const [acct, setAcct] = useState<any>();
  const loc = useLocation();
  useEffect(() => {
    if (game) api.get(`/api/games/${game.id}/account`).then(setAcct).catch(() => undefined);
  }, [game?.id, game?.decisionDate, refreshKey]);
  if (!game)
    return (
      <header className="topbar">
        <span className="grow" />
        <ModeSwitch />
      </header>
    );
  const finished = game.status !== 'active';
  const context = [game.dataset?.synthetic && !/training market/i.test(game.title) ? 'Practice market (fictional)' : game.dataset?.synthetic ? 'fictional data' : null, game.mystery ? 'Mystery mode' : null, game.imported ? 'Imported, read-only' : null].filter(Boolean).join(' · ');
  return (
    <header className="topbar">
      <div className="where">
        <span className="title">
          {game.title}
          {context ? ` · ${context}` : ''}
        </span>
        <span className="when">
          Week {game.weekIndex}
          {game.durationWeeks ? ` of ${game.durationWeeks}` : ''} · {fmtDate(game.decisionDate, { weekday: true })}
        </span>
      </div>
      <span className="grow" />
      {acct && (
        <div className="worth" aria-label="Portfolio value">
          <span>Portfolio value</span>
          <b>
            {money(acct.equity)} <span className={cls(acct.totalReturn)}>{pct(acct.totalReturn)}</span>
          </b>
        </div>
      )}
      <ModeSwitch />
      {canTrade && (
        <>
          <button className="hide-narrow" onClick={() => openTicket({})}>Trade</button>
          <AdvanceButton />
        </>
      )}
      {finished && loc.pathname !== '/report' && (
        <a className="btn" href="#/report">
          Game finished · see results
        </a>
      )}
    </header>
  );
}

function Shell() {
  const { game, gameId, ticket, ticketSeq } = useApp();
  const need = (el: React.ReactElement) => (game ? el : gameId ? <Loading label="Loading game…" /> : <Navigate to="/" replace />);
  return (
    <div className="app">
      <Sidebar />
      <div className="main">
        <TopBar />
        <main className="content" id="main">
          <div className="page">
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
          </div>
        </main>
      </div>
      <BottomNav />
      {ticket && <OrderTicket key={ticketSeq} />}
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
