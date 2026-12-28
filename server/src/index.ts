import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { discoverConnectors } from "./connectors/discovery.js";
import { loadCachedReceipt, loadIsolationProof } from "./evidence.js";
import { createOrchestrator } from "./orchestrator.js";
import { createPortalApp } from "./portal.js";
import { createLocalRunnerOps, createSpritesRunnerOps } from "./sprite-ops.js";
import type { DataMode, PortalVersion, TargetId } from "./types.js";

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

api.post("/api/watch/run", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    target?: string;
    simulateBadPatchFirst?: boolean;
  };
  const target: TargetId = body.target === "books" ? "books" : "portal";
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
    const status = (err as Error & { status?: number }).status === 429 ? 429 : 500;
    return c.json({ error: err instanceof Error ? err.message : "Run failed" }, status);
  }
});

api.post("/api/internal/cron-run", async (c) => {
  try {
    const portalReceipt = await orchestrator.runWatch({
      target: "portal",
      skipRateLimit: true,
    });
    const booksReceipt = await orchestrator.runWatch({
      target: "books",
      skipRateLimit: true,
    });
    return c.json({
      ok: true,
      triggeredBy: "sprites-automation-cron",
      portalOutcome: portalReceipt.outcome,
      booksOutcome: booksReceipt.outcome,
    });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : "Cron run failed" }, 500);
  }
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

// Start private internal portal service (granted ONLY to mender-runner on Sprites 2)
serve({ fetch: portal.app.fetch, port: PORTAL_PORT }, (info) => {
  console.log(`[mender-portal] listening on :${info.port} (simulated mutating target)`);
});

// Start main desk API + static web app service
serve({ fetch: api.fetch, port: PORT }, (info) => {
  console.log(`[mender-desk] listening on :${info.port} (mode=${opsMode}, ui=${existsSync(WEB_DIST_DIR)})`);
});
