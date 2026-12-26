"""Shared helpers for pushing data to the Worker API."""

import os
from datetime import datetime, timezone

import requests

WORKER_URL = os.environ.get(
    "WORKER_URL", "https://lcnc-dashboard-api.jameshowardcrandall.workers.dev"
)


def utc_today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def fiscal_year_start():
    """Start of the current federal fiscal year (Oct 1)."""
    now = datetime.now(timezone.utc)
    return f"{now.year if now.month >= 10 else now.year - 1}-10-01"


def post(path, payload, params=None):
    """POST JSON to the Worker using the INGEST_API_KEY secret."""
    key = os.environ.get("INGEST_API_KEY", "")
    if not key:
        raise SystemExit("INGEST_API_KEY is not set. Use the same value as the Worker secret.")
    resp = requests.post(
        f"{WORKER_URL}{path}",
        json=payload,
        params=params,
        headers={"Authorization": f"Bearer {key}"},
        timeout=120,
    )
    if resp.status_code in (401, 503):
        raise SystemExit(f"Worker refused the ingest key ({resp.status_code}): {resp.text[:200]}")
    resp.raise_for_status()
    return resp.json()


def complete(source, processed, matched):
    """Record totals for the whole run."""
    post("/api/ingest/complete", {"source": source, "processed": processed, "matched": matched})
