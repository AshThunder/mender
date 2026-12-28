import { createHash } from "node:crypto";
import type { FingerprintCheck, TargetId } from "../types.js";

const PINECONE_API_VERSION = "2025-10"; // Dense vector index API version (2026-10 is for Document/Schema indexes)
const DEFAULT_INDEX_NAME = process.env.PINECONE_INDEX_NAME || "mender-fingerprints";
const VECTOR_DIM = 64;
const DEFAULT_THRESHOLD = 0.72;

const readyIndexes = new Set<string>();

/**
 * Deterministic hashed bag-of-tokens embedding (64-dim, unit-normalized).
 * Used as the offline fallback AND as a fast dense vector for Pinecone upserts
 * without adding extra embedding-model latency.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9.=]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const tok of tokens) {
    const digest = createHash("sha256").update(tok).digest();
    const bucket = digest[0] % VECTOR_DIM;
    const sign = digest[1] % 2 === 0 ? 1 : -1;
    vec[bucket] += sign;
  }

  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return Number((dot / (Math.sqrt(magA) * Math.sqrt(magB))).toFixed(4));
}

const localStore = new Map<string, { checkpointId: string; target: TargetId; vector: number[]; text: string }>();

export function resetLocalFingerprints(): void {
  localStore.clear();
  readyIndexes.clear();
}

/**
 * Ensures the named Pinecone dense cosine index exists via the Sprites 2 gateway.
 * Fly.io resolves the Pinecone index host automatically by name — no host env var required.
 */
export async function ensurePineconeIndex(
  gatewayBaseUrl: string,
  indexName = DEFAULT_INDEX_NAME
): Promise<boolean> {
  const key = `${gatewayBaseUrl}:${indexName}`;
  if (readyIndexes.has(key)) return true;

  try {
    const listResp = await fetch(`${gatewayBaseUrl}/indexes`, {
      signal: AbortSignal.timeout(5000),
    });
    if (listResp.ok) {
      const listData = (await listResp.json()) as {
        indexes?: Array<{ name: string; status?: { ready?: boolean } }>;
      };
      const found = listData.indexes?.find((i) => i.name === indexName);
      if (found) {
        if (found.status?.ready !== false) readyIndexes.add(key);
        return true;
      }
    }

    const createResp = await fetch(`${gatewayBaseUrl}/indexes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: indexName,
        dimension: VECTOR_DIM,
        metric: "cosine",
        spec: {
          serverless: {
            cloud: "aws",
            region: "us-east-1",
          },
        },
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (createResp.ok || createResp.status === 409) {
      readyIndexes.add(key);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks an extraction fingerprint against prior green checkpoints via Pinecone
 * gateway (dense vector index API 2025-10, index resolved by name, no API key
 * header on VM) with a deterministic local cosine fallback when running offline.
 */
export async function verifyFingerprint(opts: {
  gatewayBaseUrl?: string;
  indexName?: string;
  target: TargetId;
  fingerprintText: string;
  threshold?: number;
}): Promise<FingerprintCheck> {
  const {
    gatewayBaseUrl,
    indexName = DEFAULT_INDEX_NAME,
    target,
    fingerprintText,
    threshold = DEFAULT_THRESHOLD,
  } = opts;

  const vector = computeLocalEmbedding(fingerprintText);

  if (gatewayBaseUrl) {
    try {
      await ensurePineconeIndex(gatewayBaseUrl, indexName);
      const queryUrl = `${gatewayBaseUrl}/indexes/${encodeURIComponent(indexName)}/query`;
      const resp = await fetch(queryUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vector,
          topK: 1,
          includeMetadata: true,
          filter: { target: { $eq: target } },
        }),
        signal: AbortSignal.timeout(5000),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          matches?: Array<{ id: string; score: number }>;
        };
        const top = data.matches?.[0];
        if (!top) {
          return {
            provider: "pinecone-gateway",
            apiVersion: PINECONE_API_VERSION,
            score: 1,
            threshold,
            accepted: true,
            matchedCheckpointId: null,
            reason: `Baseline run — no prior Pinecone fingerprint in '${indexName}' yet.`,
          };
        }
        const score = Number(top.score.toFixed(4));
        const accepted = score >= threshold;
        return {
          provider: "pinecone-gateway",
          apiVersion: PINECONE_API_VERSION,
          score,
          threshold,
          accepted,
          matchedCheckpointId: top.id,
          reason: accepted
            ? `Matches Pinecone '${indexName}' fingerprint ${top.id} (${score} ≥ ${threshold}).`
            : `Drift/hallucination detected vs ${top.id} (${score} < ${threshold}).`,
        };
      }
    } catch {
      // Fall through cleanly to local cosine fallback.
    }
  }

  const priors = [...localStore.values()].filter((r) => r.target === target);
  if (priors.length === 0) {
    return {
      provider: "local-cosine-fallback",
      apiVersion: PINECONE_API_VERSION,
      score: 1,
      threshold,
      accepted: true,
      matchedCheckpointId: null,
      reason: "Baseline run — stored locally as reference fingerprint.",
    };
  }

  let bestScore = -1;
  let bestId: string | null = null;
  for (const p of priors) {
    const s = cosineSimilarity(vector, p.vector);
    if (s > bestScore) {
      bestScore = s;
      bestId = p.checkpointId;
    }
  }

  const accepted = bestScore >= threshold;
  return {
    provider: "local-cosine-fallback",
    apiVersion: PINECONE_API_VERSION,
    score: bestScore,
    threshold,
    accepted,
    matchedCheckpointId: bestId,
    reason: accepted
      ? `Matches prior green fingerprint ${bestId} (${bestScore} ≥ ${threshold}).`
      : `Similarity dropped below threshold vs ${bestId} (${bestScore} < ${threshold}).`,
  };
}

export async function recordFingerprint(opts: {
  gatewayBaseUrl?: string;
  indexName?: string;
  target: TargetId;
  checkpointId: string;
  fingerprintText: string;
}): Promise<"pinecone-gateway" | "local-cosine-fallback"> {
  const { gatewayBaseUrl, indexName = DEFAULT_INDEX_NAME, target, checkpointId, fingerprintText } = opts;
  const vector = computeLocalEmbedding(fingerprintText);

  localStore.set(`${target}:${checkpointId}`, {
    checkpointId,
    target,
    vector,
    text: fingerprintText,
  });

  if (gatewayBaseUrl) {
    try {
      await ensurePineconeIndex(gatewayBaseUrl, indexName);
      const resp = await fetch(
        `${gatewayBaseUrl}/indexes/${encodeURIComponent(indexName)}/vectors/upsert`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            vectors: [
              {
                id: checkpointId,
                values: vector,
                metadata: { target, summary: fingerprintText.slice(0, 400) },
              },
            ],
          }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (resp.ok) return "pinecone-gateway";
    } catch {
      // keep local copy
    }
  }

  return "local-cosine-fallback";
}
