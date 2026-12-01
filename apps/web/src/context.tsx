import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import { setMystery } from './format';

export interface Profile {
  id: string;
  name: string;
  settings: {
    /** Legacy key from the earlier light/dark design; ignored (the purple theme is the default). */
    theme?: string;
    /** Opt-in light theme. */
    lightTheme?: boolean;
    hints?: boolean;
    watchlists?: Record<string, string[]>;
  };
}

export interface InstrumentMeta {
  id: string;
  symbol: string;
  kind: string;
  sector: string | null;
  assetClass: string;
}

export interface GameSummary {
  id: string;
  title: string;
  mode: string;
  status: string;
  decisionDate: string;
  weekIndex: number;
  durationWeeks: number | null;
  mystery: boolean;
  datasetId: string;
  imported: boolean;
  config: any;
  dataset: any;
  startDecisionDate: string;
  finishReason: string | null;
  /** Trading sessions of the next playable week (dates are public in advance; prices are not). */
  nextWeek: string[];
}

export interface TicketPrefill {
  instrumentId?: string;
  action?: 'buy' | 'sell' | 'short' | 'cover';
  quantity?: string;
  type?: string;
}

/** Everything typed into the order panel. Kept here so it survives Easy/Full switches and re-renders. */
export interface TicketDraft {
  instrumentId: string;
  action: 'buy' | 'sell' | 'short' | 'cover';
  type: 'market' | 'limit' | 'stop' | 'stop_limit' | 'trailing_stop';
  sizeMode: 'qty' | 'dollars';
  quantity: string;
  notional: string;
  limitPrice: string;
  stopPrice: string;
  trailKind: 'amount' | 'percent';
  trailValue: string;
  tif: 'day' | 'gtc' | 'gtd';
  gtdDate: string;
  takeProfit: string;
  stopLoss: string;
  note: string;
}

export type ViewMode = 'easy' | 'full';
const VIEW_KEY = 'tsim.view';

function draftFrom(p: TicketPrefill): TicketDraft {
  return {
    instrumentId: p.instrumentId ?? '',
    action: p.action ?? 'buy',
    type: (p.type as TicketDraft['type']) ?? 'market',
    sizeMode: 'qty',
    quantity: p.quantity ?? '',
    notional: '',
    limitPrice: '',
    stopPrice: '',
    trailKind: 'percent',
    trailValue: '5',
    tif: 'gtc',
    gtdDate: '',
    takeProfit: '',
    stopLoss: '',
    note: '',
  };
}

interface Ctx {
  profile?: Profile;
  setProfile: (p?: Profile) => void;
  updateSettings: (s: Partial<Profile['settings']>) => void;
  hints: boolean;
  game?: GameSummary;
  gameId?: string;
  /** The current game accepts orders (active and not an imported, read-only log). */
  canTrade: boolean;
  setGameId: (id?: string) => void;
  refreshKey: number;
  refresh: () => void;
  /** Open order panel draft, if the panel is open. */
  ticket?: TicketDraft;
  /** Bumped each time a new order is started, so the panel resets its transient state. */
  ticketSeq: number;
  openTicket: (p?: TicketPrefill) => void;
  /** Markets shows the order panel inside the page; the floating panel stays hidden meanwhile. */
  ticketDocked: boolean;
  setTicketDocked: (docked: boolean) => void;
  /** The instrument selected on Markets (kept per game across pages and Easy/Full switches). */
  selected?: string;
  /** Kind, sector and asset class of each listed instrument, by symbol (for instrument icons). */
  instrumentMeta: Map<string, InstrumentMeta>;
  select: (instrumentId: string) => void;
  updateTicket: (patch: Partial<TicketDraft>) => void;
  closeTicket: () => void;
  /** Easy shows less information; it never changes the game or its rules. */
  view: ViewMode;
  easy: boolean;
  setView: (v: ViewMode) => void;
  termId?: string;
  openTerm: (id?: string) => void;
}

