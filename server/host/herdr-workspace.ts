/**
 * Herdr Workspace host: `doc.get`/`doc.set("herdr-app")` Spaces/Tabs/Splits sync,
 * Git worktree creation, remote/local directory explorer (`Files`), and Git status/diff (`Changes`).
 */
import { randomBytes } from "node:crypto";
import { spawn as spawnChild } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join as winJoin } from "node:path";
import { posix, win32 } from "node:path";

import { COORDINATOR_RULES, externalAgentMachineName, herdrAddressOfAgentId, isCoordinatorDown, spaceCoordinatorState, type ExternalAgentRecord, type TerminalModels } from "../../shared/external-agents.ts";
import {
  collectHerdrLeafPanes, detachHerdrAgentPane, herdrSpaceTerminals, mapHerdrLeaves, pickHerdrSpaceColor,
  type HerdrCreateSpaceRequest, type HerdrCreateWorktreeRequest, type HerdrCreateWorktreeResult,
  type HerdrDirectoryResponse, type HerdrFileContentResponse, type HerdrFileEntry,
  type HerdrGitChangeGroup, type HerdrGitChangeStatus, type HerdrGitDiffResponse, type HerdrGitStatusResponse,
  type HerdrPaneNode, type HerdrProjectContextResponse, type HerdrProjectSkillInfo, type HerdrRawFileResponse,
  type HerdrResolveFileRequest, type HerdrResolveFileResponse,
  type HerdrRevealResponse, type HerdrSpace, type HerdrTab, type HerdrUpdateSpaceRequest, type HerdrWorkspaceSnapshot,
} from "../../shared/herdr-workspace-types.ts";
import type { FlowItem } from "../../shared/coordinator-overview.ts";
import { parseFlowItems } from "./flow-items.ts";
import { parseGitPorcelainZ, treeStatusForChanges } from "./git-porcelain.ts";
import type { HerdrClient } from "./herdr-client.ts";
import type { HerdrCallOptions } from "./herdr-connections.ts";
import { discoverHerdrEndpoint } from "./herdr-daemon.ts";
import {
  mapWorkspacePathToHostFs,
  mimeTypeForPath,
  readDirectHostFileContent,
  resolveNormalizedTarget,
  resolveWorkspaceFileReference,
  revealHostPathInExplorer,
  writeDirectHostFileContent,
} from "./herdr-fs-resolve.ts";
import { createTerminalModels } from "./terminal-models.ts";

export { mapWorkspacePathToHostFs, mimeTypeForPath };

interface RawDocNode {
  id?: string; type?: string; size?: { weight?: number; px?: number };
  content?: { terminal?: string; mod?: string; props?: unknown }; children?: RawDocNode[];
  [key: string]: unknown;
}
interface RawDocTab { id?: string; name?: string; root?: RawDocNode; [key: string]: unknown }
interface RawDocSpace { id?: string; name?: string; folder?: string; color?: string; tabs?: RawDocTab[]; [key: string]: unknown }
interface RawHerdrDocument { spaces?: RawDocSpace[] }
type SavedSpace = RawDocSpace & { id: string; tabs: RawDocTab[] };
interface ExecResultWire { code?: number | null; stdout?: string; stderr?: string; timed_out?: boolean }
interface GitPlaceCacheEntry {
  at: number; branch?: string; detached?: boolean;
}

export interface HerdrWorkspaceHostDeps {
  herdrClient: Pick<HerdrClient, "getAgents" | "listAgents" | "listMachines" | "spawn" | "announceClosing" | "closeAgent" | "labelAgent" | "endpoint" | "wslMachineName"> & Partial<Pick<HerdrClient, "getTerminal">>;
  rpcCall: <T = unknown>(method: string, params: Record<string, unknown>, timeoutMs?: number, options?: HerdrCallOptions) => Promise<T>;
  /** Gives the workers of one coordinator to another. */
  passWorkers?(from: string, to: string): Promise<unknown>;
  spawnExplorerImpl?: typeof spawnChild;
  gitCacheTtlMs?: number;
  now?: () => number;
}

export interface HerdrWorkspaceHost {
  listSpaces(): Promise<HerdrWorkspaceSnapshot>;
  createSpace(request: HerdrCreateSpaceRequest): Promise<HerdrSpace>;
  updateSpace(spaceId: string, patch: HerdrUpdateSpaceRequest): Promise<HerdrSpace>;
  removeTerminal(address: string): Promise<void>;
  /** Shows `to` in the pane `from` has, and nowhere else; falls back to mounting `to` in `spaceId` when `from` is gone. */
  replacePane(from: string, to: string, spaceId?: string): Promise<void>;
  /** Whether the terminal shares a tab with others, on screen or minimized. */
  isInSplit(address: string): Promise<boolean>;
  deleteSpace(spaceId: string, options?: { closeTerminals?: boolean }): Promise<{ ok: boolean; removed: string }>;
  createWorktreeSpace(request: HerdrCreateWorktreeRequest): Promise<HerdrCreateWorktreeResult>;
  listDirectory(options: { machine?: string; cwd: string; path?: string; includeHidden?: boolean; signal?: AbortSignal }): Promise<HerdrDirectoryResponse>;
  resolveFile(request: HerdrResolveFileRequest): Promise<HerdrResolveFileResponse>;
  readFileContent(options: { machine?: string; cwd?: string; path: string; maxBytes?: number; signal?: AbortSignal }): Promise<HerdrFileContentResponse>;
  readRawFile(options: { machine?: string; cwd?: string; path: string }): Promise<HerdrRawFileResponse>;
  writeFileContent(options: { machine?: string; cwd?: string; path: string; content: string; base: string }): Promise<{ ok: true; size: number }>;
  /** Saves the one file coordinators work by, keeping what stood there beside it as `.previous`. */
  listModels(at: { machine?: string; program: string }): Promise<TerminalModels>;
  writeCoordinatorRules(options: { machine: string; content: string; base: string }): Promise<{ ok: true; size: number }>;
  /** The list the coordinator of `space` keeps on its own machine, and when it was written, in ms; null when it keeps none. */
  /** `archived`: how many lines the coordinator moved from it to the `.done.md` beside it. */
  readCoordinatorList(options: { machine: string; space: string }): Promise<{ text: string; writtenAt: number; archived: number } | null>;
  /** The jobs of a space registered for them; undefined for any other. */
  readFlowItems(options: { machine: string; space: string }): Promise<FlowItem[] | undefined>;
  readCoordinatorArchive(options: { machine: string; space: string }): Promise<string>;
  /** Sets the list aside under `stamp`, or takes that one `back` where no other has been written. */
  moveCoordinatorList(options: { machine: string; space: string; stamp: number; back?: boolean }): Promise<void>;
  revealInExplorer(options: { machine?: string; cwd: string; path?: string; open?: boolean }): Promise<HerdrRevealResponse>;
  inspectProjectContext(options: { machine?: string; cwd: string }): Promise<HerdrProjectContextResponse>;
  getGitChanges(options: { machine?: string; cwd: string; signal?: AbortSignal }): Promise<HerdrGitStatusResponse>;
  /** `group` picks VS Code's diff: Staged Changes compare HEAD with the index, Changes the index with the working tree; none compares HEAD with the working tree. */
  getGitDiff(options: { machine?: string; cwd: string; path: string; group?: HerdrGitChangeGroup; signal?: AbortSignal }): Promise<HerdrGitDiffResponse>;
}

