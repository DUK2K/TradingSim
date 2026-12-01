/** Dataset schema (ARCHITECTURE.md §7.1). */
export const DATASET_SCHEMA_VERSION = 1;

export const DATASET_DDL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (date TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS instruments (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  asset_class TEXT NOT NULL,
  sector TEXT,
  industry TEXT,
  country TEXT,
  region TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  exchange TEXT,
  first_date TEXT NOT NULL,
  last_date TEXT,
  expense_ratio REAL,
  provenance TEXT NOT NULL,
  source TEXT NOT NULL,
  tradable INTEGER NOT NULL DEFAULT 1,
  shortable INTEGER NOT NULL DEFAULT 1,
  optionable INTEGER NOT NULL DEFAULT 0,
  multiplier REAL NOT NULL DEFAULT 1,
  description TEXT,
  attrs TEXT
);
CREATE TABLE IF NOT EXISTS bars (
  instrument_id TEXT NOT NULL,
  date TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  PRIMARY KEY (instrument_id, date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS corporate_actions (
  id TEXT PRIMARY KEY,
  instrument_id TEXT NOT NULL,
  type TEXT NOT NULL,
  ex_date TEXT NOT NULL,
  pay_date TEXT,
  announce_date TEXT,
  ratio_from REAL,
  ratio_to REAL,
  amount REAL,
  reason TEXT,
  terms TEXT,
  details TEXT,
  source TEXT
);
CREATE INDEX IF NOT EXISTS ca_ex ON corporate_actions (ex_date);
CREATE INDEX IF NOT EXISTS ca_inst ON corporate_actions (instrument_id, ex_date);
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  units TEXT NOT NULL,
  frequency TEXT NOT NULL,
  source TEXT NOT NULL,
  provenance TEXT NOT NULL,
  vintage_mode TEXT NOT NULL,
  description TEXT,
  day_count INTEGER
);
CREATE TABLE IF NOT EXISTS series_observations (
  series_id TEXT NOT NULL,
  period TEXT NOT NULL,
  available_date TEXT NOT NULL,
  value REAL NOT NULL,
  estimated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (series_id, period, available_date)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS so_avail ON series_observations (series_id, available_date);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  available_date TEXT NOT NULL,
  event_date TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  provenance TEXT NOT NULL,
  source_name TEXT,
  source_url TEXT,
  importance INTEGER NOT NULL,
  instruments TEXT NOT NULL,
  tags TEXT NOT NULL,
  perspectives TEXT
);
CREATE INDEX IF NOT EXISTS ev_avail ON events (available_date);
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  scheduled_date TEXT NOT NULL,
  known_since TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  series_id TEXT,
  instrument_id TEXT
);
CREATE INDEX IF NOT EXISTS ce_sched ON calendar_events (scheduled_date);
CREATE TABLE IF NOT EXISTS fundamentals (
  instrument_id TEXT NOT NULL,
  concept TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT NOT NULL,
  fiscal_year INTEGER,
  fiscal_period TEXT,
  form TEXT,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  filed_date TEXT NOT NULL,
  accession TEXT
);
CREATE INDEX IF NOT EXISTS fu_inst ON fundamentals (instrument_id, filed_date);
CREATE TABLE IF NOT EXISTS filings (
  instrument_id TEXT NOT NULL,
  filed_date TEXT NOT NULL,
  form TEXT NOT NULL,
  items TEXT,
  description TEXT,
  accession TEXT NOT NULL,
  report_date TEXT
);
CREATE INDEX IF NOT EXISTS fi_date ON filings (filed_date);
`;
