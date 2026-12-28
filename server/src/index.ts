import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { sendWebhookAlert } from "./alerts.js";
import { discoverConnectors } from "./connectors/discovery.js";
import { loadCachedReceipt, loadIsolationProof } from "./evidence.js";
import { createOrchestrator } from "./orchestrator.js";
import { createPortalApp } from "./portal.js";
import { createLocalRunnerOps, createSpritesRunnerOps } from "./sprite-ops.js";
import { MAX_CUSTOM_WATCHES } from "./store.js";
import type { DataMode, PortalVersion } from "./types.js";
import { validatePublicHttpsUrl } from "./url-safety.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, "../../web/dist");

const PORT = Number(process.env.PORT ?? 8080);
const PORTAL_PORT = Number(process.env.PORTAL_PORT ?? 9090);
const opsMode = process.env.SPRITE_OPS_MODE === "sprites" ? "sprites" : "local";
const dataModeEnv = (process.env.DATA_MODE ?? "auto") as "auto" | DataMode;

const portal = createPortalApp("v1");
const runner = opsMode === "sprites" ? createSpritesRunnerOps() : createLocalRunnerOps();
const orchestrator = createOrchestrator({
  runner,
  dataModeOverride: dataModeEnv,
  getPortalMeta: async () => {
    const res = await portal.app.request("/meta");
    return (await res.json()) as { version: PortalVersion; html: string };
  },
});

const api = new Hono();

api.get("/api/health", async (c) => {
  const connectors = await discoverConnectors();
  return c.json({
    ok: true,
    service: "mender-desk",
    environment: runner.environment,
    portalVersion: portal.getState().version,
    connectors,
    checkpointsCount: orchestrator.getCheckpoints().length,
    watchesCount: orchestrator.getWatches().length,
  });
});

api.get("/api/state", async (c) => {
  const [connectors, cachedReceipt, isolationProof] = await Promise.all([
    discoverConnectors(),
    loadCachedReceipt(),
    loadIsolationProof(),
  ]);
  const metaRes = await portal.app.request("/meta");
  const portalMeta = (await metaRes.json()) as {
    version: PortalVersion;
    updatedAt: string;
    html: string;
    simulated?: boolean;
  };

  return c.json({
    environment: runner.environment,
    portal: portalMeta,
    connectors,
    checkpoints: orchestrator.getCheckpoints(),
    lastRuns: orchestrator.getAllLastRuns(),
    cachedReceipt,
    isolationProof,
    watches: orchestrator.getWatches(),
    recentRuns: orchestrator.getRecentRuns(),
    maxCustomWatches: MAX_CUSTOM_WATCHES,
  });
});

api.get("/api/evidence/run", async (c) => {
  const receipt = await loadCachedReceipt();
  if (!receipt) {
    return c.json({ error: "No cached run receipt found yet." }, 404);
  }
  return c.json(receipt);
});

api.get("/api/evidence/isolation", async (c) => {
  const proof = await loadIsolationProof();
  if (!proof) {
    return c.json(
      {
        environment: runner.environment,
        status: "pending_live_capture",
        message: "Run infra/verify-isolation.sh inside mender-runner to capture live Sprite isolation proof.",
      },
      200
    );
  }
  return c.json(proof);
});

api.post("/api/portal/version", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { version?: string };
  if (body.version !== "v1" && body.version !== "v2" && body.version !== "v3") {
    return c.json({ error: "version must be v1, v2, or v3" }, 400);
  }
  const updated = portal.setVersion(body.version);
  const metaRes = await portal.app.request("/meta");
  return c.json(await metaRes.json(), 200, { "X-Portal-Version": updated.version });
});

api.post("/api/watches", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    url?: string;
    goal?: string;
    webhookUrl?: string;
  };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const url = typeof body.url === "string" ? body.url.trim() : "";
  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";

  if (!name || name.length > 60) {
    return c.json({ error: "name is required (1-60 characters)." }, 400);
  }
  if (!url) {
    return c.json({ error: "url is required." }, 400);
  }
  if (!goal || goal.length > 400) {
    return c.json({ error: "goal is required (1-400 characters)." }, 400);
  }

  const customCount = orchestrator.getWatches().filter((w) => w.kind === "custom").length;
  if (customCount >= MAX_CUSTOM_WATCHES) {
    return c.json({ error: `Maximum of ${MAX_CUSTOM_WATCHES} custom watches reached.` }, 400);
  }

  try {
    await validatePublicHttpsUrl(url);
  } catch (err) {
    return c.json(
      { error: `Invalid target URL: ${err instanceof Error ? err.message : String(err)}` },
      400
    );
  }

  if (webhookUrl) {
    try {
      await validatePublicHttpsUrl(webhookUrl);
    } catch (err) {
      return c.json(
        { error: `Invalid webhook URL: ${err instanceof Error ? err.message : String(err)}` },
        400
      );
    }
  }

  const clientKey =
    c.req.header("fly-client-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";

  let watch;
  try {
    watch = await orchestrator.addWatch({
      name,
      url,
      goal,
      webhookUrl: webhookUrl || undefined,
    });
  } catch (err) {
    const status = (err as Error & { status?: number }).status === 400 ? 400 : 500;
    return c.json({ error: err instanceof Error ? err.message : "Failed to create watch" }, status);
  }

  try {
    const receipt = await orchestrator.runWatch({
      target: watch.id,
      clientKey,
      skipRateLimit: true,
    });
    if (receipt.outcome === "failed") {
      await orchestrator.deleteWatch(watch.id);
      const reason =
        receipt.finalVerify?.schema_errors?.join("; ") ||
        receipt.patchSummary ||
        "Initial parser synthesis failed verification.";
      return c.json({ error: reason, receipt }, 422);
    }
    return c.json({ watch, receipt }, 201);
  } catch (err) {
    await orchestrator.deleteWatch(watch.id);
    return c.json(
      {
        error: err instanceof Error ? err.message : "Initial fetch or parser synthesis failed.",
      },
      422
    );
  }
});

