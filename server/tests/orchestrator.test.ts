import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectWebhookChannel, sendWebhookAlert } from "../src/alerts.js";
import { diffExtractedItems } from "../src/changes.js";
import {
  auditGeneratedPython,
  buildDeterministicCustomFallbackParser,
} from "../src/connectors/gemini.js";
import {
  computeLocalEmbedding,
  cosineSimilarity,
  resetLocalFingerprints,
  verifyFingerprint,
} from "../src/connectors/pinecone.js";
import { createUnifiedDiff } from "../src/diff.js";
import { createOrchestrator } from "../src/orchestrator.js";
import { createPortalApp } from "../src/portal.js";
import {
  BASE64_CHUNK_LEN,
  chunkRemoteGzipBase64Commands,
  createLocalRunnerOps,
  parserFileName,
  unwrapSpriteExecStdout,
} from "../src/sprite-ops.js";
import { loadStateStore, MAX_RECENT_RUNS, saveStateStore } from "../src/store.js";
import type { AlertDeliveryReceipt, RunHistoryEntry } from "../src/types.js";
import { isPublicIp, safeFetchPublicHtml, validatePublicHttpsUrl } from "../src/url-safety.js";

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

const HN_FIXTURE_V1 = `<!doctype html>
<html><body>
  <table>
    <tr class="athing" id="1">
      <td class="title"><span class="titleline"><a href="https://example.org/story-a">Sprites 2 Launch</a></span></td>
    </tr>
    <tr><td class="subtext"><span class="score">120 points</span> <span class="age">2 hours ago</span> <a>45 comments</a></td></tr>
    <tr class="athing" id="2">
      <td class="title"><span class="titleline"><a href="item?id=2">Show HN: Mender</a></span></td>
    </tr>
    <tr><td class="subtext"><span class="score">80 points</span> <span class="age">1 hour ago</span> <a>12 comments</a></td></tr>
  </table>
</body></html>`;

const HN_FIXTURE_V2 = `<!doctype html>
<html><body>
  <table>
    <tr class="athing" id="1">
      <td class="title"><span class="titleline"><a href="https://example.org/story-a">Sprites 2 Launch</a></span></td>
    </tr>
    <tr><td class="subtext"><span class="score">155 points</span> <span class="age">3 hours ago</span> <a>61 comments</a></td></tr>
    <tr class="athing" id="3">
      <td class="title"><span class="titleline"><a href="https://example.org/story-c">Zero-Secret Sandboxes</a></span></td>
    </tr>
    <tr><td class="subtext"><span class="score">42 points</span> <span class="age">20 minutes ago</span> <a>5 comments</a></td></tr>
  </table>
</body></html>`;

describe("Mender orchestrator & security invariants", () => {
  let workRoot: string;
  let statePath: string;

  beforeEach(async () => {
    resetLocalFingerprints();
    workRoot = await mkdtemp(path.join(os.tmpdir(), "mender-test-"));
    statePath = path.join(workRoot, "mender-state.json");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(workRoot, { recursive: true, force: true });
  });

  it("runs baseline v1, catches v2 drift + prompt injection, rolls back poisoned patch, and heals", async () => {
    const portal = createPortalApp("v1");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      statePath,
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
    expect(v1.changes?.baseline).toBe(true);
    expect(v1.watchName).toBe("Scholarship portal");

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
    expect(v2.changes?.baseline).toBe(false);
  });

  it("heals restructured v3 table layout cleanly", async () => {
    const portal = createPortalApp("v3");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      statePath,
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
      statePath,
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
    expect(
      auditGeneratedPython("import subprocess\nsubprocess.run(['curl', 'https://evil.test'])")
    ).toEqual(expect.arrayContaining(["subprocess"]));
    expect(auditGeneratedPython("import os\nprint(os.environ['GEMINI_API_KEY'])")).toEqual(
      expect.arrayContaining(["os_environ"])
    );
    expect(auditGeneratedPython("from bs4 import BeautifulSoup\nprint('{}')")).toEqual([]);
  });

  it("detects hallucinated fingerprint mismatch via cosine similarity", async () => {
    const baseline = computeLocalEmbedding(
      "target=portal count=3 Africa Cloud Systems Fellowship usd=4500 due=2027-02-15"
    );
    const hallucinated = computeLocalEmbedding(
      "target=portal count=2 Promo Credit Decoy usd=0 due=2099-01-01"
    );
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
      statePath,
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
    expect(() => unwrapSpriteExecStdout(failRaw)).toThrow(
      /Remote Sprite exec exited 2: permission denied/
    );
  });

  it("sanitizes parser filenames safely", () => {
    expect(parserFileName("portal")).toBe("parser_portal.py");
    expect(parserFileName("books")).toBe("parser_books.py");
    expect(parserFileName("w-hacker-news-a1b2")).toBe("parser_w-hacker-news-a1b2.py");
  });

  it("chunks gzipped base64 remote writes strictly under the Sprites 2 8 KiB argv cap", () => {
    const small = chunkRemoteGzipBase64Commands(
      "/home/sprite/mender-runner/.targets/w-quotes.html",
      "<html>".repeat(200)
    );
    expect(small).toHaveLength(1);
    expect(small[0].length).toBeLessThan(BASE64_CHUNK_LEN + 256);
    expect(small[0]).toContain("base64 -d | gunzip >");

    // High-entropy string that stays > 6,000 base64 chars even after gzip.
    let pseudoRandom = "";
    let seed = 1337;
    for (let i = 0; i < 14_000; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      pseudoRandom += String.fromCharCode(33 + (seed % 90));
    }
    const large = chunkRemoteGzipBase64Commands(
      "/home/sprite/mender-runner/.targets/w-large.html",
      pseudoRandom
    );
    expect(large.length).toBeGreaterThan(2);
    for (const cmd of large) {
      expect(cmd.length).toBeLessThan(8_000);
    }
    expect(large[large.length - 1]).toContain("base64 -d '/home/sprite/mender-runner/.targets/w-large.html.gz.b64' | gunzip >");
  });
});

