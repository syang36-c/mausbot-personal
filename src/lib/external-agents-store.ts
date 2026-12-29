import { markOf, topMark, type Mark } from "./sidebar-attention";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { newTerminalTab, saveHerdrLayout } from "./herdr-layout";
import { t } from "@/lib/i18n";
import { listenExternalAgentEvents, livePhase } from "@/lib/live-events";
import { backgroundRead } from "@/lib/background-reads";
import { api } from "@/state/api";
import { sameJson } from "@/state/same-json";
import { keepSidebarMode, keepWorkspacePlace, NO_SPACE, readSidebarMode, readWorkspacePlace, type SidebarWorkspaceMode } from "./workspace-place";
import {
  cleanExternalAgentSpace, cleanExternalAgentTitle, DEFAULT_EXTERNAL_DESKTOP_PROVIDERS,
  externalAgentMachineName, extractExternalAgentFolder, humanizeExternalProgram, isCoordinatorDown, isLiveExternalAgent,
  type ExternalAgentAttention, type ExternalAgentDetail, type ExternalAgentMachineInfo, type ExternalAgentRecord,
  type ExternalAgentProject, type ExternalAgentSource, type ExternalAgentsListResponse, type ExternalAgentStep,
  type ExternalDesktopProvidersConfig,
} from "../../shared/external-agents";
import { collectHerdrLeafPanes, detachHerdrAgentPane, findHerdrAgentPane, herdrAgentsOutsideTabs, type HerdrLeafPane, type HerdrSpace, type HerdrTab, type HerdrWorkspaceSnapshot } from "../../shared/herdr-workspace-types";

export type { SidebarWorkspaceMode };

export const EXTERNAL_SOURCE_PRIORITY: Record<ExternalAgentSource, number> = {
  herdr: 0,
  "agy-desktop": 1,
  "claude-standalone": 2,
  "codex-standalone": 3,
};

export const EXTERNAL_ATTENTION_PRIORITY: Record<ExternalAgentAttention, number> = {
  blocked: 0,
  working: 1,
  done: 2,
  error: 3,
  idle: 4,
  finished: 5,
};

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function compareExternalAgents(a: ExternalAgentRecord, b: ExternalAgentRecord): number {
  if (a.coordinator !== b.coordinator) return a.coordinator ? -1 : 1;
  const liveDiff = Number(isLiveExternalAgent(b)) - Number(isLiveExternalAgent(a));
  if (liveDiff !== 0) return liveDiff;
  const attDiff = EXTERNAL_ATTENTION_PRIORITY[a.attention] - EXTERNAL_ATTENTION_PRIORITY[b.attention];
  if (attDiff !== 0) return attDiff;
  const srcDiff = EXTERNAL_SOURCE_PRIORITY[a.source] - EXTERNAL_SOURCE_PRIORITY[b.source];
  if (srcDiff !== 0) return srcDiff;
  return b.updatedAt.localeCompare(a.updatedAt);
}

export function statusLabelForAgent(attention: ExternalAgentAttention): string {
  if (attention === "blocked") return t("externalAgents.status.blocked");
  if (attention === "working") return t("externalAgents.status.working");
  if (attention === "done") return t("externalAgents.status.done");
  if (attention === "error") return t("externalAgents.status.error");
  if (attention === "finished") return t("externalAgents.status.finished");
  return t("externalAgents.status.idle");
}

