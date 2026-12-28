import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import type { TargetId, VerifyReceipt } from "./types.js";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUNNER_SRC = path.resolve(__dirname, "../../runner");
// Sprites 2 bridge enforces an ~8 KiB argv cap on `sprite-env sprite exec`;
// keep base64 payload chunks at 6,000 chars so the full `/bin/sh -c` string
// stays well under 8 KiB.
export const BASE64_CHUNK_LEN = 6_000;

export function chunkRemoteGzipBase64Commands(
  remotePath: string,
  content: string,
  chunkLen = BASE64_CHUNK_LEN
): string[] {
  const dir = path.posix.dirname(remotePath);
  const b64 = gzipSync(Buffer.from(content, "utf-8")).toString("base64");
  if (b64.length <= chunkLen) {
    return [`mkdir -p '${dir}' && printf '%s' '${b64}' | base64 -d | gunzip > '${remotePath}'`];
  }
  const b64Tmp = `${remotePath}.gz.b64`;
  const cmds: string[] = [`mkdir -p '${dir}' && : > '${b64Tmp}'`];
  for (let i = 0; i < b64.length; i += chunkLen) {
    const chunk = b64.slice(i, i + chunkLen);
    cmds.push(`printf '%s' '${chunk}' >> '${b64Tmp}'`);
  }
  cmds.push(`base64 -d '${b64Tmp}' | gunzip > '${remotePath}' && rm -f '${b64Tmp}'`);
  return cmds;
}

function findPythonBin(runnerSrcDir: string): string {
  const venvPy = path.join(runnerSrcDir, ".venv/bin/python");
  if (existsSync(venvPy)) return venvPy;
  return "python3";
}

export function sanitizeTargetId(target: string): string {
  if (target === "portal" || target === "books") return target;
  const cleaned = target
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!cleaned) {
    throw new Error(`Invalid target id: ${target}`);
  }
  return cleaned;
}

export function parserFileName(target: TargetId): string {
  if (target === "portal") return "parser_portal.py";
  if (target === "books") return "parser_books.py";
  return `parser_${sanitizeTargetId(target)}.py`;
}

export interface RunnerOps {
  readonly environment: "local-sandbox" | "sprites-2-live";
  withRunnerLock<T>(fn: () => Promise<T>): Promise<T>;
  parserExists(target: TargetId): Promise<boolean>;
  deleteParser(target: TargetId): Promise<void>;
  writeTargetHtml(target: TargetId, html: string): Promise<string>;
  readParser(target: TargetId): Promise<string>;
  writeParser(target: TargetId, code: string): Promise<void>;
  checkpoint(label: string): Promise<string>;
  restore(checkpointId: string): Promise<void>;
  stop(): Promise<void>;
  runVerify(opts: { target: TargetId; url?: string; htmlFile?: string }): Promise<VerifyReceipt>;
}

/**
 * Single-flight mutex wrapper preventing concurrent `sprite.restore` races on the
 * single `mender-runner` Sprite (fits Free-plan 3-Sprite hard limit).
 */
class AsyncMutex {
  private chain: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }
}

