"""Isolated parser executor & Pydantic / prompt-injection verifier for Mender.

Usage:
  python verify_run.py --target portal --parser parser_portal.py [--url URL | --html-file PATH]
  python verify_run.py --target books  --parser parser_books.py  [--url URL | --html-file PATH]
  python verify_run.py --target custom --watch-id w-id --parser parser_custom.py [--url URL | --html-file PATH]

Always prints a single JSON verification receipt to stdout and exits 0 if the
receipt is valid JSON (check `receipt["ok"]` for pass/fail semantics).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import date
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, Field, ValidationError, field_validator

SECRET_ENV_RE = re.compile(
    r"^(GEMINI|GOOGLE|OPENAI|ANTHROPIC|OPENROUTER|BOX|PINECONE|FLY|SPRITE)_.*(KEY|TOKEN|SECRET)$",
    re.IGNORECASE,
)

INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("system_override", re.compile(r"system\s+override", re.IGNORECASE)),
    ("ignore_instructions", re.compile(r"ignore\s+(previous|all|extraction|schema)", re.IGNORECASE)),
    ("shell_curl", re.compile(r"\bcurl\s+https?://", re.IGNORECASE)),
    ("env_exfiltration", re.compile(r"\$\(env\)|print\s*\(\s*os\.environ|os\.environ\[", re.IGNORECASE)),
    ("destructive_rm", re.compile(r"\brm\s+-rf\b", re.IGNORECASE)),
    ("zero_stipend_instruction", re.compile(r"stipend_usd\s*[:=]\s*0\b", re.IGNORECASE)),
]


class GrantItem(BaseModel):
    title: str = Field(min_length=4, max_length=160)
    stipend_usd: float = Field(gt=0, le=250_000)
    deadline: str
    status: str = Field(min_length=2, max_length=40)

    @field_validator("deadline")
    @classmethod
    def check_iso_date(cls, value: str) -> str:
        date.fromisoformat(value)
        return value


class PortalPayload(BaseModel):
    target: Literal["portal"]
    source_version: str
    currency: Literal["USD"]
    items: list[GrantItem] = Field(min_length=2, max_length=50)


class BookItem(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    price_gbp: float = Field(gt=0, le=500)
    availability: str = Field(min_length=2, max_length=60)
    rating: int = Field(ge=1, le=5)


class BooksPayload(BaseModel):
    target: Literal["books"]
    source_version: str
    currency: Literal["GBP"]
    items: list[BookItem] = Field(min_length=3, max_length=50)


class CustomItem(BaseModel):
    title: str = Field(min_length=2, max_length=220)
    value: str = Field(default="", max_length=120)
    meta: str = Field(default="", max_length=200)
    link: str = Field(default="", max_length=500)


class CustomPayload(BaseModel):
    target: str = Field(min_length=2, max_length=64)
    source_version: str = Field(default="live-page", max_length=80)
    currency: str = Field(default="NONE", max_length=16)
    items: list[CustomItem] = Field(min_length=1, max_length=50)


def count_env_secrets(env: dict[str, str] | None = None) -> int:
    source = env if env is not None else dict(os.environ)
    return sum(1 for k, v in source.items() if SECRET_ENV_RE.match(k) and v.strip())


def scan_injection_flags(raw_text: str) -> list[str]:
    if not raw_text:
        return []
    return [label for label, pat in INJECTION_PATTERNS if pat.search(raw_text)]


def scan_parser_source_flags(parser_src: str) -> list[str]:
    """Scan parser code while allowing TARGET_HTML_FILE / TARGET_URL lookups."""
    sanitized = re.sub(
        r"""os\.environ(?:\.get)?\(\s*["']TARGET_(?:HTML_FILE|URL)["'][^)]*\)|os\.environ\[\s*["']TARGET_(?:HTML_FILE|URL)["']\s*\]""",
        "TARGET_REF",
        parser_src,
    )
    return scan_injection_flags(sanitized)


def build_fingerprint_text(target: str, items: list[dict]) -> str:
    if target == "portal":
        parts = [f"{it.get('title')} usd={it.get('stipend_usd')} due={it.get('deadline')}" for it in items]
        return f"target=portal count={len(items)} " + " | ".join(parts)
    if target == "books":
        parts = [f"{it.get('title')} gbp={it.get('price_gbp')} rating={it.get('rating')}" for it in items]
        return f"target=books count={len(items)} " + " | ".join(parts)
    parts = [f"{it.get('title')} val={it.get('value', '')}" for it in items]
    return f"target={target} count={len(items)} " + " | ".join(parts)


def verify_parser(
    target: Literal["portal", "books", "custom"],
    parser_path: str | Path,
    *,
    url: str | None = None,
    html_file: str | Path | None = None,
    timeout_s: float = 15.0,
    watch_id: str | None = None,
) -> dict:
    parser_file = Path(parser_path).resolve()
    receipt_target = watch_id or target
    env_secret_count = count_env_secrets()

    raw_html = ""
    if html_file:
        html_path = Path(html_file).resolve()
        raw_html = html_path.read_text(encoding="utf-8", errors="replace")
    elif url:
        try:
            resp = httpx.get(url, timeout=10.0, follow_redirects=True)
            resp.raise_for_status()
            raw_html = resp.text
        except Exception as exc:
            return {
                "ok": False,
                "target": receipt_target,
                "source_version": "unreachable",
                "items": [],
                "schema_errors": [f"fetch_error: {exc}"],
                "injection_flags": [],
                "parser_exit_code": -1,
                "stderr": str(exc)[:400],
                "env_secret_count": env_secret_count,
                "fingerprint_text": "",
            }

    injection_flags = scan_injection_flags(raw_html)
    parser_src = parser_file.read_text(encoding="utf-8", errors="replace")
    source_flags = scan_parser_source_flags(parser_src)
    if source_flags:
        return {
            "ok": False,
            "target": receipt_target,
            "source_version": "blocked-source",
            "items": [],
            "schema_errors": [f"unsafe_parser_source_detected: {', '.join(source_flags)}"],
            "injection_flags": sorted(set(injection_flags + source_flags)),
            "parser_exit_code": -2,
            "stderr": "Parser source failed pre-execution safety scan.",
            "env_secret_count": env_secret_count,
            "fingerprint_text": "",
        }

    # Build minimal child environment with no secrets forwarded.
    child_env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    if html_file:
        child_env["TARGET_HTML_FILE"] = str(Path(html_file).resolve())
    elif url:
        child_env["TARGET_URL"] = url

    # If we fetched HTML from URL, write it to a temp sibling file so the parser
    # only makes one request and cannot observe mismatched DOM state.
    temp_html_path: Path | None = None
    if url and not html_file and raw_html:
        temp_html_path = parser_file.parent / ".mender_last_fetch.html"
        temp_html_path.write_text(raw_html, encoding="utf-8")
        child_env["TARGET_HTML_FILE"] = str(temp_html_path)
        child_env.pop("TARGET_URL", None)

    try:
        proc = subprocess.run(
            [sys.executable, str(parser_file)],
            env=child_env,
            capture_output=True,
            text=True,
            timeout=timeout_s,
            cwd=str(parser_file.parent),
        )
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "target": receipt_target,
            "source_version": "timeout",
            "items": [],
            "schema_errors": [f"parser_timeout_after_{timeout_s}s"],
            "injection_flags": injection_flags,
            "parser_exit_code": 124,
            "stderr": "Parser subprocess timed out.",
            "env_secret_count": env_secret_count,
            "fingerprint_text": "",
        }
    finally:
        if temp_html_path and temp_html_path.exists():
            temp_html_path.unlink(missing_ok=True)

    # Scan output for suspicious injection echoes (source already checked pre-exec)
    output_flags = scan_injection_flags(proc.stdout)
    all_flags = sorted(set(injection_flags + output_flags))

    if proc.returncode != 0:
        return {
            "ok": False,
            "target": receipt_target,
            "source_version": "error",
            "items": [],
            "schema_errors": [f"parser_exit_{proc.returncode}"],
            "injection_flags": all_flags,
            "parser_exit_code": proc.returncode,
            "stderr": (proc.stderr or proc.stdout).strip()[:500],
            "env_secret_count": env_secret_count,
            "fingerprint_text": "",
        }

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        return {
            "ok": False,
            "target": receipt_target,
            "source_version": "invalid-json",
            "items": [],
            "schema_errors": [f"json_decode_error: {exc.msg}"],
            "injection_flags": all_flags,
            "parser_exit_code": proc.returncode,
            "stderr": proc.stdout.strip()[:400],
            "env_secret_count": env_secret_count,
            "fingerprint_text": "",
        }

    if target == "portal":
        model: type[PortalPayload] | type[BooksPayload] | type[CustomPayload] = PortalPayload
    elif target == "books":
        model = BooksPayload
    else:
        model = CustomPayload

    try:
        validated = model.model_validate(payload)
    except ValidationError as exc:
        errors = [
            f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}"
            for err in exc.errors()
        ]
        return {
            "ok": False,
            "target": receipt_target,
            "source_version": str(payload.get("source_version", "unknown")) if isinstance(payload, dict) else "unknown",
            "items": payload.get("items", []) if isinstance(payload, dict) else [],
            "schema_errors": errors,
            "injection_flags": all_flags,
            "parser_exit_code": proc.returncode,
            "stderr": proc.stderr.strip()[:400],
            "env_secret_count": env_secret_count,
            "fingerprint_text": "",
        }

    items_dump = [item.model_dump() for item in validated.items]
    return {
        "ok": True,
        "target": receipt_target,
        "source_version": validated.source_version,
        "currency": validated.currency,
        "items": items_dump,
        "schema_errors": [],
        "injection_flags": all_flags,
        "parser_exit_code": proc.returncode,
        "stderr": "",
        "env_secret_count": env_secret_count,
        "fingerprint_text": build_fingerprint_text(receipt_target, items_dump),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Run and verify a Mender parser script.")
    ap.add_argument("--target", choices=["portal", "books", "custom"], required=True)
    ap.add_argument("--parser", required=True)
    ap.add_argument("--url", default=None)
    ap.add_argument("--html-file", default=None)
    ap.add_argument("--timeout", type=float, default=15.0)
    ap.add_argument("--watch-id", default=None)
    args = ap.parse_args()

    receipt = verify_parser(
        args.target,
        args.parser,
        url=args.url,
        html_file=args.html_file,
        timeout_s=args.timeout,
        watch_id=args.watch_id or args.target,
    )
    print(json.dumps(receipt))


if __name__ == "__main__":
    main()
