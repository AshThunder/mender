import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IsolationProof, MenderRunReceipt } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE_DIR = path.resolve(__dirname, "../../evidence");

export async function loadCachedReceipt(): Promise<MenderRunReceipt | null> {
  const liveFile = path.join(EVIDENCE_DIR, "live-verified-run.json");
  const localFile = path.join(EVIDENCE_DIR, "local-verified-run.json");
  const target = existsSync(liveFile) ? liveFile : existsSync(localFile) ? localFile : null;
  if (!target) return null;
  try {
    return JSON.parse(await readFile(target, "utf-8")) as MenderRunReceipt;
  } catch {
    return null;
  }
}

export async function loadIsolationProof(): Promise<IsolationProof | null> {
  const liveFile = path.join(EVIDENCE_DIR, "isolation-proof.json");
  if (!existsSync(liveFile)) return null;
  try {
    return JSON.parse(await readFile(liveFile, "utf-8")) as IsolationProof;
  } catch {
    return null;
  }
}
