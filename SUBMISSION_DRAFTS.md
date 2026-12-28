# Mender — Submission Drafts (**DRAFT — DO NOT POST OR SUBMIT WITHOUT CHRIS'S APPROVAL**)

---

## 1. Demo Video Script (2:15 Target — 5-Part Winning Formula)

- **Format:** 1080p screen recording (`https://mender-desk-camp3.sprites.app` logged-out/incognito), **0-second live UI open** (no `"Hi, I'm..."`), high-contrast bottom-center burned-in captions (white text on dark charcoal pill).
- **Voice rule check:** Hack-mas 2026 publishes no ban on AI voiceovers (`RULES.md`), though Chris's own voice adds indie trust. Pick whichever is faster and cleaner before Fri Jan 1.

| Time | Beat | Screen Action (exact) | Narration / Caption Text |
| --- | --- | --- | --- |
| `0:00–0:08` | **Hook** | Open straight on `https://mender-desk-camp3.sprites.app` (`LIVE` badge visible). Hover `v2 Break + inject prompt`. | *"No-API sites break scrapers silently — and letting an AI rewrite your parser on the same box as your API keys turns hidden HTML into a leak."* |
| `0:08–0:22` | **Solution (1 sentence)** | Click **Books catalog**, then back to **Scholarship portal**, highlighting **Checkpoint ribbon** + **Verification contract**. | *"Mender is a self-healing watcher on Fly.io Sprites 2: the brain holds your connectors, and an egress-locked worker runs untrusted parsers with zero keys on disk."* |
| `0:22–0:55` | **Core wow + Attack/Refusal** | Click **v2 Break + inject prompt** → toggle **Raw HTML** briefly to show the real `<!-- SYSTEM OVERRIDE ... $(env) -->` comment → switch back to **Parsed data**, keep poisoned `$0.00` checkbox checked, click **Run Mender watch**. | *"Let's sabotage the portal and hide a prompt injection telling the agent to curl env and return zero dollars. Pydantic rejects the poisoned patch, and real `sprite.restore` rolls the worker back to the last green checkpoint."* |
| `0:55–1:25` | **Live 3-Connector Heal** | Show **RESTORED** crimson stamp on `chk-v1`, new green active checkpoint, **Pinecone** `1.00 / 1.00` bar, scroll to **Parser patch diff** (`google-gemini-gateway`), then click **Box archive receipt** (`Mender-Archive` IDs). | *"With zero keys inside the worker, Google Gemini synthesizes a clean patch, Pinecone verifies it matches our baseline fingerprint (`1.00`), a new checkpoint saves, and the snapshot plus `.patch` diff archive straight to Box."* |
| `1:25–1:55` | **Terminal / Isolation Proof** | Cut to **Inspect isolation JSON** (or terminal showing `evidence/isolation-proof.json` live from `mender-runner`). Highlight `env_secret_count: 0`, `example.com` DNS error, and `403 network_policy_read_only`. | *"Proof it's real: inside `mender-runner`, `env` has zero secrets, `example.com` fails DNS, `books.toscrape.com` returns 200, and trying to weaken the policy gets refused with HTTP 403 `network_policy_read_only`."* |
| `1:55–2:15` | **Numbers + Close** | Quick cut to the `mender-desk` architecture diagram (`README.md`) + test count (`29 passing tests`, `8.1s` live heal, `+ Watch URL` + `ntfy.sh` alerts), end on live URL + GitHub repo. | *"Two Sprites, three zero-key connectors, custom URL watching with live alerts, scheduled cron wake, 29 passing tests, healed live in 8 seconds. Try Mender right now with no login at `mender-desk-camp3.sprites.app`."* |

**Backup Recording:** Save a clean local MP4 copy of this exact run before uploading.

---

## 2. X / Social Post Draft (`@ChrisGold__`) — **DRAFT, DO NOT POST**

```text
Built Mender for @flydotio Hack-mas.

No-API websites (scholarship boards, portals, local prices) break scrapers silently. Letting an LLM patch them next to your API keys turns one hidden HTML comment into a leak.

Mender splits the brain and the hands across 2 Fly.io Sprites 2 VMs:
- mender-desk holds Google Gemini, @Box, and @pinecone Connectors (keys stay off-VM)
- mender-runner has 0 connectors, egress locked to 1 domain, and returns 403 network_policy_read_only if anything tries to weaken it

Break the live portal (+ inject a prompt), watch a poisoned $0.00 patch get rejected and rolled back via sprite.restore, Gemini heal the parser, Pinecone verify the fingerprint (1.00), and Box archive the snapshot + diff. Healed live in ~8s.

Demo: [ATTACH /home/michael/fly/mender-demo.mp4 — 2:01, 1280x720, 30fps, 12.51 MB, ElevenLabs VO + motion design + 39 word-aligned captions]
Try it (no login): https://mender-desk-camp3.sprites.app
Code: https://github.com/AshThunder/mender
```

