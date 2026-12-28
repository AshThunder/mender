# CUTLIST — Mender

**Core flow:** Judge/user opens public URL (zero login) → sees healthy watched targets & last green checkpoint → clicks **Break Portal (`v2` + prompt injection)** or **`v3` table shift** → clicks **Run Mender Watch** → watches drift fail, poisoned patch get rejected & **rolled back via `sprite.restore`**, clean **Google Gemini** patch pass **Pydantic + Pinecone** fingerprint validation, new green checkpoint saved, and verified snapshot + unified diff archived to **Box**.

## Must (required for core flow & demo)
- [ ] **2-Sprite Sprites 2 topology** (`mender-desk` + `mender-runner`, fits 2/3 Free-plan cap) with platform lifecycle grants (`sprite.exec`, `sprite.checkpoint`, `sprite.restore`, `sprite.stop`), zero connectors on `mender-runner`, `spend_limit` caps (`$2.00` / `$1.50`), and Sprites 2 Automation cron (`mender-watch`).
- [ ] **Dual watch targets:** live mutating private `portal` service (`v1` clean cards, `v2` renamed classes + `$0.00` decoy + hidden prompt injection, `v3` restructured `<table>`) **+** real external target (`books.toscrape.com`).
- [ ] **Isolated Python runner (`mender/runner/`):** `parser_portal.py`, `parser_books.py`, `verify_run.py` with strict Pydantic validation + prompt-injection scanner + `env` secret counter + Pytest suite.
- [ ] **Zero-key Sprites 2 connector layer (`mender/server/src/connectors/`):** runtime `sprite-env connectors find` discovery, **Google Gemini** patch generator (hardened `<untrusted_html>` prompt + forbidden-pattern static check), **Box OAuth** archive uploader (`Mender-Archive`, `<50 MiB`, no DELETE), **Pinecone BYOK** fingerprint verifier (`X-Pinecone-Api-Version: 2026-10`).
- [ ] **Self-healing orchestrator with single-flight mutex & 3-mode fallback (`live | hybrid | demo`):** serialized `withRunnerLock`, per-IP rate limit (1 live run / 20s), instant cached `evidence/` walkthrough + live re-run button, explicit bad-patch rejection & `sprite.restore` rollback demonstration.
- [ ] **Zero-login web UI (`mender/web/`):** built only after `DESIGN.md` 5-line Art Direction pitch approval; verified with `ui-visual-qa` at `1280px` & `390px`.
- [ ] **Hygiene & dossier:** `.env.example`, `.gitignore`, MIT `LICENSE`, real passing test counts, `evidence/` proofs, 2026 Judge Verification Dossier `README.md`, secret scan.

## Should (only after core flow works end to end and is deployed)
- [ ] Cron Automation wake history strip showing real Sprites 2 scheduled execution timestamps.
- [ ] Downloadable `.patch` & JSON snapshot viewer inside the proof drawer.
- [ ] Real `evidence/isolation-proof.json` captured directly from `mender-runner` showing `env=0`, DNS block, and `403 network_policy_read_only`.

## Won't (explicitly cut from Hack-mas 2026)
- User accounts, login walls, or multi-tenant workspaces (violates 60s zero-auth judge path).
- Arbitrary user-submitted URL scraping or CAPTCHA/2FA bypasses (cost, SSRF, & reliability trap).
- Deepgram voice alerts (would be bolted-on TTS; hurts judge credibility).
- WorkOS integration (not listed as a live Fly.io connector as of Dec 26, 2026).
- Admin/analytics dashboards or charting bloat.
