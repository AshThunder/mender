import { createHash } from "node:crypto";
import type { BoxArchiveReceipt } from "../types.js";

const BOX_FOLDER_NAME = process.env.BOX_FOLDER_NAME || "Mender-Archive";
const MAX_BOX_UPLOAD_BYTES = 48 * 1024 * 1024; // stay safely under 50 MiB connector limit

/**
 * Box v2.0 archive uploader via Sprites 2 Connector gateway.
 * - Uses ID-based Box v2.0 API (never assumes folder path scoping).
 * - Never issues DELETE calls (Box connector globally drops deletions).
 * - No Authorization header sent — Sprites gateway injects OAuth token off-VM.
 */
async function ensureFolderId(gatewayBaseUrl: string, folderName: string): Promise<string> {
  const listResp = await fetch(`${gatewayBaseUrl}/2.0/folders/0/items?limit=100`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!listResp.ok) {
    throw new Error(`Box list root failed: HTTP ${listResp.status}`);
  }
  const listData = (await listResp.json()) as {
    entries?: Array<{ type: string; id: string; name: string }>;
  };
  const existing = listData.entries?.find((e) => e.type === "folder" && e.name === folderName);
  if (existing) return existing.id;

  const createResp = await fetch(`${gatewayBaseUrl}/2.0/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: folderName, parent: { id: "0" } }),
    signal: AbortSignal.timeout(4000),
  });
  if (!createResp.ok) {
    throw new Error(`Box create folder failed: HTTP ${createResp.status}`);
  }
  const created = (await createResp.json()) as { id: string };
  return created.id;
}

async function uploadMultipartFile(
  gatewayBaseUrl: string,
  parentId: string,
  fileName: string,
  content: string,
  mimeType: string
): Promise<string> {
  const byteLen = Buffer.byteLength(content, "utf-8");
  if (byteLen > MAX_BOX_UPLOAD_BYTES) {
    throw new Error(`Payload exceeds Box 48 MiB safe limit (${byteLen} bytes)`);
  }

  const form = new FormData();
  form.append("attributes", JSON.stringify({ name: fileName, parent: { id: parentId } }));
  form.append("file", new Blob([content], { type: mimeType }), fileName);

  const resp = await fetch(`${gatewayBaseUrl}/upload/files/content`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    throw new Error(`Box upload failed: HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { entries?: Array<{ id: string }> };
  const id = data.entries?.[0]?.id;
  if (!id) throw new Error("Box upload response missing file entry ID");
  return id;
}

export async function archiveRunToBox(opts: {
  gatewayBaseUrl?: string;
  runId: string;
  target: string;
  snapshotJson: string;
  unifiedDiff: string;
}): Promise<BoxArchiveReceipt> {
  const { gatewayBaseUrl, runId, target, snapshotJson, unifiedDiff } = opts;
  const now = new Date().toISOString();
  const snapshotFileName = `${target}-${runId}-snapshot.json`;
  const diffFileName = unifiedDiff.trim() ? `${target}-${runId}.patch` : null;

  if (gatewayBaseUrl) {
    try {
      const folderId = await ensureFolderId(gatewayBaseUrl, BOX_FOLDER_NAME);
      const snapshotFileId = await uploadMultipartFile(
        gatewayBaseUrl,
        folderId,
        snapshotFileName,
        snapshotJson,
        "application/json"
      );
      let diffFileId: string | null = null;
      if (diffFileName) {
        diffFileId = await uploadMultipartFile(
          gatewayBaseUrl,
          folderId,
          diffFileName,
          unifiedDiff,
          "text/x-diff"
        );
      }
      return {
        provider: "box-gateway",
        folderName: BOX_FOLDER_NAME,
        folderId,
        snapshotFileId,
        diffFileId,
        snapshotFileName,
        diffFileName,
        uploadedAt: now,
      };
    } catch {
      // Fall through cleanly to local receipt stub labeled explicitly.
    }
  }

  const hash = createHash("sha256").update(snapshotJson).digest("hex").slice(0, 12);
  return {
    provider: "local-archive-fallback",
    folderName: BOX_FOLDER_NAME,
    folderId: "local-sandbox",
    snapshotFileId: `local-${hash}`,
    diffFileId: diffFileName ? `local-diff-${hash}` : null,
    snapshotFileName,
    diffFileName,
    uploadedAt: now,
  };
}
