import React, { useEffect, useState } from 'react';
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, storageWarning } from './api';
import { AdvanceButton } from './components/Advance';
import { ModeSwitch } from './components/ModeSwitch';
import { OrderTicket } from './components/OrderTicket';
import { TermDrawer } from './components/Term';
import { CloseIcon, Loading } from './components/ui';
import { AppProvider, useApp, type GameSummary } from './context';
import { cls, fmtDate, fmtRange, money, pct } from './format';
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
  <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden>
    <circle cx="15" cy="15" r="15" fill="var(--accent)" />
    <rect x="8" y="12" width="3" height="9" rx="1.5" fill="var(--accent-ink)" />
    <rect x="13.5" y="8" width="3" height="11" rx="1.5" fill="var(--accent-ink)" />
    <rect x="19" y="10" width="3" height="7" rx="1.5" fill="var(--accent-ink)" />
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
function navModel(hasGame: boolean, game: GameSummary | undefined, easy: boolean) {
  const trade: NavItem[] = hasGame
    ? [
        { to: '/dashboard', label: 'Overview' },
        { to: '/markets', label: 'Markets', easy: 'Buy and sell' },
        { to: '/portfolio', label: 'Portfolio', easy: 'My portfolio' },
        ...(game && derivativesOn(game) ? [{ to: '/derivatives', label: 'Options & futures' }] : []),
      ]
    : [];
  const research: NavItem[] = hasGame ? [{ to: '/news', label: 'News' }, { to: '/macro', label: 'Economy' }] : [];
  const review: NavItem[] = hasGame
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
  const primary: NavItem[] = hasGame
    ? [trade[0], trade[1], trade[2], { to: '/news', label: 'News' }, { to: '/review', label: 'Weekly review', easy: 'This week’s review' }]
    : [{ to: '/', label: 'Games', easy: 'My games' }, { to: '/learn', label: 'Learn' }];
  const more: NavItem[] = hasGame
    ? [{ to: '/', label: 'Games', easy: 'My games' }, ...trade.slice(3), { to: '/macro', label: 'Economy' }, ...review.slice(1), ...general]
    : [{ to: '/compare', label: 'Compare players' }, { to: '/settings', label: 'Settings & saves' }];
  return { groups: [{ label: '', items: primary }], more };
}

