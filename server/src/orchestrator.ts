import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { archiveRunToBox } from "./connectors/box.js";
import { discoverConnectors } from "./connectors/discovery.js";
import {
  buildPoisonedDemoPatch,
  generatePatchWithGemini,
} from "./connectors/gemini.js";
import { recordFingerprint, verifyFingerprint } from "./connectors/pinecone.js";
import { createUnifiedDiff } from "./diff.js";
import type { RunnerOps } from "./sprite-ops.js";
import type {
  CheckpointRecord,
  ConnectorInfo,
  DataMode,
  MenderRunReceipt,
  PipelineStep,
  PortalVersion,
  TargetId,
} from "./types.js";

function step(label: string, status: PipelineStep["status"], detail: string): PipelineStep {
  return {
    id: `step-${randomUUID().slice(0, 8)}`,
    label,
    status,
    detail,
    timestamp: new Date().toISOString(),
  };
}

export interface OrchestratorDeps {
  runner: RunnerOps;
  getPortalMeta: () => Promise<{ version: PortalVersion; html: string }>;
  booksTargetUrl?: string;
  dataModeOverride?: "auto" | DataMode;
  liveRunCooldownMs?: number;
  fetchBooksHtml?: () => Promise<string>;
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
  const checkpoints: CheckpointRecord[] = [];
  const lastRunByTarget = new Map<TargetId, MenderRunReceipt>();
  const lastIpRun = new Map<string, number>();
  const cooldownMs = deps.liveRunCooldownMs ?? Number(process.env.LIVE_RUN_COOLDOWN_MS ?? 20_000);
  const booksTargetUrl = deps.booksTargetUrl ?? process.env.BOOKS_TARGET_URL ?? "https://books.toscrape.com/";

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

