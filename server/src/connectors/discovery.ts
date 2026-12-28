import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ConnectorInfo } from "../types.js";

const execFileAsync = promisify(execFile);

const CACHE_TTL_MS = 30_000;
let cachedAt = 0;
let cachedConnectors: ConnectorInfo[] | null = null;

interface RawFindOutput {
  match?: "connected" | "restricted" | "available" | "none";
  connector?: {
    gateway_base_url?: string;
    access_reason?: string;
  };
  next_step?: string;
}

const ENV_FALLBACK: Record<ConnectorInfo["provider"], string | undefined> = {
  "google-gemini": process.env.GEMINI_GATEWAY_URL || undefined,
  box: process.env.BOX_GATEWAY_URL || undefined,
  pinecone: process.env.PINECONE_GATEWAY_URL || undefined,
};

async function findOneViaSpriteEnv(provider: ConnectorInfo["provider"]): Promise<ConnectorInfo> {
  const overrideUrl = process.env[
    provider === "google-gemini"
      ? "GEMINI_GATEWAY_URL"
      : provider === "box"
        ? "BOX_GATEWAY_URL"
        : "PINECONE_GATEWAY_URL"
  ];
  if (overrideUrl) {
    return {
      provider,
      status: "connected",
      gatewayBaseUrl: overrideUrl.replace(/\/+$/, ""),
      detail: "Configured via gateway URL override (no raw API key in VM).",
    };
  }

  try {
    const queryName = provider === "google-gemini" ? "gemini" : provider;
    const { stdout } = await execFileAsync("sprite-env", ["connectors", "find", queryName], {
      timeout: 1500,
    });
    const parsed = JSON.parse(stdout) as RawFindOutput;
    const match = parsed.match ?? "none";
    if (match === "connected" && parsed.connector?.gateway_base_url) {
      return {
        provider,
        status: "connected",
        gatewayBaseUrl: parsed.connector.gateway_base_url.replace(/\/+$/, ""),
        detail: "Connected via Sprites 2 gateway (credential held off-VM).",
      };
    }
    if (match === "restricted") {
      return {
        provider,
        status: "restricted",
        detail: parsed.connector?.access_reason || "Connector exists, policy denies this Sprite.",
      };
    }
    if (match === "available") {
      return {
        provider,
        status: "available",
        detail: "Available to add in Fly.io Dashboard → Sprites → Connectors.",
      };
    }
    return {
      provider,
      status: "offline",
      detail: "Connector not configured in this org yet.",
    };
  } catch {
    const fallback = ENV_FALLBACK[provider];
    if (fallback) {
      return {
        provider,
        status: "connected",
        gatewayBaseUrl: fallback.replace(/\/+$/, ""),
        detail: "Using local gateway override.",
      };
    }
    return {
      provider,
      status: "offline",
      detail: "Running outside Sprites 2 (local fallback active).",
    };
  }
}

export async function discoverConnectors(force = false): Promise<ConnectorInfo[]> {
  if (!force && cachedConnectors && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedConnectors;
  }
  const providers: ConnectorInfo["provider"][] = ["google-gemini", "box", "pinecone"];
  const results = await Promise.all(providers.map((p) => findOneViaSpriteEnv(p)));
  cachedConnectors = results;
  cachedAt = Date.now();
  return results;
}

export function resetConnectorCache(): void {
  cachedConnectors = null;
  cachedAt = 0;
}