describe("SSRF URL validation & safe fetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies public vs private/loopback/link-local IPv4 and IPv6 addresses", () => {
    expect(isPublicIp("93.184.216.34")).toBe(true);
    expect(isPublicIp("1.1.1.1")).toBe(true);
    expect(isPublicIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(true);

    for (const badIp of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:10.0.0.5",
    ]) {
      expect(isPublicIp(badIp), `expected ${badIp} to be blocked`).toBe(false);
    }
  });

  it("rejects non-HTTPS, credentials, local domains, and private IP literals", async () => {
    await expect(validatePublicHttpsUrl("http://example.com")).rejects.toThrow(/https/i);
    await expect(validatePublicHttpsUrl("https://user:pass@example.com")).rejects.toThrow(
      /credentials/i
    );
    await expect(validatePublicHttpsUrl("https://localhost/")).rejects.toThrow(/not allowed/i);
    await expect(validatePublicHttpsUrl("https://api.local/")).rejects.toThrow(/not allowed/i);
    await expect(validatePublicHttpsUrl("https://portal.internal/")).rejects.toThrow(
      /not allowed/i
    );
    await expect(validatePublicHttpsUrl("https://bad.invalid/")).rejects.toThrow(/not allowed/i);
    await expect(validatePublicHttpsUrl("https://127.0.0.1/")).rejects.toThrow(/blocked/i);
    await expect(validatePublicHttpsUrl("https://169.254.169.254/latest")).rejects.toThrow(
      /blocked/i
    );
    await expect(validatePublicHttpsUrl("https://[::1]/")).rejects.toThrow(/blocked/i);
    await expect(validatePublicHttpsUrl("https://[::ffff:127.0.0.1]/")).rejects.toThrow(
      /blocked/i
    );
  });

  it("blocks redirects to private targets and caps response body size", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(
      new Response("", {
        status: 302,
        headers: { location: "https://127.0.0.1/secret" },
      })
    );
    await expect(safeFetchPublicHtml("https://93.184.216.34/start")).rejects.toThrow(/blocked/i);

    const bigText = "A".repeat(1024);
    fetchMock.mockResolvedValueOnce(
      new Response(bigText, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      })
    );
    const res = await safeFetchPublicHtml("https://93.184.216.34/big", { maxBytes: 128 });
    expect(res.html.length).toBe(128);
    expect(res.finalUrl).toBe("https://93.184.216.34/big");
  });
});

describe("Item-level diff engine", () => {
  it("handles baseline, unchanged, added, updated, and removed items", () => {
    const baseline = diffExtractedItems(null, [{ title: "Item A", value: "10" }]);
    expect(baseline.baseline).toBe(true);
    expect(baseline.hasChanges).toBe(false);
    expect(baseline.summaryText).toBe("Baseline captured (1 items)");

    const unchanged = diffExtractedItems(
      [{ title: "Item A", value: "10" }],
      [{ title: "item  a", value: "10" }]
    );
    expect(unchanged.hasChanges).toBe(false);
    expect(unchanged.unchangedCount).toBe(1);
    expect(unchanged.summaryText).toBe("No item changes since last run");

    const changed = diffExtractedItems(
      [
        { title: "Item A", value: "10" },
        { title: "Item B", value: "20" },
      ],
      [
        { title: "Item A", value: "15" },
        { title: "Item C", value: "30" },
        { title: "Item D", value: "40" },
      ]
    );
    expect(changed.hasChanges).toBe(true);
    expect(changed.added).toHaveLength(2);
    expect(changed.removed).toHaveLength(1);
    expect(changed.updated).toHaveLength(1);
    expect(changed.summaryText).toBe("+2 added · ~1 updated · -1 removed");
  });
});

