# DESIGN — Mender

## 5-Line Art Direction Pitch

- **Referents:** Swiss Federal Railways (SBB) mechanical split-flap departure board + 1978 Bell Labs xerographic technical service binder (uncoated archival bond paper with crimson ink fault stamps and blueprint hairline rules)
- **Layout:** `exposed-blueprint-grid` — compact 48px command bar over a seamless `7/5` hairline-ruled operational workbench (mutable target HTML & controls on left; live self-healing pipeline, checkpoint ribbon, and diff drawer on right), anchored by a `4/4/4` evidence & isolation receipt strip below
- **Palette:** `light` (`archival-chalk`) — Canvas `#F6F5F0`, Ink `#141619`, Fault/Rollback Signal `#C5301E` (paired strictly with nominal pine `#166534` and caution amber `#92400E` for operational state)
- **Typography:** Structure A — `Archivo` (`400`, `500`, `600`, `700`) for display & UI + `Azeret Mono` (`400`, `500`) strictly for checkpoint IDs, `parser.py` diffs, HTTP `403` outputs, and `tabular-nums` prices/timestamps
- **Signature Detail:** Split-flap checkpoint & fault ribbon that stamps rolled-back checkpoint IDs with a crisp crimson `RESTORED` strike-through beside the live unified code diff and verified Pinecone fingerprint similarity meter

---

## 1. Product Context & 7-Axis Dials

- **Product Mode:** Operate / Decide
- **Framework / Stack:** Vite + React + TypeScript + Tailwind CSS v4 (served by Hono on Node 24)
- **Archetype:** `swiss-typographic`
- **Polarity:** `light`
- **Background Hue:** `archival-chalk`
- **Display Font:** `Archivo`
- **Layout:** `exposed-blueprint-grid`
- **Surface:** `hairline-flat`
- **Motion:** `STATIC-CRISP`
- **Density:** `4` (compact operational precision; zero marketing fluff above the fold)
- **Corner Geometry:** `2px` architectural (concentric inner `1px–2px`; never rounded SaaS pills)

### Diversity Delta (vs. Recent Ledger)
- **Checked against:** Last 2 entries in `diversity-ledger.mjs check` (`talking-drum-lagos-echo`: `chiaroscuro-gallery` / `chromatic` / `deep-indigo` / `Piazzolla` / `full-viewport-stage`; `relic-smuggler-customs-2099`: `industrial-instrument` / `dark` / `olive-slate-steel` / `Schibsted Grotesk` / `instrument-multipane`).
- **Explicit divergence:** Shifts completely to a **light archival-chalk** canvas with `swiss-typographic` `hairline-flat` rules, `Archivo` + `Azeret Mono` typography, and an `exposed-blueprint-grid` workbench — zero overlap on display font, polarity, background hue, layout, surface, or archetype.

---

## 2. Color Tokens (OKLCH + Hex Fallbacks & Contrast)

| Role | Token | OKLCH | Hex | Contrast Target |
| :--- | :--- | :--- | :--- | :--- |
| Canvas | `--bg` | `oklch(0.968 0.007 85)` | `#F6F5F0` | Base ground (60%) |
| Surface 1 | `--surface-1` | `oklch(1.000 0.000 0)` | `#FFFFFF` | Active pane / code sheet |
| Surface 2 | `--surface-2` | `oklch(0.935 0.010 85)` | `#ECEAE2` | Recessed header / table head |
| Border Subtle | `--border-subtle` | `oklch(0.865 0.012 85)` | `#D8D5CA` | `1px` blueprint gridlines |
| Border Strong | `--border-strong` | `oklch(0.660 0.014 85)` | `#969287` | Active control / divider edge |
| Ink Primary | `--ink-primary` | `oklch(0.195 0.008 250)` | `#141619` | `16.4:1` on `--bg` |
| Ink Secondary | `--ink-secondary` | `oklch(0.375 0.012 250)` | `#3E434A` | `9.2:1` on `--bg` |
| Ink Muted | `--ink-muted` | `oklch(0.425 0.012 250)` | `#4B5058` | `7.3:1` on `--bg` |
| Signal / Fault | `--accent` | `oklch(0.505 0.195 27)` | `#C5301E` | `5.3:1` on `#FFFFFF` / `4.9:1` on `--bg` |
| Ink on Accent | `--accent-ink` | `oklch(0.990 0.003 85)` | `#FDFCFA` | `5.2:1` on `--accent` |
| Nominal / OK | `--status-ok` | `oklch(0.445 0.130 148)` | `#166534` | `6.6:1` on `#FFFFFF` |
| Caution / Drift | `--status-warn` | `oklch(0.485 0.130 68)` | `#92400E` | `6.4:1` on `#FFFFFF` |

