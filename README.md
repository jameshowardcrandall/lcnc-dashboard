# Federal LCNC Contract Intelligence Dashboard

Live intelligence platform tracking **Low-Code/No-Code (LCNC)** federal government contracts and solicitations. Monitors spending across 25+ platforms including Power Platform, ServiceNow, Salesforce, Appian, Palantir, SAP, and more.

**Live Dashboard:** https://lcnc-dashboard.pages.dev
**API:** https://lcnc-dashboard-api.jameshowardcrandall.workers.dev

## What It Does

- Tracks **USASpending.gov** contract awards with dollar amounts, vendors, and agencies
- Tracks **SAM.gov** active solicitations (Sources Sought, RFPs, etc.)
- Word-boundary keyword matching to classify contracts by LCNC platform
- Filters out licensing/renewal noise to focus on implementation work
- Daily automated data ingestion via GitHub Actions

## Features

### Awarded Contracts Tab
- KPIs: total contracts, total obligated, top agency, top contractor
- Spend by platform, agency, and vendor charts
- Monthly trend lines showing platform spend over time
- Vendor win analysis — who's winning what
- Licensing/renewal filter toggle
- Paginated contract table with search

### Active Solicitations Tab
- Open opportunity count, deadlines, agency breakdown
- Expandable detail rows with descriptions, NAICS, set-aside info
- Document fetching from SAM.gov (AI-summarized)
- NEW badges on recently posted opportunities

### Power Platform Intel Tab
- Competitive positioning: PP spend vs market, win count, pipeline
- PP vs top competitors monthly trend chart
- Market share doughnut
- Average deal size and win count comparisons
- Agency cross-buy analysis (where PP agencies also spend)
- PP vendor breakdown and solicitation pipeline

### Deep Analytics Tab
- **Competitive Matrix** — head-to-head platform comparison with agency overlap
- **Velocity & Momentum** — 90-day momentum scores, contracts/month rate
- **Incumbent Analysis** — who holds each agency, vulnerability flags
- **Set-Aside Analysis** — small business breakdown by platform
- **Geographic Map** — solicitations by state and city
- **NAICS Code Analysis** — industry code breakdown with platform mapping
- **Agency Profiles** — drill-down per agency with vendors, platforms, trends

### Army Intelligence Tab
- Static analysis of 8 Army CIO policy documents
- CIO-076 LCNC governance framework breakdown
- 7 approved Army platforms with compliance requirements
- PEO EBS-C Sources Sought spotlight
- Vendor engagement roadmap

## Architecture

```
Cloudflare Pages (site/)  →  Cloudflare Worker (API + Cron)  →  Cloudflare D1 (SQLite)
                                    │
                                    ├── R2 (CSV staging)
                                    └── Workers AI (doc summaries)

GitHub Actions (daily)  →  Python scripts  →  Worker push API
```

### Why the hybrid approach?
Cloudflare Workers can't reach `.gov` TLS endpoints (error 525). Python scripts run in GitHub Actions, fetch from USASpending.gov and SAM.gov, then push data to the Worker's ingest API.

## Project Structure

```
├── worker/
│   ├── src/
│   │   ├── index.ts          # Routing + cron handler
│   │   ├── api.ts            # 15+ GET API endpoints
│   │   ├── keywords.ts       # Word-boundary LCNC keyword matching
│   │   ├── ingest-usa.ts     # USASpending ingestion + push handler
│   │   ├── ingest-sam.ts     # SAM.gov CSV ingestion + push handler
│   │   ├── ingest-docs.ts    # SAM.gov document scraper + AI summarizer
│   │   └── types.ts          # TypeScript interfaces
│   ├── schema.sql            # D1 table definitions
│   ├── wrangler.toml         # Cloudflare config
│   └── package.json
├── scripts/
│   ├── fetch-usaspending.py  # USASpending API fetcher
│   └── fetch-sam.py          # SAM.gov CSV downloader + keyword filter
├── site/
│   ├── index.html            # Single-file dashboard (HTML + CSS + JS)
│   └── _redirects            # Pages proxy config
├── .github/workflows/
│   └── ingest.yml            # Daily data ingestion automation
└── README.md
```

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/contracts` | Paginated awards + KPIs + charts (supports `exclude_licensing=1`) |
| `GET /api/solicitations` | Deduplicated solicitations + KPIs + charts |
| `GET /api/trends` | Monthly spend by platform over time |
| `GET /api/power-platform` | Power Platform competitive analysis |
| `GET /api/vendors` | Vendor win analysis |
| `GET /api/competitive-matrix` | Head-to-head platform comparison |
| `GET /api/velocity` | Platform momentum and contract velocity |
| `GET /api/incumbents` | Incumbent analysis per agency |
| `GET /api/set-aside` | Small business set-aside breakdown |
| `GET /api/geo` | Geographic analysis by state/city |
| `GET /api/naics` | NAICS code analysis |
| `GET /api/agency?name=X` | Agency profile drill-down |
| `GET /api/stats` | Combined KPIs for initial page load |
| `GET /api/meta` | Ingestion timestamps |
| `GET /api/docs/:solId` | Documents for a solicitation |
| `POST /api/ingest/push/contracts` | Push pre-fetched contract data |
| `POST /api/ingest/push/solicitations` | Push pre-filtered SAM data |

## Tracked Platforms (25+)

ServiceNow, Appian, Power Platform (Power Apps, Power Automate, Power BI, Dataverse), OutSystems, Mendix, Pega, Unqork, Nintex, Kissflow, Creatio, Palantir, UiPath, Automation Anywhere, Blue Prism, Salesforce, Oracle APEX, Smartsheet, Quickbase, MuleSoft, Boomi, SAP, Tableau, Bizagi, Retool, Low Code/No Code (generic), Citizen Developer, RPA

## Development

```bash
# Worker
cd worker
npm install
npx wrangler dev          # Local dev server on :8787

# Deploy
npx wrangler deploy       # Deploy worker
cd .. && npx wrangler pages deploy site/ --project-name lcnc-dashboard  # Deploy frontend

# Data ingestion (manual)
pip install requests
python scripts/fetch-usaspending.py
python scripts/fetch-sam.py
```

## Data Sources

- **USASpending.gov** — Federal contract awards via REST API
- **SAM.gov** — Contract opportunities via Full CSV extract (~217MB, 73K+ rows)
- Data window: current federal fiscal year (Oct 1 to Sep 30), now FY2027. Older rows stay stored but are not shown.
- Writes need `INGEST_API_KEY`, set to the same value as a Worker secret (`npx wrangler secret put INGEST_API_KEY`) and a GitHub Actions secret
- Daily refresh via GitHub Actions at 10:00 UTC (5 AM ET)

## Keyword Matching

Uses word-boundary regex to prevent false positives:
- `\bpega\b` rejects "pegasus" and "pegasys"
- `\bcreatio\b` rejects "creation"
- `\bSAP\b` (case-sensitive) rejects "sap" as a common word
- Multi-word terms like "power platform" are inherently safe
- Platform priority system assigns the most specific match when multiple keywords hit
