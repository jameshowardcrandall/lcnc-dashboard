#!/usr/bin/env python3
"""Fetch USASpending data locally and push to the Cloudflare Worker API.
Bypasses Cloudflare Workers TLS 525 issue with .gov sites."""

import time

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from ingest_client import complete, fiscal_year_start, post, utc_today

USA_URL = "https://api.usaspending.gov/api/v2/search/spending_by_award/"

MAX_PAGES = 100  # USASpending returns at most 10,000 results (100 pages of 100)

# "creatio" is left out on purpose: USASpending stems it to "creation" and returns
# 90K+ unrelated awards, which pushes real matches past the 10,000 result cap.
KEYWORDS = [
    "servicenow", "appian", "power platform", "low code", "no code",
    "outsystems", "mendix", "pega", "unqork", "power apps", "nintex",
    "kissflow", "palantir", "low-code", "no-code",
    "uipath", "automation anywhere", "blue prism", "salesforce",
    "oracle apex", "smartsheet", "quickbase", "mulesoft", "boomi", "sap",
    "tableau", "dataverse", "citizen developer", "robotic process automation",
    "power automate", "power bi", "retool", "bizagi",
]

def make_session():
    """Create a requests session with retry logic."""
    session = requests.Session()
    retries = Retry(
        total=5,
        backoff_factor=3,
        status_forcelist=[429, 500, 502, 503, 504],
        allowed_methods=["POST"],
        raise_on_status=False,
    )
    session.mount("https://", HTTPAdapter(max_retries=retries))
    return session


def api_post(session, url, body, max_retries=5):
    """POST with manual retry on connection errors."""
    for attempt in range(max_retries):
        try:
            resp = session.post(url, json=body, timeout=120)
            resp.raise_for_status()
            return resp
        except (requests.ConnectionError, requests.Timeout) as e:
            wait = 5 * (2 ** attempt)
            print(f"  Connection error (attempt {attempt + 1}/{max_retries}), waiting {wait}s: {e}")
            time.sleep(wait)
    raise Exception(f"Failed after {max_retries} retries")


def fetch_usaspending():
    """Fetch contracts first awarded in the current fiscal year."""
    start_date, end_date = fiscal_year_start(), utc_today()
    session = make_session()
    awards = {}
    page = 1

    print(f"Fetching {start_date} to {end_date}...")
    while True:
        body = {
            "filters": {
                "keywords": KEYWORDS,
                "time_period": [{"start_date": start_date, "end_date": end_date}],
                "award_type_codes": ["A", "B", "C", "D"],
            },
            "fields": [
                "Award ID", "Recipient Name", "Award Amount",
                "Awarding Agency", "Base Obligation Date", "Description",
                "generated_internal_id",
            ],
            "page": page,
            "limit": 100,
            "sort": "Base Obligation Date",
            "order": "desc",
        }
        data = api_post(session, USA_URL, body).json()
        results = data.get("results", [])
        has_next = data.get("page_metadata", {}).get("hasNext", False)
        print(f"  page {page}: {len(results)} results (hasNext={has_next})")

        # Normalize field names for the Worker's pushContracts endpoint.
        # The time filter matches any action in the window, including changes to
        # old contracts, so keep only awards that started this fiscal year.
        for r in results:
            r["Total Obligation"] = r.pop("Award Amount", 0) or 0
            r["Award Date"] = r.pop("Base Obligation Date", "") or ""
            if r["Award Date"] >= start_date:
                awards[r["generated_internal_id"]] = r

        # Sorted newest first, so an older award means the rest are older too.
        if not has_next or not results or results[-1]["Award Date"] < start_date:
            if page >= MAX_PAGES and results and results[-1]["Award Date"] >= start_date:
                raise SystemExit("Hit the USASpending 10,000 result cap; results are incomplete. Narrow KEYWORDS.")
            break
        page += 1
        time.sleep(1)  # Rate-limit courtesy

    print(f"Total new awards: {len(awards)}")
    return list(awards.values())


def push_to_worker(results):
    """Push results in chunks to avoid request size limits."""
    chunk_size = 200
    matched = 0
    for i in range(0, len(results), chunk_size):
        body = post("/api/ingest/push/contracts", results[i:i + chunk_size])
        matched += body.get("matched", 0)
    complete("usaspending", len(results), matched)
    print(f"Pushed {len(results)} awards, {matched} matched an LCNC platform.")


if __name__ == "__main__":
    results = fetch_usaspending()
    if results:
        push_to_worker(results)
    else:
        print("No results to push.")
    print("Done!")