api.patch("/api/watches/:id", async (c) => {
  const id = c.req.param("id");
  const existing = orchestrator.getWatch(id);
  if (!existing) {
    return c.json({ error: `Watch not found: ${id}` }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    webhookUrl?: string;
    goal?: string;
  };

  if (body.webhookUrl !== undefined) {
    if (typeof body.webhookUrl !== "string") {
      return c.json({ error: "webhookUrl must be a string." }, 400);
    }
    const trimmed = body.webhookUrl.trim();
    if (trimmed) {
      try {
        await validatePublicHttpsUrl(trimmed);
      } catch (err) {
        return c.json(
          { error: `Invalid webhook URL: ${err instanceof Error ? err.message : String(err)}` },
          400
        );
      }
    }
  }

  if (body.goal !== undefined && (typeof body.goal !== "string" || body.goal.trim().length > 400)) {
    return c.json({ error: "goal must be a string up to 400 characters." }, 400);
  }

  const updated = await orchestrator.updateWatch(id, {
    webhookUrl: body.webhookUrl,
    goal: body.goal,
  });
  return c.json({ watch: updated });
});

api.delete("/api/watches/:id", async (c) => {
  const id = c.req.param("id");
  const result = await orchestrator.deleteWatch(id);
  if (!result.ok) {
    const status = result.status === 404 ? 404 : 400;
    return c.json({ error: result.error }, status);
  }
  return c.json({ ok: true, id });
});

api.post("/api/watches/:id/test-alert", async (c) => {
  const id = c.req.param("id");
  const watch = orchestrator.getWatch(id);
  if (!watch) {
    return c.json({ error: `Watch not found: ${id}` }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as { webhookUrl?: string };
  const candidateUrl = (
    (typeof body.webhookUrl === "string" ? body.webhookUrl : "") ||
    watch.webhookUrl ||
    ""
  ).trim();

  if (!candidateUrl) {
    return c.json({ error: "No webhook URL configured for this watch." }, 400);
  }

  const receipt = await sendWebhookAlert({
    webhookUrl: candidateUrl,
    title: `Mender test alert: ${watch.name}`,
    message: `Test alert from Mender watcher for ${watch.url}. Outbound alerts are working.`,
    payload: {
      event: "test_alert",
      watchId: watch.id,
      watchName: watch.name,
      watchUrl: watch.url,
    },
  });
  return c.json(receipt);
});

api.post("/api/watch/run", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    target?: string;
    simulateBadPatchFirst?: boolean;
  };
  const target = typeof body.target === "string" && body.target.trim() ? body.target.trim() : "portal";
  if (!orchestrator.getWatch(target)) {
    return c.json({ error: `Unknown watch target: ${target}` }, 404);
  }

  const clientKey =
    c.req.header("fly-client-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";

  try {
    const receipt = await orchestrator.runWatch({
      target,
      simulateBadPatchFirst: Boolean(body.simulateBadPatchFirst),
      clientKey,
    });
    return c.json(receipt);
  } catch (err) {
    const status =
      (err as Error & { status?: number }).status === 429
        ? 429
        : (err as Error & { status?: number }).status === 404
          ? 404
          : 500;
    return c.json({ error: err instanceof Error ? err.message : "Run failed" }, status);
  }
});

api.post("/api/internal/cron-run", async (c) => {
  const watches = orchestrator.getWatches();
  const results: Array<{
    target: string;
    watchName: string;
    ok: boolean;
    outcome: string;
    changesSummary?: string;
    error?: string;
  }> = [];

  for (const w of watches) {
    try {
      const receipt = await orchestrator.runWatch({
        target: w.id,
        skipRateLimit: true,
      });
      results.push({
        target: w.id,
        watchName: w.name,
        ok: receipt.outcome !== "failed",
        outcome: receipt.outcome,
        changesSummary: receipt.changes?.summaryText,
      });
    } catch (err) {
      results.push({
        target: w.id,
        watchName: w.name,
        ok: false,
        outcome: "failed",
        error: err instanceof Error ? err.message : "Run failed",
      });
    }
  }

  const portalResult = results.find((r) => r.target === "portal");
  const booksResult = results.find((r) => r.target === "books");
  return c.json({
    ok: true,
    triggeredBy: "sprites-automation-cron",
    portalOutcome: portalResult?.outcome ?? "unknown",
    booksOutcome: booksResult?.outcome ?? "unknown",
    results,
  });
});

if (existsSync(WEB_DIST_DIR)) {
  const relRoot = path.relative(process.cwd(), WEB_DIST_DIR) || ".";
  api.use("/*", serveStatic({ root: relRoot }));
  api.get("*", async (c) => {
    const indexPath = path.join(WEB_DIST_DIR, "index.html");
    const html = await readFile(indexPath, "utf-8");
    return c.html(html);
  });
}

async function start() {
  await orchestrator.init();

  // Start private internal portal service (granted ONLY to mender-runner on Sprites 2)
  serve({ fetch: portal.app.fetch, port: PORTAL_PORT }, (info) => {
    console.log(`[mender-portal] listening on :${info.port} (simulated mutating target)`);
  });

  // Start main desk API + static web app service
  serve({ fetch: api.fetch, port: PORT }, (info) => {
    console.log(
      `[mender-desk] listening on :${info.port} (mode=${opsMode}, ui=${existsSync(WEB_DIST_DIR)}, watches=${orchestrator.getWatches().length})`
    );
  });
}

start().catch((err) => {
  console.error("[mender-desk] failed to start:", err);
  process.exit(1);
});
