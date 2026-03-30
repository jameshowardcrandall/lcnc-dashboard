#!/usr/bin/env python3
"""Fetch FBO historical XML (3+ years of SAM.gov predecessor data), filter for LCNC keywords,
push matches to Worker API as historical solicitations.

Usage:
  python scripts/fetch-fbo-historical.py [URL]

The URL is a presigned S3 link to FBOFullXML.xml. Get a fresh one from:
  https://sam.gov/data-services/Contract%20Opportunities/datagov
  -> Historical Data -> FBOFullXML.xml
"""

import re
import sys
import json
import xml.etree.ElementTree as ET
from io import BytesIO

import requests

WORKER_URL = "https://lcnc-dashboard-api.jameshowardcrandall.workers.dev"

# Default URL (presigned, will expire — pass a fresh one as arg if needed)
DEFAULT_URL = "https://falextracts.s3.amazonaws.com/Contract%20Opportunities/datagov/historical/FBOFullXML.xml"

# Same keyword defs as fetch-sam.py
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

SAP_FALSE_POSITIVES = re.compile(
    r"simplified\s+acquisition\s+procedure[s]?\s*\(?\s*SAP\s*\)?|"
    r"\bSAP\s+threshold\b|\bbelow\s+SAP\b|\babove\s+SAP\b|\bunder\s+SAP\b",
    re.IGNORECASE,
)


def match_keywords(title, description):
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
    return {"platform": platform, "keywords": matched_keywords, "title_match": title_match}


def parse_date(raw):
    if not raw:
        return None
    # FBO uses various date formats
    for fmt in ["%m%d%Y", "%Y-%m-%d", "%m/%d/%Y"]:
        try:
            from datetime import datetime
            return datetime.strptime(raw.strip(), fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    # Try extracting YYYY-MM-DD pattern
    m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
    if m:
        return m.group(1)
    return None


def get_text(elem, tag):
    """Get text from a child element, return empty string if not found."""
    child = elem.find(tag)
    if child is not None and child.text:
        return child.text.strip()
    return ""


def fetch_and_filter_fbo(url):
    print(f"Downloading FBO historical XML from:\n  {url[:100]}...")
    resp = requests.get(url, timeout=600, stream=True)
    resp.raise_for_status()

    # Download to memory (XML can be large)
    content = resp.content
    print(f"  Downloaded {len(content) / 1024 / 1024:.1f} MB")

    print("Parsing XML...")
    # FBO XML has multiple notice types as top-level children
    # Each contains: SOLNBR, SUBJECT, DESC, AGENCY, OFFICE, DATE, etc.
    root = ET.fromstring(content)

    matches = []
    total = 0

    # The XML structure has notice types like PRESOL, COMBINE, SRCSGT, MOD, etc.
    for notice_type_elem in root:
        notice_type = notice_type_elem.tag  # e.g., PRESOL, COMBINE, SRCSGT
        for notice in notice_type_elem:
            total += 1
            if total % 50000 == 0:
                print(f"  Processed {total} notices, {len(matches)} matches so far...")

            sol_number = get_text(notice, "SOLNBR")
            title = get_text(notice, "SUBJECT")
            description = get_text(notice, "DESC")
            agency = get_text(notice, "AGENCY")
            office = get_text(notice, "OFFICE")
            posted_raw = get_text(notice, "DATE")
            resp_raw = get_text(notice, "RESPDATE")
            archive_raw = get_text(notice, "ARCHDATE")
            naics = get_text(notice, "NAICS")
            set_aside = get_text(notice, "SETASIDE")
            pop_state = get_text(notice, "POPSTATE") or get_text(notice, "STADDRESS")
            pop_city = get_text(notice, "POPCITY") or get_text(notice, "CITY")
            url_field = get_text(notice, "URL")
            notice_id = get_text(notice, "NTYPE") or f"fbo-{sol_number}-{posted_raw}"

            if not title and not description:
                continue

            match = match_keywords(title, description)
            if not match:
                continue

            posted_date = parse_date(posted_raw)
            response_deadline = parse_date(resp_raw)
            archive_date = parse_date(archive_raw)

            # Generate a stable ID
            stable_id = f"fbo-{sol_number or total}-{posted_raw or total}"

            sam_url = url_field or (f"https://sam.gov/opp/{sol_number}/view" if sol_number else "")

            matches.append({
                "id": stable_id,
                "sol_number": sol_number or None,
                "title": title,
                "platform": match["platform"],
                "notice_type": notice_type or None,
                "agency": agency or office or "Unknown",
                "sub_agency": office if agency else None,
                "posted_date": posted_date or "2023-01-01",
                "response_deadline": response_deadline,
                "archive_date": archive_date,
                "active": "No",  # Historical data is not active
                "naics_code": naics or None,
                "set_aside": set_aside or None,
                "sam_url": sam_url,
                "description": (description[:4000] if description else None),
                "title_match": 1 if match["title_match"] else 0,
                "keyword_matched": ", ".join(match["keywords"]),
                "pop_state": pop_state or None,
                "pop_city": pop_city or None,
            })

    print(f"  Processed {total} total notices, matched {len(matches)}")
    return matches


def push_to_worker(matches):
    """Push in chunks."""
    chunk_size = 100
    for i in range(0, len(matches), chunk_size):
        chunk = matches[i:i + chunk_size]
        print(f"Pushing chunk {i // chunk_size + 1} ({len(chunk)} solicitations)...")
        resp = requests.post(
            f"{WORKER_URL}/api/ingest/push/solicitations",
            json=chunk,
            timeout=120,
        )
        resp.raise_for_status()
        body = resp.json()
        print(f"  Response: processed={body.get('processed', '?')}, matched={body.get('matched', '?')}")
    print(f"All {len(matches)} historical solicitations pushed.")


if __name__ == "__main__":
    url = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_URL
    matches = fetch_and_filter_fbo(url)
    if matches:
        push_to_worker(matches)
    else:
        print("No matching historical solicitations found.")
    print("Done!")
