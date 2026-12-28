# Mender: self-healing Sprites 2 watcher for no-API websites

![Mender live homepage on Fly.io Sprites 2](./docs/mender-home-desktop.png)

**Live demo:** https://mender-desk-camp3.sprites.app (`/` overview · [`/workbench`](https://mender-desk-camp3.sprites.app/workbench) live console) · **Code:** https://github.com/AshThunder/mender · **Built for:** [Fly.io Hack-mas 2026](https://fly.io/hackmas) (Grand Prize, Second Place, Box, Pinecone) · **License:** MIT

## Try it in 60 seconds (zero sign-up, zero keys)

1. Open **https://mender-desk-camp3.sprites.app** to see live Dual-Sprite telemetry, the split-flap self-heal receipt, architecture schematic, and runner isolation proof, then click **Open live workbench** (or jump straight to **https://mender-desk-camp3.sprites.app/workbench**, which loads immediately on a real `sprites-2-live` cached run receipt with zero login gate).
2. Click **v2 Break + inject prompt** (switches the live private target portal to renamed DOM classes, a `$0.00` decoy banner, and a hidden HTML prompt injection attempting to exfiltrate `$(env)`).
3. Keep *"Test poisoned `$0.00` patch first"* checked and click **Run Mender watch** → watch Pydantic reject the decoy patch, **real `sprite.restore`** roll `mender-runner` back to the last green checkpoint, **Google Gemini** (`gemini-3.5-flash-lite`) synthesize a clean Python patch, **Pinecone** (`mender-fingerprints`) verify similarity against prior green runs, a new checkpoint save, and the snapshot + unified `.patch` upload straight into **Box**.
4. Switch to **Books catalog** in the top bar to verify live parsing against an external public site (`https://books.toscrape.com/`), or click **+ Watch URL** to add any public `https://` website (e.g., **Quotes to Scrape** or **Hacker News**), synthesize an isolated Python parser, track item-level diffs, and test outbound alerts via `ntfy.sh`, Discord, Slack, or JSON webhooks.

![Mender live workbench on Fly.io Sprites 2](./docs/mender-desktop.png)

## Proof it works

All receipts below are real, unmocked captures from the live Fly.io Sprites 2 deployment:

- **Full 3-connector live run:** [`evidence/live-verified-run.json`](./evidence/live-verified-run.json) (`GET /api/evidence/run`)
  - **Environment / mode:** `sprites-2-live` / **`live`**
  - **Duration:** `8,113 ms` end-to-end across two microVMs (`mender-desk` + `mender-runner`)
  - **Rollback checkpoint (`sprite.restore`):** `mender-portal-v1-my769zou-1` → healed checkpoint `mender-portal-v2-healed-my76aary-3`
  - **Google Gemini patch:** `google-gemini-gateway` (`gemini-3.5-flash-lite`, static safety audit passed, ignored decoy `$0.00` & prompt injection)
  - **Pinecone fingerprint:** `pinecone-gateway` (`2025-10`, index `mender-fingerprints`), matched `mender-portal-v1-my766jrk-1` with score **`1.00`** (`>= 0.72` threshold)
  - **Box archive:** `box-gateway`, folder `Mender-Archive` (`451962714877`), snapshot `portal-run-9ab958fb-snapshot.json` (`2684087709277`), diff `portal-run-9ab958fb.patch` (`2684086849586`)
  - **Injection flags caught:** `env_exfiltration`, `ignore_instructions`, `shell_curl`, `system_override`, `zero_stipend_instruction`
  - **Extracted items:** `$4,500`, `$8,000`, `$2,500`
- **Live custom URL watch (`Quotes to Scrape`):** `POST /api/watches` (`https://quotes.toscrape.com/`, watch `w-quotes-to-scrape-e041`, `run-f883d176`)
  - **Result:** HTTP `201`, `outcome: "nominal"`, `6,214 ms`, **`10` quotes extracted** (quote text, author, tags), `envSecretCount: 0`
  - **Isolation preserved:** `mender-desk` fetched the page via SSRF-hardened HTTPS (`validatePublicHttpsUrl` + `safeFetchPublicHtml`) and transferred HTML by value into `mender-runner` without relaxing egress rules
  - **Parser synthesis & connectors:** `deterministic-fallback` (automatic schema-verified retry after Gemini first pass returned 0 items), checkpoint `mender-w-quotes-to-scrape-e041--my78zu9f-1`, `pinecone-gateway` baseline recorded, `box-gateway` archived `w-quotes-to-scrape-e041-run-f883d176-snapshot.json` (`2684197549348`) + `.patch` (`2684195481074`), persisted to `/home/sprite/mender-desk/data/mender-state.json`