const COORDINATOR_LIST = 'f="$HOME/.local/share/herdr-coordinator/$1"';
const GIT_READ_FLAGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const MAX_PREVIEW_BYTES = 262_144;
const randomHexId = (prefix: string) => `${prefix}${randomBytes(16).toString("hex")}`;
const qualifyId = (id: string, m: string) => (!id || m === "win32" || id.startsWith(`${m}/`) ? id : `${m}/${id}`);
const localId = (id: string, m: string) => (!id || m === "win32" ? id : (id.startsWith(`${m}/`) ? id.slice(m.length + 1) : id));
const agentIdForTerminal = (m: string, localTerm: string, wslName: string) =>
  m === "win32" ? `herdr:win32:${localTerm}` : m === wslName ? `herdr:wsl:${localTerm}` : `herdr:win32:${m}:${localTerm}`;

function folderKey(machine: string, cwd: string): string {
  if (!cwd) return "";
  if (machine === "win32") return win32.normalize(cwd).replace(/\\+$/, "").toLowerCase();
  return posix.normalize(cwd).replace(/\/+$/, "") || "/";
}

function machineTerminals(machine: string, agents: ExternalAgentRecord[]) {
  const terminals = new Map<string, ExternalAgentRecord>();
  for (const agent of agents) {
    if (agent.source === "herdr" && agent.terminalId && externalAgentMachineName(agent) === machine) {
      terminals.set(qualifyId(agent.terminalId, machine), agent);
    }
  }
  return terminals;
}

function putSpace(doc: RawHerdrDocument, space: RawDocSpace): RawHerdrDocument {
  const spaces = doc.spaces ?? [];
  return { spaces: spaces.some(s => s.id === space.id) ? spaces.map(s => s.id === space.id ? space : s) : [...spaces, space] };
}

function removeTerminals(doc: RawHerdrDocument, terminals: Set<string>, machine: string): boolean {
  let changed = false;
  function prune(node: RawDocNode): RawDocNode[] {
    if (node.content?.terminal && terminals.has(localId(node.content.terminal, machine))) {
      changed = true;
      return [];
    }
    if (!node.children) return [node];
    const children = node.children.flatMap(prune);
    if (children.length < 2) return children.map(child => ({ ...child, size: node.size }));
    node.children = children;
    return [node];
  }
  for (const space of doc.spaces ?? []) {
    space.tabs = space.tabs?.filter(tab => {
      if (!tab.root) return true;
      [tab.root] = prune(tab.root);
      return !!tab.root;
    });
  }
  return changed;
}