export function createLocalRunnerOps(opts?: {
  workRoot?: string;
  runnerSrcDir?: string;
}): RunnerOps {
  const runnerSrcDir = opts?.runnerSrcDir ?? DEFAULT_RUNNER_SRC;
  const workRoot = opts?.workRoot ?? path.resolve(__dirname, "../../.local-runner");
  const liveDir = path.join(workRoot, "live");
  const chkRoot = path.join(workRoot, "checkpoints");
  const targetsDir = path.join(liveDir, ".targets");
  const pythonBin = findPythonBin(runnerSrcDir);
  const mutex = new AsyncMutex();
  let seq = 0;

  async function ensureInit(): Promise<void> {
    if (existsSync(path.join(liveDir, "verify_run.py"))) return;
    await mkdir(liveDir, { recursive: true });
    await mkdir(chkRoot, { recursive: true });
    for (const file of ["parser_portal.py", "parser_books.py", "verify_run.py"]) {
      await cp(path.join(runnerSrcDir, file), path.join(liveDir, file));
    }
  }

  return {
    environment: "local-sandbox",
    withRunnerLock: (fn) => mutex.run(fn),
    async parserExists(target) {
      await ensureInit();
      return existsSync(path.join(liveDir, parserFileName(target)));
    },
    async deleteParser(target) {
      await ensureInit();
      const safeId = sanitizeTargetId(target);
      await rm(path.join(liveDir, parserFileName(safeId)), { force: true });
      await rm(path.join(targetsDir, `${safeId}.html`), { force: true });
    },
    async writeTargetHtml(target, html) {
      await ensureInit();
      const safeId = sanitizeTargetId(target);
      await mkdir(targetsDir, { recursive: true });
      const filePath = path.join(targetsDir, `${safeId}.html`);
      await writeFile(filePath, html, "utf-8");
      return filePath;
    },
    async readParser(target) {
      await ensureInit();
      return readFile(path.join(liveDir, parserFileName(target)), "utf-8");
    },
    async writeParser(target, code) {
      await ensureInit();
      await writeFile(path.join(liveDir, parserFileName(target)), code, "utf-8");
    },
    async checkpoint(label) {
      await ensureInit();
      seq += 1;
      const safeLabel = label.replace(/[^a-z0-9-_]/gi, "-").slice(0, 24);
      const id = `chk-${String(seq).padStart(3, "0")}-${safeLabel}`;
      const dst = path.join(chkRoot, id);
      await rm(dst, { recursive: true, force: true });
      await cp(liveDir, dst, { recursive: true });
      return id;
    },
    async restore(checkpointId) {
      await ensureInit();
      const src = path.join(chkRoot, checkpointId);
      if (!existsSync(src)) {
        throw new Error(`Checkpoint not found: ${checkpointId}`);
      }
      await rm(liveDir, { recursive: true, force: true });
      await cp(src, liveDir, { recursive: true });
    },
    async stop() {
      // No-op locally (on Sprites 2, stops mender-runner back to $0/hr).
    },
    async runVerify({ target, url, htmlFile }) {
      await ensureInit();
      const safeId = sanitizeTargetId(target);
      const isBuiltin = safeId === "portal" || safeId === "books";
      const args = [
        path.join(liveDir, "verify_run.py"),
        "--target",
        isBuiltin ? safeId : "custom",
      ];
      if (!isBuiltin) {
        args.push("--watch-id", safeId);
      }
      args.push("--parser", path.join(liveDir, parserFileName(safeId)));
      if (htmlFile) args.push("--html-file", htmlFile);
      else if (url) args.push("--url", url);

      const { stdout } = await execFileAsync(pythonBin, args, {
        timeout: 20_000,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" },
      });
      return JSON.parse(stdout) as VerifyReceipt;
    },
  };
}

export function unwrapSpriteExecStdout(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as {
      type?: string;
      exit_status?: number;
      stdout?: string;
      stderr?: string;
    };
    if (parsed && typeof parsed === "object" && parsed.type === "exec") {
      if (typeof parsed.exit_status === "number" && parsed.exit_status !== 0) {
        throw new Error(
          `Remote Sprite exec exited ${parsed.exit_status}: ${(parsed.stderr || parsed.stdout || "").trim()}`
        );
      }
      return typeof parsed.stdout === "string" ? parsed.stdout : "";
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Remote Sprite exec exited ")) {
      throw err;
    }
    // Not a JSON exec envelope — return raw output unchanged.
  }
  return raw;
}

/**
 * Live Sprites 2 RunnerOps using platform lifecycle grants (`sprite.exec`,
 * `sprite.checkpoint`, `sprite.restore`, `sprite.stop`) via `sprite-env`.
 * Zero Fly.io org tokens are stored inside `mender-desk` or `mender-runner`.
 */
