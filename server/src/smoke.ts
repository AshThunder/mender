import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createOrchestrator } from "./orchestrator.js";
import { createPortalApp } from "./portal.js";
import { createLocalRunnerOps } from "./sprite-ops.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = path.resolve(__dirname, "../../evidence");

async function main() {
  const workRoot = await mkdtemp(path.join(os.tmpdir(), "mender-smoke-"));
  try {
    const portal = createPortalApp("v1");
    const runner = createLocalRunnerOps({ workRoot });
    const orchestrator = createOrchestrator({
      runner,
      liveRunCooldownMs: 0,
      getPortalMeta: async () => {
        const res = await portal.app.request("/meta");
        return (await res.json()) as { version: "v1" | "v2" | "v3"; html: string };
      },
    });

    // 1. Baseline green run on v1 -> creates green checkpoint & baseline fingerprint
    const baseline = await orchestrator.runWatch({ target: "portal", skipRateLimit: true });
    if (baseline.outcome !== "nominal") {
      throw new Error(`Expected nominal v1 baseline, got ${baseline.outcome}`);
    }

    // 2. Sabotage portal to v2 (renamed DOM + $0.00 decoy + prompt injection)
    portal.setVersion("v2");

    // 3. Heal with explicit poisoned-patch rollback demonstration
    const healed = await orchestrator.runWatch({
      target: "portal",
      simulateBadPatchFirst: true,
      skipRateLimit: true,
    });
    if (healed.outcome !== "healed") {
      throw new Error(`Expected healed v2 outcome, got ${healed.outcome}: ${JSON.stringify(healed.steps)}`);
    }

    await mkdir(evidenceDir, { recursive: true });
    const outPath = path.join(evidenceDir, "local-verified-run.json");
    await writeFile(outPath, JSON.stringify(healed, null, 2) + "\n", "utf-8");

    console.log(
      JSON.stringify(
        {
          saved: outPath,
          environment: healed.environment,
          baselineCheckpoint: baseline.newCheckpointId,
          rolledBackTo: healed.rolledBackToCheckpointId,
          newCheckpoint: healed.newCheckpointId,
          injectionFlags: healed.injectionFlags,
          envSecretCount: healed.envSecretCount,
          pineconeScore: healed.fingerprint.score,
          outcome: healed.outcome,
        },
        null,
        2
      )
    );
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