function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tok`;
  return `${tokens} tok`;
}

export function projectFolderForAgent(agent: ExternalAgentRecord): string | null {
  const fromCwd = extractExternalAgentFolder(agent.cwd, agent.workspace);
  if (fromCwd && !UUID_LIKE_RE.test(fromCwd)) return fromCwd;
  const fromSpace = cleanExternalAgentSpace(agent.space);
  if (fromSpace && !UUID_LIKE_RE.test(fromSpace)) return fromSpace;
  return null;
}

/** A row's title under its folder: the agent's own title without the folder in it, or the program's name when the title
 * says nothing but the folder or herdr's placeholder (`antigravity (wsl/t1bx)`). */
export function compactSidebarRowTitle(
  agent: ExternalAgentRecord,
  folder: string | null,
): string {
  if (agent.coordinator) return agent.named ? agent.title : t("externalAgents.coordinator.name");
  if (agent.successorOf) return t("externalAgents.handover.next");
  const base = cleanExternalAgentTitle(agent);
  const shell = humanizeExternalProgram(agent.program) === "Terminal";
  const placeholder = /^(\S+) \((?:[\w.-]+\/)?(t\d[0-9a-z]*)\)$/.exec(base);
  const isPlaceholder = placeholder !== null
    && (placeholder[1]!.toLowerCase() === agent.program?.toLowerCase() || agent.terminalId?.split("/").at(-1) === placeholder[2]);
  if (isPlaceholder || (shell && /^Terminal( · |$)/.test(base)) || (folder && base.toLowerCase() === folder.toLowerCase())) {
    return shell ? t("engineSetup.terminal") : humanizeExternalProgram(agent.program);
  }
  if (!folder) return base;
  const suffix = ` · ${folder}`;
  if (base.length > suffix.length && base.toLowerCase().endsWith(suffix.toLowerCase())) {
    return base.slice(0, base.length - suffix.length).trim();
  }
  const prefix = `${folder} · `;
  if (base.length > prefix.length && base.toLowerCase().startsWith(prefix.toLowerCase())) {
    return base.slice(prefix.length).trim();
  }
  return base;
}

/** The name its rename box opens with: none for a coordinator nobody has named. */
export const nameToEdit = (agent: ExternalAgentRecord): string => (agent.coordinator && !agent.named ? "" : agent.title);

export interface AgentDisplayInfo {
  title: string;
  subtitle: string;
  placeLabel: string;
  folder: string | null;
  statusLabel: string;
}

/** Humanized display metadata with zero raw wsl/sp... or UUID hashes. */
export function formatAgentDisplay(agent: ExternalAgentRecord, advanced: boolean): AgentDisplayInfo {
  const title = compactSidebarRowTitle(agent, null);
  const folder = projectFolderForAgent(agent);
  const placeLabel =
    agent.source === "agy-desktop"
      ? "AGY"
      : agent.machine === "wsl"
        ? "WSL"
        : "Windows";
  const statusLabel = statusLabelForAgent(agent.attention);
  const parts: string[] = [placeLabel];
  if (folder && !title.toLowerCase().includes(folder.toLowerCase())) {
    parts.push(folder);
  }
  parts.push(statusLabel);
  if (advanced && typeof agent.tokensUsed === "number" && agent.tokensUsed > 0) {
    parts.push(compactTokens(agent.tokensUsed));
  }
  return {
    title,
    subtitle: parts.join(" · "),
    placeLabel,
    folder,
    statusLabel,
  };
}

export function normalizeWorkspaceMachineBucket(machine: string | undefined): string {
  const raw = String(machine ?? "").trim().toLowerCase();
  if (!raw || raw === "local" || raw === "win32") return "win32";
  if (raw === "wsl") return "wsl";
  return String(machine ?? "").trim();
}

/**
 * Deterministic 4-pass Space resolver so two Spaces sharing a repo folder (e.g. `storagent 子代理`
 * and `StoraGent`) never steal each other's terminals via `cwd` fallback.
 */
export function resolveSpaceForAgent(
  agent: ExternalAgentRecord,
  spaces: readonly HerdrSpace[],
): HerdrSpace | undefined {
  // Pass 1: Exact mounted pane match (agentId or terminalId)
  const byPane = spaces.find((s) => findHerdrAgentPane(s.tabs, agent));
  if (byPane) return byPane;

  // Pass 2: Exact Space ID match (e.g. wsl/sp62a26465...)
  if (agent.space) {
    const byId = spaces.find((s) => s.id === agent.space);
    if (byId) return byId;
  }

  // Pass 3: Exact Space name / rawName match on the same machine (Herdr terminals only)
  const agentBucket = normalizeWorkspaceMachineBucket(externalAgentMachineName(agent));
  if (agent.source === "herdr" && agent.space) {
    const byName = spaces.find(
      (s) =>
        normalizeWorkspaceMachineBucket(s.machine) === agentBucket &&
        (s.name === agent.space || s.rawName === agent.space),
    );
    if (byName) return byName;
  }

  // Pass 4: cwd fallback ONLY for active non-Herdr sessions (never Herdr terminals!)
  if (agent.source !== "herdr" && agent.cwd) {
    const normAgentCwd = agent.cwd.replace(/[\\/]+$/, "");
    if (normAgentCwd) {
      return spaces.find(
        (s) =>
          normalizeWorkspaceMachineBucket(s.machine) === agentBucket &&
          Boolean(s.cwd) &&
          s.cwd.replace(/[\\/]+$/, "") === normAgentCwd,
      );
    }
  }
  return undefined;
}

export interface SpaceHit { space: HerdrSpace; agent?: ExternalAgentRecord }

/** The spaces and the terminals in them that `q`, in lower case, names; a coordinator goes by its space's name too. Every
 * space, and no terminal, when `q` is empty. Names that begin with `q` come first. */
export function findInSpaces(q: string, agents: readonly ExternalAgentRecord[], spaces: readonly HerdrSpace[]): SpaceHit[] {
  const hits: SpaceHit[] = spaces.filter((space) => `${space.name} ${space.cwd}`.toLowerCase().includes(q)).map((space) => ({ space }));
  if (!q) return hits;
  const matched = new Set(hits.map(({ space }) => space));
  for (const agent of agents) {
    if (agent.source !== "herdr" || !isLiveExternalAgent(agent) || isExternalAgentTombstoned(agent.id)) continue;
    const space = resolveSpaceForAgent(agent, spaces);
    if (space && (`${compactSidebarRowTitle(agent, null)} ${agent.title}`.toLowerCase().includes(q) || (agent.coordinator && matched.has(space)))) hits.push({ space, agent });
  }
  const later = ({ space, agent }: SpaceHit) => Number(!(agent ? compactSidebarRowTitle(agent, null) : space.name).toLowerCase().startsWith(q));
  return hits.sort((a, b) => later(a) - later(b));
}

const TOMBSTONE_TTL_MS = 15_000;
const recentlyClosedAgentIds = new Map<string, number>();

export function isExternalAgentTombstoned(agentId: string, nowMs = Date.now()): boolean {
  const exp = recentlyClosedAgentIds.get(agentId);
  if (exp === undefined) return false;
  if (nowMs >= exp) {
    recentlyClosedAgentIds.delete(agentId);
    return false;
  }
  return true;
}

export function clearExternalAgentTombstonesForTests(): void { recentlyClosedAgentIds.clear(); }

/**
 * The workspace tab's Agents: anything running or waiting, plus the terminals MausBot opened in a Space,
 * which are the only rows that stay listed once they go quiet.
 */
export function filterWorkspaceSidebarAgents(
  agents: readonly ExternalAgentRecord[],
  spaces: readonly HerdrSpace[],
): ExternalAgentRecord[] {
  const nowMs = Date.now();
  const mountedAgentIds = new Set<string>();
  const mountedTerminalIds = new Set<string>();
  for (const space of spaces) {
    for (const tab of space.tabs) {
      for (const leaf of collectHerdrLeafPanes(tab.root)) {
        if (leaf.agentId) mountedAgentIds.add(leaf.agentId);
        if (leaf.terminalId) mountedTerminalIds.add(leaf.terminalId);
      }
    }
  }

  return agents.filter((agent) => {
    if (isExternalAgentTombstoned(agent.id, nowMs) || agent.attention === "finished" || !isInWorkspaceSpace(agent, spaces)) return false;
    if (agentMark(agent)) return true;
    return mountedAgentIds.has(agent.id) || (Boolean(agent.terminalId) && mountedTerminalIds.has(agent.terminalId!));
  });
}

/** What the projects tab lists: this computer's terminals in no space, and each desktop app's conversations once it is
 * connected here. */
export function isProjectTabAgent(agent: ExternalAgentRecord, spaces: readonly HerdrSpace[], providers: ExternalDesktopProvidersConfig): boolean {
  return (agent.source === "herdr" && !isInWorkspaceSpace(agent, spaces))
    || (agent.source === "agy-desktop" && providers.agyDesktop)
    || (agent.source === "codex-standalone" && providers.codexDesktop)
    || (agent.source === "claude-standalone" && providers.claudeDesktop);
}

export function isInWorkspaceSpace(agent: ExternalAgentRecord, spaces: readonly HerdrSpace[]): boolean {
  return agent.source === "herdr" && Boolean(resolveSpaceForAgent(agent, spaces));
}

/** One waiting on an answer or stopped by an error needs the person; a finished one asks for nothing. */
export const agentMark = ({ attention }: Pick<ExternalAgentRecord, "attention">): Mark =>
  markOf({ needs: attention === "blocked" || attention === "error", working: attention === "working" });

/** The coordinator that started this terminal, itself or through ones it started. One whose program has left a bare shell
 * coordinates nothing. */
export function coordinatorOf(agent: ExternalAgentRecord, agents: readonly ExternalAgentRecord[]): ExternalAgentRecord | undefined {
  if (agent.coordinator) return undefined;
  const seen = new Set<string>();
  let up: ExternalAgentRecord | undefined = agent;
  while (up?.parent && !seen.has(up.id)) {
    seen.add(up.id);
    const { parent }: ExternalAgentRecord = up;
    up = agents.find((a) => a.id === parent);
    if (up?.coordinator && !isCoordinatorDown(up)) return up;
  }
  return undefined;
}

export interface SpaceTerminal {
  agent: ExternalAgentRecord;
  /** The space's coordinator, when this is its work: the sidebar lists it only in a search. */
  lead?: ExternalAgentRecord;
  /** The tab whose split it shares with others. */
  split?: HerdrTab;
  minimized: boolean;
}

/** The space's terminals in its own order: its coordinator first with the split it is in, then tab by tab and pane by
 * pane, then those no tab holds. A pane whose terminal has ended keeps its row, which is what closes it; one whose
 * terminal `everyAgent` still has is in another space, and its row is there. */
export function spaceTerminals(space: HerdrSpace, agents: readonly ExternalAgentRecord[], everyAgent: readonly ExternalAgentRecord[]): SpaceTerminal[] {
  const listed = new Set<string>();
  const led = (agent: ExternalAgentRecord): Pick<SpaceTerminal, "lead"> => {
    const lead = coordinatorOf(agent, everyAgent);
    return lead && agents.includes(lead) ? { lead } : {};
  };
  const inLeaf = (leaf: HerdrLeafPane) => (a: ExternalAgentRecord) => a.id === leaf.agentId || (Boolean(leaf.terminalId) && a.terminalId === leaf.terminalId);
  const byTab = space.tabs.map((tab) => {
    const leaves = collectHerdrLeafPanes(tab.root);
    return leaves.flatMap((leaf): SpaceTerminal[] => {
      const agent = agents.find(inLeaf(leaf))
        ?? (leaf.agentId && !isExternalAgentTombstoned(leaf.agentId) && !everyAgent.some(inLeaf(leaf)) ? endedTerminal(leaf.agentId, leaf, tab, space) : null);
      if (!agent || listed.has(agent.id)) return [];
      listed.add(agent.id);
      return [{ agent, ...led(agent), ...(leaves.length > 1 ? { split: tab } : {}), minimized: Boolean(leaf.minimized) }];
    });
  });
  const minimized = herdrAgentsOutsideTabs(space.tabs, agents).filter(isLiveExternalAgent)
    .sort((a, b) => (a.terminalId ?? a.id).localeCompare(b.terminalId ?? b.id, "en", { numeric: true }))
    .map((agent): SpaceTerminal[] => [{ agent, ...led(agent), minimized: !agent.successorOf }]);
  const lead = (row: SpaceTerminal) => Number(!row.agent.coordinator);
  return [...byTab, ...minimized].filter((rows) => rows.length > 0)
    .map((rows) => rows.sort((a, b) => lead(a) - lead(b)))
    .sort((a, b) => lead(a[0]!) - lead(b[0]!)).flat();
}

function endedTerminal(id: string, leaf: HerdrLeafPane, tab: HerdrTab, space: HerdrSpace): ExternalAgentRecord {
  return {
    id, source: "herdr", machine: space.machine === "win32" ? "win32" : "wsl", program: "shell",
    title: tab.named && tab.root === leaf ? tab.title : "", attention: "finished", space: space.id, updatedAt: "",
    ...(leaf.terminalId ? { terminalId: leaf.terminalId } : {}), canSend: false, canKeys: false, canInterrupt: false,
  };
}

export const agentsMark = (agents: readonly Pick<ExternalAgentRecord, "attention">[]): Mark => topMark(agents.map(agentMark));

function readInitialAtelierOpen(): boolean {
  try {
    if (typeof window !== "undefined" && window.location) {
      const params = new URLSearchParams(window.location.search);
      return params.get("atelier") === "1" || window.location.hash === "#atelier";
    }
  } catch { /* ignore */ }
  return false;
}
function stripAtelierUrlParam(): void {
  try {
    if (typeof window === "undefined" || !window.location || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has("atelier")) { url.searchParams.delete("atelier"); changed = true; }
    if (url.hash === "#atelier") { url.hash = ""; changed = true; }
    if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  } catch { /* ignore */ }
}
let agentAtelierOpen = readInitialAtelierOpen();
let projectDialogRequest: { kind?: "bot" | "agy" | "codex" | "claude" | "shell"; cwd?: string; machine?: string; name?: string } | null = null;
let sidebarWorkspaceMode: SidebarWorkspaceMode = readSidebarMode();
let { agentId: selectedExternalAgentId, spaceId: selectedWorkspaceSpaceId } = readWorkspacePlace();
const selectionListeners = new Set<() => void>();

const subscribeSelection = (cb: () => void) => { selectionListeners.add(cb); return () => selectionListeners.delete(cb); };
function emitSelectionChange(): void {
  keepWorkspacePlace({ spaceId: selectedWorkspaceSpaceId, agentId: selectedExternalAgentId });
  for (const listener of selectionListeners) listener();
}

export function getSidebarWorkspaceMode(): SidebarWorkspaceMode { return sidebarWorkspaceMode; }

export function setSidebarWorkspaceMode(mode: SidebarWorkspaceMode): void {
  if (sidebarWorkspaceMode === mode) return;
  sidebarWorkspaceMode = mode;
  keepSidebarMode(mode);
  emitSelectionChange();
}

export function getAgentAtelierOpen(): boolean { return agentAtelierOpen; }

export function openAgentAtelier(): void {
  if (agentAtelierOpen) return;
  agentAtelierOpen = true;
  emitSelectionChange();
}

export function closeAgentAtelier(): void {
  if (!agentAtelierOpen) return;
  agentAtelierOpen = false;
  stripAtelierUrlParam();
  emitSelectionChange();
}

export function toggleAgentAtelier(): void {
  if (agentAtelierOpen) {
    closeAgentAtelier();
  } else {
    openAgentAtelier();
  }
}

export function useAgentAtelierOpen(): boolean {
  return useSyncExternalStore(subscribeSelection, () => agentAtelierOpen, () => false);
}

export function openNewProjectSessionDialog(opts: { kind?: "bot" | "agy" | "codex" | "claude" | "shell"; cwd?: string; machine?: string; name?: string } = {}): void {
  projectDialogRequest = { ...opts };
  emitSelectionChange();
}

export function closeNewProjectSessionDialog(): void {
  if (!projectDialogRequest) return;
  projectDialogRequest = null;
  emitSelectionChange();
}

export function useProjectSessionDialogRequest() {
  return useSyncExternalStore(subscribeSelection, () => projectDialogRequest, () => null);
}

export function useSidebarWorkspaceMode(): SidebarWorkspaceMode {
  return useSyncExternalStore(subscribeSelection, () => sidebarWorkspaceMode, () => "bots");
}

export function getSelectedExternalAgentId(): string | null { return selectedExternalAgentId; }

export function getSelectedWorkspaceSpaceId(): string | null { return selectedWorkspaceSpaceId; }

export function selectExternalAgent(id: string | null): void {
  const wasAtelier = agentAtelierOpen;
  if (wasAtelier) { agentAtelierOpen = false; stripAtelierUrlParam(); }
  const nextSpaceId = id === null ? selectedWorkspaceSpaceId : null;
  // Only a terminal that sits in a space belongs to the spaces tab; one in a project leaves the sidebar where it is.
  const agent = id === null ? undefined : snapshot.agents.find((a) => a.id === id);
  const shouldSwitchWorkspace = Boolean(agent && isInWorkspaceSpace(agent, snapshot.spaces)) && sidebarWorkspaceMode !== "workspace";
  if (selectedExternalAgentId === id && selectedWorkspaceSpaceId === nextSpaceId && !shouldSwitchWorkspace && !wasAtelier) return;
  selectedExternalAgentId = id;
  if (id !== null) selectedWorkspaceSpaceId = null;
  if (shouldSwitchWorkspace) {
    sidebarWorkspaceMode = "workspace";
    keepSidebarMode("workspace");
  }
  emitSelectionChange();
}

export function selectWorkspaceSpace(spaceId: string | null, preferredAgentId?: string | null): void {
  const wasAtelier = agentAtelierOpen;
  if (wasAtelier) { agentAtelierOpen = false; stripAtelierUrlParam(); }
  const nextAgent = preferredAgentId === undefined ? selectedExternalAgentId : preferredAgentId;
  const modeChanged = spaceId !== null && sidebarWorkspaceMode !== "workspace";
  if (selectedWorkspaceSpaceId === spaceId && selectedExternalAgentId === nextAgent && !modeChanged && !wasAtelier) return;
  selectedWorkspaceSpaceId = spaceId;
  selectedExternalAgentId = nextAgent;
  if (spaceId !== null && sidebarWorkspaceMode !== "workspace") {
    sidebarWorkspaceMode = "workspace";
    keepSidebarMode("workspace");
  }
  emitSelectionChange();
}

/** Opens a space where its work is told: at its coordinator, if it has one. */
export function openWorkspaceSpace(spaceId: string): void {
  const lead = snapshot.agents.find((a) => a.coordinator && isLiveExternalAgent(a) && resolveSpaceForAgent(a, snapshot.spaces)?.id === spaceId);
  if (lead) revealWorkspaceAgent(spaceId, lead.id); else selectWorkspaceSpace(spaceId, null);
}

export function clearWorkspaceSelection(): void {
  const wasAtelier = agentAtelierOpen;
  if (wasAtelier) { agentAtelierOpen = false; stripAtelierUrlParam(); }
  if (selectedExternalAgentId === null && selectedWorkspaceSpaceId === null && !wasAtelier) return;
  selectedExternalAgentId = null;
  selectedWorkspaceSpaceId = null;
  emitSelectionChange();
}

let agentToReveal: string | null = null;

export function revealWorkspaceAgent(spaceId: string | null, agentId: string): void {
  agentToReveal = agentId;
  selectWorkspaceSpace(spaceId, agentId);
  emitSelectionChange();
}

export function getAgentToReveal(): string | null { return agentToReveal; }

export function useAgentToReveal(): string | null {
  return useSyncExternalStore(subscribeSelection, getAgentToReveal, () => null);
}

export function agentRevealed(): void {
  if (agentToReveal === null) return;
  agentToReveal = null;
  emitSelectionChange();
}

let agentToRestore: string | null = null;

/** Opens the space and asks its stage to put a minimized terminal back beside the panes on it. */
export function restoreWorkspaceAgent(spaceId: string, agentId: string): void {
  agentToRestore = agentId;
  selectWorkspaceSpace(spaceId, selectedWorkspaceSpaceId === spaceId ? undefined : null);
  emitSelectionChange();
}

export function useAgentToRestore(): string | null {
  return useSyncExternalStore(subscribeSelection, () => agentToRestore, () => null);
}

export function agentRestored(): void {
  if (agentToRestore === null) return;
  agentToRestore = null;
  emitSelectionChange();
}

/** The terminals the space view has on screen, by agent id, and the one among them that has the focus. */
export interface StagePanes { shown: readonly string[]; focused: string | null }
let stagePanes: StagePanes | null = null;

export function setStagePanes(next: StagePanes | null): void {
  if (sameJson(stagePanes, next)) return;
  stagePanes = next;
  emitSelectionChange();
}

/** Null while no space view is open. */
export function useStagePanes(): StagePanes | null {
  return useSyncExternalStore(subscribeSelection, () => stagePanes, () => null);
}

let terminalsListed = false;

/** Whether the sidebar lists the open space's terminals; while it does not, the space view draws them as tabs. */
export function setTerminalsListed(listed: boolean): void {
  if (terminalsListed === listed) return;
  terminalsListed = listed;
  emitSelectionChange();
}

export function useTerminalsListed(): boolean {
  return useSyncExternalStore(subscribeSelection, () => terminalsListed, () => false);
}

export function useSelectedExternalAgentId(): string | null {
  return useSyncExternalStore(subscribeSelection, () => selectedExternalAgentId, () => null);
}

export function useSelectedWorkspaceSpaceId(): string | null {
  return useSyncExternalStore(subscribeSelection, () => selectedWorkspaceSpaceId, () => null);
}

export function hasWorkspaceSelection(): boolean { return Boolean(selectedExternalAgentId || selectedWorkspaceSpaceId); }

export function useHasWorkspaceSelection(): boolean {
  return useSyncExternalStore(subscribeSelection, () => Boolean(selectedExternalAgentId || selectedWorkspaceSpaceId), () => false);
}

export function resolveStoreFallbackPollMs(sseConnected: boolean): number {
  return sseConnected ? 30_000 : 12_000;
}

interface Snapshot {
  agents: ExternalAgentRecord[]; agyProjects: ExternalAgentProject[]; spaces: HerdrSpace[]; machines: ExternalAgentMachineInfo[];
  providers: ExternalDesktopProvidersConfig;
  herdrConnected: boolean; agyConnected: boolean; available: boolean; loading: boolean;
  /** The last read of the list failed: what is shown may be missing or out of date. */
  loadFailed: boolean;
  /** The spaces have been read, so one that is missing is not there. */
  spacesRead: boolean;
}
let snapshot: Snapshot = {
  agents: [], agyProjects: [], spaces: [], machines: [], providers: { ...DEFAULT_EXTERNAL_DESKTOP_PROVIDERS },
  herdrConnected: false, agyConnected: false, available: false, loading: true, loadFailed: false, spacesRead: false,
};

const subscribers = new Set<() => void>();
let unsubEvents: (() => void) | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let providersInflight: Promise<void> | null = null;
let spacesInflight: Promise<void> | null = null;
let spacesRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function publish(changes: Partial<Snapshot>) {
  if ((Object.keys(changes) as (keyof Snapshot)[]).every(key => changes[key] === snapshot[key])) return;
  snapshot = { ...snapshot, ...changes };
  const heir = changes.agents?.find(({ formers }) => formers?.some(({ id }) => id === selectedExternalAgentId));
  if (heir) { selectedExternalAgentId = heir.id; emitSelectionChange(); }
  for (const sub of subscribers) sub();
}

function shareRows<T>(previous: T[], incoming: T[], key: keyof T): T[] {
  const known = new Map(previous.map(row => [row[key], row]));
  const rows = incoming.map(row => {
    const old = known.get(row[key]);
    return old && sameJson(old, row) ? old : row;
  });
  return rows.length === previous.length && rows.every((row, i) => row === previous[i]) ? previous : rows;
}

function listedAgents(agents: ExternalAgentRecord[]) {
  const now = Date.now();
  for (const id of recentlyClosedAgentIds.keys()) isExternalAgentTombstoned(id, now);
  return shareRows(snapshot.agents, agents.filter(a => !recentlyClosedAgentIds.has(a.id)), "id");
}

export async function refreshWorkspaceSpaces(): Promise<void> {
  if (spacesInflight) return spacesInflight;
  const before = layoutsSaved;
  spacesInflight = Promise.all([
    backgroundRead<HerdrWorkspaceSnapshot>("/api/external-agents/spaces").catch(() => null),
    backgroundRead<{ machines?: ExternalAgentMachineInfo[] }>("/api/external-agents/machines").catch(() => null),
  ])
    .then(([spacesRes, machinesRes]) => {
      if (spacesRes?.spaces || machinesRes?.machines) {
        // A list read before a layout change was saved would take that change off the screen again.
        const current = !layoutsSaving && before === layoutsSaved;
        if (!current) scheduleWorkspaceSpacesRefresh();
        const spaces = spacesRes?.spaces && current ? shareRows(snapshot.spaces, spacesRes.spaces, "id") : snapshot.spaces;
        const machines = machinesRes?.machines ? shareRows(snapshot.machines, machinesRes.machines, "name") : snapshot.machines;
        publish({ spaces, machines, available: snapshot.available || spaces.length > 0, spacesRead: snapshot.spacesRead || Boolean(spacesRes?.spaces) });
      }
    })
    .finally(() => { spacesInflight = null; });
  return spacesInflight;
}

function scheduleWorkspaceSpacesRefresh(): void {
  if (spacesRefreshTimer) return;
  spacesRefreshTimer = setTimeout(() => {
    spacesRefreshTimer = null;
    if (subscribers.size > 0 && (snapshot.available || sidebarWorkspaceMode === "workspace")) {
      void refreshWorkspaceSpaces();
    }
  }, 350);
}

export function upsertWorkspaceSpace(space: HerdrSpace): HerdrSpace {
  const idx = snapshot.spaces.findIndex(s => s.id === space.id);
  const current = snapshot.spaces[idx];
  if (current && sameJson(current, space)) return current;
  const spaces = [...snapshot.spaces];
  spaces[idx < 0 ? spaces.length : idx] = space;
  publish({ spaces, available: true });
  return space;
}

let layoutsSaving = 0, layoutsSaved = 0;

export async function saveWorkspaceSpaceTabs(space: HerdrSpace, tabs: HerdrTab[], activeTabId?: string) {
  layoutsSaving++;
  const optimistic = upsertWorkspaceSpace({ ...space, tabs, activeTabId: activeTabId ?? space.activeTabId });
  try {
    const saved = await saveHerdrLayout(space, tabs, activeTabId).finally(() => { layoutsSaving--; layoutsSaved++; });
    if (saved && snapshot.spaces.includes(optimistic)) upsertWorkspaceSpace(saved);
    return saved;
  } catch (error) {
    await refreshWorkspaceSpaces();
    throw error;
  }
}

/** A herdr terminal can go to another Space on its own machine: each machine keeps its own Spaces. */
export function canMoveAgentToSpace(agent: ExternalAgentRecord, target: HerdrSpace, spaces: readonly HerdrSpace[]): boolean {
  return agent.source === "herdr" && Boolean(agent.terminalId) && !agent.coordinator && !agent.successorOf && !agent.dispatched
    && normalizeWorkspaceMachineBucket(externalAgentMachineName(agent)) === normalizeWorkspaceMachineBucket(target.machine)
    && resolveSpaceForAgent(agent, spaces)?.id !== target.id;
}

/** Moves the agent's pane into a new tab of `target`, adding it there before taking it out of its old Space; what a
 * coordinator had opened has no pane to move. */
export async function moveAgentToSpace(agent: ExternalAgentRecord, target: HerdrSpace): Promise<void> {
  const spaces = snapshot.spaces;
  if (!canMoveAgentToSpace(agent, target, spaces)) return;
  const source = resolveSpaceForAgent(agent, spaces);
  const detached = source ? detachHerdrAgentPane(source.tabs, agent.id, agent.terminalId) : null;
  const fresh = newTerminalTab(target, agent);
  const tab: HerdrTab = { ...fresh, root: detached?.leaf ?? fresh.root };
  if (!agent.dispatched) await saveWorkspaceSpaceTabs(target, [...target.tabs, tab], tab.id);
  await api(`/api/external-agents/${encodeURIComponent(agent.id)}/label`, {
    method: "POST", body: JSON.stringify({ space: target.id, ...(agent.dispatched ? {} : { tab: tab.id }) }),
  });
  if (source && detached) {
    const activeTabId = detached.tabs.some((t) => t.id === source.activeTabId) ? source.activeTabId : detached.tabs[0]?.id;
    await saveWorkspaceSpaceTabs(source, detached.tabs, activeTabId);
  }
  if (selectedExternalAgentId === agent.id) selectWorkspaceSpace(target.id, agent.id);
  await refreshWorkspaceSpaces();
}

export function upsertExternalAgentSnapshot(updated: ExternalAgentRecord): void {
  if (isExternalAgentTombstoned(updated.id)) return;
  const idx = snapshot.agents.findIndex(a => a.id === updated.id);
  const current = snapshot.agents[idx];
  if (current && sameJson(current, updated)) return;
  if (!current || current.cwd !== updated.cwd || current.space !== updated.space || current.tab !== updated.tab) {
    scheduleWorkspaceSpacesRefresh();
  }
  const agents = current ? snapshot.agents.slice() : [updated, ...snapshot.agents];
  if (current) agents[idx] = updated;
  publish({ agents, available: true, loading: false });
}

const OPENED_CONVERSATIONS = 20;
const openedConversations = new Map<string, ExternalAgentDetail>();

/** What a terminal's conversation last held, shown at once when it is opened again. Never its screen: an old prompt must not be answered. */
export const openedConversation = (agentId: string): ExternalAgentDetail | undefined => openedConversations.get(agentId);

export function keepOpenedConversation(agentId: string, { screenText: _screen, ...detail }: ExternalAgentDetail): void {
  openedConversations.delete(agentId);
  openedConversations.set(agentId, detail);
  if (openedConversations.size > OPENED_CONVERSATIONS) openedConversations.delete(openedConversations.keys().next().value!);
}

function removeAgent(agentId: string) {
  openedConversations.delete(agentId);
  const agents = snapshot.agents.filter(a => a.id !== agentId);
  if (agents.length !== snapshot.agents.length) publish({ agents });
}

export function removeExternalAgentOptimistically(agentId: string): void {
  recentlyClosedAgentIds.set(agentId, Date.now() + TOMBSTONE_TTL_MS);
  if (selectedExternalAgentId === agentId) {
    selectedExternalAgentId = null;
    emitSelectionChange();
  }
  removeAgent(agentId);
}

/** Names a terminal; an empty or unchanged name saves nothing. */
export async function renameExternalAgent(agent: ExternalAgentRecord, name: string): Promise<void> {
  const title = name.trim();
  if (!title || title === agent.title) return;
  upsertExternalAgentSnapshot({ ...agent, title, named: true });
  try {
    await api(`/api/external-agents/${encodeURIComponent(agent.id)}/label`, { method: "POST", body: JSON.stringify({ title }) });
    await fetchSnapshot();
    await refreshWorkspaceSpaces();
  } catch (cause) {
    upsertExternalAgentSnapshot(agent);
    throw cause;
  }
}

/** Hides the terminal's row at once and closes it. A failed close shows the row again from a fresh read, then rethrows. */
export async function closeExternalAgent(agentId: string): Promise<void> {
  removeExternalAgentOptimistically(agentId);
  try {
    await api(`/api/external-agents/${encodeURIComponent(agentId)}/close`, { method: "POST", body: "{}" });
  } catch (error) {
    recentlyClosedAgentIds.delete(agentId);
    await fetchSnapshot();
    throw error;
  }
}

/** Takes a deleted space off the list; the next one opens in its place. */
export function removeWorkspaceSpace(spaceId: string): void {
  const at = snapshot.spaces.findIndex(s => s.id === spaceId);
  const spaces = snapshot.spaces.filter(s => s.id !== spaceId);
  if (spaces.length !== snapshot.spaces.length) publish({ spaces });
  if (selectedWorkspaceSpaceId === spaceId) openWorkspaceSpace((spaces[at] ?? spaces.at(-1))?.id ?? NO_SPACE);
}

function publishProviders(providers: ExternalDesktopProvidersConfig) {
  if (!sameJson(snapshot.providers, providers)) publish({ providers });
}

function normalizeProviders(raw: Partial<ExternalDesktopProvidersConfig> | undefined): ExternalDesktopProvidersConfig {
  return {
    agyDesktop: typeof raw?.agyDesktop === "boolean" ? raw.agyDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.agyDesktop,
    codexDesktop: typeof raw?.codexDesktop === "boolean" ? raw.codexDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.codexDesktop,
    claudeDesktop: typeof raw?.claudeDesktop === "boolean" ? raw.claudeDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.claudeDesktop,
  };
}

async function fetchDesktopProviders(): Promise<void> {
  if (providersInflight) return providersInflight;
  providersInflight = backgroundRead<{ providers?: Partial<ExternalDesktopProvidersConfig> }>("/api/external-agents/providers")
    .then((res) => {
      if (res?.providers) publishProviders(normalizeProviders(res.providers));
    })
    .catch(() => {})
    .finally(() => { providersInflight = null; });
  return providersInflight;
}

/** Throws, with the previous choice put back, when the server does not save it. */
export async function updateExternalDesktopProviders(patch: Partial<ExternalDesktopProvidersConfig>): Promise<ExternalDesktopProvidersConfig> {
  const previous = snapshot.providers;
  const optimistic = normalizeProviders({ ...previous, ...patch });
  publishProviders(optimistic);
  try {
    const res = await api<{ ok?: boolean; providers?: Partial<ExternalDesktopProvidersConfig> }>("/api/external-agents/providers", {
      method: "POST",
      body: JSON.stringify(patch),
    });
    const saved = res?.providers ? normalizeProviders(res.providers) : optimistic;
    publishProviders(saved);
    await fetchSnapshot();
    return saved;
  } catch (cause) {
    publishProviders(previous);
    throw cause;
  }
}

async function fetchSnapshot(): Promise<void> {
  if (inflight) return inflight;
  inflight = backgroundRead<ExternalAgentsListResponse>("/api/external-agents")
    .then((res) => {
      if (res && Array.isArray(res.agents)) {
        const available = res.agents.length > 0 || Boolean(res.herdrConnected) || Boolean(res.agyConnected) || snapshot.spaces.length > 0;
        publish({
          agents: listedAgents(res.agents), agyProjects: shareRows(snapshot.agyProjects, res.agyProjects ?? [], "id"),
          herdrConnected: Boolean(res.herdrConnected), agyConnected: Boolean(res.agyConnected), available, loading: false, loadFailed: false,
        });
        if (available || sidebarWorkspaceMode === "workspace") void refreshWorkspaceSpaces();
      } else {
        publish({ loading: false, loadFailed: true });
      }
    })
    .catch(() => publish({ loading: false, loadFailed: true }))
    .finally(() => { inflight = null; });
  return inflight;
}

function scheduleFallbackPoll(): void {
  if (pollTimer || subscribers.size === 0) return;
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    if (subscribers.size === 0) return;
    await fetchSnapshot();
    scheduleFallbackPoll();
  }, resolveStoreFallbackPollMs(livePhase() === "open"));
}

function attachSharedSubscription() {
  if (unsubEvents) return;
  void fetchDesktopProviders();
  void fetchSnapshot();
  unsubEvents = listenExternalAgentEvents((event) => {
    if (event.docsChanged) scheduleWorkspaceSpacesRefresh();
    if (Array.isArray(event.agents)) {
      publish({ agents: listedAgents(event.agents), available: true, loading: false, loadFailed: false });
      scheduleWorkspaceSpacesRefresh();
      return;
    }
    if (event.removedId) {
      if (selectedExternalAgentId === event.removedId) selectExternalAgent(null);
      removeAgent(event.removedId);
      scheduleWorkspaceSpacesRefresh();
      return;
    }
    if (event.agent) upsertExternalAgentSnapshot(event.agent);
  });
  scheduleFallbackPoll();
}

function detachSharedSubscriptionIfIdle() {
  if (subscribers.size > 0) return;
  unsubEvents?.();
  unsubEvents = null;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  if (spacesRefreshTimer) clearTimeout(spacesRefreshTimer);
  spacesRefreshTimer = null;
}

export function useExternalAgentsStore() {
  const [state, setState] = useState<Snapshot>(() => snapshot);

  useEffect(() => {
    const onUpdate = () => setState(snapshot);
    subscribers.add(onUpdate);
    attachSharedSubscription();
    onUpdate();
    return () => {
      subscribers.delete(onUpdate);
      detachSharedSubscriptionIfIdle();
    };
  }, []);

  const refresh = useCallback(async () => {
    await fetchSnapshot();
    if (snapshot.available || sidebarWorkspaceMode === "workspace") {
      await refreshWorkspaceSpaces();
    }
  }, []);
  return { ...state, refresh, refreshSpaces: refreshWorkspaceSpaces, updateProviders: updateExternalDesktopProviders };
}

export function trimTerminalScreen(raw: string): string {
  return String(raw ?? "")
    .replace(/\uFFFD/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/(?:\n[ \t]*)+$/, "")
    .trimEnd();
}

export function shortenAgentHomePath(cwd: string | undefined | null): string | null {
  const raw = String(cwd ?? "").trim();
  if (!raw) return null;
  return raw
    .replace(/^\/home\/[^/]+(?=\/|$)/, "~")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
}

/** Strips harness XML wrappers (<USER_REQUEST>, <CONTEXT_SUMMARY>, <SYSTEM_MESSAGE>, etc.) for clean display. */
export function cleanHarnessStepText(raw: string | undefined | null): string {
  let text = String(raw ?? "");
  if (!text) return "";

  const closedUserReq = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(text);
  if (closedUserReq) {
    text = closedUserReq[1]!;
  } else {
    const openUserReq = /<USER_REQUEST>\s*([\s\S]*)$/i.exec(text);
    if (openUserReq) {
      text = openUserReq[1]!;
    }
  }

  text = text
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?(?:<\/CONTEXT_SUMMARY>|$)/gi, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?(?:<\/ADDITIONAL_METADATA>|$)/gi, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?(?:<\/SYSTEM_MESSAGE>|$)/gi, "")
    .replace(/<EPHEMERAL_MESSAGE>[\s\S]*?(?:<\/EPHEMERAL_MESSAGE>|$)/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?(?:<\/USER_SETTINGS_CHANGE>|$)/gi, "")
    .replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gi, "")
    .replace(/<local-command-stdout>[\s\S]*?(?:<\/local-command-stdout>|$)/gi, "")
    .replace(/<\/?(?:USER_REQUEST|CONTEXT_SUMMARY|ADDITIONAL_METADATA|SYSTEM_MESSAGE|EPHEMERAL_MESSAGE|USER_SETTINGS_CHANGE|system-reminder|local-command-stdout)>/gi, "")
    .replace(/(?:^|\r?\n)(?:Created|Completed)\s+At:\s*\d{4}-\d{2}-\d{2}T[^\r\n]*/gi, "");

  return text
    .replace(/\uFFFD/g, "")
    .replace(/[=\u2500\u2550]{14,}/g, "───")
    .trim();
}

export function cleanStepDisplayText(raw: string | undefined | null): string {
  return cleanHarnessStepText(raw);
}

export type StepRenderBlock =
  | { kind: "user"; index: number; text: string }
  | { kind: "assistant"; index: number; text: string }
  | {
      kind: "activity_group";
      startIndex: number;
      toolsLabel: string;
      steps: Array<{ index: number; label: string; detail: string }>;
    };

export function groupExternalAgentSteps(steps: readonly ExternalAgentStep[]): StepRenderBlock[] {
  const blocks: StepRenderBlock[] = [];
  const pushActivity = (index: number, label: string, detail: string) => {
    const compactDetail = detail.length > 260 ? detail.slice(0, 259) + "…" : detail;
    const prev = blocks.at(-1);
    if (prev && prev.kind === "activity_group") {
      prev.steps.push({ index, label, detail: compactDetail });
    } else {
      blocks.push({
        kind: "activity_group",
        startIndex: index,
        toolsLabel: "",
        steps: [{ index, label, detail: compactDetail }],
      });
    }
  };

  for (const step of steps) {
    const sourceRaw = String(step.content || step.summary || "").trim();
    const isTaskNotification = /^<task-notification>/i.test(sourceRaw);
    if (isTaskNotification) {
      const cleanedXml = sourceRaw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      pushActivity(step.index, "subagent", cleanedXml);
      continue;
    }

    const rawText = cleanHarnessStepText(sourceRaw);
    const toolPrefixMatch = /^Tool(?:\s+call)?:\s*([A-Za-z0-9_.:-]+)/i.exec(rawText);
    const isAssistantToolCall =
      step.role === "assistant" &&
      ((!step.content?.trim() && Boolean(step.toolName)) || Boolean(toolPrefixMatch));

    if (step.role === "user") {
      if (rawText) blocks.push({ kind: "user", index: step.index, text: rawText });
      continue;
    }
    if (step.role === "assistant" && !isAssistantToolCall) {
      if (rawText) blocks.push({ kind: "assistant", index: step.index, text: rawText });
      continue;
    }

    const label = (step.toolName?.trim() || toolPrefixMatch?.[1] || step.role).trim();
    const detail = toolPrefixMatch
      ? rawText.slice(toolPrefixMatch[0].length).replace(/^[·:\-\s]+/, "").trim()
      : rawText;
    pushActivity(step.index, label, detail);
  }

  for (const block of blocks) {
    if (block.kind !== "activity_group") continue;
    const uniqueTools = [
      ...new Set(
        block.steps
          .map((s) => s.label)
          .filter((l) => l && l !== "tool" && l !== "system" && l !== "assistant"),
      ),
    ];
    block.toolsLabel = uniqueTools.slice(0, 3).join(", ");
  }
  return blocks;
}