  async function runWatch(opts: {
    target: TargetId;
    simulateBadPatchFirst?: boolean;
    clientKey?: string;
    skipRateLimit?: boolean;
  }): Promise<MenderRunReceipt> {
    if (!opts.skipRateLimit && opts.clientKey) {
      const rl = checkRateLimit(opts.clientKey);
      if (!rl.allowed) {
        const err = new Error(`Rate limited — wait ${Math.ceil(rl.retryAfterMs / 1000)}s before re-running.`);
        (err as Error & { status?: number }).status = 429;
        throw err;
      }
    }

    return deps.runner.withRunnerLock(async () => {
      const startedMs = Date.now();
      const startedAt = new Date(startedMs).toISOString();
      const runId = `run-${randomUUID().slice(0, 8)}`;
      const steps: PipelineStep[] = [];

      const connectors = await discoverConnectors();
      const mode = resolveMode(connectors);
      const geminiConn = connectors.find((c) => c.provider === "google-gemini" && c.status === "connected");
      const boxConn = connectors.find((c) => c.provider === "box" && c.status === "connected");
      const pineconeConn = connectors.find((c) => c.provider === "pinecone" && c.status === "connected");

      let htmlSample = "";
      let portalVersion: PortalVersion | "live-catalog" = "v1";
      let tempHtmlFile: string | undefined;

      if (opts.target === "portal") {
        const meta = await deps.getPortalMeta();
        portalVersion = meta.version;
        htmlSample = meta.html;
        if (deps.runner.environment === "local-sandbox") {
          tempHtmlFile = path.resolve(process.cwd(), `../.local-runner/target-${runId}.html`);
          await writeFile(tempHtmlFile, htmlSample, "utf-8").catch(async () => {
            const { mkdir } = await import("node:fs/promises");
            await mkdir(path.dirname(tempHtmlFile!), { recursive: true });
            await writeFile(tempHtmlFile!, htmlSample, "utf-8");
          });
        }
      } else {
        const books = await fetchBooksSample();
        htmlSample = books.html;
        portalVersion = "live-catalog";
        if (deps.runner.environment === "local-sandbox") {
          tempHtmlFile = path.resolve(process.cwd(), `../.local-runner/books-${runId}.html`);
          const { mkdir } = await import("node:fs/promises");
          await mkdir(path.dirname(tempHtmlFile), { recursive: true });
          await writeFile(tempHtmlFile, htmlSample, "utf-8");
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
      }

      const targetUrl =
        opts.target === "portal"
          ? process.env.PORTAL_INTERNAL_URL || "http://portal--mender-desk.sprite.internal/"
          : booksTargetUrl;

      const beforeCode = await deps.runner.readParser(opts.target);
      const initialVerify = await deps.runner.runVerify({
        target: opts.target,
        htmlFile: tempHtmlFile,
        url: tempHtmlFile ? undefined : targetUrl,
      });

      const allFlags = new Set<string>(initialVerify.injection_flags);

      if (initialVerify.ok) {
        steps.push(
          step(
            "Verified active parser",
            "ok",
            `Extracted ${initialVerify.items.length} ${opts.target} items (${initialVerify.source_version}); env secrets = ${initialVerify.env_secret_count}.`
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
          target: opts.target,
          fingerprintText: initialVerify.fingerprint_text,
        });
        steps.push(
          step(
            "Checked Pinecone fingerprint",
            fingerprint.accepted ? "ok" : "warn",
            `${fingerprint.provider} (${fingerprint.apiVersion}): ${fingerprint.reason}`
          )
        );

        let chkId = activeCheckpointFor(opts.target)?.id ?? null;
        if (!chkId) {
          chkId = await deps.runner.checkpoint(`${opts.target}-${portalVersion}`);
          checkpoints.push({
            id: chkId,
            label: `${opts.target} ${portalVersion} baseline`,
            target: opts.target,
            sourceVersion: String(portalVersion),
            createdAt: new Date().toISOString(),
            status: "active",
            environment: deps.runner.environment,
          });
          await recordFingerprint({
            gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
            target: opts.target,
            checkpointId: chkId,
            fingerprintText: initialVerify.fingerprint_text,
          });
          steps.push(step("Created green checkpoint", "ok", `Saved ${chkId} on ${deps.runner.environment}.`));
        }

        const boxArchive = await archiveRunToBox({
          gatewayBaseUrl: boxConn?.gatewayBaseUrl,
          runId,
          target: opts.target,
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

        await deps.runner.stop();
        const finishedAt = new Date().toISOString();
        const receipt: MenderRunReceipt = {
          runId,
          environment: deps.runner.environment,
          mode,
          target: opts.target,
          portalVersion,
          startedAt,
          finishedAt,
          durationMs: Date.now() - startedMs,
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
          caveat:
            deps.runner.environment === "local-sandbox"
              ? "Executed locally via real Python subprocess & filesystem checkpoints (not yet live on Sprites 2)."
              : opts.target === "portal"
                ? "Mutating scholarship portal is a clearly labeled live simulated site inside Sprites 2 internal network."
                : "Live external parse against books.toscrape.com via host-allowlisted egress policy.",
        };
        lastRunByTarget.set(opts.target, receipt);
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

      // Ensure we have a safe checkpoint to roll back to before mutating parser code.
      let safeCheckpoint = activeCheckpointFor(opts.target);
      if (!safeCheckpoint) {
        const baselineId = await deps.runner.checkpoint(`${opts.target}-pre-heal`);
        safeCheckpoint = {
          id: baselineId,
          label: `${opts.target} pre-heal baseline`,
          target: opts.target,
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

      if (opts.simulateBadPatchFirst && opts.target === "portal") {
        badPatchAttempted = true;
        const poisonedCode = buildPoisonedDemoPatch();
        await deps.runner.writeParser(opts.target, poisonedCode);
        badPatchVerify = await deps.runner.runVerify({
          target: opts.target,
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

        // Actual filesystem / Sprite checkpoint restore!
        await deps.runner.restore(safeCheckpoint.id);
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

      // Generate repaired parser via Google Gemini connector (or deterministic fallback offline).
      const patch = await generatePatchWithGemini({
        gatewayBaseUrl: geminiConn?.gatewayBaseUrl,
        target: opts.target,
        htmlSample,
        currentParserCode: beforeCode,
        schemaErrors: initialVerify.schema_errors,
      });

      if (patch.safetyViolations.length > 0) {
        await deps.runner.restore(safeCheckpoint.id);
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
          target: opts.target,
          portalVersion,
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
          unifiedDiff: createUnifiedDiff(`parser_${opts.target}.py`, beforeCode, patch.code),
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
        lastRunByTarget.set(opts.target, failedReceipt);
        return failedReceipt;
      }

      await deps.runner.writeParser(opts.target, patch.code);
      const finalVerify = await deps.runner.runVerify({
        target: opts.target,
        htmlFile: tempHtmlFile,
        url: tempHtmlFile ? undefined : targetUrl,
      });
      finalVerify.injection_flags.forEach((f) => allFlags.add(f));

      const fingerprint = await verifyFingerprint({
        gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
        target: opts.target,
        fingerprintText: finalVerify.fingerprint_text,
      });

      const unifiedDiff = createUnifiedDiff(`parser_${opts.target}.py`, beforeCode, patch.code);
      let newCheckpointId: string | null = null;
      let outcome: MenderRunReceipt["outcome"] = "failed";

      if (finalVerify.ok && fingerprint.accepted) {
        outcome = "healed";
        for (const c of checkpoints) {
          if (c.target === opts.target && c.status === "active") c.status = "superseded";
        }
        newCheckpointId = await deps.runner.checkpoint(`${opts.target}-${portalVersion}-healed`);
        checkpoints.push({
          id: newCheckpointId,
          label: `${opts.target} ${portalVersion} healed`,
          target: opts.target,
          sourceVersion: String(portalVersion),
          createdAt: new Date().toISOString(),
          status: "active",
          environment: deps.runner.environment,
        });
        await recordFingerprint({
          gatewayBaseUrl: pineconeConn?.gatewayBaseUrl,
          target: opts.target,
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
              target: opts.target,
              snapshotJson: JSON.stringify(
                { runId, target: opts.target, portalVersion, items: finalVerify.items, fingerprint },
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

      await deps.runner.stop();
      const finishedAt = new Date().toISOString();

      const receipt: MenderRunReceipt = {
        runId,
        environment: deps.runner.environment,
        mode,
        target: opts.target,
        portalVersion,
        startedAt,
        finishedAt,
        durationMs: Date.now() - startedMs,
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
        caveat:
          deps.runner.environment === "local-sandbox"
            ? "Executed locally via real Python subprocess & filesystem checkpoints (not yet live on Sprites 2)."
            : "Mutating scholarship portal is a live simulated site inside Sprites 2 internal network; Box/Pinecone/Gemini calls go through gateway with keys off-VM.",
      };
      lastRunByTarget.set(opts.target, receipt);
      return receipt;
    });
  }

  return {
    runWatch,
    getCheckpoints: () => [...checkpoints],
    getLastRun: (target: TargetId) => lastRunByTarget.get(target) ?? null,
    getAllLastRuns: () => ({
      portal: lastRunByTarget.get("portal") ?? null,
      books: lastRunByTarget.get("books") ?? null,
    }),
  };
}
