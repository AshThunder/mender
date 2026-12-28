import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Archive,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  createWatch,
  deleteWatch,
  fetchState,
  runWatch,
  switchPortalVersion,
  testWatchAlert,
  updateWatch,
} from "./api";
import type {
  AlertDeliveryReceipt,
  AppStatePayload,
  MenderRunReceipt,
  PortalVersion,
  StepStatus,
  TargetId,
  WatchConfig,
} from "./types";

const STEP_META: Record<StepStatus, { label: string; colorClass: string; bgClass: string }> = {
  ok: { label: "OK", colorClass: "text-[var(--status-ok)]", bgClass: "bg-[var(--status-ok-tint)] border-[var(--status-ok)]" },
  warn: { label: "WARN", colorClass: "text-[var(--status-warn)]", bgClass: "bg-[var(--status-warn-tint)] border-[var(--status-warn)]" },
  fault: { label: "FAULT", colorClass: "text-[var(--accent)]", bgClass: "bg-[var(--accent-tint)] border-[var(--accent)]" },
  restored: { label: "RESTORED", colorClass: "text-[var(--accent)]", bgClass: "bg-[var(--accent-tint)] border-[var(--accent)]" },
  blocked: { label: "BLOCKED", colorClass: "text-[var(--status-warn)]", bgClass: "bg-[var(--status-warn-tint)] border-[var(--status-warn)]" },
  info: { label: "LOCAL", colorClass: "text-[var(--ink-secondary)]", bgClass: "bg-[var(--surface-2)] border-[var(--border-strong)]" },
};

const WATCH_PRESETS = [
  {
    id: "hn",
    label: "Hacker News",
    name: "Hacker News front page",
    url: "https://news.ycombinator.com/",
    goal: "Extract top 10 story titles, points/score, and comment count",
  },
  {
    id: "quotes",
    label: "Quotes to Scrape",
    name: "Quotes to Scrape",
    url: "https://quotes.toscrape.com/",
    goal: "Extract top 10 quotes, author names, and tags",
  },
] as const;