const AppCtx = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [profile, setProfileState] = useState<Profile | undefined>();
  const [gameId, setGameIdState] = useState<string | undefined>(() => localStorage.getItem('tsim.game') ?? undefined);
  const [game, setGame] = useState<GameSummary | undefined>();
  const [refreshKey, setRefreshKey] = useState(0);
  const [ticket, setTicket] = useState<TicketDraft | undefined>();
  const [ticketSeq, setTicketSeq] = useState(0);
  const [view, setViewState] = useState<ViewMode>(() => (localStorage.getItem(VIEW_KEY) === 'full' ? 'full' : 'easy'));
  const setView = useCallback((v: ViewMode) => {
    localStorage.setItem(VIEW_KEY, v);
    setViewState(v);
  }, []);
  const [termId, setTermId] = useState<string | undefined>();
  const [ticketDocked, setTicketDocked] = useState(false);
  const [selected, setSelected] = useState<string | undefined>();
  const [instrumentMeta, setInstrumentMeta] = useState<Map<string, InstrumentMeta>>(() => new Map());
  useEffect(() => {
    setInstrumentMeta(new Map());
    if (!gameId) return;
    api
      .get<InstrumentMeta[]>(`/api/games/${gameId}/instrument-meta`)
      .then((xs) => setInstrumentMeta(new Map(xs.map((x) => [x.symbol, x]))))
      .catch(() => undefined);
  }, [gameId]);
  useEffect(() => setSelected(gameId ? localStorage.getItem(`tsim.sel.${gameId}`) ?? undefined : undefined), [gameId]);
  const select = useCallback(
    (id: string) => {
      setSelected(id);
      if (gameId) localStorage.setItem(`tsim.sel.${gameId}`, id);
      // The order panel follows the selection with a fresh order for the new instrument.
      setTicket((t) => (t && t.instrumentId !== id ? { ...draftFrom({ instrumentId: id }), type: t.type === 'trailing_stop' || t.type === 'stop_limit' ? 'market' : t.type, tif: t.tif } : t));
    },
    [gameId],
  );

  useEffect(() => {
    const onStale = () => setRefreshKey((k) => k + 1);
    window.addEventListener('tradingsim:stale', onStale);
    return () => window.removeEventListener('tradingsim:stale', onStale);
  }, []);
  useEffect(() => {
    const pid = localStorage.getItem('tsim.profile');
    api.get<Profile[]>('/api/profiles').then((ps) => setProfileState(ps.find((p) => p.id === pid) ?? ps[0]));
  }, []);
  useEffect(() => {
    // The purple theme is the default; the light theme is opt-in.
    document.documentElement.classList.toggle('light', !!profile?.settings.lightTheme);
  }, [profile?.settings.lightTheme]);
  useEffect(() => {
    if (!gameId) {
      setGame(undefined);
      return;
    }
    api
      .get<GameSummary>(`/api/games/${gameId}`)
      .then((g) => {
        setMystery(!!g.mystery);
        setGame(g);
      })
      .catch(() => {
        localStorage.removeItem('tsim.game');
        setGameIdState(undefined);
      });
  }, [gameId, refreshKey]);

  const setProfile = useCallback((p?: Profile) => {
    setProfileState(p);
    if (p) localStorage.setItem('tsim.profile', p.id);
  }, []);
  const updateSettings = useCallback(
    (s: Partial<Profile['settings']>) => {
      if (!profile) return;
      const merged = { ...profile.settings, ...s };
      setProfileState({ ...profile, settings: merged });
      api.patch(`/api/profiles/${profile.id}`, s).catch(() => undefined);
    },
    [profile],
  );
  const setGameId = useCallback((id?: string) => {
    if (id) localStorage.setItem('tsim.game', id);
    else localStorage.removeItem('tsim.game');
    setGameIdState(id);
  }, []);
  const value = useMemo<Ctx>(
    () => ({
      profile,
      setProfile,
      updateSettings,
      hints: profile?.settings.hints ?? true,
      game: game && game.id === gameId ? game : undefined,
      gameId,
      canTrade: !!game && game.id === gameId && game.status === 'active' && !game.imported,
      setGameId,
      refreshKey,
      refresh: () => setRefreshKey((k) => k + 1),
      ticket,
      ticketSeq,
      openTicket: (p) => {
        setTicket(draftFrom(p ?? {}));
        setTicketSeq((n) => n + 1);
      },
      updateTicket: (patch) => setTicket((t) => (t ? { ...t, ...patch } : t)),
      closeTicket: () => setTicket(undefined),
      ticketDocked,
      setTicketDocked,
      selected,
      select,
      instrumentMeta,
      view,
      easy: view === 'easy',
      setView,
      termId,
      openTerm: setTermId,
    }),
    [profile, setProfile, updateSettings, game, gameId, setGameId, refreshKey, ticket, ticketSeq, termId, view, setView, ticketDocked, selected, select, instrumentMeta],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
