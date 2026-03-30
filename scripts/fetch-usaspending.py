#!/usr/bin/env python3
"""Fetch USASpending data locally and push to the Cloudflare Worker API.
Bypasses Cloudflare Workers TLS 525 issue with .gov sites."""

import json
import sys
import time
from datetime import datetime, timedelta

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

WORKER_URL = "https://lcnc-dashboard-api.jameshowardcrandall.workers.dev"
USA_URL = "https://api.usaspending.gov/api/v2/search/spending_by_award/"

KEYWORDS = [
    "servicenow", "appian", "power platform", "low code", "no code",
    "outsystems", "mendix", "pega", "unqork", "power apps", "nintex",
    "kissflow", "creatio", "palantir", "low-code", "no-code",
    "uipath", "automation anywhere", "blue prism", "salesforce",
    "oracle apex", "smartsheet", "quickbase", "mulesoft", "boomi", "sap",
    "tableau", "dataverse", "citizen developer", "robotic process automation",
]

def fiscal_year_start():
    """Get the start of the current federal fiscal year (Oct 1)."""
    now = datetime.now()
    fy_year = now.year if now.month >= 10 else now.year - 1
    return f"{fy_year}-10-01"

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


def fetch_usaspending(years_back=3):
    """Fetch in fiscal-year chunks to avoid USASpending's 10K result cap."""
    now = datetime.now()
    all_results = []
    session = make_session()

    # Build FY date ranges: e.g. FY2024 = Oct 1 2023 -> Sep 30 2024
    fy_ranges = []
    current_fy_year = now.year if now.month >= 10 else now.year - 1
    for y in range(current_fy_year - years_back + 1, current_fy_year + 1):
        fy_start = f"{y}-10-01"
        fy_end = f"{y + 1}-09-30" if y < current_fy_year else now.strftime("%Y-%m-%d")
        fy_ranges.append((f"FY{y + 1}", fy_start, fy_end))

    for fy_label, start_date, end_date in fy_ranges:
        print(f"\nFetching {fy_label} ({start_date} to {end_date})...")
        page = 1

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

            resp = api_post(session, USA_URL, body)
            data = resp.json()

            results = data.get("results", [])
            has_next = data.get("page_metadata", {}).get("hasNext", False)

            print(f"  {fy_label} page {page}: {len(results)} results (hasNext={has_next})")

            # Normalize field names for the Worker's pushContracts endpoint
            for r in results:
                r["Total Obligation"] = r.pop("Award Amount", 0) or 0
                r["Award Date"] = r.pop("Base Obligation Date", "") or ""

            all_results.extend(results)

            if not has_next:
                break
            page += 1
            time.sleep(1)  # Rate-limit courtesy

    print(f"Total results: {len(all_results)}")
    return all_results


def push_to_worker(results):
    """Push results in chunks to avoid request size limits."""
    chunk_size = 200
    for i in range(0, len(results), chunk_size):
        chunk = results[i:i + chunk_size]
        print(f"Pushing chunk {i // chunk_size + 1} ({len(chunk)} results)...")
        resp = requests.post(
            f"{WORKER_URL}/api/ingest/push/contracts",
            json=chunk,
            timeout=120,
        )
        resp.raise_for_status()
        body = resp.json()
        print(f"  Response: {json.dumps(body, indent=2)}")
    print(f"All {len(results)} results pushed.")


if __name__ == "__main__":
    results = fetch_usaspending()
    if results:
        push_to_worker(results)
    else:
        print("No results to push.")
    print("Done!")