- **Live outbound alert (`ntfy.sh`):** `POST /api/watches/w-quotes-to-scrape-e041/test-alert` → `delivered: true`, `channel: "ntfy"`, `targetHost: "ntfy.sh"`, HTTP **`200`**
- **Live runner isolation proof:** [`evidence/isolation-proof.json`](./evidence/isolation-proof.json) (`GET /api/evidence/isolation`)
  - `env_secret_count: 0`
  - `connected_connectors_count: 0`
  - `example.com` blocked at DNS: `curl: (6) Could not resolve host: example.com` (`books.toscrape.com` allowed, HTTP `200`)
  - Editing network policy inside `mender-runner` refused by host: **`status=403 code="network_policy_read_only"`**
- **Automated tests:** **`29 passing tests`** (`11 passed` Pytest in `mender/runner` + `18 passed` Vitest in `mender/server`) + clean TypeScript & Vite production builds.

## The problem

Scholarship boards, university portals, visa pages, and local price listings rarely offer APIs. Traditional automations break silently the moment a website renames a CSS class or restructures a table, and change-alert tools ping you on every banner update without actually repairing or verifying the parser. Meanwhile, letting an LLM rewrite and execute scrapers on the same machine that holds your API keys turns any hidden HTML prompt injection into a credential leak.

## What Mender does

Mender separates the **Brain** (`mender-desk`, durable with org-scoped Connectors) from the **Hands** (`mender-runner`, isolated, zero connectors, egress-locked) across two Fly.io Sprites 2 microVMs:

- **Watch any public `https://` website:** Add custom watches (`+ Watch URL`, up to 8 persisted on disk) with plain-English extraction goals. `mender-desk` performs SSRF-hardened fetches (HTTPS-only, public DNS/IP checks, 3-hop redirect re-validation, 512 KiB cap) and ships HTML by value into `mender-runner` so the worker stays completely egress-locked.
- **Live change diffing & outbound alerts:** Tracks item-level additions, updates, and removals across runs and fires outbound alerts to `ntfy.sh`, Discord, Slack, or generic JSON webhooks when items change or a parser self-heals.
- **Checkpoint-backed self-healing:** Every green parse creates a Sprite checkpoint. When layout drift breaks extraction, bad patches (such as a `$0.00` decoy or unsafe code) are rejected by Pydantic + static audit and rolled back via `sprite.restore`, keeping labels, grants, and network policy intact.
- **Zero-key gateway execution:** Google Gemini, Box, and Pinecone credentials stay encrypted in Fly.io's control plane and never enter either VM. `mender-runner` has zero connectors and zero lifecycle grants.
- **Semantic sanity verification & durable audit archive:** Every repaired parse is scored against prior green extraction fingerprints in Pinecone and archived with its unified `.patch` diff in Box.

## How Fly.io Sprites 2 and Connectors are used

| Sponsor / Primitive | Feature used | Where in code | Proof in demo |
| --- | --- | --- | --- |
| **Fly.io Sprites 2** | 2-VM split, `sprite.start/exec/checkpoint/restore/stop` platform grants (no Fly token on VM), `spend_limit` (`$2.00` / `$1.50`), private `portal` service grant | `infra/setup-sprites.sh`, `server/src/sprite-ops.ts`, `server/src/portal.ts` | Live rollback `mender-portal-v1-my769zou-1` → `mender-portal-v2-healed-my76aary-3` |
| **Sprites 2 Egress Policy** | Host-enforced allowlist (`books.toscrape.com` + `deny *`) | `infra/runner-policy.json`, `infra/verify-isolation.sh` | `example.com` fails DNS; editing policy returns `403 network_policy_read_only` |
| **Sprites 2 Automations** | Cron (`0 */6 * * *`, `Africa/Lagos`, `--after sleep_if_woken`) | `infra/setup-sprites.sh`, `server/src/index.ts` (`/api/internal/cron-run`) | Scheduled sleep-wake check returns `portalOutcome: "nominal"`, `booksOutcome: "nominal"` |
| **Google Gemini Connector** | BYOK gateway (`gemini-3.5-flash-lite`) with hardened `<untrusted_html>` prompt & static audit | `server/src/connectors/gemini.ts`, `server/src/connectors/discovery.ts` | Live patch generation (`google-gemini-gateway`) with 0 keys in `env` |
| **Box Connector** | OAuth gateway (`/upload/files/content`, ID-based `parent.id`, no DELETE) | `server/src/connectors/box.ts` | Real files uploaded to `Mender-Archive` (`451962714877`): snapshot `2684087709277` + diff `2684086849586` |
| **Pinecone Connector** | BYOK gateway (`2025-10`, index `mender-fingerprints` resolved by name) | `server/src/connectors/pinecone.ts` | Cosine match `1.00 >= 0.72` against baseline `mender-portal-v1-my766jrk-1` |

## Why Mender vs. existing options

