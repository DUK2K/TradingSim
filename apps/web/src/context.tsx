import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import { setMystery } from './format';

export interface Profile {
  id: string;
  name: string;
  settings: { theme?: 'dark' | 'light'; hints?: boolean; watchlists?: Record<string, string[]> };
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
    document.documentElement.classList.toggle('dark', profile?.settings.theme === 'dark');
  }, [profile?.settings.theme]);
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
      view,
      easy: view === 'easy',
      setView,
      termId,
      openTerm: setTermId,
    }),
    [profile, setProfile, updateSettings, game, gameId, setGameId, refreshKey, ticket, ticketSeq, termId, view, setView],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
