import { lookup } from "node:dns/promises";
import net from "node:net";

const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = "MenderWatcher/1.0 (+https://github.com/AshThunder/mender)";

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b, c] = parts;
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return false; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // 192.0.0.0/24, TEST-NET-1
  if (a === 192 && b === 168) return false; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast & reserved 224.0.0.0/4+
  return true;
}

function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  const zoneIdx = lower.indexOf("%");
  const clean = zoneIdx >= 0 ? lower.slice(0, zoneIdx) : lower;

  // Handle dotted-quad tail like ::ffff:127.0.0.1
  let ipv6Part = clean;
  const tailMatch = clean.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (tailMatch) {
    const octets = tailMatch[2].split(".").map((n) => Number(n));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const g1 = ((octets[0] << 8) | octets[1]).toString(16);
    const g2 = ((octets[2] << 8) | octets[3]).toString(16);
    ipv6Part = `${tailMatch[1]}${g1}:${g2}`;
  }

  const sides = ipv6Part.split("::");
  if (sides.length > 2) return null;

  const parseGroups = (seg: string): number[] | null => {
    if (!seg) return [];
    const parts = seg.split(":");
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };

  const left = parseGroups(sides[0]);
  if (!left) return null;
  if (sides.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseGroups(sides[1]);
  if (!right) return null;
  const fillCount = 8 - left.length - right.length;
  if (fillCount < 1) return null;
  return [...left, ...new Array<number>(fillCount).fill(0), ...right];
}

export function isPublicIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "");
  const version = net.isIP(ip);
  if (version === 4) {
    return isPublicIpv4(ip);
  }
  if (version === 6) {
    const groups = expandIpv6(ip);
    if (!groups) return false;
    const allZero = groups.every((g) => g === 0);
    if (allZero) return false; // ::
    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) return false; // ::1

    // IPv4-mapped IPv6 (::ffff:0:0/96)
    const isV4Mapped =
      groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    if (isV4Mapped) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      return isPublicIpv4(`${a}.${b}.${c}.${d}`);
    }

    // fc00::/7 (unique local)
    if ((groups[0] & 0xfe00) === 0xfc00) return false;
    // fe80::/10 (link-local)
    if ((groups[0] & 0xffc0) === 0xfe80) return false;
    // ff00::/8 (multicast)
    if ((groups[0] & 0xff00) === 0xff00) return false;
    // 2001:db8::/32 (documentation)
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false;

    return true;
  }
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.+$/, "");
  if (!normalized) return true;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".invalid")
  ) {
    return true;
  }
  return false;
}

export async function validatePublicHttpsUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("URL is required.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${trimmed}`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Only https:// URLs are allowed (got ${parsed.protocol}).`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs containing credentials are not allowed.");
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!rawHost || isBlockedHostname(rawHost)) {
    throw new Error(`Host is not allowed: ${parsed.hostname || "(empty)"}`);
  }

  if (net.isIP(rawHost) !== 0) {
    if (!isPublicIp(rawHost)) {
      throw new Error(`Private or reserved IP address is blocked: ${rawHost}`);
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(rawHost, { all: true, verbatim: true });
  } catch (err) {
    throw new Error(
      `DNS lookup failed for ${rawHost}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!records || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${rawHost}`);
  }

  for (const record of records) {
    if (!isPublicIp(record.address)) {
      throw new Error(
        `Blocked non-public resolved IP ${record.address} for host ${rawHost}`
      );
    }
  }

  return parsed;
}

async function readBodyCapped(resp: Response, maxBytes: number): Promise<string> {
  if (!resp.body) {
    return "";
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (total + value.byteLength >= maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

export async function safeFetchPublicHtml(
  rawUrl: string,
  opts?: { maxBytes?: number; timeoutMs?: number }
): Promise<{ html: string; finalUrl: string }> {
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const validated = await validatePublicHttpsUrl(currentUrl);
      const resp = await fetch(validated.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get("location");
        if (!location) {
          throw new Error(`Redirect (${resp.status}) missing Location header.`);
        }
        if (hop === MAX_REDIRECTS) {
          throw new Error(`Too many redirects (max ${MAX_REDIRECTS}).`);
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      if (!resp.ok) {
        throw new Error(`Target responded with HTTP ${resp.status}.`);
      }

      const contentType = (resp.headers.get("content-type") ?? "").toLowerCase();
      if (
        contentType &&
        !contentType.includes("text/") &&
        !contentType.includes("html") &&
        !contentType.includes("xml") &&
        !contentType.includes("json")
      ) {
        throw new Error(`Unsupported content type: ${contentType}`);
      }

      const html = await readBodyCapped(resp, maxBytes);
      return { html, finalUrl: validated.toString() };
    }
    throw new Error(`Too many redirects (max ${MAX_REDIRECTS}).`);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Fetch timed out after ${timeoutMs}ms.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
