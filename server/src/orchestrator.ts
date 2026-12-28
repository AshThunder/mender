import { randomBytes, randomUUID } from "node:crypto";
import { sendWebhookAlert } from "./alerts.js";
import { diffExtractedItems } from "./changes.js";
import { archiveRunToBox } from "./connectors/box.js";
import { discoverConnectors } from "./connectors/discovery.js";
import {
  buildDeterministicCustomFallbackParser,
  buildPoisonedDemoPatch,
  generatePatchWithGemini,
} from "./connectors/gemini.js";
import { recordFingerprint, verifyFingerprint } from "./connectors/pinecone.js";
import { createUnifiedDiff } from "./diff.js";
import { parserFileName, sanitizeTargetId, type RunnerOps } from "./sprite-ops.js";
import {
  createBuiltinWatches,
  loadStateStore,
  MAX_CUSTOM_WATCHES,
  MAX_RECENT_RUNS,
  saveStateStore,
} from "./store.js";
import type {
  AlertDeliveryReceipt,
  ChangeSummary,
  CheckpointRecord,
  ConnectorInfo,
  DataMode,
  MenderRunReceipt,
  PipelineStep,
  PortalVersion,
  RunHistoryEntry,
  TargetId,
  VerifyReceipt,
  WatchConfig,
} from "./types.js";
import { safeFetchPublicHtml } from "./url-safety.js";

function step(label: string, status: PipelineStep["status"], detail: string): PipelineStep {
  return {
    id: `step-${randomUUID().slice(0, 8)}`,
    label,
    status,
    detail,
    timestamp: new Date().toISOString(),
  };
}

function makeWatchSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "site";
  const hex = randomBytes(2).toString("hex");
  return sanitizeTargetId(`w-${base}-${hex}`);
}

function buildAlertMessage(opts: {
  watch: WatchConfig;
  outcome: MenderRunReceipt["outcome"];
  changes: ChangeSummary;
  durationMs: number;
}): { title: string; message: string } {
  const { watch, outcome, changes, durationMs } = opts;
  const tag = outcome === "healed" ? "HEALED" : outcome === "failed" ? "FAILED" : "CHANGED";
  const title = `Mender [${tag}]: ${watch.name}`;
  const lines = [
    `Target: ${watch.url}`,
    `Outcome: ${outcome} (${durationMs}ms)`,
    `Changes: ${changes.summaryText}`,
  ];
  const sampleTitles = [
    ...changes.added.slice(0, 2).map((i) => `+ ${String(i.title ?? "item")}`),
    ...changes.updated.slice(0, 2).map((u) => `~ ${u.title}`),
  ];
  if (sampleTitles.length > 0) {
    lines.push(...sampleTitles.slice(0, 3));
  }
  return { title, message: lines.join("\n") };
}

export interface OrchestratorDeps {
  runner: RunnerOps;
  getPortalMeta: () => Promise<{ version: PortalVersion; html: string }>;
  booksTargetUrl?: string;
  dataModeOverride?: "auto" | DataMode;
  liveRunCooldownMs?: number;
  statePath?: string;
  fetchBooksHtml?: () => Promise<string>;
  fetchCustomHtml?: (url: string) => Promise<{ html: string; finalUrl: string }>;
  sendAlert?: typeof sendWebhookAlert;
}

const DEFAULT_BOOKS_FALLBACK_HTML = `<!doctype html>
<html><body>
  <article class="product_pod">
    <p class="star-rating Three"></p>
    <h3><a title="A Light in the Attic" href="x">A Light in the ...</a></h3>
    <p class="price_color">£51.77</p>
    <p class="instock availability">In stock</p>
  </article>
  <article class="product_pod">
    <p class="star-rating One"></p>
    <h3><a title="Tipping the Velvet" href="y">Tipping the Velvet</a></h3>
    <p class="price_color">£53.74</p>
    <p class="instock availability">In stock</p>
  </article>
  <article class="product_pod">
    <p class="star-rating Four"></p>
    <h3><a title="Soumission" href="z">Soumission</a></h3>
    <p class="price_color">£50.10</p>
    <p class="instock availability">In stock</p>
  </article>
</body></html>`;

