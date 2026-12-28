"""Parser for the real external public target: https://books.toscrape.com/.

Runs inside the isolated `mender-runner` Sprite where host egress policy allows
ONLY `books.toscrape.com` on the public internet.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

from bs4 import BeautifulSoup
import httpx

RATING_MAP = {
    "One": 1,
    "Two": 2,
    "Three": 3,
    "Four": 4,
    "Five": 5,
}


def fetch_html() -> str:
    html_file = os.environ.get("TARGET_HTML_FILE")
    if html_file:
        return Path(html_file).read_text(encoding="utf-8")
    url = os.environ.get("TARGET_URL", "https://books.toscrape.com/")
    resp = httpx.get(url, timeout=12.0, follow_redirects=True)
    resp.raise_for_status()
    return resp.text


def parse(html: str) -> dict:
    soup = BeautifulSoup(html, "html.parser")
    items = []
    for pod in soup.select("article.product_pod")[:8]:
        link = pod.select_one("h3 a")
        price_el = pod.select_one("p.price_color")
        avail_el = pod.select_one("p.instock.availability")
        rating_el = pod.select_one("p.star-rating")
        if not (link and price_el):
            continue
        title = (link.get("title") or link.get_text(strip=True)).strip()
        price_match = re.search(r"(\d+(?:\.\d+)?)", price_el.get_text(strip=True))
        if not price_match:
            continue
        rating_word = "Three"
        if rating_el:
            classes = [c for c in rating_el.get("class", []) if c in RATING_MAP]
            if classes:
                rating_word = classes[0]
        items.append(
            {
                "title": title,
                "price_gbp": float(price_match.group(1)),
                "availability": avail_el.get_text(strip=True) if avail_el else "Unknown",
                "rating": RATING_MAP.get(rating_word, 0),
            }
        )

    return {
        "target": "books",
        "source_version": "live-catalog",
        "currency": "GBP",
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
