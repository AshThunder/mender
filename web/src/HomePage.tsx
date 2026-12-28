import { useMemo } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { AppStatePayload, PipelineStep, StepStatus } from "./types";

const STEP_META: Record<StepStatus, { label: string; colorClass: string; bgClass: string }> = {
  ok: {
    label: "OK",
    colorClass: "text-[var(--status-ok)]",
    bgClass: "bg-[var(--status-ok-tint)] border-[var(--status-ok)]",
  },
  warn: {
    label: "WARN",
    colorClass: "text-[var(--status-warn)]",
    bgClass: "bg-[var(--status-warn-tint)] border-[var(--status-warn)]",
  },
  fault: {
    label: "FAULT",
    colorClass: "text-[var(--accent)]",
    bgClass: "bg-[var(--accent-tint)] border-[var(--accent)]",
  },
  restored: {
    label: "RESTORED",
    colorClass: "text-[var(--accent)]",
    bgClass: "bg-[var(--accent-tint)] border-[var(--accent)]",
  },
  blocked: {
    label: "BLOCKED",
    colorClass: "text-[var(--status-warn)]",
    bgClass: "bg-[var(--status-warn-tint)] border-[var(--status-warn)]",
  },
  info: {
    label: "LOCAL",
    colorClass: "text-[var(--ink-secondary)]",
    bgClass: "bg-[var(--surface-2)] border-[var(--border-strong)]",
  },
};

function selectPreviewSteps(steps: PipelineStep[]): PipelineStep[] {
  if (steps.length <= 4) return steps;
  const faultStep = steps.find((s) => s.status === "fault");
  const blockedStep = steps.find((s) => s.status === "blocked");
  const restoredStep = steps.find((s) => s.status === "restored");
  const okStep =
    [...steps].reverse().find((s) => s.label.toLowerCase().includes("box") && s.status === "ok") ??
    steps.find((s) => s.label.toLowerCase().includes("patch") && s.status === "ok") ??
    [...steps].reverse().find((s) => s.status === "ok");

  const picked: PipelineStep[] = [];
  for (const candidate of [faultStep, blockedStep, restoredStep, okStep]) {
    if (candidate && !picked.some((p) => p.id === candidate.id)) {
      picked.push(candidate);
    }
  }
  if (picked.length < 4) {
    for (const s of steps) {
      if (!picked.some((p) => p.id === s.id)) picked.push(s);
      if (picked.length === 4) break;
    }
  }
  return picked;
}

const SCOPE_ROWS: Array<{
  component: string;
  mode: "LIVE" | "SIMULATED";
  detail: string;
}> = [
  {
    component: "2 Fly.io Sprites microVMs",
    mode: "LIVE",
    detail: "mender-desk (brain) + mender-runner (isolated worker)",
  },
  {
    component: "3 off-VM connectors",
    mode: "LIVE",
    detail: "Google Gemini, Box OAuth, Pinecone via Sprites Gateway",
  },
  {
    component: "Checkpoint + sprite.restore",
    mode: "LIVE",
    detail: "Rewinds worker filesystem while keeping policy immutable",
  },
  {
    component: "HTTP 403 egress lock",
    mode: "LIVE",
    detail: "example.com DNS fails; runner policy edit denied read-only",
  },
  {
    component: "books.toscrape.com target",
    mode: "LIVE",
    detail: "Real external HTML fetched under host allowlist",
  },
  {
    component: "Custom URL watches + alerts",
    mode: "LIVE",
    detail: "Any public HTTPS page; ntfy.sh, Discord, Slack, JSON",
  },
  {
    component: "6-hour sleep-wake cron",
    mode: "LIVE",
    detail: "Runs scheduled checks in Africa/Lagos timezone",
  },
  {
    component: "Scholarship portal v1/v2/v3",
    mode: "SIMULATED",
    detail: "Private target so judges can safely trigger drift and injection",
  },
];

export interface HomePageProps {
  state: AppStatePayload | null;
  loadingInitial: boolean;
  onOpenWorkbench: (opts?: { target?: string; openCreator?: boolean }) => void;
}

