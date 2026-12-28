export type DataMode = "live" | "hybrid" | "demo";
export type PortalVersion = "v1" | "v2" | "v3";
export type TargetId = string;
export type StepStatus = "ok" | "warn" | "fault" | "restored" | "blocked" | "info";

export interface WatchConfig {
  id: string;
  name: string;
  kind: "portal" | "books" | "custom";
  url: string;
  goal: string;
  webhookUrl?: string;
  createdAt: string;
  builtin?: boolean;
}

export interface ChangeSummary {
  hasChanges: boolean;
  baseline: boolean;
  added: Array<Record<string, unknown>>;
  removed: Array<Record<string, unknown>>;
  updated: Array<{
    title: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }>;
  unchangedCount: number;
  summaryText: string;
}

export interface AlertDeliveryReceipt {
  attempted: boolean;
  delivered: boolean;
  channel: "ntfy" | "discord" | "slack" | "webhook" | "none";
  targetHost: string;
  statusCode?: number;
  detail: string;
  sentAt: string;
}

export interface RunHistoryEntry {
  runId: string;
  target: string;
  watchName: string;
  outcome: "nominal" | "healed" | "failed";
  changesSummary: string;
  durationMs: number;
  finishedAt: string;
}

export interface ConnectorInfo {
  provider: "google-gemini" | "box" | "pinecone";
  status: "connected" | "restricted" | "available" | "offline";
  gatewayBaseUrl?: string;
  detail: string;
}

export interface VerifyReceipt {
  ok: boolean;
  target: TargetId;
  source_version: string;
  currency?: string;
  items: Array<Record<string, unknown>>;
  schema_errors: string[];
  injection_flags: string[];
  parser_exit_code: number;
  stderr: string;
  env_secret_count: number;
  fingerprint_text: string;
}

export interface CheckpointRecord {
  id: string;
  label: string;
  target: TargetId;
  sourceVersion: string;
  createdAt: string;
  status: "active" | "restored" | "superseded";
  environment: "local-sandbox" | "sprites-2-live";
}

export interface PipelineStep {
  id: string;
  label: string;
  status: StepStatus;
  detail: string;
  timestamp: string;
}

export interface FingerprintCheck {
  provider: "pinecone-gateway" | "local-cosine-fallback";
  apiVersion: "2025-10" | "2026-10";
  score: number;
  threshold: number;
  accepted: boolean;
  matchedCheckpointId: string | null;
  reason: string;
}

export interface BoxArchiveReceipt {
  provider: "box-gateway" | "local-archive-fallback";
  folderName: string;
  folderId: string;
  snapshotFileId: string;
  diffFileId: string | null;
  snapshotFileName: string;
  diffFileName: string | null;
  uploadedAt: string;
}

export interface MenderRunReceipt {
  runId: string;
  environment: "local-sandbox" | "sprites-2-live";
  mode: DataMode;
  target: TargetId;
  watchName?: string;
  watchUrl?: string;
  portalVersion: PortalVersion | "live-catalog" | string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  outcome: "nominal" | "healed" | "failed";
  driftDetected: boolean;
  badPatchAttempted: boolean;
  rolledBackToCheckpointId: string | null;
  newCheckpointId: string | null;
  patchProvider: "google-gemini-gateway" | "deterministic-fallback" | "none";
  patchSummary: string;
  unifiedDiff: string;
  injectionFlags: string[];
  envSecretCount: number;
  initialVerify: VerifyReceipt;
  badPatchVerify: VerifyReceipt | null;
  finalVerify: VerifyReceipt;
  fingerprint: FingerprintCheck;
  boxArchive: BoxArchiveReceipt | null;
  changes?: ChangeSummary;
  alert?: AlertDeliveryReceipt | null;
  steps: PipelineStep[];
  checkpoints: CheckpointRecord[];
  connectors: ConnectorInfo[];
  caveat: string;
}

export interface IsolationProof {
  environment: "local-sandbox" | "sprites-2-live";
  sprite: string;
  captured_at: string;
  env_secret_count: number;
  connected_connectors_count: number;
  egress_dns_blocked: boolean;
  egress_probe_output: string;
  network_policy_locked: boolean;
  network_policy_edit_output: string;
}

export interface AppStatePayload {
  environment: "local-sandbox" | "sprites-2-live";
  portal: {
    version: PortalVersion;
    updatedAt: string;
    html: string;
    simulated?: boolean;
  };
  connectors: ConnectorInfo[];
  checkpoints: CheckpointRecord[];
  lastRuns: Record<string, MenderRunReceipt | null>;
  cachedReceipt: MenderRunReceipt | null;
  isolationProof: IsolationProof | null;
  watches: WatchConfig[];
  recentRuns: RunHistoryEntry[];
  maxCustomWatches: number;
}