export function createSpritesRunnerOps(opts?: { spriteName?: string }): RunnerOps {
  const spriteName = opts?.spriteName ?? process.env.RUNNER_SPRITE_NAME ?? "mender-runner";
  const remoteDir = "/home/sprite/mender-runner";
  const remoteTargetsDir = `${remoteDir}/.targets`;
  const mutex = new AsyncMutex();
  let chkSeq = 0;

  async function ensureRunning(): Promise<void> {
    await execFileAsync("sprite-env", ["sprite", "start", spriteName], { timeout: 25_000 }).catch(
      () => undefined
    );
  }

  async function remoteExec(cmd: string): Promise<string> {
    const { stdout } = await execFileAsync(
      "sprite-env",
      ["sprite", "exec", spriteName, "--no-stream", "--", "/bin/sh", "-c", cmd],
      { timeout: 30_000 }
    );
    return unwrapSpriteExecStdout(stdout);
  }

  async function writeRemoteFileBase64(remotePath: string, content: string): Promise<void> {
    const cmds = chunkRemoteGzipBase64Commands(remotePath, content);
    for (const cmd of cmds) {
      await remoteExec(cmd);
    }
  }

  return {
    environment: "sprites-2-live",
    withRunnerLock: (fn) => mutex.run(fn),
    async parserExists(target) {
      const file = parserFileName(target);
      const out = await remoteExec(`test -f '${remoteDir}/${file}' && echo yes || echo no`);
      return out.trim() === "yes";
    },
    async deleteParser(target) {
      const safeId = sanitizeTargetId(target);
      const file = parserFileName(safeId);
      await remoteExec(`rm -f '${remoteDir}/${file}' '${remoteTargetsDir}/${safeId}.html'`);
    },
    async writeTargetHtml(target, html) {
      const safeId = sanitizeTargetId(target);
      const remotePath = `${remoteTargetsDir}/${safeId}.html`;
      await writeRemoteFileBase64(remotePath, html);
      return remotePath;
    },
    async readParser(target) {
      return remoteExec(`cat '${remoteDir}/${parserFileName(target)}'`);
    },
    async writeParser(target, code) {
      await writeRemoteFileBase64(`${remoteDir}/${parserFileName(target)}`, code);
    },
    async checkpoint(label) {
      await ensureRunning();
      chkSeq += 1;
      const safeLabel =
        label
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 24) || "snap";
      const checkpointId = `mender-${safeLabel}-${Date.now().toString(36)}-${chkSeq}`;
      await execFileAsync(
        "sprite-env",
        ["sprite", "checkpoint", spriteName, checkpointId],
        { timeout: 30_000 }
      );
      return checkpointId;
    },
    async restore(checkpointId) {
      await ensureRunning();
      await execFileAsync(
        "sprite-env",
        ["sprite", "restore", spriteName, checkpointId],
        { timeout: 35_000 }
      );
    },
    async stop() {
      // Rely on mender-runner's --idle-timeout 2m auto-sleep so back-to-back
      // judge runs never hit "Sprite not running" or unnecessary cold-start lag.
    },
    async runVerify({ target, url, htmlFile }) {
      const safeId = sanitizeTargetId(target);
      const isBuiltin = safeId === "portal" || safeId === "books";
      const targetArgs = isBuiltin
        ? `--target ${safeId}`
        : `--target custom --watch-id ${safeId}`;
      const flag = htmlFile ? `--html-file '${htmlFile}'` : url ? `--url '${url}'` : "";
      const out = await remoteExec(
        `python3 ${remoteDir}/verify_run.py ${targetArgs} --parser ${remoteDir}/${parserFileName(safeId)} ${flag}`
      );
      const lines = out.trim().split("\n");
      return JSON.parse(lines[lines.length - 1]) as VerifyReceipt;
    },
  };
}