/** A pill in the top navigation that opens a list of related pages. */
function NavMenu({ label, items, easy }: { label: string; items: NavItem[]; easy: boolean }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const ref = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      if (ref.current?.contains(document.activeElement)) button.current?.focus();
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const active = items.some((i) => i.to === loc.pathname);
  return (
    <div className={`menu ${open ? 'open' : ''} ${active ? 'active' : ''}`} ref={ref}>
      <button type="button" ref={button} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)}>
        {label}
        <svg className="chev" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </button>
      {open && (
        <div className="menu-list">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')} onClick={() => setOpen(false)}>
              {easy ? i.easy ?? i.label : i.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

/** Desktop and tablet navigation: everyday pages as pills, related pages grouped in menus. */
function TopNav() {
  const { game, gameId, easy } = useApp();
  const { groups, more } = navModel(!!gameId, game, easy);
  const link = (i: NavItem) => (
    <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
      {easy ? i.easy ?? i.label : i.label}
    </NavLink>
  );
  const byLabel = (l: string) => groups.find((g) => g.label === l)?.items ?? [];
  if (easy || !gameId) {
    const items = groups.flatMap((g) => g.items);
    return (
      <nav className="pillnav" aria-label="Main">
        {items.map(link)}
        {more.length > 0 && <NavMenu label="More" items={more} easy={easy} />}
      </nav>
    );
  }
  return (
    <nav className="pillnav" aria-label="Main">
      {byLabel('Trade').map(link)}
      {byLabel('Research').length > 0 && <NavMenu label="Research" items={byLabel('Research')} easy={easy} />}
      {byLabel('Review').length > 0 && <NavMenu label="Review" items={byLabel('Review')} easy={easy} />}
      <NavMenu label="More" items={[...byLabel(''), ...byLabel('General')]} easy={easy} />
    </nav>
  );
}

/** Progress through the game and the next playable week; Play processes it. */
function WeekPill({ game }: { game: GameSummary }) {
  const played = game.weekIndex;
  const total = game.durationWeeks;
  const C = 2 * Math.PI * 15;
  const done = total ? Math.min(1, played / total) : 0;
  const finished = game.status !== 'active';
  const next = game.nextWeek ?? [];
  const context = [game.dataset?.synthetic ? 'fictional market' : null, game.mystery ? 'mystery mode' : null, game.imported ? 'imported, read-only' : null].filter(Boolean).join(', ');
  const title = `${game.title}${context ? ` (${context})` : ''}. ${played} ${played === 1 ? 'week' : 'weeks'} played; prices known to the close of ${fmtDate(game.decisionDate, { weekday: true })}.`;
  return (
    <div className="weekpill" title={title}>
      <svg className="ring" width="38" height="38" viewBox="0 0 38 38" role="img" aria-label={total ? `${played} of ${total} weeks played` : `${played} weeks played`}>
        <circle className="track" cx="19" cy="19" r="15" />
        {total ? <circle className="fill" cx="19" cy="19" r="15" strokeDasharray={C} strokeDashoffset={C * (1 - done)} transform="rotate(-90 19 19)" /> : null}
      </svg>
      <div className="t">
        <b>{finished ? 'Game finished' : `Week ${played + 1}${total ? ` of ${total}` : ''}`}</b>
        <small>
          {finished ? `Ended ${fmtDate(game.decisionDate)}` : next.length ? fmtRange(next[0], next[next.length - 1]) : `After ${fmtDate(game.decisionDate)}`}
        </small>
      </div>
      <AdvanceButton label="Play week" compact />
    </div>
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
  const { game, gameId, easy } = useApp();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const { groups, more } = navModel(!!gameId, game, easy);
  const all = [...groups.flatMap((g) => g.items), ...more];
  const main: NavItem[] = gameId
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
              <button className="ghost icon-btn" onClick={() => setOpen(false)} aria-label="Close"><CloseIcon /></button>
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
  const finished = game && game.status !== 'active';
  return (
    <header className="topbar">
      <a className="brand" href="#/" aria-label="TradingSim home">
        <Logo /> <span className="bt">TradingSim</span>
      </a>
      <TopNav />
      <span className="grow" />
      <ModeSwitch />
      {game && acct && (
        <div className="acctpill" aria-label="Portfolio value">
          <span>Portfolio value</span>
          <b>
            {money(acct.equity)} <span className={cls(acct.totalReturn)}>{pct(acct.totalReturn)}</span>
          </b>
        </div>
      )}
      {canTrade && <button className="hide-narrow" onClick={() => openTicket({})}>Trade</button>}
      {game && <WeekPill game={game} />}
      {finished && loc.pathname !== '/report' && (
        <a className="btn primary hide-narrow" href="#/report">
          See results
        </a>
      )}
    </header>
  );
}

/** Said once per game instead of labelling every item: this game's market is invented. */
function FictionalNotice() {
  const { game } = useApp();
  const key = game ? `tsim.notice.${game.id}` : '';
  const [hidden, setHidden] = useState(() => !key || localStorage.getItem(key) === '1');
  useEffect(() => setHidden(!key || localStorage.getItem(key) === '1'), [key]);
  if (!game?.dataset?.synthetic || hidden) return null;
  return (
    <div className="banner notice" role="note">
      <span>
        <b>This game uses the fictional practice market.</b> Its companies, prices, economic data and news are invented for learning, so nothing here describes a real company or a real period. Options and futures are model-priced.
      </span>
      <button className="small" onClick={() => { localStorage.setItem(key, '1'); setHidden(true); }}>Got it</button>
    </div>
  );
}

function Shell() {
  const { game, gameId, ticket, ticketSeq, ticketDocked } = useApp();
  const need = (el: React.ReactElement) => (game ? el : gameId ? <Loading label="Loading game…" /> : <Navigate to="/" replace />);
  return (
    <div className="app">
      <TopBar />
      <div className="main">
        <main className="content" id="main">
          <div className="page">
            {storageWarning() && <div className="banner warn small" role="alert">{storageWarning()}</div>}
            <FictionalNotice />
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
      {ticket && !ticketDocked && <OrderTicket key={ticketSeq} />}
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
