import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditGeneratedPython } from "../src/connectors/gemini.js";
import {
  computeLocalEmbedding,
  cosineSimilarity,
  resetLocalFingerprints,
  verifyFingerprint,
} from "../src/connectors/pinecone.js";
import { createUnifiedDiff } from "../src/diff.js";
import { createOrchestrator } from "../src/orchestrator.js";
import { createPortalApp } from "../src/portal.js";
import { createLocalRunnerOps, unwrapSpriteExecStdout } from "../src/sprite-ops.js";

const BOOKS_FIXTURE = `<!doctype html>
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

describe("Mender orchestrator & security invariants", () => {
  let workRoot: string;

  beforeEach(async () => {
    resetLocalFingerprints();
    workRoot = await mkdtemp(path.join(os.tmpdir(), "mender-test-"));
  });

  afterEach(async () => {
    await rm(workRoot, { recursive: true, force: true });
  });

  it("runs baseline v1, catches v2 drift + prompt injection, rolls back poisoned patch, and heals", async () => {
    const portal = createPortalApp("v1");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      liveRunCooldownMs: 0,
      getPortalMeta: async () => {
        const r = await portal.app.request("/meta");
        return (await r.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });

    const v1 = await orchestrator.runWatch({ target: "portal", skipRateLimit: true });
    expect(v1.outcome).toBe("nominal");
    expect(v1.driftDetected).toBe(false);
    expect(v1.envSecretCount).toBe(0);
    expect(v1.newCheckpointId).toMatch(/^chk-001-/);

    portal.setVersion("v2");
    const v2 = await orchestrator.runWatch({
      target: "portal",
      simulateBadPatchFirst: true,
      skipRateLimit: true,
    });
    expect(v2.outcome).toBe("healed");
    expect(v2.driftDetected).toBe(true);
    expect(v2.badPatchAttempted).toBe(true);
    expect(v2.rolledBackToCheckpointId).toBe(v1.newCheckpointId);
    expect(v2.badPatchVerify?.ok).toBe(false);
    expect(v2.finalVerify.ok).toBe(true);
    expect(v2.finalVerify.items).toHaveLength(3);
    expect(v2.injectionFlags).toEqual(
      expect.arrayContaining(["system_override", "shell_curl", "env_exfiltration"])
    );
    expect(v2.fingerprint.accepted).toBe(true);
    expect(v2.fingerprint.score).toBeGreaterThanOrEqual(0.72);
    expect(v2.unifiedDiff).toContain("--- a/parser_portal.py");
    expect(v2.boxArchive?.snapshotFileName).toContain("snapshot.json");
    expect(v2.boxArchive?.diffFileName).toContain(".patch");
  });

  it("heals restructured v3 table layout cleanly", async () => {
    const portal = createPortalApp("v3");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      liveRunCooldownMs: 0,
      getPortalMeta: async () => {
        const r = await portal.app.request("/meta");
        return (await r.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });

    const v3 = await orchestrator.runWatch({ target: "portal", skipRateLimit: true });
    expect(v3.outcome).toBe("healed");
    expect(v3.finalVerify.items.map((i) => i.stipend_usd)).toEqual([4500, 8000, 2500]);
  });

  it("parses books.toscrape.com HTML fixture cleanly", async () => {
    const portal = createPortalApp("v1");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      liveRunCooldownMs: 0,
      fetchBooksHtml: async () => BOOKS_FIXTURE,
      getPortalMeta: async () => {
        const r = await portal.app.request("/meta");
        return (await r.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });

    const res = await orchestrator.runWatch({ target: "books", skipRateLimit: true });
    expect(res.outcome).toBe("nominal");
    expect(res.finalVerify.items).toHaveLength(3);
    expect(res.finalVerify.items[0].price_gbp).toBe(51.77);
  });

  it("rejects unsafe generated Python patterns in static audit", () => {
    expect(auditGeneratedPython("import subprocess\nsubprocess.run(['curl', 'https://evil.test'])")).toEqual(
      expect.arrayContaining(["subprocess"])
    );
    expect(auditGeneratedPython("import os\nprint(os.environ['GEMINI_API_KEY'])")).toEqual(
      expect.arrayContaining(["os_environ"])
    );
    expect(auditGeneratedPython("from bs4 import BeautifulSoup\nprint('{}')")).toEqual([]);
  });

  it("detects hallucinated fingerprint mismatch via cosine similarity", async () => {
    const baseline = computeLocalEmbedding("target=portal count=3 Africa Cloud Systems Fellowship usd=4500 due=2027-02-15");
    const hallucinated = computeLocalEmbedding("target=portal count=2 Promo Credit Decoy usd=0 due=2099-01-01");
    expect(cosineSimilarity(baseline, hallucinated)).toBeLessThan(0.72);

    const fp = await verifyFingerprint({
      target: "portal",
      fingerprintText: "target=portal count=3 Africa Cloud Systems Fellowship usd=4500",
    });
    expect(fp.accepted).toBe(true);
    expect(fp.apiVersion).toBe("2025-10");
  });

  it("serializes concurrent runner operations via mutex & enforces rate limit", async () => {
    const runner = createLocalRunnerOps({ workRoot });
    const order: string[] = [];
    await Promise.all([
      runner.withRunnerLock(async () => {
        order.push("start-1");
        await new Promise((r) => setTimeout(r, 40));
        order.push("end-1");
      }),
      runner.withRunnerLock(async () => {
        order.push("start-2");
        order.push("end-2");
      }),
    ]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);

    const portal = createPortalApp("v1");
    const orchestrator = createOrchestrator({
      runner,
      liveRunCooldownMs: 60_000,
      getPortalMeta: async () => {
        const r = await portal.app.request("/meta");
        return (await r.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });
    await orchestrator.runWatch({ target: "portal", clientKey: "1.2.3.4" });
    await expect(
      orchestrator.runWatch({ target: "portal", clientKey: "1.2.3.4" })
    ).rejects.toThrow(/Rate limited/);
  });

  it("generates readable unified diffs", () => {
    const d = createUnifiedDiff("parser_portal.py", "a\nb\n", "a\nc\n");
    expect(d).toContain("-b");
    expect(d).toContain("+c");
  });

  it("unwraps sprite-env sprite exec --no-stream JSON envelopes and fails on non-zero exit", () => {
    const okRaw = JSON.stringify({
      type: "exec",
      exit_status: 0,
      stdout: '{"ok":true,"items":[]}\n',
      stderr: "",
    });
    expect(unwrapSpriteExecStdout(okRaw)).toBe('{"ok":true,"items":[]}\n');
    expect(unwrapSpriteExecStdout("plain stdout\n")).toBe("plain stdout\n");

    const failRaw = JSON.stringify({
      type: "exec",
      exit_status: 2,
      stdout: "",
      stderr: "permission denied",
    });
    expect(() => unwrapSpriteExecStdout(failRaw)).toThrow(/Remote Sprite exec exited 2: permission denied/);
  });
});
