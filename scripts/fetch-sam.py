#!/usr/bin/env python3
"""Fetch SAM.gov CSV locally, filter for LCNC keywords, push matches to Worker API.
Bypasses Worker CPU time limits for the 200+MB CSV parse."""

import csv
import io
import json
import re
import sys
from datetime import datetime, timedelta

import requests

WORKER_URL = "https://lcnc-dashboard-api.jameshowardcrandall.workers.dev"
SAM_CSV_URL = "https://sam.gov/api/prod/fileextractservices/v1/api/download/Contract%20Opportunities/datagov/ContractOpportunitiesFullCSV.csv?privacy=Public"

# Keyword definitions with word-boundary matching
KEYWORD_DEFS = [
    ("ServiceNow", [r"\bservicenow\b"]),
    ("Appian", [r"\bappian\b"]),
    ("Power Platform", [r"\bpower\s*platform\b", r"\bpower\s*apps?\b", r"\bpower\s*automate\b", r"\bdataverse\b"]),
    ("Low Code", [r"\blow[\s-]?code\b"]),
    ("No Code", [r"\bno[\s-]?code\b"]),
    ("OutSystems", [r"\boutsystems\b"]),
    ("Mendix", [r"\bmendix\b"]),
    ("Pega", [r"\bpega\b"]),
    ("Unqork", [r"\bunqork\b"]),
    ("Nintex", [r"\bnintex\b"]),
    ("Kissflow", [r"\bkissflow\b"]),
    ("Creatio", [r"\bcreatio\b"]),
    ("Palantir", [r"\bpalantir\b"]),
    ("UiPath", [r"\buipath\b"]),
    ("Automation Anywhere", [r"\bautomation\s+anywhere\b"]),
    ("Blue Prism", [r"\bblue\s+prism\b"]),
    ("Salesforce", [r"\bsalesforce\b"]),
    ("Oracle APEX", [r"\boracle\s+apex\b"]),
    ("Smartsheet", [r"\bsmartsheet\b"]),
    ("Quickbase", [r"\bquickbase\b"]),
    ("MuleSoft", [r"\bmulesoft\b"]),
    ("Boomi", [r"\bboomi\b"]),
    ("SAP", [r"\bSAP\b"]),
    ("Tableau", [r"\btableau\b"]),
    ("Bizagi", [r"\bbizagi\b"]),
    ("Citizen Developer", [r"\bcitizen\s+develop"]),
    ("RPA", [r"\brobotic\s+process\s+automation\b", r"\brpa\b"]),
]


# False-positive patterns to strip before matching
SAP_FALSE_POSITIVES = re.compile(
    r"simplified\s+acquisition\s+procedure[s]?\s*\(?\s*SAP\s*\)?|"
    r"\bSAP\s+threshold\b|\bbelow\s+SAP\b|\babove\s+SAP\b|\bunder\s+SAP\b",
    re.IGNORECASE,
)

def match_keywords(title, description):
    """Match keywords with word-boundary regex. Returns (matched, platform, keywords, title_match)."""
    clean_title = SAP_FALSE_POSITIVES.sub("", title)
    clean_desc = SAP_FALSE_POSITIVES.sub("", description)
    text = f"{clean_title} {clean_desc}".lower()
    title_lower = clean_title.lower()
    matched_keywords = []
    platform = None
    title_match = False

    for plat, patterns in KEYWORD_DEFS:
        for pat in patterns:
            if re.search(pat, text, re.IGNORECASE):
                matched_keywords.append(plat.lower())
                if platform is None:
                    platform = plat
                if re.search(pat, title_lower, re.IGNORECASE):
                    title_match = True
                break

    if not matched_keywords:
        return None
    return {
        "platform": platform,
        "keywords": matched_keywords,
        "title_match": title_match,
    }


def parse_date(raw):
    """Parse date string to YYYY-MM-DD."""
    if not raw:
        return None
    # ISO-ish format
    m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
    if m:
        return m.group(1)
    # MM/DD/YYYY
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", raw)
    if m:
        return f"{m.group(3)}-{m.group(1).zfill(2)}-{m.group(2).zfill(2)}"
    return None


def fiscal_year_start():
    """Get the start of the current federal fiscal year (Oct 1)."""
    now = datetime.now()
    fy_year = now.year if now.month >= 10 else now.year - 1
    return f"{fy_year}-10-01"

