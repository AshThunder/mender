import type { AlertDeliveryReceipt } from "./types.js";
import { validatePublicHttpsUrl } from "./url-safety.js";

const ALERT_TIMEOUT_MS = 5_000;

export function detectWebhookChannel(url: URL): "ntfy" | "discord" | "slack" | "webhook" {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host === "ntfy.sh" || host.endsWith(".ntfy.sh") || host.startsWith("ntfy.")) {
    return "ntfy";
  }
  if (
    (host === "discord.com" ||
      host === "discordapp.com" ||
      host.endsWith(".discord.com") ||
      host.endsWith(".discordapp.com")) &&
    path.includes("/api/webhooks/")
  ) {
    return "discord";
  }
  if (host === "hooks.slack.com" || host.endsWith(".hooks.slack.com")) {
    return "slack";
  }
  return "webhook";
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 140) || "Mender Alert";
}

export async function sendWebhookAlert(opts: {
  webhookUrl: string;
  title: string;
  message: string;
  payload: Record<string, unknown>;
  skipDnsValidation?: boolean;
}): Promise<AlertDeliveryReceipt> {
  const sentAt = new Date().toISOString();
  const trimmedUrl = opts.webhookUrl.trim();
  if (!trimmedUrl) {
    return {
      attempted: false,
      delivered: false,
      channel: "none",
      targetHost: "",
      detail: "No webhook URL configured.",
      sentAt,
    };
  }

  let targetUrl: URL;
  try {
    if (opts.skipDnsValidation) {
      targetUrl = new URL(trimmedUrl);
      if (targetUrl.protocol !== "https:") {
        throw new Error(`Only https:// webhook URLs are allowed (got ${targetUrl.protocol}).`);
      }
      if (targetUrl.username || targetUrl.password) {
        throw new Error("Webhook URLs containing credentials are not allowed.");
      }
    } else {
      targetUrl = await validatePublicHttpsUrl(trimmedUrl);
    }
  } catch (err) {
    return {
      attempted: false,
      delivered: false,
      channel: "none",
      targetHost: "",
      detail: `Invalid webhook URL: ${err instanceof Error ? err.message : String(err)}`,
      sentAt,
    };
  }

  const channel = detectWebhookChannel(targetUrl);
  const targetHost = targetUrl.hostname;

  let headers: Record<string, string>;
  let body: string;

  if (channel === "ntfy") {
    headers = {
      "Content-Type": "text/plain; charset=utf-8",
      Title: sanitizeHeaderValue(opts.title),
      Tags: "mender,watcher",
    };
    body = opts.message;
  } else if (channel === "discord") {
    headers = { "Content-Type": "application/json" };
    const content = `**${opts.title}**\n${opts.message}`.slice(0, 2000);
    body = JSON.stringify({ content });
  } else if (channel === "slack") {
    headers = { "Content-Type": "application/json" };
    body = JSON.stringify({ text: `*${opts.title}*\n${opts.message}` });
  } else {
    headers = { "Content-Type": "application/json" };
    body = JSON.stringify({
      title: opts.title,
      message: opts.message,
      ...opts.payload,
    });
  }

  try {
    const resp = await fetch(targetUrl.toString(), {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(ALERT_TIMEOUT_MS),
    });

    const delivered = resp.ok;
    return {
      attempted: true,
      delivered,
      channel,
      targetHost,
      statusCode: resp.status,
      detail: delivered
        ? `Delivered HTTP ${resp.status} via ${channel}`
        : `Webhook returned HTTP ${resp.status} via ${channel}`,
      sentAt,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === "TimeoutError" || err.name === "AbortError"
          ? `Timed out after ${ALERT_TIMEOUT_MS}ms`
          : err.message
        : String(err);
    return {
      attempted: true,
      delivered: false,
      channel,
      targetHost,
      detail: `Delivery failed via ${channel}: ${msg}`,
      sentAt,
    };
  }
}
