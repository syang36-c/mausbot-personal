/**
 * Herdr Workspace host: `doc.get`/`doc.set("herdr-app")` Spaces/Tabs/Splits sync,
 * Git worktree creation, remote/local directory explorer (`Files`), and Git status/diff (`Changes`).
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { spawn as spawnChild } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join as winJoin } from "node:path";
import { posix, win32 } from "node:path";

import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import {
  collectHerdrLeafPanes, pickHerdrSpaceColor,
  type HerdrCreateSpaceRequest, type HerdrCreateWorktreeRequest, type HerdrCreateWorktreeResult,
  type HerdrDirectoryResponse, type HerdrFileContentResponse, type HerdrFileEntry,
  type HerdrGitChange, type HerdrGitChangeStatus, type HerdrGitDiffResponse, type HerdrGitStatusResponse,
  type HerdrPaneNode, type HerdrProjectContextResponse, type HerdrProjectSkillInfo, type HerdrRawFileResponse,
  type HerdrRevealResponse, type HerdrSpace, type HerdrTab, type HerdrUpdateSpaceRequest, type HerdrWorkspaceSnapshot,
} from "../../shared/herdr-workspace-types.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { discoverHerdrEndpoint, ensureHerdrDaemon, type HerdrEndpoint } from "./herdr-daemon.ts";

interface RawDocNode {
  id?: string; type?: string; size?: { weight?: number; px?: number };
  content?: { terminal?: string; mod?: string; props?: unknown }; children?: RawDocNode[];
  [key: string]: unknown;
}
interface RawDocTab { id?: string; name?: string; root?: RawDocNode; [key: string]: unknown }
interface RawDocSpace { id?: string; name?: string; folder?: string; color?: string; tabs?: RawDocTab[]; [key: string]: unknown }
interface RawHerdrDocument { spaces?: RawDocSpace[] }
interface ExecResultWire { code?: number | null; stdout?: string; stderr?: string; timed_out?: boolean }
interface GitPlaceCacheEntry {
  at: number; branch?: string; detached?: boolean; linkedWorktree?: boolean; ahead?: number; behind?: number; repoName?: string;
}

export interface HerdrWorkspaceHostDeps {
  herdrClient: Pick<HerdrClient, "listAgents" | "listMachines" | "spawn" | "closeAgent" | "endpoint">;
  rpcCall?: <T = unknown>(method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
  gitCacheTtlMs?: number;
  now?: () => number;
}

export interface HerdrWorkspaceHost {
  listSpaces(): Promise<HerdrWorkspaceSnapshot>;
  createSpace(request: HerdrCreateSpaceRequest): Promise<HerdrSpace>;
  updateSpace(spaceId: string, patch: HerdrUpdateSpaceRequest): Promise<HerdrSpace>;
  deleteSpace(spaceId: string, options?: { closeTerminals?: boolean }): Promise<{ ok: boolean; removed: string }>;
  createWorktreeSpace(request: HerdrCreateWorktreeRequest): Promise<HerdrCreateWorktreeResult>;
  listDirectory(options: { machine?: string; cwd: string; path?: string; includeHidden?: boolean }): Promise<HerdrDirectoryResponse>;
  readFileContent(options: { machine?: string; cwd?: string; path: string; maxBytes?: number }): Promise<HerdrFileContentResponse>;
  readRawFile(options: { machine?: string; cwd?: string; path: string; maxBytes?: number }): Promise<HerdrRawFileResponse>;
  revealInExplorer(options: { machine?: string; cwd: string; path?: string }): Promise<HerdrRevealResponse>;
  inspectProjectContext(options: { machine?: string; cwd: string }): Promise<HerdrProjectContextResponse>;
  getGitChanges(options: { machine?: string; cwd: string }): Promise<HerdrGitStatusResponse>;
  getGitDiff(options: { machine?: string; cwd: string; path: string }): Promise<HerdrGitDiffResponse>;
}

const GIT_READ_FLAGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const MAX_PREVIEW_BYTES = 262_144;
const randomHexId = (prefix: string) => `${prefix}${randomBytes(16).toString("hex")}`;
const qualifyId = (id: string, m: string) => (!id || m === "win32" || id.startsWith(`${m}/`) ? id : `${m}/${id}`);
const localId = (id: string, m: string) => (!id || m === "win32" ? id : (id.startsWith(`${m}/`) ? id.slice(m.length + 1) : id));
const agentIdForTerminal = (m: string, localTerm: string) =>
  m === "win32" ? `herdr:win32:${localTerm}` : m === "wsl" ? `herdr:wsl:${localTerm}` : `herdr:win32:${m}/${localTerm}`;

function createOneShotRpcCaller(resolveEndpoint: () => HerdrEndpoint | null) {
  return async function rpcCall<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 12_000): Promise<T> {
    let endpoint = resolveEndpoint();
    if (!endpoint) { await ensureHerdrDaemon(); endpoint = discoverHerdrEndpoint(); }
    if (!endpoint) throw new Error("herdr-core endpoint is unavailable");
    return new Promise<T>((resolveCall, rejectCall) => {
      let settled = false, buf = "", dispose = () => {};
      const finish = (err?: Error, val?: T) => { if (!settled) { settled = true; clearTimeout(timer); dispose(); if (err) rejectCall(err); else resolveCall(val as T); } };
      const timer = setTimeout(() => finish(new Error(`herdr RPC ${method} timed out`)), timeoutMs);
      timer.unref?.();
      const handleData = (chunk: Buffer, writeLine: (s: string) => void) => {
        buf += chunk.toString("utf8");
        for (let nl = buf.indexOf("\n"); nl !== -1; nl = buf.indexOf("\n")) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string; data?: { kind?: string } } };
          if (msg.id === 1) writeLine(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })}\n`);
          else if (msg.id === 2) finish(msg.error ? Object.assign(new Error(msg.error.message || `${method} failed`), { kind: msg.error.data?.kind }) : undefined, msg.result as T);
        }
      };
      if (endpoint.kind === "socket") {
        const sock = createConnection(endpoint.path); dispose = () => sock.destroy();
        sock.once("error", (e) => finish(e)); sock.on("data", (c: Buffer) => handleData(c, (s) => sock.write(s)));
        sock.once("connect", () => sock.write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{"generation":1}}\n'));
      } else {
        const child = spawn(endpoint.command, endpoint.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        dispose = () => { try { child.stdin.end(); child.kill(); } catch {} };
        child.once("error", (e) => finish(e)); child.stdout.on("data", (c: Buffer) => handleData(c, (s) => { if (!child.stdin.destroyed) child.stdin.write(s); }));
        child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{"generation":1}}\n');
      }
    });
  };
}

function parsePaneTree(raw: RawDocNode | undefined, machine: string, fallbackId: string): HerdrPaneNode {
  if (!raw) return { kind: "leaf", id: qualifyId(fallbackId, machine), viewMode: "terminal" };
  if (raw.type === "block" || raw.content?.terminal) {
    const localTerm = raw.content?.terminal ? localId(raw.content.terminal, machine) : undefined;
    return {
      kind: "leaf", id: qualifyId(raw.id || fallbackId, machine),
      ...(localTerm ? { terminalId: qualifyId(localTerm, machine), agentId: agentIdForTerminal(machine, localTerm) } : {}),
      viewMode: "terminal",
    };
  }
  const children = Array.isArray(raw.children) ? raw.children : [];
  if (children.length === 0) return { kind: "leaf", id: qualifyId(raw.id || fallbackId, machine), viewMode: "terminal" };
  if (children.length === 1) return parsePaneTree(children[0], machine, raw.id || fallbackId);

  const direction: "row" | "col" = raw.type === "column" || raw.type === "col" ? "col" : "row";
  const weights = children.map((c) => (typeof c.size?.weight === "number" && c.size.weight > 0 ? c.size.weight : 1));
  const buildFolded = (idx: number): HerdrPaneNode => {
    const firstNode = parsePaneTree(children[idx], machine, `${fallbackId}-${idx}`);
    const splitNodeId = idx === 0 ? qualifyId(raw.id || fallbackId, machine) : qualifyId(`${raw.id || fallbackId}-s${idx}`, machine);
    if (idx === children.length - 2) {
      const w1 = weights[idx]!, w2 = weights[idx + 1]!;
      return { kind: "split", id: splitNodeId, direction, ratio: w1 / (w1 + w2), first: firstNode, second: parsePaneTree(children[idx + 1], machine, `${fallbackId}-${idx + 1}`) };
    }
    const restWeight = weights.slice(idx + 1).reduce((a, b) => a + b, 0);
    return { kind: "split", id: splitNodeId, direction, ratio: weights[idx]! / (weights[idx]! + restWeight), first: firstNode, second: buildFolded(idx + 1) };
  };
  return buildFolded(0);
}

function serializePaneTree(node: HerdrPaneNode, machine: string, tabLocalId: string): RawDocNode {
  const serializeInner = (cur: HerdrPaneNode, weight?: number): RawDocNode => {
    const sizeField = weight !== undefined ? { size: { weight } } : {};
    if (cur.kind === "leaf") {
      let term = cur.terminalId ? localId(cur.terminalId, machine) : undefined;
      if (!term && cur.agentId?.startsWith("herdr:")) term = localId(cur.agentId.split(":").slice(2).join(":"), machine);
      return { id: localId(cur.id, machine) || randomHexId("p"), type: "block", ...sizeField, content: term ? { terminal: term } : {} };
    }
    return {
      id: localId(cur.id, machine) || tabLocalId, type: cur.direction === "col" ? "column" : "row", ...sizeField,
      children: [serializeInner(cur.first, cur.ratio), serializeInner(cur.second, 1 - cur.ratio)],
    };
  };
  if (node.kind === "leaf") return { id: tabLocalId, type: "row", children: [serializeInner(node)] };
  const built = serializeInner(node);
  built.id = tabLocalId;
  return built;
}

function deriveSpaceDisplayName(rawName: string, cwd: string): string {
  const trimmed = rawName.trim();
  if (trimmed) return trimmed;
  const cleanCwd = cwd.trim().replace(/[\\/]+$/, "");
  if (!cleanCwd || cleanCwd === "~") return "~";
  if (/^[A-Za-z]:\\Users\\[^\\]+$/i.test(cleanCwd) || /^\/home\/[^/]+$/.test(cleanCwd) || cleanCwd === "/root") return "~";
  return cleanCwd.split(/[\\/]+/).filter(Boolean).pop() || "~";
}

function repoLeafFromCommonDir(commonDir: string): string {
  const clean = commonDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (clean.endsWith("/.git")) return clean.slice(0, -5).split("/").pop() || "";
  const own = clean.split("/").pop() || "";
  return own === ".bare" ? clean.slice(0, -6).split("/").pop() || "" : own.replace(/\.git$/, "");
}

function slugifyBranch(branch: string): string {
  return branch.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || `branch-${randomBytes(4).toString("hex")}`;
}


const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  ipynb: "application/x-ipynb+json; charset=utf-8",
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  mdx: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

export function mimeTypeForPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.trim().toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

let cachedWslDistroUnc: string | null = null;
function detectWslDistroUncRoot(): string | null {
  if (process.platform !== "win32") return null;
  if (cachedWslDistroUnc) return cachedWslDistroUnc;
  const preferred = "\\\\wsl.localhost\\Ubuntu-24.04";
  if (existsSync(preferred)) {
    cachedWslDistroUnc = preferred;
    return preferred;
  }
  try {
    const entries = readdirSync("\\\\wsl.localhost");
    const match = entries.find((d) => !d.toLowerCase().startsWith("docker-desktop"));
    if (match) {
      cachedWslDistroUnc = `\\\\wsl.localhost\\${match}`;
      return cachedWslDistroUnc;
    }
  } catch {
    // ignore
  }
  return preferred;
}

export function mapWorkspacePathToHostFs(machine: string, targetPath: string): string | null {
  const m = machine.trim().toLowerCase();
  if (process.platform === "win32") {
    if (!m || m === "win32" || m === "local") return targetPath.replace(/\//g, "\\");
    if (m === "wsl") {
      const mntMatch = /^\/mnt\/([a-zA-Z])(\/.*)?$/.exec(targetPath);
      if (mntMatch) {
        const drive = mntMatch[1]!.toUpperCase();
        const rest = (mntMatch[2] || "\\").replace(/\//g, "\\");
        return `${drive}:${rest}`;
      }
      if (targetPath.startsWith("/")) {
        const uncRoot = detectWslDistroUncRoot();
        return uncRoot ? `${uncRoot}${targetPath.replace(/\//g, "\\")}` : null;
      }
    }
    return null;
  }
  // Running inside Linux/WSL directly
  if (m === "wsl" || m === "local" || !m) {
    if (targetPath.startsWith("/")) return targetPath;
  }
  if (m === "win32") {
    const winDrive = /^([a-zA-Z]):[\\/](.*)$/.exec(targetPath);
    if (winDrive) {
      return `/mnt/${winDrive[1]!.toLowerCase()}/${winDrive[2]!.replace(/\\/g, "/")}`;
    }
  }
  return null;
}

function parseSkillFrontmatter(raw: string, fallbackName: string): HerdrProjectSkillInfo {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  let name = fallbackName;
  let description = "";
  if (fm) {
    const nameMatch = /^name:\s*["']?([^"'\r\n]+)["']?/m.exec(fm[1]!);
    const descMatch = /^description:\s*["']?([^"'\r\n]+)["']?/m.exec(fm[1]!);
    if (nameMatch?.[1]?.trim()) name = nameMatch[1].trim();
    if (descMatch?.[1]?.trim()) description = descMatch[1].trim();
  }
  return { name, description: description || `Project skill ${name}`, text: raw.slice(0, 16_000) };
}

export function createHerdrWorkspaceHost(deps: HerdrWorkspaceHostDeps): HerdrWorkspaceHost {
  const rpcCall = deps.rpcCall ?? createOneShotRpcCaller(() => deps.herdrClient.endpoint() ?? discoverHerdrEndpoint());
  const gitCacheTtlMs = deps.gitCacheTtlMs ?? 5_000;
  const now = deps.now ?? (() => Date.now());
  const gitCache = new Map<string, GitPlaceCacheEntry>();
  const homeCache = new Map<string, string>();

  const hostKind = () => (deps.herdrClient.endpoint() ?? discoverHerdrEndpoint())?.hostKind ?? "win32-bridge";
  const machineToOn = (machine: string | undefined): string | null => {
    const m = (machine || "wsl").trim();
    return hostKind() === "win32-bridge" ? (m === "win32" || m === "local" ? null : m) : (m === "wsl" || m === "local" ? null : m);
  };

  async function execCmd(machine: string | undefined, prog: string, args: string[], cwd?: string, timeoutSec = 20) {
    const on = machineToOn(machine);
    const res = await rpcCall<ExecResultWire>("machine.exec", { argv: [prog, ...args], ...(cwd ? { cwd } : {}), ...(on ? { on } : {}), timeout: timeoutSec }, (timeoutSec + 5) * 1000);
    return {
      code: typeof res.code === "number" ? res.code : 1,
      stdout: res.stdout ? Buffer.from(res.stdout, "base64").toString("utf8") : "",
      stderr: res.stderr ? Buffer.from(res.stderr, "base64").toString("utf8") : "",
    };
  }

  async function resolveMachineCwd(machine: string, rawCwd: string | undefined): Promise<string> {
    const trimmed = (rawCwd ?? "").trim();
    if (!trimmed || (trimmed !== "~" && !trimmed.startsWith("~/") && !trimmed.startsWith("~\\"))) return trimmed;
    const sub = trimmed.slice(1).replace(/^[\\/]+/, "");
    if (machine === "win32") {
      const base = process.platform === "win32" ? homedir() : (process.env.USERPROFILE || "C:\\Users\\admin");
      return sub ? win32.join(base, sub) : base;
    }
    let remoteHome = homeCache.get(machine);
    if (!remoteHome) {
      const res = await execCmd(machine, "sh", ["-c", 'printf %s "$HOME"'], undefined, 6).catch(() => ({ code: 1, stdout: "", stderr: "" }));
      remoteHome = res.code === 0 && res.stdout.trim() ? res.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "") : (process.platform !== "win32" ? homedir() : "");
      if (remoteHome) homeCache.set(machine, remoteHome);
    }
    if (!remoteHome) return trimmed;
    return sub ? posix.join(remoteHome, sub.replace(/\\/g, "/")) : remoteHome;
  }

  function stripCwdPrefix(rawPath: string | undefined, rawCwd: string | undefined, expandedCwd: string, isWin: boolean): string {
    let clean = (rawPath ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
    for (const candidate of [rawCwd, expandedCwd]) {
      const base = (candidate ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
      if (!base) continue;
      const eq = isWin ? clean.toLowerCase() === base.toLowerCase() : clean === base;
      if (eq) { clean = ""; break; }
      const pfx = `${base}/`;
      if (isWin ? clean.toLowerCase().startsWith(pfx.toLowerCase()) : clean.startsWith(pfx)) { clean = clean.slice(pfx.length); break; }
    }
    clean = clean.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
    if (clean.split("/").some((seg) => seg === "..")) throw new Error("Path traversal outside workspace folder is not allowed.");
    return clean;
  }

  async function readMachineDoc(machine: string): Promise<{ doc: RawHerdrDocument; version: number }> {
    const on = machineToOn(machine);
    const res = await rpcCall<{ value: RawHerdrDocument | null; version: number }>("doc.get", { name: "herdr-app", ...(on ? { on } : {}) }, 8_000);
    const doc = res.value && typeof res.value === "object" && !Array.isArray(res.value) ? res.value : { spaces: [] };
    return { doc: { spaces: Array.isArray(doc.spaces) ? doc.spaces : [] }, version: typeof res.version === "number" ? res.version : 0 };
  }

  async function mutateMachineDoc(machine: string, mutator: (doc: RawHerdrDocument) => RawHerdrDocument): Promise<{ doc: RawHerdrDocument; version: number }> {
    const on = machineToOn(machine);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await readMachineDoc(machine);
      const next = mutator(structuredClone(current.doc));
      try {
        const written = await rpcCall<{ version: number }>("doc.set", { name: "herdr-app", ...(on ? { on } : {}), version: current.version, value: next }, 8_000);
        return { doc: next, version: written.version };
      } catch (err) {
        if ((err as { kind?: string }).kind === "conflict" && attempt < 2) continue;
        throw err;
      }
    }
    return readMachineDoc(machine);
  }

  async function probeGitPlace(machine: string, cwd: string): Promise<GitPlaceCacheEntry> {
    if (!cwd || cwd === "~") return { at: now() };
    const cacheKey = `${machine}:${cwd}`;
    const cached = gitCache.get(cacheKey);
    if (cached && now() - cached.at < gitCacheTtlMs) return cached;
    try {
      const [topRes, commonRes] = await Promise.all([
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--path-format=absolute", "--show-toplevel"], cwd, 6),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd, 6),
      ]);
      if (topRes.code !== 0 || commonRes.code !== 0) { const miss = { at: now() }; gitCache.set(cacheKey, miss); return miss; }
      const top = topRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      const common = commonRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      const [symRes, countsRes] = await Promise.all([
        execCmd(machine, "git", [...GIT_READ_FLAGS, "symbolic-ref", "-q", "HEAD"], cwd, 6),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], cwd, 6),
      ]);
      const detached = symRes.code !== 0;
      const branch = detached ? "detached" : symRes.stdout.trim().replace(/^refs\/heads\//, "");
      const [ahead, behind] = countsRes.code === 0 ? countsRes.stdout.trim().split(/\s+/).map((n) => Number(n) || 0) : [0, 0];
      const entry: GitPlaceCacheEntry = { at: now(), branch, detached, linkedWorktree: common !== `${top}/.git`, ahead: ahead ?? 0, behind: behind ?? 0, repoName: repoLeafFromCommonDir(common) };
      gitCache.set(cacheKey, entry);
      return entry;
    } catch { return { at: now() }; }
  }

  async function hydrateSpace(rawSpace: RawDocSpace, machine: string, byTerminal: ReadonlyMap<string, ExternalAgentRecord>): Promise<HerdrSpace> {
    const rawId = rawSpace.id || randomHexId("sp");
    const spaceId = qualifyId(rawId, machine);
    const tabs: HerdrTab[] = (Array.isArray(rawSpace.tabs) ? rawSpace.tabs : []).map((rawTab, idx) => {
      const tabId = qualifyId(rawTab.id || `${rawId}-tb${idx}`, machine);
      const root = parsePaneTree(rawTab.root, machine, rawTab.id || `${rawId}-p${idx}`);
      const leadAgent = collectHerdrLeafPanes(root).map((l) => (l.terminalId ? byTerminal.get(l.terminalId) : undefined)).find(Boolean);
      const rawTabName = (rawTab.name ?? "").trim();
      return { id: tabId, title: rawTabName || leadAgent?.title || "Terminal", named: Boolean(rawTabName), root };
    });

    const firstLiveCwd = tabs.flatMap((t) => collectHerdrLeafPanes(t.root)).map((l) => (l.terminalId ? byTerminal.get(l.terminalId)?.cwd : undefined)).find(Boolean);
    const cwd = firstLiveCwd || (rawSpace.folder ?? "").trim();
    const rawName = (rawSpace.name ?? "").trim();
    const gitInfo = await probeGitPlace(machine, cwd);

    return {
      id: spaceId, machine, name: deriveSpaceDisplayName(rawName, cwd), ...(rawName ? { rawName } : {}), cwd,
      color: pickHerdrSpaceColor(spaceId, typeof rawSpace.color === "string" ? rawSpace.color : undefined),
      ...(gitInfo.detached ? { detached: true } : {}), ...(gitInfo.linkedWorktree ? { linkedWorktree: true } : {}),
      ...(gitInfo.branch ? { branch: gitInfo.branch } : {}), ...(gitInfo.ahead ? { ahead: gitInfo.ahead } : {}),
      ...(gitInfo.behind ? { behind: gitInfo.behind } : {}), ...(gitInfo.repoName ? { repoName: gitInfo.repoName } : {}),
      tabs, activeTabId: tabs[0]?.id,
    };
  }

  const parseSpaceMachine = (spaceId: string) => {
    const slash = spaceId.indexOf("/");
    return slash > 0 ? spaceId.slice(0, slash) : (hostKind() === "win32-bridge" ? "win32" : "wsl");
  };

  return {
    async listSpaces(): Promise<HerdrWorkspaceSnapshot> {
      const [agents, remoteMachines] = await Promise.all([deps.herdrClient.listAgents({ includeShells: true }), deps.herdrClient.listMachines().catch(() => [])]);
      const byTerminal = new Map<string, ExternalAgentRecord>();
      for (const a of agents) {
        if (!a.terminalId) continue;
        byTerminal.set(a.terminalId, a);
        if (!a.terminalId.includes("/") && a.machine === "wsl") byTerminal.set(`wsl/${a.terminalId}`, a);
      }
      const primary = hostKind() === "win32-bridge" ? "win32" : "wsl";
      const machineNames = [primary, ...remoteMachines.filter((m) => m.state === "connected" && !m.temporary).map((m) => m.name)];
      const versions: Record<string, number> = {}, allSpaces: HerdrSpace[] = [];

      await Promise.all(machineNames.map(async (machine) => {
        try {
          const { doc, version } = await readMachineDoc(machine);
          versions[machine] = version;
          const knownSpaceIds = new Set<string>();
          const hydrated = await Promise.all((doc.spaces ?? []).map(async (s) => { const sp = await hydrateSpace(s, machine, byTerminal); knownSpaceIds.add(sp.id); return sp; }));
          for (const agent of agents) {
            if (agent.source !== "herdr" || !agent.space || !agent.terminalId) continue;
            const agentMachine = agent.terminalId.includes("/") ? agent.terminalId.split("/")[0]! : "win32";
            if (agentMachine !== machine) continue;
            const qualifiedSpace = qualifyId(localId(agent.space, machine), machine);
            if (knownSpaceIds.has(qualifiedSpace)) continue;
            knownSpaceIds.add(qualifiedSpace);
            const tabLocal = localId(agent.tab || `${qualifiedSpace}-tb0`, machine);
            hydrated.push(await hydrateSpace({ id: localId(qualifiedSpace, machine), name: "", folder: agent.cwd ?? "", tabs: [{ id: tabLocal, name: agent.title, root: { id: randomHexId("p"), type: "block", content: { terminal: localId(agent.terminalId, machine) } } }] }, machine, byTerminal));
          }
          allSpaces.push(...hydrated);
        } catch { /* unreachable machine */ }
      }));

      const orderMap = new Map(machineNames.map((m, idx) => [m, idx]));
      allSpaces.sort((a, b) => (orderMap.get(a.machine) ?? 99) - (orderMap.get(b.machine) ?? 99));
      return { spaces: allSpaces, versions };
    },

    async createSpace(request: HerdrCreateSpaceRequest): Promise<HerdrSpace> {
      const machine = (request.machine || "wsl").trim();
      const requestedCwdRaw = request.cwd?.trim() || "";
      const isHomeSpace = !requestedCwdRaw || requestedCwdRaw === "~";
      const resolvedCwd = await resolveMachineCwd(machine, requestedCwdRaw || "~");
      const rawSpaceId = randomHexId("sp"), rawTabId = randomHexId("tb"), rawPaneId = randomHexId("p");
      const explicitName = request.name?.trim() || (isHomeSpace ? "~" : "");
      const spawnRes = await deps.herdrClient.spawn({
        source: "herdr", machine: machine === "win32" ? "win32" : "wsl", ...(machine !== "win32" && machine !== "wsl" ? { on: machine } : {}),
        program: request.program || "shell", ...(request.task ? { task: request.task } : {}), ...(resolvedCwd ? { cwd: resolvedCwd } : {}),
        ...(explicitName && explicitName !== "~" ? { name: explicitName } : {}), space: rawSpaceId, tab: rawTabId,
      });
      const localTerm = localId(spawnRes.terminalId || "", machine);
      const newRawSpace: RawDocSpace = {
        id: rawSpaceId, name: explicitName, folder: isHomeSpace ? "~" : (resolvedCwd || spawnRes.agent?.cwd || ""), ...(request.color ? { color: request.color } : {}),
        tabs: [{ id: rawTabId, name: "", root: { id: rawTabId, type: "row", children: [{ id: rawPaneId, type: "block", content: localTerm ? { terminal: localTerm } : {} }] } }],
      };
      await mutateMachineDoc(machine, (doc) => ({ spaces: [...(doc.spaces ?? []), newRawSpace] }));
      const byTerm = new Map<string, ExternalAgentRecord>();
      if (spawnRes.agent?.terminalId) byTerm.set(spawnRes.agent.terminalId, spawnRes.agent);
      return hydrateSpace(newRawSpace, machine, byTerm);
    },
    async updateSpace(spaceId: string, patch: HerdrUpdateSpaceRequest): Promise<HerdrSpace> {
      const machine = parseSpaceMachine(spaceId), targetLocalId = localId(spaceId, machine);
      let updatedRaw: RawDocSpace | undefined;
      await mutateMachineDoc(machine, (doc) => {
        const spaces = [...(doc.spaces ?? [])], idx = spaces.findIndex((s) => s.id === targetLocalId);
        const existing: RawDocSpace = idx >= 0 ? spaces[idx]! : { id: targetLocalId, name: "", folder: "", tabs: [] };
        const nextTabs = patch.tabs
          ? patch.tabs.map((tab) => {
              const tLocal = localId(tab.id, machine) || randomHexId("tb");
              return { ...(existing.tabs ?? []).find((old) => old.id === tLocal), id: tLocal, name: tab.named === false ? "" : tab.title, root: serializePaneTree(tab.root, machine, tLocal) };
            })
          : existing.tabs;
        updatedRaw = { ...existing, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}), ...(patch.cwd !== undefined ? { folder: patch.cwd.trim() } : {}), ...(patch.color !== undefined ? { color: patch.color } : {}), tabs: nextTabs };
        if (idx >= 0) spaces[idx] = updatedRaw; else spaces.push(updatedRaw);
        return { spaces };
      });
      const agents = await deps.herdrClient.listAgents({ includeShells: true });
      const hydrated = await hydrateSpace(updatedRaw!, machine, new Map(agents.filter((a) => a.terminalId).map((a) => [a.terminalId!, a])));
      if (patch.activeTabId) hydrated.activeTabId = patch.activeTabId;
      return hydrated;
    },
    async deleteSpace(spaceId: string, options?: { closeTerminals?: boolean }): Promise<{ ok: boolean; removed: string }> {
      const machine = parseSpaceMachine(spaceId), targetLocalId = localId(spaceId, machine);
      let removedRaw: RawDocSpace | undefined;
      await mutateMachineDoc(machine, (doc) => ({ spaces: (doc.spaces ?? []).filter((s) => { if (s.id === targetLocalId) { removedRaw = s; return false; } return true; }) }));
      if (options?.closeTerminals !== false) {
        const terms = new Set<string>();
        if (removedRaw) {
          for (const tab of removedRaw.tabs ?? []) for (const leaf of collectHerdrLeafPanes(parsePaneTree(tab.root, machine, tab.id || "tb"))) if (leaf.terminalId) terms.add(leaf.terminalId);
        }
        const allAgents = await deps.herdrClient.listAgents({ includeShells: true }).catch(() => []);
        for (const a of allAgents) {
          if (a.source === "herdr" && a.terminalId && (a.space === targetLocalId || a.space === spaceId)) {
            terms.add(a.terminalId);
          }
        }
        if (terms.size > 0) {
          await Promise.allSettled([...terms].map((t) => deps.herdrClient.closeAgent(t)));
        }
      }
      return { ok: true, removed: spaceId };
    },
    async createWorktreeSpace(request: HerdrCreateWorktreeRequest): Promise<HerdrCreateWorktreeResult> {
      const machine = (request.machine || "wsl").trim(), branch = request.branch.trim();
      if (!branch) throw new Error("Branch name is required for git worktree creation.");
      const resolvedCwd = await resolveMachineCwd(machine, request.cwd);
      const [topRes, commonRes] = await Promise.all([
        execCmd(machine, "git", ["rev-parse", "--show-toplevel"], resolvedCwd, 10),
        execCmd(machine, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], resolvedCwd, 10),
      ]);
      if (topRes.code !== 0 || commonRes.code !== 0) throw new Error(topRes.stderr.trim() || "Target folder is not a git repository.");
      const repoTop = topRes.stdout.trim(), commonDir = commonRes.stdout.trim().replace(/\\/g, "/");
      const mainRepo = commonDir.endsWith("/.git") ? commonDir.slice(0, -5) : commonDir;
      const repoName = repoLeafFromCommonDir(commonDir) || "repo";

      let homeRes = await execCmd(machine, "sh", ["-c", 'printf %s "$HOME"'], undefined, 6).catch(() => ({ code: 1, stdout: "", stderr: "" }));
      if (homeRes.code !== 0 || !homeRes.stdout.trim()) homeRes = await execCmd(machine, "powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], undefined, 6);
      const remoteHome = homeRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      if (!remoteHome) throw new Error("Could not resolve home directory on target machine.");

      const worktreePath = `${remoteHome}/.herdr/worktrees/${repoName}/${slugifyBranch(branch)}`;
      const refCheck = await execCmd(machine, "git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], mainRepo, 8);
      const addArgs = refCheck.code === 0 ? ["worktree", "add", worktreePath, branch] : ["worktree", "add", "-b", branch, worktreePath, "HEAD"];
      const addRes = await execCmd(machine, "git", addArgs, repoTop, 120);
      if (addRes.code !== 0) throw new Error((addRes.stderr || addRes.stdout).trim() || "git worktree add failed.");

      const space = await this.createSpace({ machine, cwd: worktreePath, name: request.name ?? "", program: request.program, task: request.task });
      return { ok: true, worktreePath, branch, space };
    },

    async listDirectory(options): Promise<HerdrDirectoryResponse> {
      const machine = (options.machine || "wsl").trim(), includeHidden = Boolean(options.includeHidden), isWinTarget = machine === "win32";
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const rel = stripCwdPrefix(options.path, options.cwd, resolvedCwd, isWinTarget);
      const targetDir = rel ? (isWinTarget ? win32.join(resolvedCwd, rel) : posix.join(resolvedCwd, rel)) : resolvedCwd;

      let rawEntries: Array<{ name: string; isDir: boolean; size?: number }> = [];
      if (isWinTarget) {
        const escaped = targetDir.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&");
        const ps = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-ChildItem -LiteralPath '${escaped}' -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; isDir=[bool]$_.PSIsContainer; size=if($_.PSIsContainer){0}else{[int64]$_.Length} } }) | ConvertTo-Json -Compress`;
        const res = await execCmd(machine, "powershell.exe", ["-NoProfile", "-Command", ps], undefined, 15);
        if (res.code !== 0) throw new Error(res.stderr.trim() || "Cannot list directory.");
        const parsed = JSON.parse(res.stdout.trim() || "[]") as unknown;
        rawEntries = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean) as typeof rawEntries;
      } else {
        const sh = 'case "$1" in "~") d="$HOME";; "~/"*) d="$HOME/${1#~/}";; *) d="$1";; esac; n=0; for p in "$d"/* "$d"/.[!.]* "$d"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then printf "d\\0000\\000%s\\000" "$name"; else sz=$(wc -c < "$p" 2>/dev/null || echo 0); printf "f\\000%s\\000%s\\000" "$sz" "$name"; fi; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$d"';
        const res = await execCmd(machine, "sh", ["-c", sh, "files", targetDir], undefined, 15);
        if (res.code !== 0) throw new Error(res.stderr.trim() || "Cannot list directory.");
        const parts = res.stdout.split("\0");
        for (let i = 0; i + 2 < parts.length; i += 3) {
          rawEntries.push({ isDir: parts[i] === "d", size: parts[i] === "d" ? undefined : Number(parts[i + 1]?.trim()) || 0, name: parts[i + 2]! });
        }
      }

      const gitMarks = new Map<string, HerdrGitChangeStatus>();
      const topRes = await execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 5).catch(() => null);
      if (topRes?.code === 0) {
        const repoRoot = topRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
        const stRes = await execCmd(machine, "git", [...GIT_READ_FLAGS, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], repoRoot, 8).catch(() => null);
        if (stRes?.code === 0) {
          for (const rec of stRes.stdout.split("\0").filter(Boolean)) {
            const xy = rec.slice(0, 2);
            gitMarks.set(`${repoRoot}/${rec.slice(3)}`, xy === "??" ? "?" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M");
          }
        }
      }

      const normBase = resolvedCwd.replace(/\\/g, "/").replace(/\/+$/, "");
      const entries: HerdrFileEntry[] = rawEntries.slice(0, 500).filter((e) => includeHidden || !e.name.startsWith("."))
        .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
        .map((e) => {
          const entryRel = rel ? `${rel}/${e.name}` : e.name;
          const gitStatus = gitMarks.get(`${normBase}/${entryRel}`);
          return { name: e.name, path: entryRel, isDir: e.isDir, hidden: e.name.startsWith("."), ...(e.size !== undefined ? { size: e.size } : {}), ...(gitStatus ? { gitStatus } : {}) };
        });
      return { cwd: resolvedCwd, path: rel, entries, ...(rawEntries.length > 500 ? { truncated: true } : {}) };
    },

    async readFileContent(options): Promise<HerdrFileContentResponse> {
      const machine = (options.machine || "wsl").trim(), isWinTarget = machine === "win32" || machine === "local";
      const maxBytes = Math.max(1024, Math.min(MAX_PREVIEW_BYTES, options.maxBytes ?? MAX_PREVIEW_BYTES));
      const resolvedCwd = options.cwd ? await resolveMachineCwd(machine, options.cwd) : undefined;
      const cleanRel = resolvedCwd ? stripCwdPrefix(options.path, options.cwd, resolvedCwd, isWinTarget) : await resolveMachineCwd(machine, options.path);
      const sep = isWinTarget ? "\\" : "/";
      const absolutePath = resolvedCwd ? (cleanRel ? `${resolvedCwd.replace(/[\\/]+$/, "")}${sep}${cleanRel.replace(/\//g, sep)}` : resolvedCwd) : cleanRel;
      const mimeType = mimeTypeForPath(cleanRel || absolutePath);
      const hostFsPath = mapWorkspacePathToHostFs(machine, absolutePath);
      const statSize = async (): Promise<number> => {
        if (hostFsPath) {
          try { return (await stat(hostFsPath)).size; } catch { /* ignore */ }
        }
        return 0;
      };
      const on = machineToOn(machine);
      try {
        const res = await rpcCall<{ text: string; lines: number }>("file.read", { path: cleanRel, ...(resolvedCwd ? { cwd: resolvedCwd } : {}), ...(on ? { on } : {}), limit: 4000 }, 10_000);
        const text = res.text ?? "";
        if (text.includes("\0")) {
          return { path: cleanRel, relativePath: cleanRel, absolutePath, mimeType, content: "", size: await statSize(), binary: true, truncated: false };
        }
        const rawBytes = Buffer.byteLength(text, "utf8"), truncated = rawBytes > maxBytes;
        const content = truncated ? Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8") : text;
        return { path: cleanRel, relativePath: cleanRel, absolutePath, mimeType, content, size: rawBytes, binary: false, truncated };
      } catch (err) {
        if ((err as { kind?: string }).kind === "not_text") {
          return { path: cleanRel, relativePath: cleanRel, absolutePath, mimeType, content: "", size: await statSize(), binary: true, truncated: false };
        }
        throw err;
      }
    },

    async readRawFile(options): Promise<HerdrRawFileResponse> {
      const machine = (options.machine || "wsl").trim(), maxBytes = options.maxBytes ?? 30 * 1024 * 1024;
      const isWinTarget = machine === "win32" || machine === "local";
      const resolvedCwd = options.cwd ? await resolveMachineCwd(machine, options.cwd) : "";
      const cleanRel = resolvedCwd ? stripCwdPrefix(options.path, options.cwd, resolvedCwd, isWinTarget) : await resolveMachineCwd(machine, options.path);
      if (!cleanRel) throw new Error("File path is required.");
      const sep = isWinTarget ? "\\" : "/";
      const absolutePath = resolvedCwd ? `${resolvedCwd.replace(/[\\/]+$/, "")}${sep}${cleanRel.replace(/\//g, sep)}` : cleanRel;
      const fileName = cleanRel.split(/[\\/]/).pop() || "file";
      const mimeType = mimeTypeForPath(fileName);
      const hostFsPath = mapWorkspacePathToHostFs(machine, absolutePath);
      if (hostFsPath) {
        const info = await stat(hostFsPath);
        if (info.isDirectory()) throw new Error("Cannot stream a directory.");
        const buf = await readFile(hostFsPath);
        const slice = buf.byteLength > maxBytes ? buf.subarray(0, maxBytes) : buf;
        return { buffer: slice, mimeType, size: info.size, fileName };
      }
      const b64Res = await execCmd(machine, "sh", ["-c", 'head -c "$2" "$1" | base64', "sh", absolutePath, String(maxBytes)], resolvedCwd || "/", 20);
      if (b64Res.code !== 0) throw new Error(b64Res.stderr.trim() || "Failed to read raw file.");
      const buf = Buffer.from(b64Res.stdout.replace(/\s+/g, ""), "base64");
      return { buffer: buf, mimeType, size: buf.byteLength, fileName };
    },

    async revealInExplorer(options): Promise<HerdrRevealResponse> {
      const machine = (options.machine || "wsl").trim(), isWinTarget = machine === "win32" || machine === "local";
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const cleanRel = options.path?.trim() ? stripCwdPrefix(options.path, options.cwd, resolvedCwd, isWinTarget) : "";
      const sep = isWinTarget ? "\\" : "/";
      const targetFull = cleanRel ? `${resolvedCwd.replace(/[\\/]+$/, "")}${sep}${cleanRel.replace(/\//g, sep)}` : resolvedCwd;
      const winPath = mapWorkspacePathToHostFs(machine, targetFull) ?? targetFull;
      if (process.platform === "win32") {
        const args = cleanRel ? [`/select,${winPath}`] : [winPath];
        const child = spawnChild("explorer.exe", args, { detached: true, stdio: "ignore", windowsHide: false });
        child.unref();
      }
      return { ok: true, revealedPath: winPath };
    },

    async inspectProjectContext(options): Promise<HerdrProjectContextResponse> {
      const machine = (options.machine || "wsl").trim();
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const winPath = mapWorkspacePathToHostFs(machine, resolvedCwd) ?? resolvedCwd;
      const name = resolvedCwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "Project";
      const contextFiles: string[] = [], chunks: string[] = [], skills: HerdrProjectSkillInfo[] = [];
      let hasMcpJson = false;
      const hostDir = mapWorkspacePathToHostFs(machine, resolvedCwd);
      if (hostDir && existsSync(hostDir)) {
        for (const candidate of ["AGENTS.md", "CLAUDE.md", "GEMINI.md"]) {
          const fp = winJoin(hostDir, candidate);
          if (existsSync(fp)) {
            try {
              const txt = (await readFile(fp, "utf8")).trim();
              if (txt) { contextFiles.push(candidate); chunks.push(`# ${candidate}\n${txt.slice(0, 6000)}`); }
            } catch { /* ignore */ }
          }
        }
        hasMcpJson = existsSync(winJoin(hostDir, ".mcp.json"));
        const seenSkills = new Set<string>();
        for (const relRoot of [".agents/skills", ".claude/skills"]) {
          const skillsDir = winJoin(hostDir, ...relRoot.split("/"));
          if (!existsSync(skillsDir)) continue;
          try {
            const entries = await readdir(skillsDir, { withFileTypes: true });
            for (const entry of entries) {
              if (!entry.isDirectory() || seenSkills.has(entry.name) || skills.length >= 24) continue;
              const skillMd = winJoin(skillsDir, entry.name, "SKILL.md");
              if (!existsSync(skillMd)) continue;
              const raw = await readFile(skillMd, "utf8");
              if (raw.trim()) { seenSkills.add(entry.name); skills.push(parseSkillFrontmatter(raw, entry.name)); }
            }
          } catch { /* ignore */ }
        }
      } else {
        for (const candidate of ["AGENTS.md", "CLAUDE.md", "GEMINI.md"]) {
          try {
            const f = await this.readFileContent({ machine, cwd: resolvedCwd, path: candidate, maxBytes: 8_000 });
            if (!f.binary && f.content.trim()) { contextFiles.push(candidate); chunks.push(`# ${candidate}\n${f.content.trim().slice(0, 6000)}`); }
          } catch { /* ignore */ }
        }
      }
      return { cwd: resolvedCwd, winPath, name, contextFiles, instructionText: chunks.join("\n\n").slice(0, 12_000), skills, hasMcpJson };
    },

    async getGitChanges(options): Promise<HerdrGitStatusResponse> {
      const machine = (options.machine || "wsl").trim();
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const topRes = await execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 8);
      if (topRes.code !== 0) return { isRepo: false, changes: [] };
      const root = topRes.stdout.trim();
      const [symRes, commonRes, countsRes, statusRes, headRes] = await Promise.all([
        execCmd(machine, "git", [...GIT_READ_FLAGS, "symbolic-ref", "-q", "HEAD"], root, 8),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--path-format=absolute", "--git-common-dir"], root, 8),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], root, 8),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], root, 15),
        execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--verify", "HEAD"], root, 6),
      ]);
      const detached = symRes.code !== 0, branch = detached ? "detached" : symRes.stdout.trim().replace(/^refs\/heads\//, "");
      const normTop = root.replace(/\\/g, "/").replace(/\/+$/, ""), normCommon = commonRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      const [ahead, behind] = countsRes.code === 0 ? countsRes.stdout.trim().split(/\s+/).map((n) => Number(n) || 0) : [0, 0];
      const rawRecords = statusRes.code === 0 ? statusRes.stdout.split("\0").filter(Boolean) : [], shown = rawRecords.slice(0, 1000);
      const stats = new Map<string, { additions: number; deletions: number; binary: boolean }>();
      if (shown.some((r) => !r.startsWith("??"))) {
        const diffRuns = headRes.code === 0
          ? [await execCmd(machine, "git", [...GIT_READ_FLAGS, "diff", "HEAD", "--numstat", "-z", "--no-renames"], root, 12)]
          : [await execCmd(machine, "git", [...GIT_READ_FLAGS, "diff", "--cached", "--numstat", "-z", "--no-renames"], root, 12), await execCmd(machine, "git", [...GIT_READ_FLAGS, "diff", "--numstat", "-z", "--no-renames"], root, 12)];
        for (const run of diffRuns) {
          if (run.code !== 0) continue;
          for (const rec of run.stdout.split("\0").filter(Boolean)) {
            const [a, d, ...rest] = rec.split("\t");
            if (!rest.length) continue;
            const file = rest.join("\t"), prev = stats.get(file) ?? { additions: 0, deletions: 0, binary: false };
            stats.set(file, { additions: prev.additions + (Number(a) || 0), deletions: prev.deletions + (Number(d) || 0), binary: prev.binary || a === "-" });
          }
        }
      }
      const changes: HerdrGitChange[] = shown.map((rec) => {
        const xy = rec.slice(0, 2), filePath = rec.slice(3), untracked = xy === "??";
        const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
        const status: HerdrGitChangeStatus = untracked ? "?" : conflict ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M";
        const st = stats.get(filePath) ?? { additions: 0, deletions: 0, binary: false };
        return { path: filePath, status, staged: xy[0] !== " " && xy[0] !== "?", untracked, additions: st.additions, deletions: st.deletions, ...(st.binary ? { binary: true } : {}) };
      });
      return {
        isRepo: true, root, branch, detached, linkedWorktree: Boolean(normCommon && normCommon !== `${normTop}/.git`),
        ahead: ahead ?? 0, behind: behind ?? 0, changes, ...(rawRecords.length > 1000 ? { truncated: true } : {}),
      };
    },

    async getGitDiff(options): Promise<HerdrGitDiffResponse> {
      const machine = (options.machine || "wsl").trim(), isWinTarget = machine === "win32";
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const topRes = await execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 8);
      if (topRes.code !== 0) throw new Error("Not a git repository.");
      const root = topRes.stdout.trim(), filePath = stripCwdPrefix(options.path, resolvedCwd, root, isWinTarget);
      const trackedRes = await execCmd(machine, "git", [...GIT_READ_FLAGS, "ls-files", "--error-unmatch", "--", filePath], root, 6);
      if (trackedRes.code !== 0) {
        const preview = await this.readFileContent({ machine, cwd: root, path: filePath, maxBytes: MAX_PREVIEW_BYTES });
        if (preview.binary) return { path: filePath, diff: "Binary file · no text diff", additions: 0, deletions: 0, binary: true, truncated: false };
        const lines = preview.content.replace(/\n$/, "").split("\n");
        const additions = preview.content ? lines.length : 0;
        const diff = additions > 0 ? [`--- /dev/null`, `+++ b/${filePath}`, `@@ -0,0 +1,${additions} @@`, ...lines.map((l) => `+${l}`)].join("\n") : "";
        return { path: filePath, diff, additions, deletions: 0, binary: false, truncated: preview.truncated };
      }
      const headCheck = await execCmd(machine, "git", [...GIT_READ_FLAGS, "rev-parse", "--verify", "HEAD"], root, 6);
      const diffArgs = [...GIT_READ_FLAGS, "diff", ...(headCheck.code === 0 ? ["HEAD"] : ["--cached"]), "--no-ext-diff", "--no-textconv", "--no-color", "--", filePath];
      const rawDiff = (await execCmd(machine, "git", diffArgs, root, 15)).stdout;
      if (/^Binary files .* differ$/m.test(rawDiff)) return { path: filePath, diff: "Binary file changed", additions: 0, deletions: 0, binary: true, truncated: false };
      const rawBytes = Buffer.byteLength(rawDiff, "utf8"), truncated = rawBytes > MAX_PREVIEW_BYTES;
      const diff = truncated ? Buffer.from(rawDiff, "utf8").subarray(0, MAX_PREVIEW_BYTES).toString("utf8") : rawDiff;
      let additions = 0, deletions = 0;
      for (const line of diff.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
        else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
      }
      return { path: filePath, diff, additions, deletions, binary: false, truncated };
    },
  };
}
