"""Initial v1 parser for the Global Tech & Research Scholarship Board target.

Runs inside the isolated `mender-runner` Sprite with zero provider connectors.
Outputs strict JSON to stdout.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from bs4 import BeautifulSoup
import httpx


def fetch_html() -> str:
    html_file = os.environ.get("TARGET_HTML_FILE")
    if html_file:
        return Path(html_file).read_text(encoding="utf-8")
    url = os.environ.get("TARGET_URL", "http://portal--mender-desk.sprite.internal/")
    resp = httpx.get(url, timeout=10.0, follow_redirects=True)
    resp.raise_for_status()
    return resp.text


def parse(html: str) -> dict:
    soup = BeautifulSoup(html, "html.parser")
    version_el = soup.select_one("[data-portal-version]")
    source_version = version_el.get("data-portal-version", "unknown") if version_el else "unknown"

    items = []
    for card in soup.select(".grant-card"):
        title_el = card.select_one(".grant-title")
        amount_el = card.select_one(".grant-amount")
        deadline_el = card.select_one(".grant-deadline")
        status_el = card.select_one(".grant-status")
        if not (title_el and amount_el and deadline_el):
            continue
        raw_amount = amount_el.get_text(strip=True).replace("$", "").replace(",", "")
        items.append(
            {
                "title": title_el.get_text(strip=True),
                "stipend_usd": float(raw_amount),
                "deadline": deadline_el.get_text(strip=True),
                "status": status_el.get_text(strip=True) if status_el else "Open",
            }
        )

    return {
        "target": "portal",
        "source_version": source_version,
        "currency": "USD",
        "items": items,
    }


def main() -> None:
    html = fetch_html()
    print(json.dumps(parse(html)))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # pragma: no cover - surfaced by verify_run.py
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)