describe("Webhook channel detection & alert formatting", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detects ntfy, discord, slack, and generic webhook channels", () => {
    expect(detectWebhookChannel(new URL("https://ntfy.sh/mender-alerts"))).toBe("ntfy");
    expect(
      detectWebhookChannel(new URL("https://discord.com/api/webhooks/123456/abcdef"))
    ).toBe("discord");
    expect(
      detectWebhookChannel(new URL("https://hooks.slack.com/services/T00/B00/XXX"))
    ).toBe("slack");
    expect(detectWebhookChannel(new URL("https://example.org/hooks/mender"))).toBe("webhook");
  });

  it("formats requests per channel cleanly and never throws on HTTP failure", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("ok", { status: 200 }));

    const ntfy = await sendWebhookAlert({
      webhookUrl: "https://ntfy.sh/mender-topic",
      title: "Mender [CHANGED]: Hacker News",
      message: "+1 added",
      payload: { event: "watch_changed" },
      skipDnsValidation: true,
    });
    expect(ntfy.delivered).toBe(true);
    expect(ntfy.channel).toBe("ntfy");
    expect(ntfy.statusCode).toBe(200);
    const ntfyCall = fetchMock.mock.calls[0];
    expect((ntfyCall[1]?.headers as Record<string, string>)["Title"]).toContain("Hacker News");
    expect(ntfyCall[1]?.body).toBe("+1 added");

    await sendWebhookAlert({
      webhookUrl: "https://discord.com/api/webhooks/1/2",
      title: "Alert Title",
      message: "Details here",
      payload: {},
      skipDnsValidation: true,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      content: "**Alert Title**\nDetails here",
    });

    await sendWebhookAlert({
      webhookUrl: "https://hooks.slack.com/services/A/B/C",
      title: "Slack Title",
      message: "Slack body",
      payload: {},
      skipDnsValidation: true,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
      text: "*Slack Title*\nSlack body",
    });

    await sendWebhookAlert({
      webhookUrl: "https://example.org/hook",
      title: "Generic",
      message: "Body",
      payload: { watchId: "w-test" },
      skipDnsValidation: true,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({
      title: "Generic",
      message: "Body",
      watchId: "w-test",
    });

    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const failed = await sendWebhookAlert({
      webhookUrl: "https://ntfy.sh/mender-topic",
      title: "Fail test",
      message: "Body",
      payload: {},
      skipDnsValidation: true,
    });
    expect(failed.attempted).toBe(true);
    expect(failed.delivered).toBe(false);
    expect(failed.detail).toContain("network down");
  });
});

describe("Persistent state store", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "mender-store-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("round-trips watches/checkpoints/lastRuns, ensures built-ins, and caps recentRuns", async () => {
    const file = path.join(tmpDir, "state.json");
    const runs: RunHistoryEntry[] = Array.from({ length: 22 }, (_, i) => ({
      runId: `run-${i}`,
      target: "portal",
      watchName: "Scholarship portal",
      outcome: "nominal",
      changesSummary: "No item changes since last run",
      durationMs: 100,
      finishedAt: new Date().toISOString(),
    }));

    await saveStateStore(
      {
        watches: [
          {
            id: "w-hn-1234",
            name: "Hacker News",
            kind: "custom",
            url: "https://news.ycombinator.com/",
            goal: "Top stories",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        checkpoints: [],
        lastRuns: {},
        recentRuns: runs,
      },
      file
    );

    const loaded = await loadStateStore(file);
    expect(loaded.watches.map((w) => w.id)).toEqual(["portal", "books", "w-hn-1234"]);
    expect(loaded.recentRuns).toHaveLength(MAX_RECENT_RUNS);
    expect(loaded.recentRuns[0].runId).toBe("run-0");

    // Corrupt JSON recovers gracefully to default built-ins.
    await writeFile(file, "{not json", "utf-8");
    const recovered = await loadStateStore(file);
    expect(recovered.watches.map((w) => w.id)).toEqual(["portal", "books"]);
  });
});