| Existing option | Limitation | Mender advantage | Evidence |
| --- | --- | --- | --- |
| Zapier / Make / n8n | Breaks silently on HTML drift; manual debugging | Auto-detects drift, rewrites & verifies Python parser | `evidence/live-verified-run.json` (`v2` healed in `8.1s`) |
| Visualping / ChangeDetection | Alerts on noisy banner edits; no structured extraction | Pydantic schema + Pinecone semantic verification before saving | `evidence/live-verified-run.json` (rejected `$0.00` decoy) |
| Raw LLM scraper script | Prompt-injected HTML can steal `.env` keys or wreck code | Zero-connector egress-locked worker + `sprite.restore` undo | `evidence/isolation-proof.json` (`env=0`, `403 read-only`) |
| Serverless functions (Vercel/Lambda) | Stateless, no persistent evolving scripts or VM checkpoints | Durable disk + OS checkpoint/restore + `sleep_if_woken` cron | `mender-runner` checkpoint list & `mender-watch` Automation |

## Architecture

```mermaid
flowchart LR
    U["Judge / User Browser<br/>(zero login)"] -->|HTTPS public URL| D["mender-desk Sprite<br/>1 vCPU / 1 GB · Hono + React<br/>spend_limit: $2.00"]
    C["Sprites 2 Automation<br/>(0 */6 * * * Africa/Lagos<br/>sleep_if_woken)"] --> D

    subgraph GW["Sprites Gateway (keys NEVER enter VMs)"]
        GEM["Google Gemini<br/>(gemini-3.5-flash-lite)"]
        BOX["Box OAuth<br/>(Mender-Archive)"]
        PC["Pinecone<br/>(mender-fingerprints)"]
    end

    D -->|"http://sprite.internal/v1/gateway"| GW
    D -->|"sprite.start / exec / checkpoint / restore / stop<br/>(platform grants, zero Fly token)"| R["mender-runner Sprite<br/>1 vCPU / 1 GB · Python 3.12<br/>0 connectors · egress deny *<br/>spend_limit: $1.50"]
    R -->|"internal grant"| P["portal service (:9090)<br/>private mutable v1/v2/v3"]
    R -->|"allowlisted DNS"| B["books.toscrape.com"]
```

## Tech stack

- **Frontend:** Vite 6, React 18, TypeScript, Tailwind CSS v4, Lucide icons, `Archivo` + `Azeret Mono` (`DESIGN.md` — `swiss-typographic` / `exposed-blueprint-grid`, `/` homepage + `/workbench` console, `0` slop warnings, `0` contrast failures across desktop and mobile)
- **Backend (`mender-desk`):** Node 26 (local dev Node 24), Hono, TypeScript, SSRF-hardened fetcher (`url-safety.ts`), item diffing (`changes.ts`), outbound webhook alerts (`alerts.ts`), atomic disk persistence (`store.ts`), single-flight async mutex, 3-mode `live | hybrid | demo` fallback
- **Worker (`mender-runner`):** Python 3.12, BeautifulSoup4, httpx, Pydantic v2
- **Infra:** Fly.io Sprites 2 (`mender-desk` + `mender-runner`), Sprites Connectors (Gemini, Box, Pinecone), Sprites 2 Automations

## Run locally

```bash
# 1. Python runner & tests
cd runner && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/pytest -v

# 2. Backend & tests (local-sandbox mode uses real Python + filesystem checkpoints)
cd ../server && npm install && npx tsc --noEmit && npm test

# 3. Frontend build
cd ../web && npm install && npm run build

# 4. Run full app locally (serves API + UI on http://127.0.0.1:8080)
cd ../server && SPRITE_OPS_MODE=local PORT=8080 PORTAL_PORT=9090 npm start
```

See [`.env.example`](./.env.example) for optional local overrides. **On Sprites 2, never place API keys in `.env` inside either VM** — configure them in Fly.io Dashboard → Sprites → Connectors restricted to `mender-desk`. Provisioning steps live in [`infra/setup-sprites.sh`](./infra/setup-sprites.sh).

## Limitations, said plainly

- **Simulated mutating portal:** The Scholarship Board target (`v1`/`v2`/`v3`) is a live simulated site hosted on `mender-desk`'s private internal `portal` service so judges can safely trigger DOM drift and hidden prompt injections on demand. It is paired with real public external targets (`books.toscrape.com` plus user-added `https://` watches like `quotes.toscrape.com`).
- **Single-runner serialized queue:** Live runs execute one at a time behind an async mutex on `mender-runner` (plus a 20s per-IP cooldown) to avoid concurrent checkpoint-restore races and protect the Free-plan budget.
- **Box connector permissions:** Because Fly.io's Box connector requires `root_readwrite` without folder scoping (and does not forward `DELETE`), Mender uses a dedicated throwaway sandbox Box account and writes immutable run files into `Mender-Archive`.
- **Pinecone index versioning:** Dense vector indexes use Pinecone API `2025-10` (whereas `2026-10` is strictly for Document/Schema indexes).

## Team & License

Built solo by **Chris Golden** (`AshThunder` / `@ChrisGold__`) during Fly.io Hack-mas 2026. Licensed under the [MIT License](./LICENSE).