export default function HomePage({ state, loadingInitial, onOpenWorkbench }: HomePageProps) {
  const previewRun = state?.lastRuns?.portal ?? state?.cachedReceipt ?? null;
  const isolation = state?.isolationProof ?? null;
  const connectedCount = state?.connectors.filter((c) => c.status === "connected").length ?? 0;
  const watchCount = state?.watches.length ?? 2;

  const statusLabel = useMemo(() => {
    if (!state) return "LOCAL";
    if (state.environment === "sprites-2-live" && connectedCount === 3) return "LIVE";
    if (state.environment === "sprites-2-live") return "HYBRID";
    return "LOCAL";
  }, [state, connectedCount]);

  const previewSteps = useMemo(() => {
    return previewRun ? selectPreviewSteps(previewRun.steps) : [];
  }, [previewRun]);

  const previewCheckpoints = useMemo(() => {
    if (!previewRun?.checkpoints.length) return [];
    return previewRun.checkpoints.slice(-3);
  }, [previewRun]);

  const formattedDuration = previewRun
    ? `${previewRun.durationMs.toLocaleString("en-US")} ms`
    : "pending";

  const envLabel = previewRun?.environment ?? state?.environment ?? "local-sandbox";

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg)] text-[var(--ink-primary)]">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Sticky 48px Command Header */}
      <header
        className="sticky top-0 z-[var(--z-sticky)] border-b border-[var(--border-subtle)] bg-[var(--surface-2)]"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5 sm:py-1.5 sm:min-h-[48px]">
          <div className="flex items-center gap-x-2 sm:gap-x-3 min-w-0">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                window.scrollTo({ top: 0 });
              }}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center text-[1.125rem] font-bold tracking-[-0.03em] leading-none text-[var(--ink-primary)] no-underline shrink-0"
            >
              Mender
            </a>
            <span className="hidden h-4 w-px bg-[var(--border-strong)] sm:inline-block shrink-0" aria-hidden="true" />
            <nav aria-label="Primary navigation" className="flex items-center gap-0.5 sm:gap-1 min-w-0">
              <a
                href="#architecture"
                className="btn-relay btn-ghost hidden md:inline-flex min-h-[36px] items-center px-2.5 text-[13px] font-medium text-[var(--ink-secondary)] no-underline rounded-[2px] border border-transparent"
              >
                Architecture
              </a>
              <a
                href="#security"
                className="btn-relay btn-ghost hidden md:inline-flex min-h-[36px] items-center px-2.5 text-[13px] font-medium text-[var(--ink-secondary)] no-underline rounded-[2px] border border-transparent"
              >
                Security proof
              </a>
              <button
                type="button"
                onClick={() => onOpenWorkbench()}
                className="btn-relay btn-ghost hidden sm:inline-flex min-h-[36px] items-center px-2.5 text-[13px] font-medium text-[var(--ink-primary)] rounded-[2px] border border-transparent cursor-pointer"
              >
                Workbench
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono-tech inline-flex min-h-[36px] sm:min-h-[30px] items-center gap-1.5 border border-[var(--border-strong)] bg-[var(--surface-1)] px-2 py-1 text-[11px] font-medium tracking-[0.04em] text-[var(--ink-primary)] rounded-[2px]">
              <span
                className={`inline-block h-2 w-2 rounded-[1px] ${
                  statusLabel === "LIVE"
                    ? "bg-[var(--status-ok)]"
                    : statusLabel === "HYBRID"
                      ? "bg-[var(--status-warn)]"
                      : "bg-[var(--ink-secondary)]"
                }`}
                aria-hidden="true"
              />
              {statusLabel}
            </span>

            <button
              type="button"
              onClick={() => onOpenWorkbench()}
              className="btn-relay btn-primary inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center rounded-[2px] bg-[var(--ink-primary)] px-3 sm:px-3.5 text-[13px] font-semibold text-[var(--surface-1)] cursor-pointer whitespace-nowrap"
            >
              Open live workbench
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1">
        {/* Band 1: Asymmetric 7/5 Editorial Hero */}
        <section
          aria-label="Mender overview"
          className="blueprint-grid md:grid-cols-12 md:border-x md:border-[var(--border-subtle)] border-t-0"
        >
          {/* Left 7 Cols: Editorial Claim, Actions, 4-Cell Live Telemetry */}
          <div className="bg-[var(--surface-1)] md:col-span-7 flex flex-col justify-between min-w-0">
            <div className="p-5 sm:p-7 lg:p-8 flex flex-col gap-5">
              <h1
                className="m-0 font-bold tracking-[-0.035em] leading-[1.04] text-[var(--ink-primary)] max-w-[19ch]"
                style={{ fontSize: "clamp(2rem, 3.6vw, 3.1rem)" }}
              >
                Self-healing web watchers that never hold your API keys.
              </h1>

              <p className="m-0 text-[15px] sm:text-[16px] leading-[1.55] text-[var(--ink-secondary)] max-w-[56ch]">
                Monitor any public HTML website on a 6-hour sleep-wake schedule. When layout drift or hidden prompt
                injections break a parser, Mender rolls back the worker with{" "}
                <code className="font-mono-tech text-[14px] text-[var(--ink-primary)]">sprite.restore</code>, repairs it
                off-VM with Google Gemini, verifies against Pinecone fingerprints, archives to Box, and sends live
                alerts.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenWorkbench()}
                  className="btn-relay btn-primary inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center rounded-[2px] bg-[var(--ink-primary)] px-4 text-[14px] font-semibold text-[var(--surface-1)] cursor-pointer"
                >
                  Open live workbench
                </button>
                <button
                  type="button"
                  onClick={() => onOpenWorkbench({ target: "portal" })}
                  className="btn-relay btn-fault-outline inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[2px] border border-[var(--accent)] bg-[var(--surface-1)] px-4 text-[14px] font-semibold text-[var(--accent)] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Try break and heal demo
                </button>
                <button
                  type="button"
                  onClick={() => onOpenWorkbench({ openCreator: true })}
                  className="btn-relay btn-ghost inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-1)] px-4 text-[14px] font-medium text-[var(--ink-primary)] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Watch any URL
                </button>
              </div>
            </div>

            {/* Bottom hairline 4-cell live telemetry strip */}
            <dl className="m-0 grid grid-cols-2 sm:grid-cols-4 border-t border-[var(--border-subtle)] bg-[var(--bg)]">
              <div className="p-3.5 sm:p-4 border-b sm:border-b-0 border-r border-[var(--border-subtle)] min-w-0">
                <dt className="text-[12px] text-[var(--ink-muted)]">Sprites 2 VMs</dt>
                <dd className="m-0 mt-1 font-mono-tech text-[14px] font-medium text-[var(--ink-primary)]">
                  2 isolated
                </dd>
              </div>
              <div className="p-3.5 sm:p-4 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] min-w-0">
                <dt className="text-[12px] text-[var(--ink-muted)]">Off-VM connectors</dt>
                <dd className="m-0 mt-1 font-mono-tech text-[14px] font-medium text-[var(--ink-primary)]">
                  {connectedCount}/3 live
                </dd>
              </div>
              <div className="p-3.5 sm:p-4 border-r border-[var(--border-subtle)] min-w-0">
                <dt className="text-[12px] text-[var(--ink-muted)]">Worker env secrets</dt>
                <dd className="m-0 mt-1 font-mono-tech text-[14px] font-medium text-[var(--status-ok)]">
                  {isolation?.env_secret_count ?? 0} on disk
                </dd>
              </div>
              <div className="p-3.5 sm:p-4 min-w-0">
                <dt className="text-[12px] text-[var(--ink-muted)]">Active watches</dt>
                <dd className="m-0 mt-1 font-mono-tech text-[14px] font-medium text-[var(--ink-primary)]">
                  {watchCount} targets
                </dd>
              </div>
            </dl>
          </div>

          {/* Right 5 Cols: Mechanical SBB Split-Flap Telemetry Panel */}
          <aside
            aria-label="Latest verified self-heal receipt"
            className="bg-[var(--bg)] p-5 sm:p-6 md:col-span-5 flex flex-col gap-4 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-[1rem] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
                Latest verified self-heal
              </h2>
              <span className="font-mono-tech text-[11px] font-medium text-[var(--ink-muted)] border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 py-0.5 rounded-[1px]">
                {envLabel}
              </span>
            </div>

            {/* Split-Flap Checkpoint Ribbon */}
            <div className="flex flex-col gap-2">
              {previewCheckpoints.length > 0 ? (
                previewCheckpoints.map((chk) => (
                  <div
                    key={chk.id}
                    data-state={chk.status}
                    className="checkpoint-ticket flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono-tech truncate text-[12px] font-medium text-[var(--ink-primary)]">
                        {chk.id}
                      </div>
                      <div className="text-[12px] text-[var(--ink-secondary)] break-words">{chk.label}</div>
                    </div>
                    {chk.status === "restored" ? (
                      <span className="stamp-restored shrink-0">RESTORED</span>
                    ) : chk.status === "active" ? (
                      <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-ok)] shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ACTIVE
                      </span>
                    ) : (
                      <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] shrink-0">PRIOR</span>
                    )}
                  </div>
                ))
              ) : (
                <div className="checkpoint-ticket px-3 py-2.5 text-[13px] text-[var(--ink-secondary)]">
                  {loadingInitial
                    ? "Loading latest checkpoint receipt..."
                    : "Run the live workbench to capture your first verified checkpoint."}
                </div>
              )}
            </div>

            {/* Pinecone fingerprint match meter */}
            <div className="border-y border-[var(--border-subtle)] py-3">
              <div className="flex items-center justify-between gap-2 text-[12px] mb-1.5">
                <span className="font-semibold text-[var(--ink-primary)]">Pinecone fingerprint match</span>
                <span className="font-mono-tech font-medium text-[var(--ink-primary)]">
                  {previewRun ? `${previewRun.fingerprint.score.toFixed(2)} / 1.00` : "n/a"}
                </span>
              </div>
              <div
                className="relative h-2.5 w-full bg-[var(--surface-2)] border border-[var(--border-subtle)] rounded-[1px]"
                role="meter"
                aria-label="Pinecone fingerprint similarity score"
                aria-valuemin={0}
                aria-valuemax={1}
                aria-valuenow={previewRun?.fingerprint.score ?? 0}
              >
                <div
                  className="h-full transition-opacity duration-150"
                  style={{
                    width: `${Math.round((previewRun?.fingerprint.score ?? 0) * 100)}%`,
                    backgroundColor:
                      previewRun?.fingerprint.accepted === false ? "var(--accent)" : "var(--status-ok)",
                  }}
                />
                <div
                  className="absolute top-[-3px] bottom-[-3px] w-[2px] bg-[var(--ink-primary)]"
                  style={{ left: "72%" }}
                  title="Acceptance threshold: 0.72"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono-tech text-[var(--ink-muted)]">
                <span>Threshold 0.72</span>
                <span>API {previewRun?.fingerprint.apiVersion ?? "2025-10"}</span>
              </div>
            </div>

            {/* Compact 4-row Execution trace preview */}
            <div className="flex-1 min-w-0">
              {previewSteps.length > 0 ? (
                <ol className="m-0 list-none border-t border-[var(--border-subtle)] p-0">
                  {previewSteps.map((step) => {
                    const meta = STEP_META[step.status];
                    return (
                      <li
                        key={step.id}
                        className="flex items-start gap-2.5 border-b border-[var(--border-subtle)] py-2 text-[12px]"
                      >
                        <span
                          className={`font-mono-tech shrink-0 border px-1.5 py-0.5 text-[10px] font-medium rounded-[1px] ${meta.bgClass} ${meta.colorClass}`}
                        >
                          {meta.label}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[var(--ink-primary)] leading-snug">{step.label}</div>
                          <div className="mt-0.5 text-[12px] text-[var(--ink-secondary)] leading-snug truncate">
                            {step.detail}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="m-0 text-[13px] text-[var(--ink-muted)]">
                  {loadingInitial ? "Reading verified run steps..." : "No trace recorded yet."}
                </p>
              )}
            </div>

            {/* Crisp bottom bar */}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="text-[12px] text-[var(--ink-muted)]">
                Last heal duration{" "}
                <strong className="font-mono-tech text-[var(--ink-primary)]">{formattedDuration}</strong>
              </div>
              <button
                type="button"
                onClick={() => onOpenWorkbench()}
                className="btn-relay btn-ghost inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 text-[12px] font-semibold text-[var(--ink-primary)] cursor-pointer"
              >
                Inspect full pipeline
              </button>
            </div>
          </aside>
        </section>

        {/* Band 2: Dual-Sprite Security Architecture */}
        <section
          id="architecture"
          aria-labelledby="architecture-heading"
          className="border-b border-[var(--border-subtle)] md:border-x md:border-[var(--border-subtle)] bg-[var(--surface-1)]"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-7">
            <h2
              id="architecture-heading"
              className="m-0 text-[1.25rem] sm:text-[1.4rem] font-bold tracking-[-0.025em] text-[var(--ink-primary)]"
            >
              Dual-Sprite security architecture
            </h2>
            <span className="font-mono-tech text-[12px] text-[var(--ink-muted)]">
              2 isolated microVMs · keys held off-VM
            </span>
          </div>

          {/* Desktop / Tablet Swiss Schematic SVG */}
          <div className="hidden md:block px-5 py-5 lg:px-7 bg-[var(--surface-1)]">
            <svg
              viewBox="0 0 1120 290"
              className="w-full h-auto block"
              role="img"
              aria-labelledby="arch-svg-title arch-svg-desc"
            >
              <title id="arch-svg-title">Mender Dual-Sprite Security Architecture</title>
              <desc id="arch-svg-desc">
                mender-desk runs Hono, React, a 6-hour Africa/Lagos cron, and SSRF-hardened HTML fetch. It calls Google
                Gemini, Box OAuth, and Pinecone through Sprites Gateway with API keys off-VM, and orchestrates the
                isolated mender-runner Python 3.12 microVM via platform grants with zero Fly tokens. mender-runner has
                zero connectors and zero env secrets, allows books.toscrape.com and private portal, and blocks
                example.com with HTTP 403 read-only network policy.
              </desc>

              {/* Background blueprint guide hairlines */}
              <line x1="0" y1="24" x2="1120" y2="24" stroke="#D8D5CA" strokeWidth="1" strokeDasharray="3 4" />
              <line x1="0" y1="266" x2="1120" y2="266" stroke="#D8D5CA" strokeWidth="1" strokeDasharray="3 4" />

              {/* Zone 1: Sprites Gateway (Top Right) */}
              <rect x="708" y="34" width="388" height="84" rx="2" fill="#F6F5F0" stroke="#166534" strokeWidth="1.5" />
              <rect x="708" y="34" width="388" height="24" fill="#ECEAE2" />
              <line x1="708" y1="58" x2="1096" y2="58" stroke="#D8D5CA" strokeWidth="1" />
              <text
                x="722"
                y="50"
                fill="#141619"
                fontFamily="Archivo, sans-serif"
                fontSize="12"
                fontWeight="700"
              >
                Sprites Gateway (keys off-VM)
              </text>
              <text
                x="1082"
                y="50"
                textAnchor="end"
                fill="#166534"
                fontFamily="Azeret Mono, monospace"
                fontSize="10"
                fontWeight="500"
              >
                {connectedCount}/3 LIVE
              </text>
              <text
                x="722"
                y="80"
                fill="#141619"
                fontFamily="Azeret Mono, monospace"
                fontSize="11"
                fontWeight="500"
              >
                Google Gemini · Box OAuth · Pinecone
              </text>
              <text
                x="722"
                y="101"
                fill="#3E434A"
                fontFamily="Archivo, sans-serif"
                fontSize="11"
              >
                Credentials injected at gateway boundary; never written to disk
              </text>

              {/* Zone 2: mender-desk (Left) */}
              <rect x="24" y="64" width="308" height="162" rx="2" fill="#FFFFFF" stroke="#141619" strokeWidth="1.5" />
              <rect x="24" y="64" width="308" height="28" fill="#ECEAE2" />
              <line x1="24" y1="92" x2="332" y2="92" stroke="#D8D5CA" strokeWidth="1" />
              <text
                x="38"
                y="82"
                fill="#141619"
                fontFamily="Archivo, sans-serif"
                fontSize="13"
                fontWeight="700"
              >
                mender-desk
              </text>
              <text
                x="318"
                y="82"
                textAnchor="end"
                fill="#4B5058"
                fontFamily="Azeret Mono, monospace"
                fontSize="10"
                fontWeight="500"
              >
                BRAIN VM
              </text>
              <text x="38" y="118" fill="#141619" fontFamily="Archivo, sans-serif" fontSize="12" fontWeight="600">
                Hono + React workbench
              </text>
              <text x="38" y="140" fill="#3E434A" fontFamily="Azeret Mono, monospace" fontSize="11">
                6h Africa/Lagos cron
              </text>
              <text x="38" y="160" fill="#3E434A" fontFamily="Azeret Mono, monospace" fontSize="11">
                SSRF-hardened HTML fetch
              </text>
              <line x1="38" y1="176" x2="318" y2="176" stroke="#D8D5CA" strokeWidth="1" />
              <text x="38" y="196" fill="#4B5058" fontFamily="Archivo, sans-serif" fontSize="11">
                Orchestrates repairs, diffs, archives, alerts
              </text>
              <text x="38" y="213" fill="#166534" fontFamily="Azeret Mono, monospace" fontSize="10" fontWeight="500">
                Spend cap: $2.00 · 0 Fly tokens stored
              </text>

              {/* Zone 3: mender-runner (Center) */}
              <rect x="450" y="138" width="234" height="120" rx="2" fill="#FFFFFF" stroke="#141619" strokeWidth="1.5" />
              <rect x="450" y="138" width="234" height="26" fill="#ECEAE2" />
              <line x1="450" y1="164" x2="684" y2="164" stroke="#D8D5CA" strokeWidth="1" />
              <text
                x="462"
                y="155"
                fill="#141619"
                fontFamily="Archivo, sans-serif"
                fontSize="13"
                fontWeight="700"
              >
                mender-runner
              </text>
              <text
                x="672"
                y="155"
                textAnchor="end"
                fill="#C5301E"
                fontFamily="Azeret Mono, monospace"
                fontSize="10"
                fontWeight="500"
              >
                ISOLATED
              </text>
              <text x="462" y="186" fill="#141619" fontFamily="Azeret Mono, monospace" fontSize="11" fontWeight="500">
                Python 3.12 + Pydantic v2
              </text>
              <text x="462" y="206" fill="#3E434A" fontFamily="Azeret Mono, monospace" fontSize="11">
                0 connectors attached
              </text>
              <text x="462" y="224" fill="#166534" fontFamily="Azeret Mono, monospace" fontSize="11" fontWeight="500">
                0 env secrets on disk
              </text>
              <text x="462" y="246" fill="#4B5058" fontFamily="Azeret Mono, monospace" fontSize="10">
                Spend cap: $1.50
              </text>

              {/* Zone 4: Allowed Egress (Middle Right) */}
              <rect x="756" y="138" width="340" height="52" rx="2" fill="#FFFFFF" stroke="#166534" strokeWidth="1" />
              <text x="770" y="159" fill="#166534" fontFamily="Azeret Mono, monospace" fontSize="10" fontWeight="500">
                ALLOWLIST EGRESS
              </text>
              <text x="770" y="177" fill="#141619" fontFamily="Azeret Mono, monospace" fontSize="11">
                books.toscrape.com · private portal
              </text>

              {/* Zone 5: Blocked Firewall (Bottom Right) */}
              <rect x="756" y="206" width="340" height="52" rx="2" fill="#F6F5F0" stroke="#C5301E" strokeWidth="1.5" />
              <text x="770" y="227" fill="#C5301E" fontFamily="Azeret Mono, monospace" fontSize="10" fontWeight="500">
                HOST FIREWALL BLOCKED
              </text>
              <text x="770" y="245" fill="#141619" fontFamily="Azeret Mono, monospace" fontSize="11">
                example.com DNS · HTTP 403 read-only
              </text>

              {/* Connector: mender-desk -> Sprites Gateway */}
              <polyline points="332,86 708,86" fill="none" stroke="#166534" strokeWidth="1.5" />
              <polygon points="708,86 700,82 700,90" fill="#166534" />
              <rect x="424" y="64" width="210" height="18" fill="#FFFFFF" />
              <text
                x="529"
                y="77"
                textAnchor="middle"
                fill="#166534"
                fontFamily="Azeret Mono, monospace"
                fontSize="10"
                fontWeight="500"
              >
                connector proxy · no raw keys
              </text>

              {/* Connector: mender-desk -> mender-runner (platform grants) */}
              <polyline points="332,196 450,196" fill="none" stroke="#141619" strokeWidth="1.5" />
              <polygon points="450,196 442,192 442,200" fill="#141619" />
              <text
                x="391"
                y="174"
                textAnchor="middle"
                fill="#141619"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
                fontWeight="500"
              >
                platform
              </text>
              <text
                x="391"
                y="186"
                textAnchor="middle"
                fill="#141619"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
                fontWeight="500"
              >
                grants
              </text>
              <text
                x="391"
                y="214"
                textAnchor="middle"
                fill="#4B5058"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
              >
                start/exec
              </text>
              <text
                x="391"
                y="227"
                textAnchor="middle"
                fill="#4B5058"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
              >
                chk/restore
              </text>

              {/* Connector: mender-runner -> Allowed Egress */}
              <polyline points="684,164 756,164" fill="none" stroke="#166534" strokeWidth="1.5" />
              <polygon points="756,164 748,160 748,168" fill="#166534" />
              <text
                x="720"
                y="156"
                textAnchor="middle"
                fill="#166534"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
                fontWeight="500"
              >
                ALLOW
              </text>

              {/* Connector: mender-runner -> Blocked Egress */}
              <polyline points="684,232 756,232" fill="none" stroke="#C5301E" strokeWidth="1.5" strokeDasharray="5 3" />
              <line x1="714" y1="226" x2="726" y2="238" stroke="#C5301E" strokeWidth="2" />
              <line x1="726" y1="226" x2="714" y2="238" stroke="#C5301E" strokeWidth="2" />
              <text
                x="720"
                y="219"
                textAnchor="middle"
                fill="#C5301E"
                fontFamily="Azeret Mono, monospace"
                fontSize="9.5"
                fontWeight="500"
              >
                DENY
              </text>
            </svg>
          </div>

          {/* Mobile clean stacked schematic (razor-sharp readable text on 390px) */}
          <div className="md:hidden px-4 py-4 divide-y divide-[var(--border-subtle)]">
            <div className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[14px] font-bold text-[var(--ink-primary)]">mender-desk</strong>
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">BRAIN VM</span>
              </div>
              <p className="m-0 mt-1 text-[13px] text-[var(--ink-secondary)]">
                Hono + React, 6h Africa/Lagos cron, SSRF-hardened HTML fetch, 0 Fly tokens.
              </p>
            </div>
            <div className="py-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[14px] font-bold text-[var(--ink-primary)]">Sprites Gateway</strong>
                <span className="font-mono-tech text-[11px] text-[var(--status-ok)]">KEYS OFF-VM</span>
              </div>
              <p className="m-0 mt-1 text-[13px] text-[var(--ink-secondary)]">
                Google Gemini, Box OAuth, and Pinecone proxied without writing credentials to worker disk.
              </p>
            </div>
            <div className="py-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[14px] font-bold text-[var(--ink-primary)]">mender-runner</strong>
                <span className="font-mono-tech text-[11px] text-[var(--accent)]">ISOLATED</span>
              </div>
              <p className="m-0 mt-1 font-mono-tech text-[12px] text-[var(--ink-secondary)]">
                sprite.start / exec / checkpoint / restore
              </p>
              <p className="m-0 mt-1 text-[13px] text-[var(--ink-secondary)]">
                Python 3.12 + Pydantic v2 with 0 connectors and 0 env secrets.
              </p>
            </div>
            <div className="pt-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[14px] font-bold text-[var(--ink-primary)]">Host firewall</strong>
                <span className="font-mono-tech text-[11px] text-[var(--accent)]">403 READ-ONLY</span>
              </div>
              <p className="m-0 mt-1 text-[13px] text-[var(--ink-secondary)]">
                Allows books.toscrape.com and private portal. Blocks example.com DNS and network policy edits.
              </p>
            </div>
          </div>

          {/* 3-Column Feature Hairline Grid */}
          <div className="blueprint-grid md:grid-cols-3 border-b-0">
            <div className="bg-[var(--bg)] p-5 sm:p-6 min-w-0">
              <h3 className="m-0 text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)]">
                Watch any public HTTPS site
              </h3>
              <p className="m-0 mt-2 text-[14px] leading-[1.55] text-[var(--ink-secondary)]">
                Fetch static HTML read-only on{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">mender-desk</code> with SSRF and
                DNS-rebinding guards, pipe HTML by value into the egress-locked worker, and synthesize a
                Pydantic-verified parser.
              </p>
            </div>
            <div className="bg-[var(--bg)] p-5 sm:p-6 min-w-0">
              <h3 className="m-0 text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)]">
                Roll back hostile patches cleanly
              </h3>
              <p className="m-0 mt-2 text-[14px] leading-[1.55] text-[var(--ink-secondary)]">
                Hidden prompt injections and{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">$0.00</code> decoys fail static
                audit and schema checks.{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">sprite.restore</code> rewinds{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">mender-runner</code> while
                labels, grants, and egress policy stay immutable.
              </p>
            </div>
            <div className="bg-[var(--bg)] p-5 sm:p-6 min-w-0">
              <h3 className="m-0 text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)]">
                Diff changes, archive, and alert
              </h3>
              <p className="m-0 mt-2 text-[14px] leading-[1.55] text-[var(--ink-secondary)]">
                Track added, updated, and removed items across runs, archive JSON and{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">.patch</code> diffs to Box{" "}
                <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">Mender-Archive</code>, verify
                similarity in Pinecone, and alert via ntfy.sh, Discord, Slack, or JSON webhooks.
              </p>
            </div>
          </div>
        </section>

        {/* Band 3: Live Isolation Proof & Honest Scope */}
        <section
          id="security"
          aria-label="Live isolation proof and honest scope"
          className="blueprint-grid md:grid-cols-12 md:border-x md:border-[var(--border-subtle)] border-t-0"
        >
          {/* Left 7 Cols: Live Runner Isolation Proof */}
          <div className="bg-[var(--surface-1)] p-5 sm:p-7 md:col-span-7 flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <h2 className="m-0 inline-flex items-center gap-2 text-[1.15rem] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                <ShieldCheck className="h-4.5 w-4.5 text-[var(--status-ok)] shrink-0" aria-hidden="true" />
                Live runner isolation proof
              </h2>
              <span className="font-mono-tech text-[11px] font-medium text-[var(--status-ok)] border border-[var(--status-ok)] bg-[var(--status-ok-tint)] px-2 py-0.5 rounded-[1px]">
                {isolation ? "CAPTURED LIVE" : "PENDING CAPTURE"}
              </span>
            </div>

            <dl className="m-0 divide-y divide-[var(--border-subtle)] text-[13px]">
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(235px,auto)_1fr] gap-1 sm:gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)] font-mono-tech text-[12px]">env_secret_count</dt>
                <dd className="m-0 font-mono-tech text-[var(--status-ok)] font-medium">
                  {isolation?.env_secret_count ?? 0} secrets on worker disk
                </dd>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(235px,auto)_1fr] gap-1 sm:gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)] font-mono-tech text-[12px]">connected_connectors_count</dt>
                <dd className="m-0 font-mono-tech text-[var(--status-ok)] font-medium">
                  {isolation?.connected_connectors_count ?? 0} attached to mender-runner
                </dd>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(235px,auto)_1fr] gap-1 sm:gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)] font-mono-tech text-[12px]">Egress DNS probe</dt>
                <dd className="m-0 font-mono-tech text-[12px] text-[var(--ink-primary)] break-words">
                  {isolation?.egress_probe_output || "curl: (6) Could not resolve host: example.com"}
                </dd>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(235px,auto)_1fr] gap-1 sm:gap-4 py-2.5">
                <dt className="text-[var(--ink-muted)] font-mono-tech text-[12px]">Network policy lock</dt>
                <dd className="m-0 font-mono-tech text-[12px] text-[var(--accent)] break-all">
                  {isolation?.network_policy_edit_output ||
                    "HTTP 403 network_policy_read_only: The network policy can only be changed through the Sprites API."}
                </dd>
              </div>
            </dl>

            <div className="mt-auto flex flex-wrap items-center gap-4 border-t border-[var(--border-subtle)] pt-3">
              <a
                href="/api/evidence/isolation"
                target="_blank"
                rel="noreferrer"
                className="evidence-link inline-flex min-h-[36px] items-center gap-1.5 font-mono-tech text-[12px] font-medium text-[var(--ink-primary)] underline"
              >
                /api/evidence/isolation
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
              <a
                href="/api/evidence/run"
                target="_blank"
                rel="noreferrer"
                className="evidence-link inline-flex min-h-[36px] items-center gap-1.5 font-mono-tech text-[12px] font-medium text-[var(--ink-primary)] underline"
              >
                /api/evidence/run
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Right 5 Cols: Honest Scope Table */}
          <div className="bg-[var(--bg)] p-5 sm:p-7 md:col-span-5 flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <h2 className="m-0 text-[1.15rem] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                What runs live vs. simulated
              </h2>
              <ShieldAlert className="h-4 w-4 text-[var(--status-warn)] shrink-0" aria-hidden="true" />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[var(--ink-muted)]">
                    <th className="py-1.5 pr-2 font-semibold">Component</th>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">Status</th>
                    <th className="py-1.5 pl-2 font-semibold">Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {SCOPE_ROWS.map((row) => (
                    <tr key={row.component}>
                      <td className="py-2 pr-2 font-semibold text-[var(--ink-primary)] align-top">{row.component}</td>
                      <td className="py-2 px-2 align-top whitespace-nowrap">
                        <span
                          className={`font-mono-tech inline-block border px-1.5 py-0.5 text-[10px] font-medium rounded-[1px] ${
                            row.mode === "LIVE"
                              ? "border-[var(--status-ok)] bg-[var(--status-ok-tint)] text-[var(--status-ok)]"
                              : "border-[var(--status-warn)] bg-[var(--status-warn-tint)] text-[var(--status-warn)]"
                          }`}
                        >
                          {row.mode}
                        </span>
                      </td>
                      <td className="py-2 pl-2 text-[var(--ink-secondary)] leading-snug align-top">{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Band 4: Closing Action Strip */}
        <section
          aria-label="Launch workbench"
          className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] md:border-x md:border-[var(--border-subtle)] px-5 py-6 sm:px-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="m-0 text-[1.25rem] sm:text-[1.45rem] font-bold tracking-[-0.025em] text-[var(--ink-primary)]">
              Ready to test without signing up.
            </h2>
            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => onOpenWorkbench()}
                className="btn-relay btn-primary inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center rounded-[2px] bg-[var(--ink-primary)] px-4 text-[14px] font-semibold text-[var(--surface-1)] cursor-pointer"
              >
                Open live workbench
              </button>
              <a
                href="https://github.com/AshThunder/mender"
                target="_blank"
                rel="noreferrer"
                className="btn-relay btn-ghost inline-flex min-h-[44px] sm:min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-1)] px-4 text-[14px] font-medium text-[var(--ink-primary)] no-underline"
              >
                View source on GitHub
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* Compact Footer */}
      <footer className="mx-auto w-full max-w-[1440px] px-3 py-4 text-[12px] text-[var(--ink-muted)] sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            Mender runs on 2/3 Fly.io Free-plan Sprites (
            <code className="font-mono-tech text-[11px] text-[var(--ink-secondary)]">mender-desk</code> +{" "}
            <code className="font-mono-tech text-[11px] text-[var(--ink-secondary)]">mender-runner</code>, spend limits
            $2.00 / $1.50).
          </span>
          <span>
            {state?.environment === "sprites-2-live"
              ? "Portal target is simulated inside Sprites private network."
              : "Local build preview; deploy pending connector setup."}
          </span>
        </div>
      </footer>
    </div>
  );
}