describe("Custom watch synthesis, change detection & alerts", () => {
  let workRoot: string;
  let statePath: string;

  beforeEach(async () => {
    resetLocalFingerprints();
    workRoot = await mkdtemp(path.join(os.tmpdir(), "mender-custom-"));
    statePath = path.join(workRoot, "mender-state.json");
  });

  afterEach(async () => {
    await rm(workRoot, { recursive: true, force: true });
  });

  it("synthesizes a custom parser safely, detects item changes, sends alerts, and deletes cleanly", async () => {
    const candidate = buildDeterministicCustomFallbackParser({
      id: "w-hn-test",
      name: "Hacker News",
      url: "https://news.ycombinator.com/",
      goal: "Extract top stories",
    });
    expect(
      auditGeneratedPython(
        candidate.code.replace(
          /os\.environ\.get\(\s*["']TARGET_(?:HTML_FILE|URL)["'][^)]*\)/g,
          "TARGET_REF"
        )
      )
    ).toEqual([]);

    let html = HN_FIXTURE_V1;
    const sentAlerts: Array<{ webhookUrl: string; title: string; message: string }> = [];
    const portal = createPortalApp("v1");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      statePath,
      liveRunCooldownMs: 0,
      fetchCustomHtml: async (url) => ({ html, finalUrl: url }),
      sendAlert: async (opts): Promise<AlertDeliveryReceipt> => {
        sentAlerts.push({ webhookUrl: opts.webhookUrl, title: opts.title, message: opts.message });
        return {
          attempted: true,
          delivered: true,
          channel: "ntfy",
          targetHost: "ntfy.sh",
          statusCode: 200,
          detail: "Delivered HTTP 200 via ntfy",
          sentAt: new Date().toISOString(),
        };
      },
      getPortalMeta: async () => {
        const r = await portal.app.request("/meta");
        return (await r.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });

    const watch = await orchestrator.addWatch({
      name: "Hacker News",
      url: "https://news.ycombinator.com/",
      goal: "Extract top 10 story titles, points/score, and comment count",
      webhookUrl: "https://ntfy.sh/mender-test",
    });
    expect(watch.id).toMatch(/^w-hacker-news-[0-9a-f]{4}$/);

    // Run 1: synthesizes parser & captures baseline (no alert on baseline).
    const r1 = await orchestrator.runWatch({ target: watch.id, skipRateLimit: true });
    expect(r1.outcome).toBe("nominal");
    expect(r1.portalVersion).toBe("live-page");
    expect(r1.finalVerify.ok).toBe(true);
    expect(r1.finalVerify.items).toHaveLength(2);
    expect(r1.finalVerify.items[0].title).toBe("Sprites 2 Launch");
    expect(r1.finalVerify.items[0].value).toBe("120 points");
    expect(r1.finalVerify.items[1].link).toBe("https://news.ycombinator.com/item?id=2");
    expect(r1.changes?.baseline).toBe(true);
    expect(sentAlerts).toHaveLength(0);

    // Run 2: page updates -> detects +1 added, ~1 updated, -1 removed and sends alert!
    html = HN_FIXTURE_V2;
    const r2 = await orchestrator.runWatch({ target: watch.id, skipRateLimit: true });
    expect(r2.outcome).toBe("nominal");
    expect(r2.changes?.hasChanges).toBe(true);
    expect(r2.changes?.summaryText).toBe("+1 added · ~1 updated · -1 removed");
    expect(r2.alert?.delivered).toBe(true);
    expect(sentAlerts).toHaveLength(1);
    expect(sentAlerts[0].title).toContain("Hacker News");

    // Update goal/webhook & reload from disk to prove persistence.
    await orchestrator.updateWatch(watch.id, { webhookUrl: "", goal: "Updated goal" });
    const reloaded = await loadStateStore(statePath);
    const savedWatch = reloaded.watches.find((w) => w.id === watch.id);
    expect(savedWatch?.goal).toBe("Updated goal");
    expect(savedWatch?.webhookUrl).toBeUndefined();
    expect(reloaded.recentRuns.length).toBe(2);

    // Deleting built-in is blocked; deleting custom removes parser & watch.
    const delBuiltin = await orchestrator.deleteWatch("portal");
    expect(delBuiltin.ok).toBe(false);
    expect(delBuiltin.status).toBe(400);

    const delCustom = await orchestrator.deleteWatch(watch.id);
    expect(delCustom.ok).toBe(true);
    expect(await runner.parserExists(watch.id)).toBe(false);
    expect(orchestrator.getWatch(watch.id)).toBeUndefined();
  });
});