*(Never encode state by color alone — always pair color with status labels like `NOMINAL`, `DRIFT`, `RESTORED`, `BLOCKED`, `CACHED`, or `LIVE`.)*

---

## 3. Typography System & Font Loading

- **Structure:** Structure A — single-family grotesque (`Archivo`) + functional technical mono (`Azeret Mono`)
- **Display & UI:** `Archivo` (weights `400`, `500`, `600`, `700`) — display tracking `-0.03em`, line-height `1.04`; UI/body line-height `1.5`, measure `58–68ch` on explanatory copy
- **Mono / Telemetry:** `Azeret Mono` (weights `400`, `500`) — used strictly for checkpoint IDs, unified Python diffs, HTTP `403` security proofs, and `font-variant-numeric: tabular-nums lining-nums` prices/timestamps
- **Synthesis Guard:** `font-synthesis-weight: none; font-synthesis-style: none;`
- **Loading Strategy:** Preconnected Google Fonts `<link>` loading exact weights (`Archivo:wght@400;500;600;700` & `Azeret+Mono:wght@400;500`) with `display=swap` and clean metric fallbacks (`ui-sans-serif, system-ui, sans-serif` / `ui-monospace, monospace`)
- **Scale:** Page Title `clamp(1.75rem, 2.8vw, 2.5rem)`, Section Head `clamp(1rem, 1.4vw, 1.15rem)`, Body `0.9375rem` (`15px`), Input mobile floor `max(1rem, 16px)`, Meta `0.75rem` (`12px`)

---

## 4. Layout & Section Rhythm Wireframe

### Pass 1 — Desktop (`1280×800`) Wireframe
```
+----------------------------------------------------------------------+
| Mender · [Portal] [Books]  |  Mode: CACHED/LIVE  | Run Mender watch  |  48px
+-------------------------------------------+--------------------------+
|  Target preview (7 cols, Surface 1)       |  Repair timeline (5 cols)|
|  [v1 Clean] [v2 Break+Inject] [v3 Table]  |  Split-flap checkpoint   |
|  ---------------------------------------  |  ribbon + Pinecone bar   |
|  Live scholarship rows / books table      |  Step log & rollback     |
|  (or raw HTML showing injected comment)   |  status (no login gate)  |
+-------------------------------------------+--------------------------+
|  Unified parser diff & security proof drawer (full-width ruled band) |
+----------------------+-----------------------+-----------------------+
| Box archive receipt  | Pinecone fingerprint  | Runner isolation      |  4/4/4
| folder/file/hash     | similarity & 2026-10  | env=0 · DNS · 403     |
+----------------------+-----------------------+-----------------------+
```

1. **Header (`48px`, `--surface-2`, `1px` bottom rule):** Brand wordmark `Mender`, target switcher (`Portal` / `Books`), active mode indicator (`CACHED` or `LIVE` or `HYBRID`), primary action button (`Run Mender watch`).
2. **Band 1 — `7/5` Operational Workbench (`exposed-blueprint-grid`, `gap: 1px; background: var(--border-subtle)`):** Left cell previews the watched site (`v1 Clean`, `v2 Break + inject`, `v3 Table shift`, plus raw HTML toggle exposing the real hidden prompt injection). Right cell shows the live self-healing step sequence, the **Split-Flap Checkpoint & Fault Ribbon**, and the Pinecone fingerprint match score.
3. **Band 2 — Full-Width Ruled Diff & Replay Band (`--surface-1`):** Expandable unified diff of `parser_portal.py` / `parser_books.py` showing rejected bad patch vs. verified clean patch, with `1px` hairline row separators and `Azeret Mono`.
4. **Band 3 — `4/4/4` Verifiable Evidence Strip (`--bg`):** Three hairline-divided proof cells (Box Archive, Pinecone Fingerprint, Runner Isolation `env=0` + `403 network_policy_read_only`) linking directly to `evidence/` JSON receipts. Honest simulation badge states clearly when showing cached or local-sandbox data.
5. **Footer (compact `1px` top rule):** Repo link, Sprites 2 architecture summary (`2/3` Free-plan Sprites), honest limitation note.

