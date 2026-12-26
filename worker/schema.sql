-- Awarded contracts from USASpending.gov (API shows the current fiscal year)
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  award_id TEXT NOT NULL,
  contractor TEXT NOT NULL,
  amount_dollars REAL NOT NULL,
  amount_display TEXT NOT NULL,
  platform TEXT NOT NULL,
  agency TEXT NOT NULL,
  award_date TEXT NOT NULL,
  description TEXT,
  usaspending_url TEXT,
  keyword_matched TEXT,
  ingested_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contracts_date ON contracts(award_date DESC);
CREATE INDEX IF NOT EXISTS idx_contracts_platform ON contracts(platform);
CREATE INDEX IF NOT EXISTS idx_contracts_agency ON contracts(agency);
CREATE INDEX IF NOT EXISTS idx_contracts_amount ON contracts(amount_dollars DESC);

-- Solicitations from SAM.gov CSV (API shows the current fiscal year)
CREATE TABLE IF NOT EXISTS solicitations (
  id TEXT PRIMARY KEY,
  sol_number TEXT,
  title TEXT NOT NULL,
  platform TEXT NOT NULL,
  notice_type TEXT,
  agency TEXT NOT NULL,
  sub_agency TEXT,
  posted_date TEXT NOT NULL,
  response_deadline TEXT,
  archive_date TEXT,
  active TEXT DEFAULT 'Yes',
  naics_code TEXT,
  set_aside TEXT,
  sam_url TEXT,
  description TEXT,
  title_match INTEGER DEFAULT 0,
  keyword_matched TEXT,
  pop_state TEXT,
  pop_city TEXT,
  ingested_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sol_posted ON solicitations(posted_date DESC);
CREATE INDEX IF NOT EXISTS idx_sol_deadline ON solicitations(response_deadline);
CREATE INDEX IF NOT EXISTS idx_sol_platform ON solicitations(platform);
CREATE INDEX IF NOT EXISTS idx_sol_active ON solicitations(active);

-- Documents/attachments pulled from SAM.gov opportunities
CREATE TABLE IF NOT EXISTS opportunity_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  solicitation_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  file_size INTEGER,
  content_type TEXT,
  summary TEXT,
  extracted_text TEXT,
  ingested_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (solicitation_id) REFERENCES solicitations(id)
);

CREATE INDEX IF NOT EXISTS idx_docs_sol ON opportunity_docs(solicitation_id);

-- Ingestion metadata
CREATE TABLE IF NOT EXISTS ingest_meta (
  source TEXT PRIMARY KEY,
  last_run_at TEXT NOT NULL,
  rows_processed INTEGER DEFAULT 0,
  rows_matched INTEGER DEFAULT 0,
  status TEXT DEFAULT 'ok',
  error_message TEXT
);
