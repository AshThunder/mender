import type {
  AlertDeliveryReceipt,
  AppStatePayload,
  MenderRunReceipt,
  PortalVersion,
  WatchConfig,
} from "./types";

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
  target: string;
  simulateBadPatchFirst?: boolean;
}): Promise<MenderRunReceipt> {
  const res = await fetch("/api/watch/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
    signal: AbortSignal.timeout(45_000),
  });
  return parseJsonOrThrow<MenderRunReceipt>(res);
}

export async function createWatch(opts: {
  name: string;
  url: string;
  goal: string;
  webhookUrl?: string;
}): Promise<{ watch: WatchConfig; receipt: MenderRunReceipt }> {
  const res = await fetch("/api/watches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
    signal: AbortSignal.timeout(60_000),
  });
  return parseJsonOrThrow<{ watch: WatchConfig; receipt: MenderRunReceipt }>(res);
}

export async function updateWatch(
  id: string,
  patch: { webhookUrl?: string; goal?: string }
): Promise<{ watch: WatchConfig }> {
  const res = await fetch(`/api/watches/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(10_000),
  });
  return parseJsonOrThrow<{ watch: WatchConfig }>(res);
}

export async function deleteWatch(id: string): Promise<{ ok: true; id: string }> {
  const res = await fetch(`/api/watches/${encodeURIComponent(id)}`, {
    method: "DELETE",
    signal: AbortSignal.timeout(10_000),
  });
  return parseJsonOrThrow<{ ok: true; id: string }>(res);
}

export async function testWatchAlert(
  id: string,
  webhookUrl?: string
): Promise<AlertDeliveryReceipt> {
  const res = await fetch(`/api/watches/${encodeURIComponent(id)}/test-alert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(webhookUrl ? { webhookUrl } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  return parseJsonOrThrow<AlertDeliveryReceipt>(res);
}