def fetch_and_filter_sam():
    """Download SAM CSV, filter for LCNC keywords within 3-year window."""
    cutoff = (datetime.now() - timedelta(days=365 * 3)).strftime("%Y-%m-%d")

    print("Downloading SAM.gov CSV (this may take a minute)...")
    resp = requests.get(SAM_CSV_URL, timeout=300, allow_redirects=True)
    resp.raise_for_status()
    print(f"  Downloaded {len(resp.content) / 1024 / 1024:.1f} MB")

    # Decode as latin-1 (SAM CSV encoding)
    text = resp.content.decode("latin-1")
    reader = csv.reader(io.StringIO(text))

    header = next(reader)
    # Build column index map
    col_map = {name.strip(): i for i, name in enumerate(header)}

    # Required columns
    required = ["NoticeId", "Title", "Sol#", "Department/Ind.Agency",
                 "Sub-Tier", "PostedDate", "Type", "ArchiveDate",
                 "SetASideCode", "ResponseDeadLine", "NaicsCode",
                 "PopCity", "PopState", "Active", "Link", "Description"]

    col_idx = {}
    for name in required:
        if name in col_map:
            col_idx[name] = col_map[name]
        else:
            print(f"  Warning: column '{name}' not found in CSV header")

    matches = []
    total_rows = 0

    for row in reader:
        total_rows += 1
        if len(row) < 47:
            continue

        notice_id = row[col_idx.get("NoticeId", 0)].strip()
        title = row[col_idx.get("Title", 1)].strip()
        description = row[col_idx.get("Description", 46)].strip()
        posted_raw = row[col_idx.get("PostedDate", 9)].strip()

        posted_date = parse_date(posted_raw)
        if not posted_date or posted_date < cutoff:
            continue

        match = match_keywords(title, description)
        if not match:
            continue

        sol_number = row[col_idx.get("Sol#", 2)].strip()
        agency = row[col_idx.get("Department/Ind.Agency", 3)].strip()
        sub_tier = row[col_idx.get("Sub-Tier", 5)].strip()
        notice_type = row[col_idx.get("Type", 10)].strip()
        archive_date = parse_date(row[col_idx.get("ArchiveDate", 13)].strip())
        set_aside = row[col_idx.get("SetASideCode", 15)].strip()
        response_deadline = parse_date(row[col_idx.get("ResponseDeadLine", 16)].strip())
        naics_code = row[col_idx.get("NaicsCode", 17)].strip()
        pop_city = row[col_idx.get("PopCity", 20)].strip()
        pop_state = row[col_idx.get("PopState", 21)].strip()
        active = row[col_idx.get("Active", 24)].strip()
        link = row[col_idx.get("Link", 45)].strip()

        sam_url = link or f"https://sam.gov/opp/{notice_id}/view"

        matches.append({
            "id": notice_id,
            "sol_number": sol_number or None,
            "title": title,
            "platform": match["platform"],
            "notice_type": notice_type or None,
            "agency": agency,
            "sub_agency": sub_tier or None,
            "posted_date": posted_date,
            "response_deadline": response_deadline,
            "archive_date": archive_date,
            "active": active or "Yes",
            "naics_code": naics_code or None,
            "set_aside": set_aside or None,
            "sam_url": sam_url,
            "description": description[:4000] if description else None,
            "title_match": 1 if match["title_match"] else 0,
            "keyword_matched": ", ".join(match["keywords"]),
            "pop_state": pop_state or None,
            "pop_city": pop_city or None,
        })

    print(f"  Processed {total_rows} rows, matched {len(matches)}")
    return matches


def push_to_worker(matches):
    """Push matched solicitations to Worker API."""
    print(f"Pushing {len(matches)} solicitations to Worker API...")
    resp = requests.post(
        f"{WORKER_URL}/api/ingest/push/solicitations",
        json=matches,
        timeout=120,
    )
    resp.raise_for_status()
    body = resp.json()
    print(f"  Response: {json.dumps(body, indent=2)}")


if __name__ == "__main__":
    matches = fetch_and_filter_sam()
    if matches:
        push_to_worker(matches)
    else:
        print("No matching solicitations found.")
    print("Done!")