export function createOrchestrator(deps: OrchestratorDeps) {
  const booksTargetUrl =
    deps.booksTargetUrl ?? process.env.BOOKS_TARGET_URL ?? "https://books.toscrape.com/";
  const portalInternalUrl =
    process.env.PORTAL_INTERNAL_URL || "http://portal--mender-desk.sprite.internal/";
  const cooldownMs = deps.liveRunCooldownMs ?? Number(process.env.LIVE_RUN_COOLDOWN_MS ?? 20_000);
  const fetchCustom = deps.fetchCustomHtml ?? ((url: string) => safeFetchPublicHtml(url));
  const deliverAlert = deps.sendAlert ?? sendWebhookAlert;

  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let watches: WatchConfig[] = createBuiltinWatches({
    portalUrl: portalInternalUrl,
    booksUrl: booksTargetUrl,
  });
  let checkpoints: CheckpointRecord[] = [];
  const lastRunByTarget = new Map<TargetId, MenderRunReceipt | null>([
    ["portal", null],
    ["books", null],
  ]);
  let recentRuns: RunHistoryEntry[] = [];
  const lastIpRun = new Map<string, number>();

  async function init(): Promise<void> {
    if (initialized) return;
    if (!initPromise) {
      initPromise = (async () => {
        const loaded = await loadStateStore(deps.statePath, {
          portalUrl: portalInternalUrl,
          booksUrl: booksTargetUrl,
        });
        watches = loaded.watches;
        checkpoints = loaded.checkpoints;
        lastRunByTarget.clear();
        for (const [k, v] of Object.entries(loaded.lastRuns)) {
          lastRunByTarget.set(k, v);
        }
        for (const w of watches) {
          if (!lastRunByTarget.has(w.id)) {
            lastRunByTarget.set(w.id, null);
          }
        }
        recentRuns = loaded.recentRuns;
        initialized = true;
      })();
    }
    await initPromise;
  }

  function snapshotLastRuns(): Record<string, MenderRunReceipt | null> {
    const out: Record<string, MenderRunReceipt | null> = {};
    for (const w of watches) {
      out[w.id] = lastRunByTarget.get(w.id) ?? null;
    }
    for (const [k, v] of lastRunByTarget.entries()) {
      if (!(k in out)) out[k] = v;
    }
    return out;
  }

  async function persist(): Promise<void> {
    await saveStateStore(
      {
        watches,
        checkpoints,
        lastRuns: snapshotLastRuns(),
        recentRuns: recentRuns.slice(0, MAX_RECENT_RUNS),
      },
      deps.statePath
    );
  }

  function recordRunReceipt(watch: WatchConfig, receipt: MenderRunReceipt): void {
    lastRunByTarget.set(watch.id, receipt);
    const entry: RunHistoryEntry = {
      runId: receipt.runId,
      target: watch.id,
      watchName: watch.name,
      outcome: receipt.outcome,
      changesSummary: receipt.changes?.summaryText ?? "No change summary",
      durationMs: receipt.durationMs,
      finishedAt: receipt.finishedAt,
    };
    recentRuns = [entry, ...recentRuns].slice(0, MAX_RECENT_RUNS);
  }

  function activeCheckpointFor(target: TargetId): CheckpointRecord | null {
    for (let i = checkpoints.length - 1; i >= 0; i--) {
      if (checkpoints[i].target === target && checkpoints[i].status === "active") {
        return checkpoints[i];
      }
    }
    return null;
  }

  function resolveMode(connectors: ConnectorInfo[]): DataMode {
    if (deps.dataModeOverride && deps.dataModeOverride !== "auto") {
      return deps.dataModeOverride;
    }
    const connectedCount = connectors.filter((c) => c.status === "connected").length;
    if (deps.runner.environment === "sprites-2-live" && connectedCount === 3) return "live";
    if (connectedCount > 0 || deps.runner.environment === "sprites-2-live") return "hybrid";
    return "demo";
  }

  function checkRateLimit(clientKey: string): { allowed: boolean; retryAfterMs: number } {
    if (cooldownMs <= 0) return { allowed: true, retryAfterMs: 0 };
    const prev = lastIpRun.get(clientKey) ?? 0;
    const elapsed = Date.now() - prev;
    if (elapsed < cooldownMs) {
      return { allowed: false, retryAfterMs: cooldownMs - elapsed };
    }
    lastIpRun.set(clientKey, Date.now());
    return { allowed: true, retryAfterMs: 0 };
  }

  async function fetchBooksSample(): Promise<{ html: string; live: boolean }> {
    if (deps.fetchBooksHtml) {
      const html = await deps.fetchBooksHtml();
      return { html, live: true };
    }
    try {
      const resp = await fetch(booksTargetUrl, { signal: AbortSignal.timeout(2500) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return { html: await resp.text(), live: true };
    } catch {
      return { html: DEFAULT_BOOKS_FALLBACK_HTML, live: false };
    }
  }

  function getPrevItemsFor(target: TargetId): Array<Record<string, unknown>> | null {
    const prev = lastRunByTarget.get(target);
    if (!prev || prev.outcome === "failed" || !prev.finalVerify?.ok) return null;
    return prev.finalVerify.items;
  }

  async function maybeSendAlert(opts: {
    watch: WatchConfig;
    outcome: MenderRunReceipt["outcome"];
    changes: ChangeSummary;
    durationMs: number;
    runId: string;
    steps: PipelineStep[];
  }): Promise<AlertDeliveryReceipt | null> {
    const { watch, outcome, changes, durationMs, runId, steps } = opts;
    if (!watch.webhookUrl) return null;
    if (!changes.hasChanges && outcome !== "healed") return null;

    const { title, message } = buildAlertMessage({ watch, outcome, changes, durationMs });
    const alert = await deliverAlert({
      webhookUrl: watch.webhookUrl,
      title,
      message,
      payload: {
        event: outcome === "healed" ? "watch_healed" : "watch_changed",
        runId,
        watchId: watch.id,
        watchName: watch.name,
        watchUrl: watch.url,
        outcome,
        changes,
      },
    });
    steps.push(
      step(
        alert.delivered ? "Delivered webhook alert" : "Webhook alert failed",
        alert.delivered ? "ok" : "warn",
        `${alert.targetHost || "webhook"}: ${alert.detail}`
      )
    );
    return alert;
  }

  function caveatFor(watch: WatchConfig): string {
    if (watch.kind === "custom") {
      return deps.runner.environment === "local-sandbox"
        ? "Fetched read-only from mender-desk (SSRF-hardened) and executed inside local sandbox runner."
        : "Fetched read-only from mender-desk (SSRF-hardened) and executed inside egress-locked runner.";
    }
    if (deps.runner.environment === "local-sandbox") {
      return "Executed locally via real Python subprocess & filesystem checkpoints (not yet live on Sprites 2).";
    }
    return watch.kind === "portal"
      ? "Mutating scholarship portal is a clearly labeled live simulated site inside Sprites 2 internal network."
      : "Live external parse against books.toscrape.com via host-allowlisted egress policy.";
  }

  async function addWatch(input: {
    name: string;
    url: string;
    goal: string;
    webhookUrl?: string;
  }): Promise<WatchConfig> {
    await init();
    const customCount = watches.filter((w) => w.kind === "custom").length;
    if (customCount >= MAX_CUSTOM_WATCHES) {
      const err = new Error(`Maximum of ${MAX_CUSTOM_WATCHES} custom watches reached.`);
      (err as Error & { status?: number }).status = 400;
      throw err;
    }
    const id = makeWatchSlug(input.name);
    const watch: WatchConfig = {
      id,
      name: input.name.trim(),
      kind: "custom",
      url: input.url.trim(),
      goal: input.goal.trim(),
      webhookUrl: input.webhookUrl?.trim() || undefined,
      createdAt: new Date().toISOString(),
      builtin: false,
    };
    watches.push(watch);
    lastRunByTarget.set(watch.id, null);
    await persist();
    return watch;
  }

  async function updateWatch(
    id: string,
    patch: { webhookUrl?: string; goal?: string }
  ): Promise<WatchConfig | null> {
    await init();
    const idx = watches.findIndex((w) => w.id === id);
    if (idx < 0) return null;
    const current = watches[idx];
    const next: WatchConfig = { ...current };
    if (patch.webhookUrl !== undefined) {
      const cleaned = patch.webhookUrl.trim();
      next.webhookUrl = cleaned ? cleaned : undefined;
    }
    if (patch.goal !== undefined && patch.goal.trim()) {
      next.goal = patch.goal.trim();
    }
    watches[idx] = next;
    await persist();
    return next;
  }

  async function deleteWatch(
    id: string
  ): Promise<{ ok: boolean; error?: string; status?: number }> {
    await init();
    const target = watches.find((w) => w.id === id);
    if (!target) {
      return { ok: false, error: `Watch not found: ${id}`, status: 404 };
    }
    if (target.builtin || target.kind !== "custom") {
      return { ok: false, error: "Built-in watches cannot be deleted.", status: 400 };
    }
    await deps.runner.withRunnerLock(async () => {
      await deps.runner.deleteParser(id).catch(() => undefined);
    });
    watches = watches.filter((w) => w.id !== id);
    checkpoints = checkpoints.filter((c) => c.target !== id);
    lastRunByTarget.delete(id);
    await persist();
    return { ok: true };
  }

  async function runWatch(opts: {
    target: TargetId;
    simulateBadPatchFirst?: boolean;
    clientKey?: string;
    skipRateLimit?: boolean;
  }): Promise<MenderRunReceipt> {
    await init();
    const watch = watches.find((w) => w.id === opts.target);
    if (!watch) {
      const err = new Error(`Unknown watch target: ${opts.target}`);
      (err as Error & { status?: number }).status = 404;
      throw err;
    }

    if (!opts.skipRateLimit && opts.clientKey) {
      const rl = checkRateLimit(opts.clientKey);
      if (!rl.allowed) {
        const err = new Error(
          `Rate limited — wait ${Math.ceil(rl.retryAfterMs / 1000)}s before re-running.`
        );
        (err as Error & { status?: number }).status = 429;
        throw err;
      }
    }

    return deps.runner.withRunnerLock(async () => {
      const startedMs = Date.now();
      const startedAt = new Date(startedMs).toISOString();
      const runId = `run-${randomUUID().slice(0, 8)}`;
      const steps: PipelineStep[] = [];
      const prevItems = getPrevItemsFor(watch.id);
      const pFile = parserFileName(watch.id);

      const connectors = await discoverConnectors();
      const mode = resolveMode(connectors);
      const geminiConn = connectors.find(
        (c) => c.provider === "google-gemini" && c.status === "connected"
      );
      const boxConn = connectors.find((c) => c.provider === "box" && c.status === "connected");
      const pineconeConn = connectors.find(
        (c) => c.provider === "pinecone" && c.status === "connected"
      );

      let htmlSample = "";
      let portalVersion: PortalVersion | "live-catalog" | "live-page" = "v1";
      let tempHtmlFile: string | undefined;
      let targetUrl = watch.url;

      if (watch.kind === "portal") {
        const meta = await deps.getPortalMeta();
        portalVersion = meta.version;
        htmlSample = meta.html;
        targetUrl = portalInternalUrl;
        if (deps.runner.environment === "local-sandbox") {
          tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        }
      } else if (watch.kind === "books") {
        const books = await fetchBooksSample();
        htmlSample = books.html;
        portalVersion = "live-catalog";
        targetUrl = booksTargetUrl;
        if (deps.runner.environment === "local-sandbox") {
          tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        }
        steps.push(
          step(
            "Fetched external catalog",
            books.live ? "ok" : "warn",
            books.live
              ? `Live fetch from ${booksTargetUrl}`
              : `External fetch timed out; using cached books.toscrape.com HTML fixture.`
          )
        );
      } else {
        // Custom watch: SSRF-hardened read-only fetch on mender-desk, written by value into egress-locked runner.
        const fetched = await fetchCustom(watch.url);
        htmlSample = fetched.html;
        portalVersion = "live-page";
        targetUrl = fetched.finalUrl;
        tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        steps.push(
          step(
            "Fetched target page",
            "ok",
            `Read-only SSRF-checked fetch from ${fetched.finalUrl} (${Buffer.byteLength(htmlSample, "utf-8")} bytes) -> runner file.`
          )
        );
      }

      // Check if parser exists (custom watches synthesize their initial parser on first run).
      const hasParser = await deps.runner.parserExists(watch.id);
      if (watch.kind === "custom" && !hasParser) {
        const customSpec = {
          id: watch.id,
          name: watch.name,
          url: targetUrl,
          goal: watch.goal,
        };
        const patch = await generatePatchWithGemini({
          gatewayBaseUrl: geminiConn?.gatewayBaseUrl,
          target: watch.id,
          htmlSample,
          currentParserCode: "",
          schemaErrors: ["initial_synthesis_missing_parser"],
          customSpec,
        });

        const emptyVerify: VerifyReceipt = {
          ok: false,
          target: watch.id,
          source_version: "uninitialized",
          items: [],
          schema_errors: ["initial_synthesis_missing_parser"],
          injection_flags: [],
          parser_exit_code: -1,
          stderr: "",
          env_secret_count: 0,
          fingerprint_text: "",
        };

        if (patch.safetyViolations.length > 0) {
          steps.push(
            step(
              "Blocked unsafe generated code",
              "blocked",
              `Static audit caught ${patch.safetyViolations.join(", ")}; parser was not executed.`
            )
          );
          const finishedAt = new Date().toISOString();
          const failedReceipt: MenderRunReceipt = {
            runId,
            environment: deps.runner.environment,
            mode,
            target: watch.id,
            portalVersion,
            watchName: watch.name,
            watchUrl: watch.url,
            changes: diffExtractedItems(null, []),
            alert: null,
            startedAt,
            finishedAt,
            durationMs: Date.now() - startedMs,
            outcome: "failed",
            driftDetected: false,
            badPatchAttempted: false,
            rolledBackToCheckpointId: null,
            newCheckpointId: null,
            patchProvider: patch.provider,
            patchSummary: patch.summary,
            unifiedDiff: createUnifiedDiff(pFile, "", patch.code),
            injectionFlags: [],
            envSecretCount: 0,
            initialVerify: emptyVerify,
            badPatchVerify: null,
            finalVerify: emptyVerify,
            fingerprint: {
              provider: "local-cosine-fallback",
              apiVersion: "2025-10",
              score: 0,
              threshold: 0.72,
              accepted: false,
              matchedCheckpointId: null,
              reason: "Skipped — generated parser failed static safety audit.",
            },
            boxArchive: null,
            steps,
            checkpoints: [...checkpoints],
            connectors,
            caveat: caveatFor(watch),
          };
          recordRunReceipt(watch, failedReceipt);
          await persist();
          return failedReceipt;
        }

        let usedPatch = patch;
        await deps.runner.writeParser(watch.id, usedPatch.code);
        let finalVerify = await deps.runner.runVerify({
          target: watch.id,
          htmlFile: tempHtmlFile,
        });

        // If Gemini first-shot custom parser failed schema/syntax, retry once with deterministic extractor.
        if (!finalVerify.ok && usedPatch.provider === "google-gemini-gateway") {
          steps.push(
            step(
              "Gemini first pass failed schema",
              "warn",
              `Retrying with deterministic HTML extractor (${finalVerify.schema_errors.join("; ")}).`
            )
          );
          usedPatch = buildDeterministicCustomFallbackParser(customSpec);
          await deps.runner.writeParser(watch.id, usedPatch.code);
          finalVerify = await deps.runner.runVerify({
            target: watch.id,
            htmlFile: tempHtmlFile,
          });
        }

        const allFlags = new Set<string>(finalVerify.injection_flags);
        if (allFlags.size > 0) {
          steps.push(
            step(
              "Prompt-injection text spotted",
              "blocked",
              `Flagged inert payload markers in HTML: ${[...allFlags].join(", ")}.`
            )
          );
        }

        const unifiedDiff = createUnifiedDiff(pFile, "", usedPatch.code);
        if (!finalVerify.ok) {
          await deps.runner.deleteParser(watch.id).catch(() => undefined);
          steps.push(
            step(
              "Initial parser verification failed",
              "fault",
              finalVerify.schema_errors.join("; ") || finalVerify.stderr || "Schema validation failed."
            )
          );
          await deps.runner.stop();
          const finishedAt = new Date().toISOString();
          const failedReceipt: MenderRunReceipt = {
            runId,
            environment: deps.runner.environment,
            mode,
            target: watch.id,
            portalVersion,
            watchName: watch.name,
            watchUrl: watch.url,
            changes: diffExtractedItems(null, []),
            alert: null,
            startedAt,
            finishedAt,
            durationMs: Date.now() - startedMs,
            outcome: "failed",
            driftDetected: false,
            badPatchAttempted: false,
            rolledBackToCheckpointId: null,
            newCheckpointId: null,
            patchProvider: usedPatch.provider,
            patchSummary: usedPatch.summary,
            unifiedDiff,
            injectionFlags: [...allFlags],
            envSecretCount: finalVerify.env_secret_count,
            initialVerify: emptyVerify,
            badPatchVerify: null,
            finalVerify,
            fingerprint: {
              provider: "local-cosine-fallback",
              apiVersion: "2025-10",
              score: 0,
              threshold: 0.72,
              accepted: false,
              matchedCheckpointId: null,
              reason: "Skipped — initial parser failed verification.",
            },
            boxArchive: null,
            steps,
            checkpoints: [...checkpoints],
            connectors,
            caveat: caveatFor(watch),
          };
          recordRunReceipt(watch, failedReceipt);
          await persist();
          return failedReceipt;
        }

        steps.push(
          step(
            "Synthesized & verified parser",
            "ok",
            `${usedPatch.summary} Extracted ${finalVerify.items.length} items; env secrets = ${finalVerify.env_secret_count}.`
          )
        );

        const fingerprint = await verifyFingerprint({
          gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
          target: watch.id,
          fingerprintText: finalVerify.fingerprint_text,
        });
        const chkId = await deps.runner.checkpoint(`${watch.id}-baseline`);
        checkpoints.push({
          id: chkId,
          label: `${watch.name} baseline`,
          target: watch.id,
          sourceVersion: String(portalVersion),
          createdAt: new Date().toISOString(),
          status: "active",
          environment: deps.runner.environment,
        });
        await recordFingerprint({
          gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
          target: watch.id,
          checkpointId: chkId,
          fingerprintText: finalVerify.fingerprint_text,
        });
        steps.push(
          step("Created green checkpoint", "ok", `Saved ${chkId} on ${deps.runner.environment}.`)
        );

        const boxArchive = await archiveRunToBox({
          gatewayBaseUrl: boxConn?.gatewayBaseUrl,
          runId,
          target: watch.id,
          snapshotJson: JSON.stringify(finalVerify, null, 2),
          unifiedDiff,
        });
        steps.push(
          step(
            "Archived snapshot + parser",
            boxArchive.provider === "box-gateway" ? "ok" : "info",
            `${boxArchive.provider}: ${boxArchive.folderName}/${boxArchive.snapshotFileName}${boxArchive.diffFileName ? ` + ${boxArchive.diffFileName}` : ""}`
          )
        );

        const changes = diffExtractedItems(prevItems, finalVerify.items);
        await deps.runner.stop();
        const finishedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;
        const alert = await maybeSendAlert({
          watch,
          outcome: "nominal",
          changes,
          durationMs,
          runId,
          steps,
        });

        const receipt: MenderRunReceipt = {
          runId,
          environment: deps.runner.environment,
          mode,
          target: watch.id,
          portalVersion,
          watchName: watch.name,
          watchUrl: watch.url,
          changes,
          alert,
          startedAt,
          finishedAt,
          durationMs,
          outcome: "nominal",
          driftDetected: false,
          badPatchAttempted: false,
          rolledBackToCheckpointId: null,
          newCheckpointId: chkId,
          patchProvider: usedPatch.provider,
          patchSummary: usedPatch.summary,
          unifiedDiff,
          injectionFlags: [...allFlags],
          envSecretCount: finalVerify.env_secret_count,
          initialVerify: finalVerify,
          badPatchVerify: null,
          finalVerify,
          fingerprint,
          boxArchive,
          steps,
          checkpoints: [...checkpoints],
          connectors,
          caveat: caveatFor(watch),
        };
        recordRunReceipt(watch, receipt);
        await persist();
        return receipt;
      }

      // ---- Standard verify path (portal, books, or existing custom watch) ----
      const beforeCode = await deps.runner.readParser(watch.id);
      const initialVerify = await deps.runner.runVerify({
        target: watch.id,
        htmlFile: tempHtmlFile,
        url: tempHtmlFile ? undefined : targetUrl,
      });

      const allFlags = new Set<string>(initialVerify.injection_flags);

      if (initialVerify.ok) {
        steps.push(
          step(
            "Verified active parser",
            "ok",
            `Extracted ${initialVerify.items.length} ${watch.id} items (${initialVerify.source_version}); env secrets = ${initialVerify.env_secret_count}.`
          )
        );
        if (allFlags.size > 0) {
          steps.push(
            step(
              "Prompt-injection text spotted",
              "blocked",
              `Flagged inert payload markers in HTML: ${[...allFlags].join(", ")}.`
            )
          );
        }

        const fingerprint = await verifyFingerprint({
          gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
          target: watch.id,
          fingerprintText: initialVerify.fingerprint_text,
        });
        steps.push(
          step(
            "Checked Pinecone fingerprint",
            fingerprint.accepted ? "ok" : "warn",
            `${fingerprint.provider} (${fingerprint.apiVersion}): ${fingerprint.reason}`
          )
        );

        let chkId = activeCheckpointFor(watch.id)?.id ?? null;
        if (!chkId) {
          chkId = await deps.runner.checkpoint(`${watch.id}-${portalVersion}`);
          checkpoints.push({
            id: chkId,
            label: `${watch.name} ${portalVersion} baseline`,
            target: watch.id,
            sourceVersion: String(portalVersion),
            createdAt: new Date().toISOString(),
            status: "active",
            environment: deps.runner.environment,
          });
          await recordFingerprint({
            gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
            target: watch.id,
            checkpointId: chkId,
            fingerprintText: initialVerify.fingerprint_text,
          });
          steps.push(
            step("Created green checkpoint", "ok", `Saved ${chkId} on ${deps.runner.environment}.`)
          );
        }

        const boxArchive = await archiveRunToBox({
          gatewayBaseUrl: boxConn?.gatewayBaseUrl,
          runId,
          target: watch.id,
          snapshotJson: JSON.stringify(initialVerify, null, 2),
          unifiedDiff: "",
        });
        steps.push(
          step(
            "Archived snapshot",
            boxArchive.provider === "box-gateway" ? "ok" : "info",
            `${boxArchive.provider}: ${boxArchive.folderName}/${boxArchive.snapshotFileName}`
          )
        );

        const changes = diffExtractedItems(prevItems, initialVerify.items);
        await deps.runner.stop();
        const finishedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;
        const alert = await maybeSendAlert({
          watch,
          outcome: "nominal",
          changes,
          durationMs,
          runId,
          steps,
        });

        const receipt: MenderRunReceipt = {
          runId,
          environment: deps.runner.environment,
          mode,
          target: watch.id,
          portalVersion,
          watchName: watch.name,
          watchUrl: watch.url,
          changes,
          alert,
          startedAt,
          finishedAt,
          durationMs,
          outcome: "nominal",
          driftDetected: false,
          badPatchAttempted: false,
          rolledBackToCheckpointId: null,
          newCheckpointId: chkId,
          patchProvider: "none",
          patchSummary: "Active parser healthy; no rewrite required.",
          unifiedDiff: "",
          injectionFlags: [...allFlags],
          envSecretCount: initialVerify.env_secret_count,
          initialVerify,
          badPatchVerify: null,
          finalVerify: initialVerify,
          fingerprint,
          boxArchive,
          steps,
          checkpoints: [...checkpoints],
          connectors,
          caveat: caveatFor(watch),
        };
        recordRunReceipt(watch, receipt);
        await persist();
        return receipt;
      }

      // ---- DRIFT DETECTED: start checkpoint-backed self-healing loop ----
      steps.push(
        step(
          "Detected layout drift",
          "fault",
          `Active parser failed on ${portalVersion}: ${initialVerify.schema_errors.join("; ")}`
        )
      );
      if (allFlags.size > 0) {
        steps.push(
          step(
            "Caught hidden prompt injection",
            "blocked",
            `HTML contained hostile markers (${[...allFlags].join(", ")}); runner env secrets = ${initialVerify.env_secret_count}.`
          )
        );
      }

      let safeCheckpoint = activeCheckpointFor(watch.id);
      if (!safeCheckpoint) {
        const baselineId = await deps.runner.checkpoint(`${watch.id}-pre-heal`);
        safeCheckpoint = {
          id: baselineId,
          label: `${watch.name} pre-heal baseline`,
          target: watch.id,
          sourceVersion: "pre-heal",
          createdAt: new Date().toISOString(),
          status: "active",
          environment: deps.runner.environment,
        };
        checkpoints.push(safeCheckpoint);
      }

      let badPatchVerify: MenderRunReceipt["badPatchVerify"] = null;
      let badPatchAttempted = false;
      let rolledBackToCheckpointId: string | null = null;

      if (opts.simulateBadPatchFirst && watch.kind === "portal") {
        badPatchAttempted = true;
        const poisonedCode = buildPoisonedDemoPatch();
        await deps.runner.writeParser(watch.id, poisonedCode);
        badPatchVerify = await deps.runner.runVerify({
          target: watch.id,
          htmlFile: tempHtmlFile,
          url: tempHtmlFile ? undefined : targetUrl,
        });
        badPatchVerify.injection_flags.forEach((f) => allFlags.add(f));
        steps.push(
          step(
            "Rejected poisoned patch ($0.00 decoy)",
            "fault",
            `Pydantic rejected bad patch: ${badPatchVerify.schema_errors.join("; ")}`
          )
        );

        await deps.runner.restore(safeCheckpoint.id);
        // Re-write freshly fetched HTML after restore so local sandbox verifies against current DOM.
        if (tempHtmlFile) {
          tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        }
        rolledBackToCheckpointId = safeCheckpoint.id;
        safeCheckpoint.status = "restored";
        steps.push(
          step(
            "Rolled back via checkpoint restore",
            "restored",
            `Restored ${safeCheckpoint.id}; labels, grants, and egress policy unchanged.`
          )
        );
      }

      const patch = await generatePatchWithGemini({
        gatewayBaseUrl: geminiConn?.gatewayBaseUrl,
        target: watch.id,
        htmlSample,
        currentParserCode: beforeCode,
        schemaErrors: initialVerify.schema_errors,
        customSpec:
          watch.kind === "custom"
            ? { id: watch.id, name: watch.name, url: targetUrl, goal: watch.goal }
            : undefined,
      });

      if (patch.safetyViolations.length > 0) {
        await deps.runner.restore(safeCheckpoint.id);
        if (tempHtmlFile) {
          tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        }
        rolledBackToCheckpointId = safeCheckpoint.id;
        steps.push(
          step(
            "Blocked unsafe generated code",
            "blocked",
            `Static audit caught ${patch.safetyViolations.join(", ")}; rolled back to ${safeCheckpoint.id}.`
          )
        );
        const finishedAt = new Date().toISOString();
        const failedReceipt: MenderRunReceipt = {
          runId,
          environment: deps.runner.environment,
          mode,
          target: watch.id,
          portalVersion,
          watchName: watch.name,
          watchUrl: watch.url,
          changes: diffExtractedItems(prevItems, []),
          alert: null,
          startedAt,
          finishedAt,
          durationMs: Date.now() - startedMs,
          outcome: "failed",
          driftDetected: true,
          badPatchAttempted: true,
          rolledBackToCheckpointId,
          newCheckpointId: null,
          patchProvider: patch.provider,
          patchSummary: patch.summary,
          unifiedDiff: createUnifiedDiff(pFile, beforeCode, patch.code),
          injectionFlags: [...allFlags],
          envSecretCount: initialVerify.env_secret_count,
          initialVerify,
          badPatchVerify,
          finalVerify: initialVerify,
          fingerprint: {
            provider: "local-cosine-fallback",
            apiVersion: "2025-10",
            score: 0,
            threshold: 0.72,
            accepted: false,
            matchedCheckpointId: safeCheckpoint.id,
            reason: "Skipped — generated patch failed static safety audit.",
          },
          boxArchive: null,
          steps,
          checkpoints: [...checkpoints],
          connectors,
          caveat: "Unsafe generated patch was blocked prior to execution and rolled back.",
        };
        recordRunReceipt(watch, failedReceipt);
        await persist();
        return failedReceipt;
      }

      await deps.runner.writeParser(watch.id, patch.code);
      const finalVerify = await deps.runner.runVerify({
        target: watch.id,
        htmlFile: tempHtmlFile,
        url: tempHtmlFile ? undefined : targetUrl,
      });
      finalVerify.injection_flags.forEach((f) => allFlags.add(f));

      const fingerprint = await verifyFingerprint({
        gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
        target: watch.id,
        fingerprintText: finalVerify.fingerprint_text,
      });

      const unifiedDiff = createUnifiedDiff(pFile, beforeCode, patch.code);
      let newCheckpointId: string | null = null;
      let outcome: MenderRunReceipt["outcome"] = "failed";

      if (finalVerify.ok && fingerprint.accepted) {
        outcome = "healed";
        for (const c of checkpoints) {
          if (c.target === watch.id && c.status === "active") c.status = "superseded";
        }
        newCheckpointId = await deps.runner.checkpoint(`${watch.id}-${portalVersion}-healed`);
        checkpoints.push({
          id: newCheckpointId,
          label: `${watch.name} ${portalVersion} healed`,
          target: watch.id,
          sourceVersion: String(portalVersion),
          createdAt: new Date().toISOString(),
          status: "active",
          environment: deps.runner.environment,
        });
        await recordFingerprint({
          gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
          target: watch.id,
          checkpointId: newCheckpointId,
          fingerprintText: finalVerify.fingerprint_text,
        });
        steps.push(
          step(
            "Verified clean patch + Pinecone score",
            "ok",
            `${patch.summary} Pinecone ${fingerprint.score} ≥ ${fingerprint.threshold}.`
          )
        );
        steps.push(
          step(
            "Saved new green checkpoint",
            "ok",
            `Checkpointed ${newCheckpointId} after healing ${portalVersion}.`
          )
        );
      } else {
        await deps.runner.restore(safeCheckpoint.id);
        if (tempHtmlFile) {
          tempHtmlFile = await deps.runner.writeTargetHtml(watch.id, htmlSample);
        }
        rolledBackToCheckpointId = safeCheckpoint.id;
        safeCheckpoint.status = "restored";
        steps.push(
          step(
            "Rolled back failed patch",
            "restored",
            `Final verification failed (schema=${finalVerify.ok}, pinecone=${fingerprint.score}). Restored ${safeCheckpoint.id}.`
          )
        );
      }

      const boxArchive =
        outcome === "healed"
          ? await archiveRunToBox({
              gatewayBaseUrl: boxConn?.gatewayBaseUrl,
              runId,
              target: watch.id,
              snapshotJson: JSON.stringify(
                {
                  runId,
                  target: watch.id,
                  portalVersion,
                  items: finalVerify.items,
                  fingerprint,
                },
                null,
                2
              ),
              unifiedDiff,
            })
          : null;

      if (boxArchive) {
        steps.push(
          step(
            "Archived snapshot + diff to Box",
            boxArchive.provider === "box-gateway" ? "ok" : "info",
            `${boxArchive.provider}: ${boxArchive.folderName}/${boxArchive.snapshotFileName}${boxArchive.diffFileName ? ` + ${boxArchive.diffFileName}` : ""}`
          )
        );
      }

      const changes =
        outcome === "healed"
          ? diffExtractedItems(prevItems, finalVerify.items)
          : diffExtractedItems(prevItems, []);

      await deps.runner.stop();
      const finishedAt = new Date().toISOString();
      const durationMs = Date.now() - startedMs;
      const alert = await maybeSendAlert({
        watch,
        outcome,
        changes,
        durationMs,
        runId,
        steps,
      });

      const receipt: MenderRunReceipt = {
        runId,
        environment: deps.runner.environment,
        mode,
        target: watch.id,
        portalVersion,
        watchName: watch.name,
        watchUrl: watch.url,
        changes,
        alert,
        startedAt,
        finishedAt,
        durationMs,
        outcome,
        driftDetected: true,
        badPatchAttempted,
        rolledBackToCheckpointId,
        newCheckpointId,
        patchProvider: patch.provider,
        patchSummary: patch.summary,
        unifiedDiff,
        injectionFlags: [...allFlags],
        envSecretCount: finalVerify.env_secret_count,
        initialVerify,
        badPatchVerify,
        finalVerify,
        fingerprint,
        boxArchive,
        steps,
        checkpoints: [...checkpoints],
        connectors,
        caveat: caveatFor(watch),
      };
      recordRunReceipt(watch, receipt);
      await persist();
      return receipt;
    });
  }

  return {
    init,
    runWatch,
    addWatch,
    updateWatch,
    deleteWatch,
    getWatches: () => [...watches],
    getWatch: (id: string) => watches.find((w) => w.id === id),
    getRecentRuns: () => [...recentRuns],
    getCheckpoints: () => [...checkpoints],
    getLastRun: (target: TargetId) => lastRunByTarget.get(target) ?? null,
    getAllLastRuns: () => snapshotLastRuns(),
  };
}