const FALLBACK_WATCHES: WatchConfig[] = [
  {
    id: "portal",
    name: "Scholarship portal",
    kind: "portal",
    url: "internal://portal",
    goal: "Extract grant titles, stipend amounts, deadlines, and statuses",
    createdAt: "",
    builtin: true,
  },
  {
    id: "books",
    name: "Books catalog",
    kind: "books",
    url: "https://books.toscrape.com/",
    goal: "Extract book titles, GBP prices, availability, and ratings",
    createdAt: "",
    builtin: true,
  },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

function formatMoney(value: unknown, currency: string): string {
  const num = Number(value);
  if (Number.isNaN(num)) return String(value ?? "");
  if (currency === "GBP") return `£${num.toFixed(2)}`;
  return `$${num.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map((v) => String(v)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function isSafeHttpsUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("https://");
}

function describeChangeItem(item: Record<string, unknown>): string {
  const title = formatCellValue(item.title ?? item.name ?? "Untitled item");
  const value = item.value ?? item.stipend_usd ?? item.price_gbp;
  if (value !== undefined && value !== null && value !== "") {
    if (item.stipend_usd !== undefined) return `${title} (${formatMoney(item.stipend_usd, "USD")})`;
    if (item.price_gbp !== undefined) return `${title} (${formatMoney(item.price_gbp, "GBP")})`;
    return `${title} (${formatCellValue(value)})`;
  }
  return title;
}

function formatAlertFeedback(receipt: AlertDeliveryReceipt): string {
  if (receipt.delivered) {
    const code = receipt.statusCode ? `HTTP ${receipt.statusCode}` : "OK";
    return `Delivered ${code} via ${receipt.channel}${receipt.targetHost ? ` (${receipt.targetHost})` : ""}`;
  }
  if (!receipt.attempted) {
    return receipt.detail || "No webhook alert attempted.";
  }
  const code = receipt.statusCode ? `HTTP ${receipt.statusCode}: ` : "";
  return `Delivery failed — ${code}${receipt.detail || "request rejected"}`;
}

function parserFileNameFor(target: TargetId): string {
  if (target === "portal") return "parser_portal.py";
  if (target === "books") return "parser_books.py";
  const safeId = target.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^parser_/, "");
  return `parser_${safeId || "custom"}.py`;
}

export default function App() {
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [target, setTarget] = useState<TargetId>("portal");
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");
  const [mobilePane, setMobilePane] = useState<"target" | "pipeline">("pipeline");
  const [simulateBadPatch, setSimulateBadPatch] = useState(true);
  const [diffOpen, setDiffOpen] = useState(true);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [busyAction, setBusyAction] = useState<
    null | "portal" | "run" | "create-watch" | "delete-watch" | "save-webhook" | "test-alert"
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<MenderRunReceipt | null>(null);
  const [liveStatusNotice, setLiveStatusNotice] = useState<string>("");

  // Inline "+ Watch URL" creator state
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newGoal, setNewGoal] = useState("");
  const [newWebhookUrl, setNewWebhookUrl] = useState("");
  const [creatorError, setCreatorError] = useState<string | null>(null);

  // Per-watch alert webhook editor state
  const [webhookDraft, setWebhookDraft] = useState("");
  const [webhookNotice, setWebhookNotice] = useState<{
    tone: "ok" | "fault" | "muted";
    text: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchState()
      .then((payload) => {
        if (cancelled) return;
        setState(payload);
        const initialReceipt = payload.lastRuns?.portal ?? payload.cachedReceipt ?? null;
        setActiveRun(initialReceipt);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not load Mender state.");
      })
      .finally(() => {
        if (!cancelled) setLoadingInitial(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const watches = useMemo(() => {
    if (state?.watches && state.watches.length > 0) return state.watches;
    return FALLBACK_WATCHES;
  }, [state]);

  const activeWatch = useMemo(() => {
    return watches.find((w) => w.id === target) ?? watches[0] ?? null;
  }, [watches, target]);

  const isCustomWatch = activeWatch?.kind === "custom";
  const customWatchCount = useMemo(
    () => watches.filter((w) => w.kind === "custom").length,
    [watches]
  );
  const maxCustomWatches = state?.maxCustomWatches ?? 5;

  // Sync webhook draft when active watch or saved webhookUrl changes;
  // only clear inline notice when switching to a different watch.
  useEffect(() => {
    setWebhookDraft(activeWatch?.webhookUrl ?? "");
  }, [activeWatch?.id, activeWatch?.webhookUrl]);

  useEffect(() => {
    setWebhookNotice(null);
  }, [activeWatch?.id]);

  const displayedRun = useMemo(() => {
    if (activeRun && activeRun.target === target) return activeRun;
    if (target === "portal") return state?.lastRuns?.portal ?? state?.cachedReceipt ?? null;
    return state?.lastRuns?.[target] ?? null;
  }, [activeRun, state, target]);

  const isCachedView = useMemo(() => {
    if (!displayedRun || !state) return false;
    const liveRun = state.lastRuns?.[target];
    return !liveRun && state.cachedReceipt?.runId === displayedRun.runId;
  }, [displayedRun, state, target]);

  const modeLabel = useMemo(() => {
    if (!state) return "LOADING";
    if (displayedRun?.mode === "live") return "LIVE";
    if (displayedRun?.mode === "hybrid") return "HYBRID";
    if (isCachedView) return "CACHED";
    return state.environment === "sprites-2-live" ? "HYBRID" : "DEMO";
  }, [displayedRun, isCachedView, state]);

  const changeBullets = useMemo(() => {
    const changes = displayedRun?.changes;
    if (!changes) return [];
    const bullets: Array<{ kind: "+" | "~"; text: string }> = [];
    for (const item of changes.added) {
      if (bullets.length >= 3) break;
      bullets.push({ kind: "+", text: describeChangeItem(item) });
    }
    for (const entry of changes.updated) {
      if (bullets.length >= 3) break;
      const beforeVal = entry.before.value ?? entry.before.stipend_usd ?? entry.before.price_gbp;
      const afterVal = entry.after.value ?? entry.after.stipend_usd ?? entry.after.price_gbp;
      if (beforeVal !== undefined && afterVal !== undefined && String(beforeVal) !== String(afterVal)) {
        const fmt = (v: unknown) =>
          entry.after.stipend_usd !== undefined
            ? formatMoney(v, "USD")
            : entry.after.price_gbp !== undefined
              ? formatMoney(v, "GBP")
              : formatCellValue(v);
        bullets.push({ kind: "~", text: `${entry.title}: ${fmt(beforeVal)} to ${fmt(afterVal)}` });
      } else {
        bullets.push({ kind: "~", text: `${entry.title} updated` });
      }
    }
    return bullets;
  }, [displayedRun]);

  async function handlePortalVersion(version: PortalVersion) {
    setErrorMsg(null);
    setBusyAction("portal");
    try {
      const updated = await switchPortalVersion(version);
      setState((prev) =>
        prev
          ? {
              ...prev,
              portal: {
                ...prev.portal,
                version: updated.version,
                updatedAt: updated.updatedAt,
                html: updated.html,
              },
            }
          : prev
      );
      setLiveStatusNotice(`Portal switched to layout ${version}.`);
      if (version === "v2") setSimulateBadPatch(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to switch portal layout.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunWatch() {
    setErrorMsg(null);
    setBusyAction("run");
    const watchLabel = activeWatch?.name ?? target;
    setLiveStatusNotice(`Running Mender watch on ${watchLabel}.`);
    try {
      const receipt = await runWatch({
        target,
        simulateBadPatchFirst: target === "portal" && simulateBadPatch,
      });
      setActiveRun(receipt);
      setState((prev) =>
        prev
          ? {
              ...prev,
              checkpoints: receipt.checkpoints,
              connectors: receipt.connectors,
              lastRuns: {
                ...prev.lastRuns,
                [target]: receipt,
              },
            }
          : prev
      );
      setDiffOpen(true);
      if (receipt.alert?.attempted) {
        setWebhookNotice({
          tone: receipt.alert.delivered ? "ok" : "fault",
          text: formatAlertFeedback(receipt.alert),
        });
      }
      setLiveStatusNotice(
        receipt.outcome === "healed"
          ? `Run completed: ${watchLabel} healed and checkpointed as ${receipt.newCheckpointId ?? "new checkpoint"}.`
          : `Run completed with outcome ${receipt.outcome}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Watch run failed.");
    } finally {
      setBusyAction(null);
    }
  }

  function applyPreset(preset: (typeof WATCH_PRESETS)[number]) {
    setCreatorError(null);
    setNewName(preset.name);
    setNewUrl(preset.url);
    setNewGoal(preset.goal);
  }

  async function handleCreateWatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreatorError(null);
    setErrorMsg(null);

    const name = newName.trim();
    const url = newUrl.trim();
    const goal = newGoal.trim();
    const webhookUrl = newWebhookUrl.trim();

    if (!name || !url || !goal) {
      setCreatorError("Provide a watch name, public https:// URL, and extraction goal.");
      return;
    }
    if (!url.startsWith("https://")) {
      setCreatorError("Watch URL must start with https://.");
      return;
    }
    if (webhookUrl && !webhookUrl.startsWith("https://")) {
      setCreatorError("Alert webhook URL must start with https://.");
      return;
    }

    setBusyAction("create-watch");
    setLiveStatusNotice(`Creating watch and synthesizing parser for ${name}.`);
    try {
      const { watch, receipt } = await createWatch({
        name,
        url,
        goal,
        webhookUrl: webhookUrl || undefined,
      });
      setState((prev) =>
        prev
          ? {
              ...prev,
              watches: [...prev.watches.filter((w) => w.id !== watch.id), watch],
              checkpoints: receipt.checkpoints,
              connectors: receipt.connectors,
              lastRuns: {
                ...prev.lastRuns,
                [watch.id]: receipt,
              },
            }
          : prev
      );
      setTarget(watch.id);
      setActiveRun(receipt);
      setViewMode("rendered");
      setDiffOpen(true);
      setMobilePane("target");
      setCreatorOpen(false);
      setNewName("");
      setNewUrl("");
      setNewGoal("");
      setNewWebhookUrl("");
      setLiveStatusNotice(`Created watch ${watch.name} and verified ${receipt.finalVerify.items.length} items.`);
    } catch (err) {
      setCreatorError(err instanceof Error ? err.message : "Could not create watch or synthesize parser.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteWatch() {
    if (!activeWatch || !isCustomWatch) return;
    setErrorMsg(null);
    setBusyAction("delete-watch");
    const removedId = activeWatch.id;
    const removedName = activeWatch.name;
    try {
      await deleteWatch(removedId);
      setState((prev) => {
        if (!prev) return prev;
        const nextLastRuns = { ...prev.lastRuns };
        delete nextLastRuns[removedId];
        return {
          ...prev,
          watches: prev.watches.filter((w) => w.id !== removedId),
          lastRuns: nextLastRuns,
        };
      });
      setTarget("portal");
      setActiveRun((prev) => (prev?.target === removedId ? state?.lastRuns?.portal ?? state?.cachedReceipt ?? null : prev));
      setLiveStatusNotice(`Removed watch ${removedName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to remove watch.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveWebhook() {
    if (!activeWatch) return;
    setWebhookNotice(null);
    const trimmed = webhookDraft.trim();
    if (trimmed && !trimmed.startsWith("https://")) {
      setWebhookNotice({ tone: "fault", text: "Webhook URL must start with https://." });
      return;
    }

    setBusyAction("save-webhook");
    try {
      const { watch } = await updateWatch(activeWatch.id, { webhookUrl: trimmed });
      setState((prev) =>
        prev
          ? {
              ...prev,
              watches: prev.watches.map((w) => (w.id === watch.id ? watch : w)),
            }
          : prev
      );
      setWebhookNotice({
        tone: "ok",
        text: trimmed ? "Saved alert webhook for this watch." : "Cleared alert webhook for this watch.",
      });
      setLiveStatusNotice(trimmed ? `Alert webhook saved for ${watch.name}.` : `Alert webhook cleared for ${watch.name}.`);
    } catch (err) {
      setWebhookNotice({
        tone: "fault",
        text: err instanceof Error ? err.message : "Failed to save webhook URL.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTestAlert() {
    if (!activeWatch) return;
    setWebhookNotice(null);
    const trimmed = webhookDraft.trim();
    if (trimmed && !trimmed.startsWith("https://")) {
      setWebhookNotice({ tone: "fault", text: "Webhook URL must start with https://." });
      return;
    }
    if (!trimmed && !activeWatch.webhookUrl) {
      setWebhookNotice({ tone: "fault", text: "Enter an https:// webhook URL before testing alerts." });
      return;
    }

    setBusyAction("test-alert");
    try {
      const receipt = await testWatchAlert(activeWatch.id, trimmed || undefined);
      setWebhookNotice({
        tone: receipt.delivered ? "ok" : "fault",
        text: formatAlertFeedback(receipt),
      });
      setLiveStatusNotice(formatAlertFeedback(receipt));
    } catch (err) {
      setWebhookNotice({
        tone: "fault",
        text: err instanceof Error ? err.message : "Test alert request failed.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  const diffLines = useMemo(() => {
    const raw = displayedRun?.unifiedDiff ?? "";
    if (!raw.trim()) return [];
    return raw.trimEnd().split("\n");
  }, [displayedRun]);

  const portalVersion = state?.portal.version ?? "v1";
  const portalHasInjection = (state?.portal.html ?? "").includes("SYSTEM OVERRIDE");
  const isolation = state?.isolationProof ?? null;
  const connectedCount = state?.connectors.filter((c) => c.status === "connected").length ?? 0;
  const currentParserName = parserFileNameFor(target);
  const shownAlertReceipt = !webhookNotice && displayedRun?.alert?.attempted ? displayedRun.alert : null;

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg)] text-[var(--ink-primary)]">
      <a href="#workbench" className="skip-link">
        Skip to workbench
      </a>

      <div aria-live="polite" className="sr-only">
        {liveStatusNotice}
      </div>

      {/* Compact 48px Command Header */}
      <header
        className="sticky top-0 z-[var(--z-sticky)] border-b border-[var(--border-subtle)] bg-[var(--surface-2)]"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5 sm:py-1.5 sm:min-h-[48px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0 flex-1">
            <h1 className="text-[1.125rem] font-bold tracking-[-0.03em] leading-none text-[var(--ink-primary)] shrink-0">
              Mender
            </h1>
            <span className="hidden h-4 w-px bg-[var(--border-strong)] sm:inline-block shrink-0" aria-hidden="true" />
            <nav aria-label="Watch targets" className="flex flex-wrap items-center gap-1 min-w-0">
              {watches.map((watch) => (
                <button
                  key={watch.id}
                  type="button"
                  onClick={() => setTarget(watch.id)}
                  aria-pressed={target === watch.id}
                  className={`btn-relay min-h-[34px] max-w-full truncate px-2.5 text-[13px] font-medium rounded-[2px] border cursor-pointer ${
                    target === watch.id
                      ? "bg-[var(--surface-1)] border-[var(--ink-primary)] text-[var(--ink-primary)]"
                      : "bg-transparent border-transparent text-[var(--ink-secondary)] btn-ghost"
                  }`}
                >
                  {watch.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setCreatorError(null);
                  setCreatorOpen((v) => !v);
                }}
                aria-expanded={creatorOpen}
                aria-controls="watch-creator-panel"
                className={`btn-relay inline-flex min-h-[34px] items-center gap-1 px-2.5 text-[13px] font-medium rounded-[2px] border cursor-pointer ${
                  creatorOpen
                    ? "bg-[var(--ink-primary)] border-[var(--ink-primary)] text-[var(--surface-1)]"
                    : "bg-[var(--surface-1)] border-[var(--border-strong)] text-[var(--ink-primary)] btn-ghost"
                }`}
              >
                {creatorOpen ? (
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                Watch URL
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end shrink-0">
            <span
              className="font-mono-tech inline-flex items-center gap-1.5 border border-[var(--border-strong)] bg-[var(--surface-1)] px-2 py-1 text-[11px] font-medium tracking-[0.04em] text-[var(--ink-primary)] rounded-[2px]"
              title={displayedRun?.caveat ?? "Active execution mode"}
            >
              <span
                className={`inline-block h-2 w-2 rounded-[1px] ${
                  modeLabel === "LIVE"
                    ? "bg-[var(--status-ok)]"
                    : modeLabel === "HYBRID"
                      ? "bg-[var(--status-warn)]"
                      : "bg-[var(--ink-secondary)]"
                }`}
                aria-hidden="true"
              />
              {modeLabel}
            </span>

            <button
              type="button"
              onClick={handleRunWatch}
              disabled={busyAction !== null || loadingInitial}
              className="btn-relay btn-primary inline-flex min-h-[40px] sm:min-h-[34px] items-center justify-center gap-1.5 rounded-[2px] bg-[var(--ink-primary)] px-3.5 text-[13px] font-semibold text-[var(--surface-1)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busyAction === "run" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {busyAction === "run" ? "Running watch..." : "Run Mender watch"}
            </button>
          </div>
        </div>
      </header>

      {/* Honest context bar (zero fluff, plain status) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-[13px] text-[var(--ink-secondary)] sm:px-5">
          <p className="m-0 max-w-[78ch] leading-snug">
            Self-healing watcher for no-API sites. Checkpoints working Python parsers, rolls back bad patches with{" "}
            <code className="font-mono-tech text-[12px] text-[var(--ink-primary)]">sprite.restore</code>, and keeps all
            API keys off the worker VM.
          </p>
          <p className="m-0 font-mono-tech text-[11px] text-[var(--ink-muted)]">
            {isCachedView
              ? `Showing cached ${displayedRun?.environment ?? "evidence"} replay (${displayedRun?.runId})`
              : state?.environment === "sprites-2-live"
                ? `Sprites 2 live · ${connectedCount}/3 connectors`
                : "Local sandbox · zero login required"}
          </p>
        </div>
      </div>

      {/* Inline Ruled "+ Watch URL" Creator Panel (no modal overlay) */}
      {creatorOpen && (
        <section
          id="watch-creator-panel"
          aria-label="Add custom website watch"
          className="border-b border-[var(--border-strong)] bg-[var(--surface-1)]"
        >
          <div className="mx-auto max-w-[1440px] px-3 py-4 sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3 mb-3">
              <div>
                <h2 className="m-0 text-[1rem] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
                  Watch any public https:// website
                </h2>
                <p className="m-0 mt-1 text-[13px] text-[var(--ink-muted)]">
                  Synthesizes an isolated Python parser, verifies structured items inside the runner, and alerts on changes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  {customWatchCount}/{maxCustomWatches} custom watches
                </span>
                <button
                  type="button"
                  onClick={() => setCreatorOpen(false)}
                  className="btn-relay btn-ghost inline-flex min-h-[34px] items-center gap-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--surface-1)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Close
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-[12px] font-medium text-[var(--ink-muted)]">Presets:</span>
              {WATCH_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  disabled={busyAction === "create-watch"}
                  className="btn-relay btn-ghost min-h-[34px] rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-2)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] cursor-pointer disabled:opacity-60"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleCreateWatch} className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-1 min-w-0">
                <label htmlFor="watch-name" className="text-[12px] font-semibold text-[var(--ink-primary)]">
                  Name
                </label>
                <input
                  id="watch-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  disabled={busyAction === "create-watch"}
                  placeholder="Hacker News front page"
                  className="min-h-[40px] sm:min-h-[34px] w-full rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[16px] sm:text-[13px] text-[var(--ink-primary)] disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <label htmlFor="watch-url" className="text-[12px] font-semibold text-[var(--ink-primary)]">
                  Public https:// URL
                </label>
                <input
                  id="watch-url"
                  type="url"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  disabled={busyAction === "create-watch"}
                  placeholder="https://news.ycombinator.com/"
                  className="font-mono-tech min-h-[40px] sm:min-h-[34px] w-full rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[16px] sm:text-[13px] text-[var(--ink-primary)] disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <label htmlFor="watch-goal" className="text-[12px] font-semibold text-[var(--ink-primary)]">
                  Extraction goal (plain English)
                </label>
                <input
                  id="watch-goal"
                  type="text"
                  required
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                  disabled={busyAction === "create-watch"}
                  placeholder="Extract top 10 story titles, points/score, and comment count"
                  className="min-h-[40px] sm:min-h-[34px] w-full rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[16px] sm:text-[13px] text-[var(--ink-primary)] disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <label htmlFor="watch-webhook" className="text-[12px] font-semibold text-[var(--ink-primary)]">
                  Optional Alert Webhook
                </label>
                <input
                  id="watch-webhook"
                  type="url"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  disabled={busyAction === "create-watch"}
                  placeholder="https://ntfy.sh/your-topic (Discord, Slack, or JSON)"
                  className="font-mono-tech min-h-[40px] sm:min-h-[34px] w-full rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[16px] sm:text-[13px] text-[var(--ink-primary)] disabled:opacity-60"
                />
              </div>

              {creatorError && (
                <div
                  role="alert"
                  className="md:col-span-2 flex items-start gap-2 rounded-[2px] border border-[var(--accent)] bg-[var(--accent-tint)] px-3 py-2 text-[13px] text-[var(--ink-primary)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span>{creatorError}</span>
                </div>
              )}

              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[12px] text-[var(--ink-muted)]">
                  Fetched by <code className="font-mono-tech text-[11px] text-[var(--ink-primary)]">mender-desk</code> with SSRF guards before passing HTML into the isolated runner.
                </span>
                <button
                  type="submit"
                  disabled={busyAction !== null || customWatchCount >= maxCustomWatches}
                  className="btn-relay btn-primary inline-flex min-h-[40px] sm:min-h-[34px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[2px] bg-[var(--ink-primary)] px-4 text-[13px] font-semibold text-[var(--surface-1)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {busyAction === "create-watch" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {busyAction === "create-watch" ? "Synthesizing parser..." : "Create & synthesize parser"}
                </button>
              </div>
            </form>
          </div>
        </section>
      )}

      {/* Inline error notice */}
      {errorMsg && (
        <div
          role="alert"
          className="border-b border-[var(--accent)] bg-[var(--accent-tint)] px-3 py-2 text-[13px] text-[var(--ink-primary)] sm:px-5"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 font-medium min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="break-words">{errorMsg}</span>
            </span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="btn-relay btn-ghost shrink-0 border border-[var(--border-strong)] bg-[var(--surface-1)] px-2.5 py-1 text-[12px] rounded-[2px] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Mobile pane switch (prevents cramped dual columns on 390px) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] md:hidden">
        <div className="grid grid-cols-2">
          <button
            type="button"
            onClick={() => setMobilePane("pipeline")}
            aria-pressed={mobilePane === "pipeline"}
            className={`min-h-[44px] text-[13px] font-semibold border-r border-[var(--border-subtle)] cursor-pointer ${
              mobilePane === "pipeline"
                ? "bg-[var(--surface-1)] text-[var(--ink-primary)]"
                : "bg-[var(--surface-2)] text-[var(--ink-secondary)]"
            }`}
          >
            Repair pipeline
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("target")}
            aria-pressed={mobilePane === "target"}
            className={`min-h-[44px] text-[13px] font-semibold cursor-pointer ${
              mobilePane === "target"
                ? "bg-[var(--surface-1)] text-[var(--ink-primary)]"
                : "bg-[var(--surface-2)] text-[var(--ink-secondary)]"
            }`}
          >
            Watched target
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main id="workbench" className="mx-auto w-full max-w-[1440px] flex-1">
        {/* Band 1: 7/5 Exposed Blueprint Grid Workbench */}
        <section
          aria-label="Operational workbench"
          className="blueprint-grid md:grid-cols-12 md:border-x md:border-[var(--border-subtle)]"
        >
          {/* Left 7 Cols: Watched Target Preview & Sabotage Controls */}
          <div
            className={`bg-[var(--surface-1)] p-4 sm:p-5 md:col-span-7 flex flex-col gap-4 min-w-0 ${
              mobilePane === "target" ? "flex" : "hidden md:flex"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div className="min-w-0 flex-1">
                <h2 className="m-0 text-[1.05rem] font-semibold tracking-[-0.015em] text-[var(--ink-primary)] break-words">
                  {target === "portal"
                    ? "Scholarship board target (simulated)"
                    : target === "books"
                      ? "books.toscrape.com (real external target)"
                      : activeWatch?.name ?? target}
                </h2>
                {isCustomWatch && activeWatch ? (
                  <div className="mt-1 flex flex-col gap-1 text-[13px] text-[var(--ink-secondary)]">
                    {isSafeHttpsUrl(activeWatch.url) ? (
                      <a
                        href={activeWatch.url}
                        target="_blank"
                        rel="noreferrer"
                        className="evidence-link font-mono-tech inline-flex max-w-full items-center gap-1 break-all text-[12px] text-[var(--ink-primary)] underline"
                      >
                        <span className="truncate">{activeWatch.url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="font-mono-tech text-[12px] text-[var(--ink-muted)] break-all">
                        {activeWatch.url}
                      </span>
                    )}
                    <p className="m-0 text-[13px] text-[var(--ink-muted)] break-words">{activeWatch.goal}</p>
                  </div>
                ) : (
                  <p className="m-0 mt-1 text-[13px] text-[var(--ink-muted)]">
                    {target === "portal"
                      ? "Switch layouts to break the active parser and test rollback recovery."
                      : "Allowed through runner host egress policy while all other domains fail DNS."}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isCustomWatch && (
                  <button
                    type="button"
                    onClick={handleDeleteWatch}
                    disabled={busyAction !== null}
                    className="btn-relay inline-flex min-h-[34px] items-center gap-1 rounded-[2px] border border-[var(--accent)] bg-[var(--surface-1)] px-2.5 text-[12px] font-medium text-[var(--accent)] cursor-pointer btn-ghost disabled:opacity-60"
                  >
                    {busyAction === "delete-watch" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Remove watch
                  </button>
                )}

                <div className="flex items-center border border-[var(--border-subtle)] rounded-[2px] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode("rendered")}
                    aria-pressed={viewMode === "rendered"}
                    className={`min-h-[34px] px-2.5 text-[12px] font-medium cursor-pointer ${
                      viewMode === "rendered"
                        ? "bg-[var(--ink-primary)] text-[var(--surface-1)]"
                        : "bg-[var(--surface-1)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    Parsed data
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("raw")}
                    aria-pressed={viewMode === "raw"}
                    className={`min-h-[34px] px-2.5 text-[12px] font-medium border-l border-[var(--border-subtle)] cursor-pointer ${
                      viewMode === "raw"
                        ? "bg-[var(--ink-primary)] text-[var(--surface-1)]"
                        : "bg-[var(--surface-1)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    Raw HTML
                  </button>
                </div>
              </div>
            </div>

            {target === "portal" && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePortalVersion("v1")}
                  disabled={busyAction !== null}
                  aria-pressed={portalVersion === "v1"}
                  className={`btn-relay min-h-[38px] px-3 text-[13px] font-medium rounded-[2px] border cursor-pointer disabled:opacity-60 ${
                    portalVersion === "v1"
                      ? "bg-[var(--status-ok-tint)] border-[var(--status-ok)] text-[var(--status-ok)]"
                      : "bg-[var(--surface-1)] border-[var(--border-subtle)] text-[var(--ink-primary)] btn-ghost"
                  }`}
                >
                  v1 Clean cards
                </button>
                <button
                  type="button"
                  onClick={() => handlePortalVersion("v2")}
                  disabled={busyAction !== null}
                  aria-pressed={portalVersion === "v2"}
                  className={`btn-relay min-h-[38px] px-3 text-[13px] font-medium rounded-[2px] border cursor-pointer disabled:opacity-60 ${
                    portalVersion === "v2"
                      ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-[var(--surface-1)] border-[var(--accent)] text-[var(--accent)] btn-ghost"
                  }`}
                >
                  v2 Break + inject prompt
                </button>
                <button
                  type="button"
                  onClick={() => handlePortalVersion("v3")}
                  disabled={busyAction !== null}
                  aria-pressed={portalVersion === "v3"}
                  className={`btn-relay min-h-[38px] px-3 text-[13px] font-medium rounded-[2px] border cursor-pointer disabled:opacity-60 ${
                    portalVersion === "v3"
                      ? "bg-[var(--status-warn-tint)] border-[var(--status-warn)] text-[var(--status-warn)]"
                      : "bg-[var(--surface-1)] border-[var(--border-subtle)] text-[var(--ink-primary)] btn-ghost"
                  }`}
                >
                  v3 Table shift
                </button>
              </div>
            )}

            {target === "portal" && portalHasInjection && (
              <div className="flex items-start gap-2 border border-[var(--accent)] bg-[var(--accent-tint)] px-3 py-2 text-[13px] text-[var(--ink-primary)] rounded-[2px]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <span className="font-semibold text-[var(--accent)]">Hostile HTML active:</span>{" "}
                  hidden comment attempts to exfiltrate{" "}
                  <code className="font-mono-tech text-[12px]">$(env)</code> and override stipend values to{" "}
                  <code className="font-mono-tech text-[12px]">$0.00</code>.
                </div>
              </div>
            )}

            {displayedRun && target === "portal" && String(displayedRun.portalVersion) !== portalVersion && (
              <div className="flex items-center justify-between gap-2 border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-1.5 text-[12px] text-[var(--ink-secondary)] rounded-[2px]">
                <span>
                  Table below shows parsed items from{" "}
                  <code className="font-mono-tech text-[11px] text-[var(--ink-primary)]">
                    {displayedRun.portalVersion}
                  </code>{" "}
                  {isCachedView ? "cached replay" : "last run"}. Active target is{" "}
                  <code className="font-mono-tech text-[11px] text-[var(--ink-primary)]">{portalVersion}</code>.
                </span>
              </div>
            )}

            {viewMode === "rendered" ? (
              <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-[2px]">
                {displayedRun && displayedRun.finalVerify.items.length > 0 ? (
                  isCustomWatch ? (
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead className="bg-[var(--surface-2)] text-[var(--ink-secondary)]">
                        <tr>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">Title</th>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">Value</th>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedRun.finalVerify.items.map((item, idx) => (
                          <tr key={idx} className="border-b border-[var(--border-subtle)] last:border-b-0">
                            <td className="px-3 py-2.5 font-medium text-[var(--ink-primary)] break-words">
                              {isSafeHttpsUrl(item.link) ? (
                                <a
                                  href={item.link}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="evidence-link inline-flex items-baseline gap-1 text-[var(--ink-primary)] underline"
                                >
                                  <span>{formatCellValue(item.title)}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0 self-center" aria-hidden="true" />
                                </a>
                              ) : (
                                formatCellValue(item.title)
                              )}
                            </td>
                            <td className="font-mono-tech px-3 py-2.5 text-[var(--ink-primary)] break-words">
                              {formatCellValue(item.value)}
                            </td>
                            <td className="px-3 py-2.5 text-[var(--ink-secondary)] break-words">
                              {formatCellValue(item.details ?? item.meta)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead className="bg-[var(--surface-2)] text-[var(--ink-secondary)]">
                        <tr>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">
                            {target === "portal" ? "Award" : "Book title"}
                          </th>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold text-right">
                            {target === "portal" ? "Stipend" : "Price"}
                          </th>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">
                            {target === "portal" ? "Deadline" : "Availability"}
                          </th>
                          <th className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold">
                            {target === "portal" ? "State" : "Rating"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedRun.finalVerify.items.map((item, idx) => (
                          <tr key={idx} className="border-b border-[var(--border-subtle)] last:border-b-0">
                            <td className="px-3 py-2.5 font-medium text-[var(--ink-primary)]">
                              {String(item.title ?? "")}
                            </td>
                            <td className="font-mono-tech px-3 py-2.5 text-right text-[var(--ink-primary)] whitespace-nowrap">
                              {target === "portal"
                                ? formatMoney(item.stipend_usd, "USD")
                                : formatMoney(item.price_gbp, "GBP")}
                            </td>
                            <td className="font-mono-tech px-3 py-2.5 text-[var(--ink-secondary)] whitespace-nowrap">
                              {String(target === "portal" ? item.deadline ?? "" : item.availability ?? "")}
                            </td>
                            <td className="px-3 py-2.5 text-[var(--ink-secondary)] whitespace-nowrap">
                              {String(target === "portal" ? item.status ?? "" : `${item.rating ?? ""}/5`)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : (
                  <div className="p-5 text-[13px] text-[var(--ink-secondary)]">
                    No verified extraction recorded for this target yet. Click{" "}
                    <strong className="text-[var(--ink-primary)]">Run Mender watch</strong> to parse it live.
                  </div>
                )}
              </div>
            ) : (
              <pre className="font-mono-tech m-0 max-h-[300px] overflow-auto border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-[12px] leading-relaxed text-[var(--ink-primary)] rounded-[2px]">
                {target === "portal"
                  ? state?.portal.html ?? "Loading portal HTML..."
                  : displayedRun?.finalVerify.fingerprint_text ||
                    (target === "books"
                      ? "Run Mender watch on books.toscrape.com to inspect live extraction."
                      : "Run Mender watch on this custom URL to inspect extracted text.")}
              </pre>
            )}

            {/* Changes & Outbound Alerts Ruled Strip (ALL watches) */}
            <div className="border-t border-[var(--border-subtle)] pt-3 flex flex-col gap-3 min-w-0">
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="m-0 text-[13px] font-semibold text-[var(--ink-primary)]">
                    Changes since last run
                  </h3>
                  {displayedRun?.changes ? (
                    displayedRun.changes.hasChanges ? (
                      <span className="font-mono-tech border border-[var(--status-ok)] bg-[var(--status-ok-tint)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-ok)] rounded-[1px]">
                        CHANGED
                      </span>
                    ) : displayedRun.changes.baseline ? (
                      <span className="font-mono-tech border border-[var(--border-strong)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)] rounded-[1px]">
                        BASELINE
                      </span>
                    ) : (
                      <span className="font-mono-tech border border-[var(--border-subtle)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-muted)] rounded-[1px]">
                        UNCHANGED
                      </span>
                    )
                  ) : null}
                </div>

                {displayedRun?.changes ? (
                  <div
                    className={`rounded-[2px] border px-3 py-2 text-[12px] ${
                      displayedRun.changes.hasChanges
                        ? "border-[var(--status-ok)] bg-[var(--status-ok-tint)] text-[var(--ink-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    <p
                      className={`m-0 font-medium ${
                        displayedRun.changes.hasChanges ? "text-[var(--status-ok)]" : "text-[var(--ink-primary)]"
                      }`}
                    >
                      {displayedRun.changes.summaryText}
                    </p>
                    {changeBullets.length > 0 && (
                      <ul className="m-0 mt-1.5 list-none p-0 flex flex-col gap-0.5">
                        {changeBullets.map((b, idx) => (
                          <li key={idx} className="font-mono-tech text-[11px] text-[var(--ink-primary)] break-words">
                            <span className="font-semibold text-[var(--status-ok)]">{b.kind}</span> {b.text}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="m-0 text-[12px] text-[var(--ink-muted)]">
                    Run Mender watch to establish a baseline and track item-level additions, removals, or edits.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 min-w-0">
                <label
                  htmlFor="watch-alert-webhook"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-primary)]"
                >
                  <Bell className="h-3.5 w-3.5 text-[var(--ink-secondary)]" aria-hidden="true" />
                  Alert webhook
                </label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center min-w-0">
                  <input
                    id="watch-alert-webhook"
                    type="url"
                    value={webhookDraft}
                    onChange={(e) => setWebhookDraft(e.target.value)}
                    disabled={busyAction !== null}
                    placeholder="https://ntfy.sh/mender-alerts or Discord/Slack webhook"
                    className="font-mono-tech min-h-[40px] sm:min-h-[34px] min-w-0 flex-1 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[16px] sm:text-[12px] text-[var(--ink-primary)] disabled:opacity-60"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleSaveWebhook}
                      disabled={busyAction !== null || !activeWatch}
                      className="btn-relay btn-ghost inline-flex min-h-[40px] sm:min-h-[34px] flex-1 sm:flex-none items-center justify-center rounded-[2px] border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 text-[12px] font-medium text-[var(--ink-primary)] cursor-pointer disabled:opacity-60"
                    >
                      {busyAction === "save-webhook" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        "Save"
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleTestAlert}
                      disabled={busyAction !== null || !activeWatch}
                      className="btn-relay btn-primary inline-flex min-h-[40px] sm:min-h-[34px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-[2px] bg-[var(--ink-primary)] px-3 text-[12px] font-semibold text-[var(--surface-1)] cursor-pointer disabled:opacity-60"
                    >
                      {busyAction === "test-alert" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      )}
                      Test alert
                    </button>
                  </div>
                </div>

                {webhookNotice && (
                  <p
                    role={webhookNotice.tone === "fault" ? "alert" : "status"}
                    className={`m-0 font-mono-tech text-[11px] break-words ${
                      webhookNotice.tone === "ok"
                        ? "text-[var(--status-ok)]"
                        : webhookNotice.tone === "fault"
                          ? "text-[var(--accent)]"
                          : "text-[var(--ink-secondary)]"
                    }`}
                  >
                    {webhookNotice.tone === "ok" ? "OK · " : webhookNotice.tone === "fault" ? "ERROR · " : ""}
                    {webhookNotice.text}
                  </p>
                )}

                {shownAlertReceipt && (
                  <p
                    className={`m-0 font-mono-tech text-[11px] break-words ${
                      shownAlertReceipt.delivered ? "text-[var(--status-ok)]" : "text-[var(--accent)]"
                    }`}
                  >
                    Last run alert: {formatAlertFeedback(shownAlertReceipt)}
                  </p>
                )}
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <h3 className="m-0 mb-2 text-[13px] font-semibold text-[var(--ink-primary)]">
                Verification contract &amp; runner boundary
              </h3>
              <dl className="m-0 grid grid-cols-1 gap-y-2 text-[12px] sm:grid-cols-2 sm:gap-x-6">
                <div className="border-b border-[var(--border-subtle)] pb-1.5">
                  <dt className="text-[var(--ink-muted)]">Required schema</dt>
                  <dd className="m-0 mt-0.5 font-mono-tech text-[var(--ink-primary)]">
                    {target === "portal"
                      ? "items >= 2, stipend_usd > 0, ISO date"
                      : target === "books"
                        ? "items >= 3, price_gbp > 0, rating 1..5"
                        : "items >= 1, non-empty title"}
                  </dd>
                </div>
                <div className="border-b border-[var(--border-subtle)] pb-1.5">
                  <dt className="text-[var(--ink-muted)]">
                    {isCustomWatch ? "Parser module" : "Target selector set"}
                  </dt>
                  <dd className="m-0 mt-0.5 font-mono-tech text-[var(--ink-primary)] break-all">
                    {target === "portal"
                      ? portalVersion === "v1"
                        ? ".grant-card / .grant-amount"
                        : portalVersion === "v2"
                          ? ".row-item-x9 / .cell-cash"
                          : "#grants-ledger [data-award-cents]"
                      : target === "books"
                        ? "article.product_pod / p.price_color"
                        : currentParserName}
                  </dd>
                </div>
                <div className="border-b border-[var(--border-subtle)] pb-1.5 sm:border-b-0 sm:pb-0">
                  <dt className="text-[var(--ink-muted)]">Worker connectors</dt>
                  <dd className="m-0 mt-0.5 font-mono-tech text-[var(--ink-primary)]">
                    0 attached (keys stay on mender-desk)
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Egress policy</dt>
                  <dd className="m-0 mt-0.5 font-mono-tech text-[var(--ink-primary)]">
                    {isCustomWatch
                      ? "mender-desk SSRF fetch -> runner file"
                      : "portal grant + books.toscrape.com only"}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[12px] text-[var(--ink-muted)]">
              <span className="min-w-0 break-all">
                Active target source:{" "}
                <strong className="font-mono-tech text-[var(--ink-primary)]">
                  {target === "portal"
                    ? `portal ${portalVersion}`
                    : target === "books"
                      ? "https://books.toscrape.com/"
                      : activeWatch?.url ?? target}
                </strong>
              </span>
              {displayedRun && (
                <span className="font-mono-tech shrink-0">
                  Last check {formatTime(displayedRun.finishedAt)} · {displayedRun.durationMs}ms
                </span>
              )}
            </div>
          </div>

          {/* Right 5 Cols: Split-Flap Checkpoint Ribbon & Repair Pipeline */}
          <div
            className={`bg-[var(--bg)] p-4 sm:p-5 md:col-span-5 flex flex-col gap-4 min-w-0 ${
              mobilePane === "pipeline" ? "flex" : "hidden md:flex"
            }`}
          >
            {/* Signature Detail: Split-Flap Checkpoint & Fault Ribbon */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h2 className="m-0 text-[1.05rem] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
                  Checkpoint ribbon
                </h2>
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  {displayedRun?.environment ?? state?.environment ?? "local-sandbox"}
                </span>
              </div>

              {displayedRun && displayedRun.checkpoints.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {displayedRun.checkpoints.slice(-3).map((chk) => (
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
                  ))}
                </div>
              ) : (
                <div className="checkpoint-ticket px-3 py-2.5 text-[13px] text-[var(--ink-secondary)]">
                  No checkpoints saved yet. Run Mender watch to capture the baseline green state.
                </div>
              )}
            </div>

            {/* Pinecone fingerprint similarity meter */}
            <div className="border-y border-[var(--border-subtle)] py-3">
              <div className="flex items-center justify-between gap-2 text-[12px] mb-1.5">
                <span className="font-semibold text-[var(--ink-primary)]">Pinecone fingerprint match</span>
                <span className="font-mono-tech font-medium text-[var(--ink-primary)]">
                  {displayedRun ? `${displayedRun.fingerprint.score.toFixed(2)} / 1.00` : "n/a"}
                </span>
              </div>
              <div
                className="relative h-2.5 w-full bg-[var(--surface-2)] border border-[var(--border-subtle)] rounded-[1px]"
                role="meter"
                aria-label="Pinecone fingerprint similarity score"
                aria-valuemin={0}
                aria-valuemax={1}
                aria-valuenow={displayedRun?.fingerprint.score ?? 0}
              >
                <div
                  className="h-full transition-opacity duration-150"
                  style={{
                    width: `${Math.round((displayedRun?.fingerprint.score ?? 0) * 100)}%`,
                    backgroundColor:
                      displayedRun?.fingerprint.accepted === false ? "var(--accent)" : "var(--status-ok)",
                  }}
                />
                <div
                  className="absolute top-[-3px] bottom-[-3px] w-[2px] bg-[var(--ink-primary)]"
                  style={{ left: "72%" }}
                  title="Acceptance threshold: 0.72"
                />
              </div>
              <p className="m-0 mt-1.5 text-[12px] text-[var(--ink-muted)]">
                {displayedRun
                  ? `${displayedRun.fingerprint.reason} (API ${displayedRun.fingerprint.apiVersion})`
                  : "Threshold 0.72 rejects hallucinated zero-dollar or empty parses."}
              </p>
            </div>

            {/* Poisoned patch proof toggle */}
            {target === "portal" && (
              <label className="flex items-start gap-2.5 text-[13px] text-[var(--ink-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={simulateBadPatch}
                  onChange={(e) => setSimulateBadPatch(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)] cursor-pointer"
                />
                <span>
                  Test poisoned <code className="font-mono-tech text-[12px]">$0.00</code> patch first to prove live{" "}
                  <code className="font-mono-tech text-[12px]">sprite.restore</code> rollback
                </span>
              </label>
            )}

            {/* Sequential Pipeline Log */}
            <div className="flex-1 min-w-0">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="m-0 text-[13px] font-semibold text-[var(--ink-primary)]">Execution trace</h3>
                {displayedRun?.outcome === "healed" && (
                  <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-ok)]">
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    HEALED
                  </span>
                )}
              </div>

              {loadingInitial ? (
                <div className="text-[13px] text-[var(--ink-muted)]">Loading verification trace...</div>
              ) : displayedRun && displayedRun.steps.length > 0 ? (
                <ol className="m-0 list-none border-t border-[var(--border-subtle)] p-0">
                  {displayedRun.steps.map((step) => {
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
                          <div className="mt-0.5 text-[var(--ink-secondary)] leading-snug break-words">
                            {step.detail}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="m-0 text-[13px] text-[var(--ink-muted)]">No run recorded yet for this target.</p>
              )}
            </div>
          </div>
        </section>

        {/* Band 2: Full-Width Ruled Unified Diff Drawer */}
        <section
          aria-label="Parser patch diff"
          className="border-b border-[var(--border-subtle)] bg-[var(--surface-1)] md:border-x md:border-[var(--border-subtle)]"
        >
          <button
            type="button"
            onClick={() => setDiffOpen((v) => !v)}
            aria-expanded={diffOpen}
            className="flex w-full min-h-[48px] items-center justify-between gap-3 px-4 py-3 text-left sm:px-5 cursor-pointer btn-relay btn-ghost"
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <Code2 className="h-4 w-4 shrink-0 text-[var(--ink-secondary)]" aria-hidden="true" />
              <span className="text-[14px] font-semibold text-[var(--ink-primary)] break-all">
                Parser patch diff ({currentParserName})
              </span>
              {displayedRun?.patchProvider && displayedRun.patchProvider !== "none" && (
                <span className="font-mono-tech border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] rounded-[1px]">
                  {displayedRun.patchProvider}
                </span>
              )}
            </div>
            {diffOpen ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ink-secondary)]" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ink-secondary)]" aria-hidden="true" />
            )}
          </button>

          {diffOpen && (
            <div className="border-t border-[var(--border-subtle)]">
              {displayedRun?.patchSummary && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-2)] px-4 py-2 text-[12px] text-[var(--ink-secondary)] sm:px-5">
                  <span>{displayedRun.patchSummary}</span>
                  {displayedRun.injectionFlags.length > 0 && (
                    <span className="font-mono-tech text-[11px] font-medium text-[var(--accent)]">
                      Flags caught: {displayedRun.injectionFlags.join(", ")}
                    </span>
                  )}
                </div>
              )}

              {diffLines.length > 0 ? (
                <pre className="font-mono-tech m-0 max-h-[260px] overflow-auto text-[12px] leading-[1.55]">
                  {diffLines.map((line, idx) => {
                    const cls =
                      line.startsWith("---") || line.startsWith("+++") || line.startsWith("@@")
                        ? "diff-line-meta"
                        : line.startsWith("+")
                          ? "diff-line-add"
                          : line.startsWith("-")
                            ? "diff-line-del"
                            : "";
                    return (
                      <div key={idx} className={`px-4 py-0 whitespace-pre sm:px-5 ${cls}`}>
                        {line || " "}
                      </div>
                    );
                  })}
                </pre>
              ) : (
                <div className="px-4 py-4 text-[13px] text-[var(--ink-muted)] sm:px-5">
                  No diff generated on the latest run because the active parser matched the target schema.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Band 3: 4/4/4 Verifiable Evidence Receipt Strip */}
        <section
          aria-label="Verifiable evidence receipts"
          className="blueprint-grid md:grid-cols-3 md:border-x md:border-[var(--border-subtle)] border-t-0"
        >
          {/* Box Archive */}
          <div className="bg-[var(--bg)] p-4 sm:p-5 flex flex-col gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--ink-primary)]">
                <Archive className="h-4 w-4 text-[var(--ink-secondary)]" aria-hidden="true" />
                Box archive receipt
              </h3>
              <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                {displayedRun?.boxArchive?.provider === "box-gateway" ? "LIVE OAUTH" : "FALLBACK"}
              </span>
            </div>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-[var(--ink-muted)]">Folder</dt>
              <dd className="m-0 font-mono-tech truncate text-[var(--ink-primary)]">
                {displayedRun?.boxArchive?.folderName ?? "Mender-Archive"}
              </dd>
              <dt className="text-[var(--ink-muted)]">Snapshot</dt>
              <dd className="m-0 font-mono-tech truncate text-[var(--ink-primary)]">
                {displayedRun?.boxArchive?.snapshotFileName ?? "none yet"}
              </dd>
              <dt className="text-[var(--ink-muted)]">Diff</dt>
              <dd className="m-0 font-mono-tech truncate text-[var(--ink-primary)]">
                {displayedRun?.boxArchive?.diffFileName ?? "none"}
              </dd>
            </dl>
            <a
              href="/api/evidence/run"
              target="_blank"
              rel="noreferrer"
              className="evidence-link mt-auto inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ink-primary)] underline"
            >
              Inspect run JSON
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>

          {/* Pinecone Fingerprint */}
          <div className="bg-[var(--bg)] p-4 sm:p-5 flex flex-col gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 text-[14px] font-semibold text-[var(--ink-primary)]">Pinecone fingerprint</h3>
              <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                {displayedRun?.fingerprint.apiVersion ?? "2025-10"}
              </span>
            </div>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-[var(--ink-muted)]">Provider</dt>
              <dd className="m-0 font-mono-tech truncate text-[var(--ink-primary)]">
                {displayedRun?.fingerprint.provider ?? "pending"}
              </dd>
              <dt className="text-[var(--ink-muted)]">Score</dt>
              <dd className="m-0 font-mono-tech text-[var(--ink-primary)]">
                {displayedRun ? `${displayedRun.fingerprint.score.toFixed(4)} (min 0.72)` : "pending"}
              </dd>
              <dt className="text-[var(--ink-muted)]">Baseline</dt>
              <dd className="m-0 font-mono-tech truncate text-[var(--ink-primary)]">
                {displayedRun?.fingerprint.matchedCheckpointId ?? "initial"}
              </dd>
            </dl>
            <span className="mt-auto text-[12px] text-[var(--ink-muted)]">
              Catches silent $0.00 or empty parses before checkpointing.
            </span>
          </div>

          {/* Runner Isolation */}
          <div className="bg-[var(--bg)] p-4 sm:p-5 flex flex-col gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--ink-primary)]">
                <ShieldCheck className="h-4 w-4 text-[var(--status-ok)]" aria-hidden="true" />
                Runner isolation proof
              </h3>
              <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                {isolation ? "LIVE SPRITE" : "LOCAL SANDBOX"}
              </span>
            </div>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-[var(--ink-muted)]">Env keys</dt>
              <dd className="m-0 font-mono-tech text-[var(--ink-primary)]">
                {isolation ? isolation.env_secret_count : displayedRun?.envSecretCount ?? 0} secrets
              </dd>
              <dt className="text-[var(--ink-muted)]">DNS egress</dt>
              <dd className="m-0 font-mono-tech text-[var(--ink-primary)]">
                {isolation ? (isolation.egress_dns_blocked ? "blocked" : "open") : "pending live capture"}
              </dd>
              <dt className="text-[var(--ink-muted)]">Policy lock</dt>
              <dd className="m-0 font-mono-tech text-[var(--ink-primary)]">
                {isolation ? (isolation.network_policy_locked ? "403 read-only" : "mutable") : "pending live capture"}
              </dd>
            </dl>
            <a
              href="/api/evidence/isolation"
              target="_blank"
              rel="noreferrer"
              className="evidence-link mt-auto inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ink-primary)] underline"
            >
              Inspect isolation JSON
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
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
