import type { ChangeSummary } from "./types.js";

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function itemKey(item: Record<string, unknown>, index: number): string {
  const title = normalizeText(item.title);
  if (title) return `t:${title}`;
  const link = normalizeText(item.link);
  if (link) return `l:${link}`;
  return `i:${index}`;
}

function displayTitle(item: Record<string, unknown>, fallback: string): string {
  const t = typeof item.title === "string" ? item.title.trim() : "";
  if (t) return t;
  const l = typeof item.link === "string" ? item.link.trim() : "";
  if (l) return l;
  return fallback;
}

function canonicalizeItem(item: Record<string, unknown>): string {
  const keys = Object.keys(item).sort();
  const normalized: Record<string, unknown> = {};
  for (const k of keys) {
    const v = item[k];
    if (typeof v === "string") {
      normalized[k] = k === "title" ? normalizeText(v) : v.trim().replace(/\s+/g, " ");
    } else {
      normalized[k] = v;
    }
  }
  return JSON.stringify(normalized);
}

function indexItems(items: Array<Record<string, unknown>>): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  const counts = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const base = itemKey(items[i], i);
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    const key = seen === 1 ? base : `${base}#${seen}`;
    map.set(key, items[i]);
  }
  return map;
}

export function diffExtractedItems(
  prevItems: Array<Record<string, unknown>> | null,
  nextItems: Array<Record<string, unknown>>
): ChangeSummary {
  if (prevItems === null) {
    return {
      hasChanges: false,
      baseline: true,
      added: [],
      removed: [],
      updated: [],
      unchangedCount: nextItems.length,
      summaryText: `Baseline captured (${nextItems.length} items)`,
    };
  }

  const prevMap = indexItems(prevItems);
  const nextMap = indexItems(nextItems);

  const added: Array<Record<string, unknown>> = [];
  const removed: Array<Record<string, unknown>> = [];
  const updated: Array<{
    title: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }> = [];
  let unchangedCount = 0;

  for (const [key, nextItem] of nextMap.entries()) {
    const prevItem = prevMap.get(key);
    if (!prevItem) {
      added.push(nextItem);
      continue;
    }
    if (canonicalizeItem(prevItem) === canonicalizeItem(nextItem)) {
      unchangedCount += 1;
    } else {
      updated.push({
        title: displayTitle(nextItem, key),
        before: prevItem,
        after: nextItem,
      });
    }
  }

  for (const [key, prevItem] of prevMap.entries()) {
    if (!nextMap.has(key)) {
      removed.push(prevItem);
    }
  }

  const hasChanges = added.length > 0 || removed.length > 0 || updated.length > 0;
  const summaryText = hasChanges
    ? `+${added.length} added · ~${updated.length} updated · -${removed.length} removed`
    : "No item changes since last run";

  return {
    hasChanges,
    baseline: false,
    added,
    removed,
    updated,
    unchangedCount,
    summaryText,
  };
}