- **Mobile (`390×844`) Plan:** Zero horizontal overflow (`scrollWidth <= innerWidth`). `7/5` workbench collapses to a segmented tab switch (`Target` / `Pipeline`) + stacked single-column receipts below. Primary controls `>= 44×44px`, inputs `>= 16px`, `min-h-dvh`, `safe-area-inset-*`.

---

## 5. Component, Surface & Engineering Rules

- **Primary Action (`Run Mender watch`):** Solid `--ink-primary` fill with `--surface-1` ink (`2px` radius); on active fault state transitions cleanly to `--accent` (`#C5301E`) only for destructive/rollback triggers (`Break portal`). `@media (hover: hover)` guards hover fills; `:active` applies `translateY(1px)` detent; `:focus-visible` uses `2px solid var(--accent); outline-offset: 2px`.
- **Containment Discipline:** Zero nested cards (`max 1` containment level). Shared `1px` outer grid rules (`gap: 1px`) replace floating drop-shadow boxes.
- **Primitives & Focus:** Single primitive layer using native `<button>`, `<dialog>`, and Radix Tabs/Collapsible (if needed); `scroll-margin-top: calc(48px + 1rem)` for `WCAG 2.4.11`. Browser chrome styled (`color-scheme: light`, `::selection` in `#C5301E`/`#FDFCFA`, `caret-color: var(--accent)`, `text-underline-offset: 0.18em`).
- **States:** Explicit empty (no run yet -> single `Run Mender watch` CTA), loading (layout-matched tabular step progress, zero CLS), error (non-apologetic inline diagnosis + retry or switch to cached replay), and honest demo/cached disclaimer ribbon.
- **Motion & Reduced Motion (`STATIC-CRISP`):** `100–140ms` `cubic-bezier(0.2, 0, 0, 1)` relay snaps on state/border changes; zero bounce, zero floating blobs, zero entrance delays on data tables. `@media (prefers-reduced-motion: reduce)` removes transforms/travel while preserving brief `120ms` opacity/color feedback.

---

## 6. The One Unforgettable Signature Detail

- **Split-Flap Checkpoint & Fault Ribbon:** Positioned at the top of the right-hand pipeline pane. Each checkpoint ID renders as a crisp `2px`-bordered archival ticket (`chk-001`, `chk-002`). When a poisoned patch fails Pydantic or Pinecone checks, the ribbon physically stamps a crimson **`RESTORED`** strike-through across the bad attempt, slides focus back to the last green checkpoint ticket, and anchors the verified Pinecone cosine similarity meter directly beside the unified code diff.

---

## 7. Project-Specific "Do NOT Do" List

- Do NOT use dark neon cybersecurity matrices, green Matrix rain, purple/indigo AI gradients, or glowing orbs.
- Do NOT drop a generic marketing hero above the workbench — open straight into the working tool (`Operate / Decide` mode) with zero login gate.
- Do NOT put bordered rounded cards inside bordered rounded cards or add thick one-sided rounded accent stripes (`border-l-4 rounded-xl`).
- Do NOT stamp unmotivated ALL-CAPS eyebrows above headings, non-sequential `01/02/03` badges, trailing `→` arrows, or blanket `0.01ms !important` reduced-motion kills.
- Do NOT claim simulated `portal` data or `local-sandbox` receipts are live third-party production runs — label every mode plainly.
