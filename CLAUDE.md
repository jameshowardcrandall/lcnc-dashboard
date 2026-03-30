# CLAUDE.md

## Project Overview
Federal LCNC (Low-Code/No-Code) Contract Intelligence Dashboard. Tracks government contracts and solicitations across 25+ platforms. Primary focus is **Power Platform** competitive positioning in the federal LCNC market.

## Architecture
- **Frontend**: Single-file `site/index.html` deployed to Cloudflare Pages
- **API**: Cloudflare Worker (`worker/src/`) with 15+ endpoints backed by D1 (SQLite at edge)
- **Storage**: D1 for structured data, R2 for CSV staging, Workers AI for doc summaries
- **Data Ingestion**: Python scripts in `scripts/` run via GitHub Actions daily, push data to Worker API
- **Why hybrid**: Workers can't reach .gov TLS endpoints (error 525), so Python scripts handle fetching

## Key Files
- `worker/src/api.ts` — All API endpoint handlers (contracts, solicitations, trends, analytics)
- `worker/src/keywords.ts` — Word-boundary keyword matching engine (correctness-critical)
- `worker/src/index.ts` — Routing + cron handler
- `worker/src/ingest-usa.ts` — USASpending API ingestion
- `worker/src/ingest-sam.ts` — SAM.gov CSV ingestion
- `worker/schema.sql` — D1 table definitions
- `site/index.html` — Complete frontend (HTML + CSS + JS in one file)
- `scripts/fetch-usaspending.py` — USASpending data fetcher
- `scripts/fetch-sam.py` — SAM.gov CSV downloader + keyword filter

## Build & Deploy
```bash
cd worker && npx wrangler deploy                                        # Deploy worker
cd .. && npx wrangler pages deploy site/ --project-name lcnc-dashboard  # Deploy frontend
```

## Common Tasks

### Adding a new keyword/platform
1. Add regex to `worker/src/keywords.ts` KEYWORD_DEFS array
2. Add to PLATFORM_PRIORITY array if it's a named platform
3. Add to KEYWORDS array in `scripts/fetch-usaspending.py`
4. Add to KEYWORD_DEFS in `scripts/fetch-sam.py`
5. Add CSS tag class in `site/index.html` (`.tag-platformname`)
6. Re-run ingestion scripts to pick up new matches

### Adding a new API endpoint
1. Add handler function in `worker/src/api.ts`
2. Add route in `worker/src/index.ts`
3. Run `cd worker && npx tsc --noEmit` to verify
4. Add frontend JS function in `site/index.html`

### Running data ingestion manually
```bash
pip install requests
python scripts/fetch-usaspending.py   # ~2 min, fetches contract awards
python scripts/fetch-sam.py           # ~3 min, downloads 217MB CSV + filters
```

## Important Patterns
- **Solicitation dedup**: SAM.gov posts amendments as separate rows. We dedup with:
  `SELECT COALESCE(sol_number, id) as grp, MAX(id) as max_id ... GROUP BY grp`
- **Licensing filter**: Excludes contracts matching patterns like LICENSE, SUBSCRIPTION, RENEWAL
- **SAP case-sensitivity**: Uses `/\bSAP\b/` (no `i` flag) to avoid matching the word "sap"
- **Field name compatibility**: USASpending API uses 'Award Amount' and 'Base Obligation Date' — code handles both old and new field names

## Data Window
Uses **federal fiscal year** (Oct 1 – Sep 30). FY2026 = Oct 1, 2025 – Sep 30, 2026.
Computed dynamically in:
- `scripts/fetch-usaspending.py` — `fiscal_year_start()` function
- `scripts/fetch-sam.py` — `fiscal_year_start()` function
- `worker/src/ingest-usa.ts` — `getFiscalYearRange()` function
- `worker/src/ingest-sam.ts` — fiscal year cutoff computation
- SQL prune queries use CASE expression to compute Oct 1 of current FY

## URLs
- Frontend: https://lcnc-dashboard.pages.dev
- API: https://lcnc-dashboard-api.jameshowardcrandall.workers.dev
- Worker name: `lcnc-dashboard-api`
- D1 database: `lcnc-dashboard`
- R2 bucket: `lcnc-staging`
- Pages project: `lcnc-dashboard`

## Linear Project
Project: "LCNC Market Intelligence Dashboard"
Issues: JAM-61 through JAM-68
