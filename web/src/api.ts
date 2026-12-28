import type { AppStatePayload, MenderRunReceipt, PortalVersion, TargetId } from "./types";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

export async function fetchState(timeoutMs = 5000): Promise<AppStatePayload> {
  const res = await fetch("/api/state", { signal: AbortSignal.timeout(timeoutMs) });
  return parseJsonOrThrow<AppStatePayload>(res);
}

export async function switchPortalVersion(version: PortalVersion): Promise<{
  version: PortalVersion;
  updatedAt: string;
  html: string;
}> {
  const res = await fetch("/api/portal/version", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version }),
    signal: AbortSignal.timeout(5000),
  });
  return parseJsonOrThrow(res);
}

export async function runWatch(opts: {
  target: TargetId;
  simulateBadPatchFirst: boolean;
}): Promise<MenderRunReceipt> {
  const res = await fetch("/api/watch/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
    signal: AbortSignal.timeout(45_000),
  });
  return parseJsonOrThrow<MenderRunReceipt>(res);
}