function parsePaneTree(raw: RawDocNode | undefined, machine: string, fallbackId: string, wslName: string): HerdrPaneNode {
  if (!raw) return { kind: "leaf", id: qualifyId(fallbackId, machine), viewMode: "terminal" };
  if (raw.type === "block" || raw.content?.terminal) {
    const localTerm = raw.content?.terminal ? localId(raw.content.terminal, machine) : undefined;
    return {
      kind: "leaf", id: qualifyId(raw.id || fallbackId, machine),
      ...(localTerm ? { terminalId: qualifyId(localTerm, machine), agentId: agentIdForTerminal(machine, localTerm, wslName) } : {}),
      viewMode: "terminal", ...(raw.minimized === true ? { minimized: true } : {}),
    };
  }
  const children = Array.isArray(raw.children) ? raw.children : [];
  if (children.length === 0) return { kind: "leaf", id: qualifyId(raw.id || fallbackId, machine), viewMode: "terminal" };
  if (children.length === 1) return parsePaneTree(children[0], machine, raw.id || fallbackId, wslName);

  const direction: "row" | "col" = raw.type === "column" || raw.type === "col" ? "col" : "row";
  const weights = children.map((c) => (typeof c.size?.weight === "number" && c.size.weight > 0 ? c.size.weight : 1));
  const buildFolded = (idx: number): HerdrPaneNode => {
    const firstNode = parsePaneTree(children[idx], machine, `${fallbackId}-${idx}`, wslName);
    const splitNodeId = idx === 0 ? qualifyId(raw.id || fallbackId, machine) : qualifyId(`${raw.id || fallbackId}-s${idx}`, machine);
    if (idx === children.length - 2) {
      const w1 = weights[idx]!, w2 = weights[idx + 1]!;
      return { kind: "split", id: splitNodeId, direction, ratio: w1 / (w1 + w2), first: firstNode, second: parsePaneTree(children[idx + 1], machine, `${fallbackId}-${idx + 1}`, wslName) };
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
      if (!term && cur.agentId?.startsWith("herdr:")) term = localId(herdrAddressOfAgentId(cur.agentId), machine);
      return { id: localId(cur.id, machine) || randomHexId("p"), type: "block", ...sizeField, content: term ? { terminal: term } : {}, ...(cur.minimized ? { minimized: true } : {}) };
    }
    return {
      id: localId(cur.id, machine) || tabLocalId, type: cur.direction === "col" ? "column" : "row", ...sizeField,
      children: [serializeInner(cur.first, cur.ratio), serializeInner(cur.second, 1 - cur.ratio)],
    };
  };
  if (node.kind === "leaf") return { id: tabLocalId, type: "row", children: [serializeInner(node)] };
  return serializeInner(node);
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
  const { rpcCall } = deps;
  const gitCacheTtlMs = deps.gitCacheTtlMs ?? 5_000;
  const now = deps.now ?? (() => Date.now());
  const gitCache = new Map<string, GitPlaceCacheEntry>();
  const homeCache = new Map<string, string>();

  const hostKind = () => (deps.herdrClient.endpoint() ?? discoverHerdrEndpoint())?.hostKind ?? "win32-bridge";
  const targetMachine = (name = "wsl") => name.trim() === "wsl" ? deps.herdrClient.wslMachineName : name.trim();
  const fsMachine = (name?: string) => name?.trim() === deps.herdrClient.wslMachineName ? "wsl" : name;
  const machineToOn = (machine: string | undefined): string | null => {
    const m = targetMachine(machine);
    return hostKind() === "win32-bridge" ? (m === "win32" || m === "local" ? null : m) : (m === "wsl" || m === "local" ? null : m);
  };

  const modelsOf = createTerminalModels(async ({ input, ...params }) => {
    const { stdout } = await rpcCall<ExecResultWire>("machine.exec", { ...params, ...(input ? { input: Buffer.from(input).toString("base64") } : {}) }, (params.timeout + 1) * 1000, { lane: "background" });
    return Buffer.from(stdout ?? "", "base64").toString("utf8");
  });

  async function execCmd(machine: string | undefined, prog: string, args: string[], cwd?: string, timeoutSec = 20, options: HerdrCallOptions = { lane: "files" }) {
    const on = machineToOn(machine);
    const res = await rpcCall<ExecResultWire>("machine.exec", { argv: [prog, ...args], ...(cwd ? { cwd } : {}), ...(on ? { on } : {}), timeout: timeoutSec }, (timeoutSec + 5) * 1000, options);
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

  async function mutateMachineDoc(machine: string, mutator: (doc: RawHerdrDocument, version: number) => RawHerdrDocument | null | Promise<RawHerdrDocument>): Promise<{ doc: RawHerdrDocument; version: number }> {
    const on = machineToOn(machine);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await readMachineDoc(machine);
      const next = await mutator(structuredClone(current.doc), current.version);
      if (!next) return current;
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

  /** Takes the terminals that coordinators had opened, ended ones too, out of the layout; false when it held none. */
  const removeDispatched = (doc: RawHerdrDocument, machine: string): boolean =>
    removeTerminals(doc, new Set([...machineTerminals(machine, deps.herdrClient.getAgents({ includeFinished: true }))]
      .flatMap(([address, agent]) => (agent.dispatched ? [localId(address, machine)] : []))), machine);

  async function probeGitPlace(machine: string, cwd: string): Promise<GitPlaceCacheEntry> {
    if (!cwd || cwd === "~") return { at: now() };
    const cacheKey = `${machine}:${cwd}`;
    const cached = gitCache.get(cacheKey);
    if (cached && now() - cached.at < gitCacheTtlMs) return cached;
    try {
      const head = await execCmd(machine, "git", [...GIT_READ_FLAGS, "symbolic-ref", "-q", "--short", "HEAD"], cwd, 6, { lane: "background" });
      const entry: GitPlaceCacheEntry = head.code === 0 ? { at: now(), branch: head.stdout.trim() }
        : head.code === 1 ? { at: now(), branch: "detached", detached: true } : { at: now() };
      gitCache.set(cacheKey, entry);
      return entry;
    } catch { return { at: now() }; }
  }

  function parseLayout(rawSpace: RawDocSpace, machine: string, byTerminal: ReadonlyMap<string, ExternalAgentRecord>) {
    const rawId = rawSpace.id || randomHexId("sp");
    const tabs: HerdrTab[] = (Array.isArray(rawSpace.tabs) ? rawSpace.tabs : []).map((rawTab, idx) => {
      const tabId = qualifyId(rawTab.id || `${rawId}-tb${idx}`, machine);
      const root = parsePaneTree(rawTab.root, machine, rawTab.id || `${rawId}-p${idx}`, deps.herdrClient.wslMachineName);
      const leadAgent = collectHerdrLeafPanes(root).map((l) => (l.terminalId ? byTerminal.get(l.terminalId) : undefined)).find(Boolean);
      const rawTabName = (rawTab.name ?? "").trim();
      return { id: tabId, title: rawTabName || leadAgent?.title || "Terminal", named: Boolean(rawTabName), root };
    });

    const leaves = tabs.flatMap(t => collectHerdrLeafPanes(t.root));
    const cwd = rawSpace.folder?.trim() || leaves.map(l => l.terminalId && byTerminal.get(l.terminalId)?.cwd).find(Boolean) || "";
    return { tabs, leaves, cwd };
  }

  /** The saved spaces, each with the terminals started for it outside the layout, and the first one of each folder. */
  async function savedSpaces(doc: RawHerdrDocument, machine: string, terminals: ReadonlyMap<string, ExternalAgentRecord>) {
    const byId = new Map<string, SavedSpace>();
    const byFolder = new Map<string, SavedSpace>();
    const mounted = new Set<string>();
    for (const raw of doc.spaces ?? []) {
      const space = { ...raw, id: raw.id || randomHexId("sp"), tabs: [...raw.tabs ?? []] };
      const { leaves, cwd } = parseLayout(space, machine, terminals);
      for (const leaf of leaves) if (leaf.terminalId) mounted.add(leaf.terminalId);
      const key = folderKey(machine, await resolveMachineCwd(machine, cwd));
      byId.set(space.id, space);
      if (key && !byFolder.has(key)) byFolder.set(key, space);
    }
    for (const [address, agent] of terminals) {
      if (!agent.space || agent.dispatched || agent.successorOf || mounted.has(address)) continue;
      if (deps.herdrClient.getTerminal?.(address)?.labels?.["herdr.role"] === "former") continue;
      const existingById = byId.get(localId(agent.space, machine));
      if (existingById && !agent.coordinator) continue;
      if (!existingById && agent.attention === "finished") continue;
      const space = existingById ?? byFolder.get(folderKey(machine, await resolveMachineCwd(machine, agent.cwd)));
      if (!space) continue;
      const terminal = localId(address, machine);
      space.tabs.push({
        id: `tb-${terminal}`, name: agent.title,
        root: { id: `p-${terminal}`, type: "block", content: { terminal } },
      });
    }
    return { spaces: [...byId.values()], byId, byFolder };
  }

  async function hydrateSpace(rawSpace: RawDocSpace, machine: string, byTerminal: ReadonlyMap<string, ExternalAgentRecord>): Promise<HerdrSpace> {
    const spaceId = qualifyId(rawSpace.id || randomHexId("sp"), machine);
    const layout = parseLayout(rawSpace, machine, byTerminal), tabs = layout.tabs;
    const cwd = await resolveMachineCwd(machine, layout.cwd);
    const rawName = (rawSpace.name ?? "").trim();
    const gitInfo = await probeGitPlace(machine, cwd);

    return {
      id: spaceId, machine, name: deriveSpaceDisplayName(rawName, cwd), ...(rawName ? { rawName } : {}), cwd,
      color: pickHerdrSpaceColor(spaceId, typeof rawSpace.color === "string" ? rawSpace.color : undefined),
      ...(gitInfo.detached ? { detached: true } : {}), ...(gitInfo.branch ? { branch: gitInfo.branch } : {}),
      tabs, activeTabId: tabs[0]?.id,
    };
  }

  const parseSpaceMachine = (spaceId: string) => {
    const slash = spaceId.indexOf("/");
    return slash > 0 ? spaceId.slice(0, slash) : (hostKind() === "win32-bridge" ? "win32" : "wsl");
  };

  const lastSpaces = new Map<string, HerdrSpace[]>(), unread = new Set<string>();
  let lastRemotes: Array<{ name: string; connected: boolean }> = [];

  async function openSpace(request: HerdrCreateSpaceRequest): Promise<HerdrSpace> {
    const machine = targetMachine(request.machine ?? (request.spaceId?.includes("/") ? parseSpaceMachine(request.spaceId) : undefined));
    const requestedCwdRaw = request.cwd?.trim() || "";
    const isHomeSpace = !requestedCwdRaw || requestedCwdRaw === "~";
    const resolvedCwd = await resolveMachineCwd(machine, requestedCwdRaw || "~");
    const key = folderKey(machine, resolvedCwd);
    const requestedSpaceLocalId = request.spaceId?.trim() ? localId(request.spaceId.trim(), machine) : "";
    const [{ doc, version: docVersion }, agents] = await Promise.all([readMachineDoc(machine), deps.herdrClient.listAgents({ includeShells: true })]);
    const byTerm = machineTerminals(machine, agents);
    const initialSaved = await savedSpaces(doc, machine, byTerm);
    const existing = requestedSpaceLocalId ? initialSaved.byId.get(requestedSpaceLocalId) : initialSaved.byFolder.get(key);
    if (request.coordinator && existing) {
      const state = spaceCoordinatorState([...byTerm.values()].filter(a => a.space && localId(a.space, machine) === existing.id));
      if (state.kind === "handover") throw Object.assign(new Error("已经在换总协调者了。"), { status: 409 });
      if (state.kind === "active" || (state.kind === "handover_failed" && !isCoordinatorDown(state.lead))) {
        return { ...await hydrateSpace(existing, machine, byTerm), version: docVersion };
      }
    }
    const rawSpaceId = existing?.id || randomHexId("sp"), rawTabId = randomHexId("tb"), rawPaneId = randomHexId("p");
    const explicitName = request.name?.trim() || (isHomeSpace ? "~" : "");
    const spawnRes = await deps.herdrClient.spawn({
      source: "herdr", machine: machine === "win32" ? "win32" : "wsl", ...(machine !== "win32" && machine !== deps.herdrClient.wslMachineName ? { on: machine } : {}),
      ...(request.coordinator
        ? { program: request.coordinator, template: `coordinator-${request.coordinator}` }
        : { program: request.program || "shell", ...(request.task ? { task: request.task } : {}) }),
      ...(resolvedCwd ? { cwd: resolvedCwd } : {}), ...(request.model ? { model: request.model } : {}), ...(request.effort ? { effort: request.effort } : {}),
      space: rawSpaceId, tab: rawTabId,
    });
    const localTerm = localId(spawnRes.terminalId || "", machine);
    const newRawSpace = {
      id: rawSpaceId, name: explicitName, folder: isHomeSpace ? "~" : (resolvedCwd || spawnRes.agent?.cwd || ""), ...(request.color ? { color: request.color } : {}),
      tabs: [{ id: rawTabId, name: "", root: { id: rawTabId, type: "row", children: [{ id: rawPaneId, type: "block", content: localTerm ? { terminal: localTerm } : {} }] } }],
    };
    let version: number;
    let saved: RawDocSpace = newRawSpace;
    try {
      ({ version } = await mutateMachineDoc(machine, async current => {
        const currentSaved = await savedSpaces(current, machine, byTerm);
        const space = requestedSpaceLocalId ? currentSaved.byId.get(requestedSpaceLocalId) : currentSaved.byFolder.get(key);
        if (!space && existing) throw Object.assign(new Error("Space layout changed"), { status: 409 });
        saved = space ? { ...space, folder: space.folder || newRawSpace.folder, tabs: [...space.tabs, ...newRawSpace.tabs] } : newRawSpace;
        return putSpace(current, saved);
      }));
    } catch (error) {
      const current = await readMachineDoc(machine);
      version = current.version;
      const committed = current.doc.spaces?.find(s => s.tabs?.some(t => t.id === rawTabId));
      if (!committed) {
        if (spawnRes.terminalId) await deps.herdrClient.closeAgent(spawnRes.terminalId);
        throw error;
      }
      saved = committed;
    }
    if (request.coordinator) for (const [address, a] of byTerm) {
      if (!isCoordinatorDown(a) || !a.space || localId(a.space, machine) !== existing?.id) continue;
      if (spawnRes.terminalId) await deps.passWorkers?.(address, spawnRes.terminalId)?.catch(error => console.warn(`herdr spaces: ${address} kept its workers: ${String(error)}`));
      await deps.herdrClient.closeAgent(address).catch(error => console.warn(`herdr spaces: could not close the ended coordinator ${address}: ${String(error)}`));
    }
    if (spawnRes.agent?.terminalId) byTerm.set(spawnRes.agent.terminalId, spawnRes.agent);
    return { ...await hydrateSpace(saved, machine, byTerm), activeTabId: qualifyId(rawTabId, machine), version };
  }
  /** One at a time, so that two asked for at once do not both find the space without a coordinator. */
  let opening: Promise<unknown> = Promise.resolve();

  return {
    async listSpaces(): Promise<HerdrWorkspaceSnapshot> {
      const [agents, remotes] = await Promise.all([
        deps.herdrClient.listAgents({ includeShells: true }),
        deps.herdrClient.listMachines().then(
          (machines) => (lastRemotes = machines.filter((m) => !m.temporary).map((m) => ({ name: m.name, connected: m.state === "connected" }))),
          () => lastRemotes,
        ),
      ]);
      const primary = hostKind() === "win32-bridge" ? "win32" : "wsl";
      const machineNames = [...new Set([primary, ...remotes.map(({ name }) => name)])];
      const down = new Set(remotes.flatMap(({ name, connected }) => (connected ? [] : [name])));
      const versions: Record<string, number> = {}, allSpaces: HerdrSpace[] = [];

      await Promise.all(machineNames.map(async (machine) => {
        if (down.has(machine)) { allSpaces.push(...(lastSpaces.get(machine) ?? [])); return; }
        try {
          const { doc, version } = await mutateMachineDoc(machine, doc => removeDispatched(doc, machine) ? doc : null);
          versions[machine] = version;
          const byTerminal = machineTerminals(machine, agents);
          const { spaces } = await savedSpaces(doc, machine, byTerminal);
          const hydrated = await Promise.all(spaces.map(raw => hydrateSpace(raw, machine, byTerminal)));
          for (const space of hydrated) space.version = version;
          allSpaces.push(...hydrated);
          lastSpaces.set(machine, hydrated); unread.delete(machine);
        } catch (err) {
          if (!unread.has(machine)) console.warn(`herdr spaces: ${machine} did not answer (${err instanceof Error ? err.message : String(err)}); keeping its last spaces`);
          unread.add(machine);
          allSpaces.push(...(lastSpaces.get(machine) ?? []));
        }
      }));

      const orderMap = new Map(machineNames.map((m, idx) => [m, idx]));
      allSpaces.sort((a, b) => (orderMap.get(a.machine) ?? 99) - (orderMap.get(b.machine) ?? 99));
      return { spaces: allSpaces, versions };
    },

    /** A program on Windows itself is not asked: its list would come from another install than its terminals run. */
    async listModels({ machine, program }: { machine?: string; program: string }): Promise<TerminalModels> {
      const on = machineToOn(machine);
      return targetMachine(machine) === "win32" ? { models: [] } : await modelsOf({ program, ...(on ? { on } : {}) });
    },
    createSpace(request) {
      const opened = opening.then(() => openSpace(request));
      opening = opened.catch(() => {});
      return opened;
    },
    async updateSpace(spaceId: string, patch: HerdrUpdateSpaceRequest): Promise<HerdrSpace> {
      const machine = parseSpaceMachine(spaceId), targetLocalId = localId(spaceId, machine);
      const byTerm = machineTerminals(machine, await deps.herdrClient.listAgents({ includeShells: true }));
      let updatedRaw: RawDocSpace | undefined;
      let tabsBefore: RawDocTab[] = [];
      const { doc: saved, version } = await mutateMachineDoc(machine, async (doc, currentVersion) => {
        const existing = (await savedSpaces(doc, machine, byTerm)).byId.get(targetLocalId);
        if (!existing) throw Object.assign(new Error("Space no longer exists"), { status: 404 });
        if (patch.tabs && patch.version !== currentVersion) throw Object.assign(new Error("Space layout changed"), { status: 409 });
        tabsBefore = existing.tabs;
        const nextTabs = patch.tabs
          ? patch.tabs.map((tab) => {
              const tLocal = localId(tab.id, machine) || randomHexId("tb");
              return { ...existing.tabs.find((old) => old.id === tLocal), id: tLocal, name: tab.named === false ? "" : tab.title, root: serializePaneTree(tab.root, machine, tLocal) };
            })
          : existing.tabs;
        updatedRaw = { ...existing, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}), folder: patch.cwd?.trim() ?? parseLayout(existing, machine, byTerm).cwd, ...(patch.color !== undefined ? { color: patch.color } : {}), tabs: nextTabs };
        const next = putSpace(doc, updatedRaw);
        removeDispatched(next, machine);
        return next;
      });
      const terminalsIn = (tabs: RawDocTab[] | undefined) => new Set(parseLayout({ tabs }, machine, byTerm).leaves.map(l => l.terminalId));
      const before = terminalsIn(tabsBefore), after = terminalsIn(updatedRaw!.tabs);
      for (const [address, agent] of byTerm) {
        if (!before.has(address) || after.has(address)) continue;
        if (agent.space && saved.spaces?.some(s => s.id === localId(agent.space!, machine))) continue;
        await deps.herdrClient.labelAgent(address, { space: spaceId })
          .catch(err => console.warn(`herdr spaces: ${address} kept its old space label (${err instanceof Error ? err.message : String(err)})`));
      }
      const hydrated = await hydrateSpace(updatedRaw!, machine, byTerm);
      if (patch.activeTabId) hydrated.activeTabId = patch.activeTabId;
      return { ...hydrated, version };
    },
    async removeTerminal(address) {
      const machine = parseSpaceMachine(address);
      const removed = new Set([localId(address, machine)]);
      await mutateMachineDoc(machine, doc => removeTerminals(doc, removed, machine) ? doc : null);
      lastSpaces.set(machine, (lastSpaces.get(machine) ?? []).map(space => ({ ...space, tabs: detachHerdrAgentPane(space.tabs, "", address)?.tabs ?? space.tabs })));
    },
    async replacePane(from, to, spaceId) {
      const machine = parseSpaceMachine(from), old = localId(from, machine), next = localId(to, machine);
      const targetSpaceLocalId = spaceId ? localId(spaceId, machine) : "";
      let mutated = false, fallbackTabId = "", fallbackPaneId = "";
      const hasTerminal = (doc: RawHerdrDocument, term: string) => removeTerminals(structuredClone(doc), new Set([term]), machine);
      const swap = (target: string) => {
        const walk = (node: RawDocNode): RawDocNode => {
          if (node.content?.terminal && localId(node.content.terminal, machine) === target) {
            const { minimized: _drop, ...rest } = node;
            return { ...rest, content: { ...node.content, terminal: next } };
          }
          return node.children ? { ...node, children: node.children.map(walk) } : node;
        };
        return walk;
      };
      const { version } = await mutateMachineDoc(machine, doc => {
        mutated = false;
        fallbackTabId = "";
        fallbackPaneId = "";
        if (hasTerminal(doc, old)) {
          removeTerminals(doc, new Set([next]), machine);
          const walk = swap(old);
          for (const space of doc.spaces ?? []) space.tabs = space.tabs?.map(tab => (tab.root ? { ...tab, root: walk(tab.root) } : tab));
          mutated = true;
          return doc;
        }
        if (hasTerminal(doc, next)) {
          const walk = swap(next);
          for (const space of doc.spaces ?? []) space.tabs = space.tabs?.map(tab => (tab.root ? { ...tab, root: walk(tab.root) } : tab));
          mutated = true;
          return doc;
        }
        const targetSpace = targetSpaceLocalId ? (doc.spaces ?? []).find(s => s.id === targetSpaceLocalId) : undefined;
        if (!targetSpace) return null;
        fallbackTabId = randomHexId("tb");
        fallbackPaneId = randomHexId("p");
        targetSpace.tabs = [
          ...(targetSpace.tabs ?? []),
          { id: fallbackTabId, name: "", root: { id: fallbackTabId, type: "row", children: [{ id: fallbackPaneId, type: "block", content: { terminal: next } }] } },
        ];
        mutated = true;
        return doc;
      });
      const cached = lastSpaces.get(machine);
      if (cached && mutated) {
        const fromQ = qualifyId(old, machine), toQ = qualifyId(next, machine);
        const toAgentId = agentIdForTerminal(machine, next, deps.herdrClient.wslMachineName);
        let placed = false;
        const anyHasOld = cached.some(space => space.tabs.some(tab => collectHerdrLeafPanes(tab.root).some(leaf => leaf.terminalId === fromQ)));
        const nextCached = cached.map((space) => {
          const baseTabs = anyHasOld ? (detachHerdrAgentPane(space.tabs, "", toQ)?.tabs ?? space.tabs) : space.tabs;
          const tabs = baseTabs.map((tab) => ({
            ...tab,
            root: mapHerdrLeaves(tab.root, (leaf) => {
              if (leaf.terminalId !== fromQ && (anyHasOld || leaf.terminalId !== toQ)) return leaf;
              placed = true;
              const { minimized: _drop, ...rest } = leaf;
              return { ...rest, terminalId: toQ, agentId: toAgentId };
            }),
          }));
          return { ...space, tabs, version };
        });
        if (!placed && targetSpaceLocalId) {
          const idx = nextCached.findIndex(s => localId(s.id, machine) === targetSpaceLocalId);
          if (idx >= 0) {
            const space = nextCached[idx]!;
            const tab: HerdrTab = {
              id: qualifyId(fallbackTabId || randomHexId("tb"), machine), title: "Terminal", named: false,
              root: { kind: "leaf", id: qualifyId(fallbackPaneId || randomHexId("p"), machine), terminalId: toQ, agentId: toAgentId, viewMode: "terminal" },
            };
            nextCached[idx] = { ...space, tabs: [...space.tabs, tab], version };
          }
        }
        lastSpaces.set(machine, nextCached);
      }
    },
    async isInSplit(address) {
      const machine = parseSpaceMachine(address), terminalId = qualifyId(address, machine);
      const { doc } = await readMachineDoc(machine);
      return (doc.spaces ?? []).some(space => parseLayout(space, machine, new Map()).tabs.some(({ root }) =>
        root.kind === "split" && collectHerdrLeafPanes(root).some(leaf => leaf.terminalId === terminalId)));
    },
    async deleteSpace(spaceId, options) {
      const machine = parseSpaceMachine(spaceId), target = localId(spaceId, machine);
      const closed = new Set<string>();
      let failure: unknown;
      const [{ doc }, agents] = await Promise.all([readMachineDoc(machine), deps.herdrClient.listAgents({ includeShells: true })]);
      const { spaces: saved, byId } = await savedSpaces(doc, machine, machineTerminals(machine, agents));
      if (!byId.has(target)) return { ok: true, removed: spaceId };
      if (options?.closeTerminals !== false) {
        const spaces = saved.map(s => ({
          id: qualifyId(s.id, machine),
          tabs: s.tabs.map(tab => ({ root: parsePaneTree(tab.root, machine, tab.id || "tb", deps.herdrClient.wslMachineName) })),
        }));
        const listed = herdrSpaceTerminals(spaceId, machine, spaces, agents);
        const allAgents = await deps.herdrClient.listAgents({ includeFinished: true, includeShells: true });
        const formersBySpace = allAgents
          .filter((a) => a.source === "herdr" && a.terminalId && a.space && localId(a.space, machine) === target && externalAgentMachineName(a) === machine
            && (a.attention === "finished" || deps.herdrClient.getTerminal?.(a.id)?.labels?.["herdr.role"] === "former"))
          .map((a) => a.terminalId!);
        const seenOwned = new Set<string>();
        const owned: string[] = [];
        for (const candidate of [
          ...listed,
          ...agents.flatMap(({ terminalId, formers }) => (terminalId && listed.has(terminalId) ? formers?.map(former => former.id) ?? [] : [])),
          ...formersBySpace,
        ]) {
          const key = localId(candidate.startsWith("herdr:") ? herdrAddressOfAgentId(candidate) : candidate, machine);
          if (seenOwned.has(key)) continue;
          seenOwned.add(key);
          owned.push(candidate);
        }
        deps.herdrClient.announceClosing(owned);
        for (const terminal of owned) {
          try {
            const result = await deps.herdrClient.closeAgent(terminal);
            if (!result.ok) throw new Error(`Failed to close ${terminal}`);
            closed.add(localId(terminal, machine));
          } catch (error) { failure = error; }
        }
      }
      await mutateMachineDoc(machine, doc => {
        if (failure) return removeTerminals(doc, closed, machine) ? doc : null;
        doc.spaces = doc.spaces?.filter(s => s.id !== target);
        return doc;
      });
      if (failure) throw failure;
      lastSpaces.set(machine, (lastSpaces.get(machine) ?? []).filter(({ id }) => localId(id, machine) !== target));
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
      const trees = await execCmd(machine, "git", ["worktree", "list", "--porcelain", "-z"], repoTop);
      const exists = trees.code === 0 && trees.stdout.split("\0\0").some(record => {
        const fields = record.split("\0");
        return fields[0]?.replace(/\\/g, "/") === `worktree ${worktreePath}` && fields.includes(`branch refs/heads/${branch}`);
      });
      if (!exists) {
        const addRes = await execCmd(machine, "git", addArgs, repoTop, 120);
        if (addRes.code !== 0) throw new Error((addRes.stderr || addRes.stdout).trim() || "git worktree add failed.");
      }

      const space = await this.createSpace({ machine, cwd: worktreePath, name: request.name ?? "", program: request.program, task: request.task });
      return { ok: true, worktreePath, branch, space };
    },

    async listDirectory(options): Promise<HerdrDirectoryResponse> {
      const run = (prog: string, args: string[], cwd?: string, timeoutSec?: number) => execCmd(options.machine || "wsl", prog, args, cwd, timeoutSec, { lane: "files", signal: options.signal });
      const machine = (options.machine || "wsl").trim(), includeHidden = Boolean(options.includeHidden), isWinTarget = machine === "win32";
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const rel = stripCwdPrefix(options.path, options.cwd, resolvedCwd, isWinTarget);
      const targetDir = rel ? (isWinTarget ? win32.join(resolvedCwd, rel) : posix.join(resolvedCwd, rel)) : resolvedCwd;

      let rawEntries: Array<{ name: string; isDir: boolean; size?: number }> = [];
      if (isWinTarget) {
        const escaped = targetDir.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&");
        const ps = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-ChildItem -LiteralPath '${escaped}' -Force -ErrorAction Stop | Where-Object { $_.Name -notin '.git','.svn','.hg','CVS','.DS_Store','Thumbs.db' } | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; isDir=[bool]$_.PSIsContainer; size=if($_.PSIsContainer){0}else{[int64]$_.Length} } }) | ConvertTo-Json -Compress`;
        const res = await run("powershell.exe", ["-NoProfile", "-Command", ps], undefined, 15);
        if (res.code !== 0) throw new Error(res.stderr.trim() || "Cannot list directory.");
        const parsed = JSON.parse(res.stdout.trim() || "[]") as unknown;
        rawEntries = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean) as typeof rawEntries;
      } else {
        const sh = 'case "$1" in "~") d="$HOME";; "~/"*) d="$HOME/${1#~/}";; *) d="$1";; esac; n=0; for p in "$d"/* "$d"/.[!.]* "$d"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; case "$name" in .git|.svn|.hg|CVS|.DS_Store|Thumbs.db) continue;; esac; if [ -d "$p" ]; then printf "d\\0000\\000%s\\000" "$name"; else sz=$(wc -c < "$p" 2>/dev/null || echo 0); printf "f\\000%s\\000%s\\000" "$sz" "$name"; fi; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$d"';
        const res = await run("sh", ["-c", sh, "files", targetDir], undefined, 15);
        if (res.code !== 0) throw new Error(res.stderr.trim() || "Cannot list directory.");
        const parts = res.stdout.split("\0");
        for (let i = 0; i + 2 < parts.length; i += 3) {
          rawEntries.push({ isDir: parts[i] === "d", size: parts[i] === "d" ? undefined : Number(parts[i + 1]?.trim()) || 0, name: parts[i + 2]! });
        }
      }

      const shown = rawEntries.slice(0, 500).filter((e) => includeHidden || !e.name.startsWith("."));
      let gitMarks = new Map<string, HerdrGitChangeStatus>();
      const [topRes, ignoreRes] = await Promise.all([
        run("git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 5).catch(() => null),
        // VS Code greys out what .gitignore covers; exit 1 means nothing is ignored, 128 not a repo.
        shown.length ? run("git", [...GIT_READ_FLAGS, "-c", "core.quotePath=false", "check-ignore", "--", ...shown.map((e) => e.name)], targetDir, 5).catch(() => null) : null,
      ]);
      const ignored = new Set(ignoreRes?.code === 0 ? ignoreRes.stdout.split(/\r?\n/).filter(Boolean) : []);
      if (topRes?.code === 0) {
        const repoRoot = topRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
        const stRes = await run("git", [...GIT_READ_FLAGS, "status", "--porcelain=v1", "-z", "--untracked-files=all"], repoRoot, 8).catch(() => null);
        if (stRes?.code === 0) {
          gitMarks = new Map([...treeStatusForChanges(parseGitPorcelainZ(stRes.stdout).changes)].map(([p, mark]) => [`${repoRoot}/${p}`, mark]));
        }
      }

      const normBase = resolvedCwd.replace(/\\/g, "/").replace(/\/+$/, "");
      const markKeys = [...gitMarks.keys()];
      const entries: HerdrFileEntry[] = shown
        .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
        .map((e) => {
          const entryRel = rel ? `${rel}/${e.name}` : e.name;
          const key = `${normBase}/${entryRel}`;
          // A folder takes the mark of a change inside it, as VS Code's explorer colours the folder and puts a dot on it.
          const inside = e.isDir ? markKeys.find((k) => k.startsWith(`${key}/`)) : undefined;
          const gitStatus = gitMarks.get(key) ?? (inside ? gitMarks.get(inside) : undefined);
          return {
            name: e.name, path: entryRel, isDir: e.isDir, hidden: e.name.startsWith("."), ...(e.size !== undefined ? { size: e.size } : {}),
            ...(gitStatus ? { gitStatus } : {}), ...(ignored.has(e.name) ? { ignored: true } : {}),
          };
        });
      return { cwd: resolvedCwd, path: rel, entries, ...(rawEntries.length > 500 ? { truncated: true } : {}) };
    },

    async resolveFile(request): Promise<HerdrResolveFileResponse> {
      return resolveWorkspaceFileReference({ ...request, machine: fsMachine(request.machine) }, { resolveMachineCwd });
    },

    async readFileContent(options): Promise<HerdrFileContentResponse> {
      const maxBytes = Math.max(1024, Math.min(MAX_PREVIEW_BYTES, options.maxBytes ?? MAX_PREVIEW_BYTES));
      const target = await resolveNormalizedTarget({
        path: options.path,
        cwd: options.cwd,
        machine: fsMachine(options.machine),
        resolveMachineCwd,
      });
      const shownPath = target.outsideCwd ? target.absolutePath : (target.relPath || target.absolutePath);
      if (target.hostFsPath) {
        const direct = await readDirectHostFileContent(target.hostFsPath, {
          path: shownPath,
          relativePath: target.relPath || shownPath,
          absolutePath: target.absolutePath,
          maxBytes,
        });
        if (direct) return direct;
      }

      const mimeType = mimeTypeForPath(shownPath || target.absolutePath);
      const statSize = async (): Promise<number> => {
        if (target.hostFsPath) {
          try { return (await stat(target.hostFsPath)).size; } catch { /* ignore */ }
        }
        return 0;
      };
      const on = machineToOn(target.machine);
      const rpcPath = target.outsideCwd ? target.absolutePath : target.relPath;
      const rpcCwd = target.outsideCwd ? undefined : (target.resolvedCwd || undefined);
      try {
        const res = await rpcCall<{ text: string; lines: number }>("file.read", { path: rpcPath, ...(rpcCwd ? { cwd: rpcCwd } : {}), ...(on ? { on } : {}), limit: 4000 }, 10_000, { lane: "files", signal: options.signal });
        const text = res.text ?? "";
        if (text.includes("\0")) {
          return { path: shownPath, relativePath: target.relPath || shownPath, absolutePath: target.absolutePath, mimeType, content: "", size: await statSize(), binary: true, truncated: false };
        }
        const rawBytes = Buffer.byteLength(text, "utf8"), truncated = rawBytes > maxBytes;
        const content = truncated ? Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8") : text;
        return { path: shownPath, relativePath: target.relPath || shownPath, absolutePath: target.absolutePath, mimeType, content, size: rawBytes, binary: false, truncated };
      } catch (err) {
        if ((err as { kind?: string }).kind === "not_text") {
          return { path: shownPath, relativePath: target.relPath || shownPath, absolutePath: target.absolutePath, mimeType, content: "", size: await statSize(), binary: true, truncated: false };
        }
        throw (err as { kind?: string }).kind === "not_found" ? Object.assign(err as Error, { status: 404 }) : err;
      }
    },

    async readRawFile(options): Promise<HerdrRawFileResponse> {
      const target = await resolveNormalizedTarget({
        path: options.path,
        cwd: options.cwd,
        machine: fsMachine(options.machine),
        resolveMachineCwd,
      });
      if (!target.absolutePath) throw new Error("File path is required.");
      const fileName = target.absolutePath.split(/[\\/]/).pop() || "file";
      const mimeType = mimeTypeForPath(fileName);
      const local = target.hostFsPath;
      const info = local && await stat(local).catch(() => null);
      if (local && info) {
        if (!info.isFile()) throw Object.assign(new Error("Cannot stream this file."), { status: 400 });
        return { mimeType, size: info.size, fileName, stream: (start, end) => createReadStream(local, { start, end }) };
      }
      const cwd = target.resolvedCwd || "/";
      const result = await execCmd(target.machine, "stat", ["-Lc", "%s", "--", target.absolutePath], cwd);
      const size = Number(result.stdout.trim());
      if (result.code || !result.stdout.trim() || !Number.isSafeInteger(size) || size < 0) throw new Error("Cannot read file size.");
      return {
        mimeType, size, fileName,
        async *stream(start, end) {
          while (start <= end) {
            const count = Math.min(512 * 1024, end - start + 1);
            const chunk = await execCmd(target.machine, "sh", ["-c", 'tail -c "+$2" "$1" | head -c "$3" | base64', "sh", target.absolutePath, String(start + 1), String(count)], cwd);
            const bytes = Buffer.from(chunk.stdout, "base64");
            if (chunk.code || bytes.length !== count) throw new Error("Failed to read raw file.");
            yield bytes;
            start += count;
          }
        },
      };
    },

    async writeFileContent(options): Promise<{ ok: true; size: number }> {
      const target = await resolveNormalizedTarget({ path: options.path, cwd: options.cwd, machine: fsMachine(options.machine), resolveMachineCwd });
      // shortcut: only files this computer reaches (local, WSL) are saved; a remote machine needs a herdr file.write RPC.
      if (!target.hostFsPath) throw Object.assign(new Error("Only files on this computer can be saved here."), { status: 400 });
      return writeDirectHostFileContent(target.hostFsPath, options.content, options.base);
    },

    async writeCoordinatorRules(options): Promise<{ ok: true; size: number }> {
      const target = await resolveNormalizedTarget({ path: COORDINATOR_RULES, machine: fsMachine(options.machine), resolveMachineCwd });
      if (!target.hostFsPath) throw Object.assign(new Error("Only files on this computer can be saved here."), { status: 400 });
      return writeDirectHostFileContent(target.hostFsPath, options.content, options.base, `${target.hostFsPath}.previous`);
    },

    async readCoordinatorList({ machine, space }) {
      // GNU stat, then BSD's.
      const read = `${COORDINATOR_LIST}; [ -f "$f.md" ] || exit 44; { stat -c %.3Y "$f.md" 2>/dev/null || stat -f %m "$f.md"; } && echo "$(grep -cs '^- ' "$f.done.md")" && cat "$f.md"`;
      const { code, stdout, stderr } = await execCmd(fsMachine(machine), "sh", ["-c", read, "sh", space], undefined, 10);
      if (code === 44) return null;
      const [written = "", archived = "", ...lines] = stdout.split("\n"), writtenAt = Math.round(Number(written) * 1000);
      if (code !== 0 || !lines.length || !Number.isFinite(writtenAt)) throw new Error(stderr.trim() || "The coordinator's list could not be read.");
      return { text: lines.join("\n"), writtenAt, archived: Number(archived) };
    },

    async readFlowItems({ machine, space }) {
      const { code, stdout, stderr } = await execCmd(fsMachine(machine), "sh", ["-c", `${COORDINATOR_LIST}; [ -f "$f.items.json" ] || exit 44; cat "$f.items.json"`, "sh", space], undefined, 10);
      if (code === 44) return undefined;
      if (code !== 0) throw new Error(stderr.trim() || "The jobs of this space could not be read.");
      return parseFlowItems(stdout);
    },

    async readCoordinatorArchive({ machine, space }) {
      const { code, stdout, stderr } = await execCmd(fsMachine(machine), "sh", ["-c", `${COORDINATOR_LIST}; [ ! -f "$f.done.md" ] || cat "$f.done.md"`, "sh", space], undefined, 10);
      if (code !== 0) throw new Error(stderr.trim() || "The coordinator's old lines could not be read.");
      return stdout;
    },

    async moveCoordinatorList({ machine, space, stamp, back = false }) {
      // `ln` refuses a name that is taken, where `mv -n` says nothing.
      const move = `${COORDINATOR_LIST}; from="$f$2.md"; ln "$from" "$f$3.md" && rm "$from"`, aside = `.${stamp}`;
      const { code, stderr } = await execCmd(fsMachine(machine), "sh", ["-c", move, "sh", space, back ? aside : "", back ? "" : aside], undefined, 10);
      if (code !== 0) throw new Error(stderr.trim() || "The coordinator's list could not be moved.");
    },

    async revealInExplorer(options): Promise<HerdrRevealResponse> {
      const hasExplicitSubpath = Boolean(options.path && options.path.trim());
      const target = await resolveNormalizedTarget({
        path: hasExplicitSubpath ? options.path : options.cwd,
        cwd: hasExplicitSubpath ? options.cwd : undefined,
        machine: fsMachine(options.machine),
        resolveMachineCwd,
      });
      const winPath = target.hostFsPath ?? target.absolutePath;
      return revealHostPathInExplorer(winPath, { spawnImpl: deps.spawnExplorerImpl, open: options.open });
    },

    async inspectProjectContext(options): Promise<HerdrProjectContextResponse> {
      const machine = fsMachine(options.machine)?.trim() || "wsl";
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
      const run = (prog: string, args: string[], cwd?: string, timeoutSec?: number) => execCmd(options.machine || "wsl", prog, args, cwd, timeoutSec, { lane: "files", signal: options.signal });
      const machine = (options.machine || "wsl").trim();
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const topRes = await run("git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 8);
      if (topRes.code !== 0) return { isRepo: false, changes: [] };
      const root = topRes.stdout.trim();
      const [symRes, commonRes, countsRes, statusRes] = await Promise.all([
        run("git", [...GIT_READ_FLAGS, "symbolic-ref", "-q", "HEAD"], root, 8),
        run("git", [...GIT_READ_FLAGS, "rev-parse", "--path-format=absolute", "--git-common-dir"], root, 8),
        run("git", [...GIT_READ_FLAGS, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], root, 8),
        run("git", [...GIT_READ_FLAGS, "status", "--porcelain=v1", "-z", "--untracked-files=all"], root, 15),
      ]);
      const detached = symRes.code !== 0, branch = detached ? "detached" : symRes.stdout.trim().replace(/^refs\/heads\//, "");
      const normTop = root.replace(/\\/g, "/").replace(/\/+$/, ""), normCommon = commonRes.stdout.trim().replace(/\\/g, "/").replace(/\/+$/, "");
      const [ahead, behind] = countsRes.code === 0 ? countsRes.stdout.trim().split(/\s+/).map((n) => Number(n) || 0) : [0, 0];
      if (statusRes.code !== 0) throw new Error(statusRes.stderr.trim() || "Cannot read Git status.");
      const { changes, truncated } = parseGitPorcelainZ(statusRes.stdout, 1000);
      return {
        isRepo: true, root, branch, detached, linkedWorktree: Boolean(normCommon && normCommon !== `${normTop}/.git`),
        ahead: ahead ?? 0, behind: behind ?? 0, changes, ...(truncated ? { truncated: true } : {}),
      };
    },

    async getGitDiff(options): Promise<HerdrGitDiffResponse> {
      const run = (prog: string, args: string[], cwd?: string, timeoutSec?: number) => execCmd(options.machine || "wsl", prog, args, cwd, timeoutSec, { lane: "files", signal: options.signal });
      const machine = (options.machine || "wsl").trim(), isWinTarget = machine === "win32";
      const resolvedCwd = await resolveMachineCwd(machine, options.cwd);
      const topRes = await run("git", [...GIT_READ_FLAGS, "rev-parse", "--show-toplevel"], resolvedCwd, 8);
      if (topRes.code !== 0) throw new Error("Not a git repository.");
      const root = topRes.stdout.trim(), filePath = stripCwdPrefix(options.path, resolvedCwd, root, isWinTarget);
      const trackedRes = options.group !== "index" && await run("git", [...GIT_READ_FLAGS, "ls-files", "--error-unmatch", "--", filePath], root, 6);
      if (trackedRes && trackedRes.code !== 0) {
        const preview = await this.readFileContent({ machine, cwd: root, path: filePath, maxBytes: MAX_PREVIEW_BYTES, signal: options.signal });
        if (preview.binary) return { path: filePath, diff: "Binary file · no text diff", additions: 0, deletions: 0, binary: true, truncated: false };
        const lines = preview.content.replace(/\n$/, "").split("\n");
        const additions = preview.content ? lines.length : 0;
        const diff = additions > 0 ? [`--- /dev/null`, `+++ b/${filePath}`, `@@ -0,0 +1,${additions} @@`, ...lines.map((l) => `+${l}`)].join("\n") : "";
        return { path: filePath, diff, additions, deletions: 0, binary: false, truncated: preview.truncated };
      }
      const base = options.group === "index" ? ["--cached"]
        : options.group ? []
        : (await run("git", [...GIT_READ_FLAGS, "rev-parse", "--verify", "HEAD"], root, 6)).code === 0 ? ["HEAD"] : ["--cached"];
      const diffArgs = [...GIT_READ_FLAGS, "diff", ...base, "--no-ext-diff", "--no-textconv", "--no-color", "--", filePath];
      const diffRes = await run("git", diffArgs, root, 15);
      if (diffRes.code !== 0) throw new Error(diffRes.stderr.trim() || "Cannot read Git diff.");
      const rawDiff = diffRes.stdout;
      if (/^Binary files .* differ$/m.test(rawDiff)) return { path: filePath, diff: "Binary file changed", additions: 0, deletions: 0, binary: true, truncated: false };
      const rawBytes = Buffer.byteLength(rawDiff, "utf8"), truncated = rawBytes > MAX_PREVIEW_BYTES;
      const diff = truncated ? Buffer.from(rawDiff, "utf8").subarray(0, MAX_PREVIEW_BYTES).toString("utf8") : rawDiff;
      let additions = 0, deletions = 0;
      for (const line of rawDiff.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
        else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
      }
      return { path: filePath, diff, additions, deletions, binary: false, truncated };
    },
  };
}