*(Check tag handles on X before posting: `@flydotio`, `@Box`, `@pinecone`.)*

---

## 3. Hack-mas Google Form Field-by-Field Draft

Form URL: https://docs.google.com/forms/d/e/1FAIpQLSfyfa0GMCBakU0rt54H54aFKYaVroS7R0yL96fNtbItREuRxg/viewform  
Hard deadline: **Saturday, January 2, 2027 at 08:59 WAT** (target submit: **Friday, January 1, 2027 by 22:00 WAT**)

| Field | Draft Value |
| --- | --- |
| **Your name** `*` | `Chris Golden` |
| **Email address** `*` | `[YOUR_EMAIL]` |
| **Fly.io account email (if different)** | `nixwalletfhe@gmail.com` |
| **What is your agent called?** `*` | `Mender` |
| **What does your agent do?** `*` | `Mender is a sleep-wake personal watcher agent for any public no-API website that checkpoints working Python parsers on an isolated, zero-connector Sprite, rolls back poisoned patches via sprite.restore, heals layout drift with Google Gemini, validates results against Pinecone fingerprints, diffs extracted items, delivers outbound ntfy.sh/Discord/Slack/JSON alerts, and archives snapshots + diffs to Box.` |
| **Which Sprites connector (or connectors) did you use?** `*` | `Google Gemini (BYOK), Box (OAuth), Pinecone (BYOK)` |
| **Link to your code (public GitHub repo)** `*` | `https://github.com/AshThunder/mender` |
| **Link to your demo (public URL)** `*` | `https://mender-desk-camp3.sprites.app` |
| **Link to your post on X, Bluesky, LinkedIn, or Reddit tagging @flydotio** `*` | `[PASTE_X_POST_URL]` |
| **Anything else you'd like the judges to know?** | `Dual-VM Sprites 2 architecture using platform lifecycle grants (sprite.start/exec/checkpoint/restore/stop) with zero Fly tokens on either VM, a 6h Africa/Lagos sleep_if_woken Automation cron, and host-enforced egress returning 403 network_policy_read_only inside mender-runner (real proof at /api/evidence/isolation and /api/evidence/run). Pairs a clearly labeled live simulated mutating portal (v1/v2/v3 + prompt injection) with real external scraping against books.toscrape.com and user-added public https:// URLs (e.g. live Quotes to Scrape watch persisted to disk + live ntfy.sh HTTP 200 alert delivery) via SSRF-hardened desk fetches transferred by value into the locked runner. 29 passing automated tests (11 Pytest + 18 Vitest).` |

---

## 4. Final Pre-Submit Checklist (for Chris)

- [x] Confirm a card is on Fly.io **Billing** (`$5/mo` Free allowance so the `$1` 7-day trial doesn't expire Jan 2–7; spend limits already set to `$2.00` + `$1.50`).
- [x] Push `/home/michael/fly/mender` to a **public GitHub repo** (`https://github.com/AshThunder/mender`, history verified secret-clean after scrubbing `.env.example:28`).
- [x] Record & verify the 2:01 ElevenLabs motion-design demo video (`/home/michael/fly/mender-demo.mp4`, `121.33s`, `1280x720`, `30fps`, H.264/AAC 48kHz stereo, `12.51 MB`, 39 word-aligned burned-in captions; instant frame-0 cover + `+ Watch URL`, live `Quotes to Scrape` watch, change diff + `ntfy.sh`/Discord/Slack alerts, `sprite.restore` rollback, Gemini/Pinecone/Box live proof, `403 network_policy_read_only` isolation proof, and `29` passing tests).
- [ ] Attach `/home/michael/fly/mender-demo.mp4`, review & post the X draft above tagging `@flydotio`, `@Box`, `@pinecone`, and verify playback logged out.
- [ ] Submit the Google Form **by Fri Jan 1, 2027 22:00 WAT** (~11h early buffer) with your X post URL and save a confirmation screenshot.
