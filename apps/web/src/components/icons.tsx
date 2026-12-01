/** Line icons for card headings (24 × 24, drawn with the current text colour). */
export const ICONS = {
  wallet: 'M3 7h18v12H3zM3 10h18M16 14.5h2',
  pie: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  list: 'M4 7h16M4 12h16M4 17h10',
  shield: 'M12 3l8 4v5c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V7z',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  movers: 'M4 16l5-5 4 4 7-7M14 8h6v6',
  news: 'M5 5h11v14H6a1 1 0 0 1-1-1zM16 9h3v9a1 1 0 0 1-1 1h-2M8 9h5M8 12.5h5M8 16h3',
  chart: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6',
  play: 'M8 5.5v13l10-6.5z',
  book: 'M5 4.5h9a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3zM17 7.5h2V20h-2M8.5 9h5M8.5 12h5',
  pen: 'M4 20l1-4 11-11 3 3-11 11zM14 7l3 3',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 11.2v1.6',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 12h17M12 3c2.5 2.4 3.5 5.4 3.5 9s-1 6.6-3.5 9c-2.5-2.4-3.5-5.4-3.5-9S9.5 5.4 12 3z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8',
  layers: 'M12 4l9 4.5-9 4.5-9-4.5zM3 13l9 4.5 9-4.5',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  download: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2',
  bolt: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
};
export type IconName = keyof typeof ICONS;

export function Icon({ name, fill = false }: { name: IconName; fill?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Simple pictograms for instruments, chosen by sector (companies) or by type and asset class (funds). */
const SECTOR_ICONS: Record<string, string> = {
  Technology: 'M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  'Health Care': 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  Financials: 'M3 9l9-5 9 5M5 10v7M9.7 10v7M14.3 10v7M19 10v7M3 20h18',
  Energy: 'M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5.5.5 2 1.5 3 2.5 3.5C12 8 11.5 5.5 12 3z',
  'Consumer Staples': 'M4 10h16l-2 9H6zM8 10l3-6M16 10l-3-6',
  'Consumer Discretionary': 'M6 8h12l-1 12H7zM9 8a3 3 0 0 1 6 0',
  Industrials: 'M3 20V10l5 3v-3l5 3V6h4l1 14zM3 20h18',
  Materials: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  Utilities: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  'Real Estate': 'M4 21V5l8-2v18M12 9h8v12M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2M3 21h18',
  'Communication Services': 'M12 12v9M8.5 8.5a5 5 0 0 1 7 0M5.5 5.5a9 9 0 0 1 13 0M10.5 10.5a2 2 0 0 1 3 0',
};
const CLASS_ICONS: Record<string, string> = {
  equity: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  fixed_income: 'M6 3h9l4 4v14H6zM9 16l6-6M9.5 10.5h.01M14.5 15.5h.01',
  commodity: 'M4 19h7l-1.5-5h-4zM13 19h7l-1.5-5h-4zM8.5 12h7L14 7h-4z',
  cash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5v11',
};
const KIND_ICONS: Record<string, string> = {
  index: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6',
  option: 'M4 18l6-9 4 5 6-9M16 5h4v4',
  future: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9',
};

export function instrumentIconPath(meta: { kind?: string; sector?: string | null; assetClass?: string } | undefined, symbol: string): string {
  if (!meta) {
    // Options and futures are created on demand and are not in the listed universe.
    if (/\d{4}-\d{2}-\d{2}$/.test(symbol)) return KIND_ICONS.future;
    if (/\s/.test(symbol)) return KIND_ICONS.option;
    return ICONS.chart;
  }
  if (meta.kind && KIND_ICONS[meta.kind]) return KIND_ICONS[meta.kind];
  if (meta.kind === 'stock' && meta.sector && SECTOR_ICONS[meta.sector]) return SECTOR_ICONS[meta.sector];
  if (meta.kind === 'money_market') return CLASS_ICONS.cash;
  if (meta.sector && SECTOR_ICONS[meta.sector]) return SECTOR_ICONS[meta.sector];
  return CLASS_ICONS[meta.assetClass ?? ''] ?? CLASS_ICONS.equity;
}
