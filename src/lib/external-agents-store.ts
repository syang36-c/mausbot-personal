import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";
import { listenExternalAgentEvents, livePhase } from "@/lib/live-events";
import { api } from "@/state/api";
import {
  cleanExternalAgentSpace, cleanExternalAgentTitle, DEFAULT_EXTERNAL_DESKTOP_PROVIDERS,
  extractExternalAgentFolder, humanizeExternalProgram, isLiveExternalAgent,
  type ExternalAgentAttention, type ExternalAgentMachineInfo, type ExternalAgentRecord,
  type ExternalAgentProject, type ExternalAgentSource, type ExternalAgentsListResponse, type ExternalAgentStep,
  type ExternalDesktopProvidersConfig,
} from "../../shared/external-agents";
import { collectHerdrLeafPanes, detachHerdrAgentPane, type HerdrLeafPane, type HerdrSpace, type HerdrTab, type HerdrWorkspaceSnapshot } from "../../shared/herdr-workspace-types";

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
  const base = cleanExternalAgentTitle(agent);
  const placeholder = /^(\S+) \((?:[\w.-]+\/)?(t\d[0-9a-z]*)\)$/.exec(base);
  const isPlaceholder = placeholder !== null
    && (placeholder[1]!.toLowerCase() === agent.program?.toLowerCase() || agent.terminalId?.split("/").at(-1) === placeholder[2]);
  if (isPlaceholder || (folder && base.toLowerCase() === folder.toLowerCase())) {
    return humanizeExternalProgram(agent.program);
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

export function formatRelativeAge(isoDate: string | undefined, nowMs = Date.now()): string {
  if (!isoDate) return "";
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1_000));
  if (diffSec < 60) return "1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return `${months}mo`;
}

export interface AgentDisplayInfo {
  title: string;
  subtitle: string;
  placeLabel: string;
  folder: string | null;
  statusLabel: string;
}

/** Humanized display metadata with zero raw wsl/sp... or UUID hashes. */
export function formatAgentDisplay(agent: ExternalAgentRecord, advanced: boolean): AgentDisplayInfo {
  const title = cleanExternalAgentTitle(agent);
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
  const byPane = spaces.find((s) =>
    s.tabs.some((tab) =>
      collectHerdrLeafPanes(tab.root).some(
        (leaf) =>
          leaf.agentId === agent.id ||
          (Boolean(agent.terminalId) && leaf.terminalId === agent.terminalId),
      ),
    ),
  );
  if (byPane) return byPane;

  // Pass 2: Exact Space ID match (e.g. wsl/sp62a26465...)
  if (agent.space) {
    const byId = spaces.find((s) => s.id === agent.space);
    if (byId) return byId;
  }

  // Pass 3: Exact Space name / rawName match on the same machine (Herdr terminals only)
  const agentBucket = normalizeWorkspaceMachineBucket(agent.machine);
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
    if (agent.attention === "working" || agent.attention === "blocked") return true;
    return mountedAgentIds.has(agent.id) || (Boolean(agent.terminalId) && mountedTerminalIds.has(agent.terminalId!));
  });
}

/** Spaces and projects are apart: a terminal in a space is the space's, and every other conversation is a project's. */
/** Whether the projects or spaces tab has something for a sidebar search; `q` is already lower case. */
export function hasExternalSearchMatch(agents: readonly ExternalAgentRecord[], spaces: readonly HerdrSpace[], q: string): boolean {
  return agents.some((a) => a.attention !== "finished" && `${a.title} ${a.cwd ?? ""} ${a.workspace ?? ""} ${a.program}`.toLowerCase().includes(q))
    || spaces.some((s) => `${s.name} ${s.cwd}`.toLowerCase().includes(q));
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

function needsLook(agent: Pick<ExternalAgentRecord, "attention" | "unreadDone">): boolean {
  return agent.attention === "blocked" || agent.attention === "error" || agent.attention === "working"
    || agent.attention === "done" || Boolean(agent.unreadDone);
}

export function visibleSpaceSessions<T extends Pick<ExternalAgentRecord, "id" | "attention" | "unreadDone">>(
  sessions: readonly T[],
  selectedId: string | null,
  limit: number,
): T[] {
  const pinned = (agent: T) => agent.id === selectedId || needsLook(agent);
  let room = limit - sessions.filter(pinned).length;
  return sessions.filter((agent) => {
    if (pinned(agent)) return true;
    room -= 1;
    return room >= 0;
  });
}

export interface AggregatedWorkspaceStatus {
  attention: ExternalAgentAttention;
  unreadDone: boolean;
  hasActiveRing: boolean;
}

export function aggregateAgentsStatus(
  agents: readonly Pick<ExternalAgentRecord, "attention" | "unreadDone">[],
): AggregatedWorkspaceStatus {
  if (agents.length === 0) return { attention: "idle", unreadDone: false, hasActiveRing: false };
  const unreadDone = agents.some((a) => Boolean(a.unreadDone) || a.attention === "done");
  if (agents.some((a) => a.attention === "blocked")) return { attention: "blocked", unreadDone, hasActiveRing: true };
  if (agents.some((a) => a.attention === "working")) return { attention: "working", unreadDone, hasActiveRing: true };
  if (agents.some((a) => a.attention === "error")) return { attention: "error", unreadDone, hasActiveRing: true };
  if (unreadDone) return { attention: "done", unreadDone: true, hasActiveRing: true };
  return { attention: "idle", unreadDone: false, hasActiveRing: false };
}

export type SidebarWorkspaceMode = "bots" | "sessions" | "workspace";
const MODE_STORAGE_KEY = "omb.sidebar.workspaceMode";

function readInitialMode(): SidebarWorkspaceMode {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(MODE_STORAGE_KEY);
      if (saved === "workspace" || saved === "sessions") return saved;
    }
  } catch { /* ignore */ }
  return "bots";
}

export type BotsSubFilter = "bots" | "agy" | "cli";
export type ExternalDockTab = "running" | "agy" | "cli";
const DOCK_OPEN_STORAGE_KEY = "omb.externalDock.open";

function readInitialDockOpen(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(DOCK_OPEN_STORAGE_KEY);
      if (saved === "false") return false;
      if (saved === "true") return true;
    }
  } catch { /* ignore */ }
  return true;
}

let botsSubFilter: BotsSubFilter = "bots";
let externalDockOpen: boolean = readInitialDockOpen();
let externalDockOverlayOpen = false;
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
let externalDockTab: ExternalDockTab = "agy";
let externalDockTabChosenByUser = false;
let initialDockTabAutoPicked = false;
let projectDialogRequest: { kind?: "bot" | "agy" | "codex" | "claude" | "shell"; cwd?: string; machine?: string; name?: string } | null = null;
let sidebarWorkspaceMode: SidebarWorkspaceMode = readInitialMode();
let selectedExternalAgentId: string | null = null;
let selectedWorkspaceSpaceId: string | null = null;
const selectionListeners = new Set<() => void>();

const subscribeSelection = (cb: () => void) => { selectionListeners.add(cb); return () => selectionListeners.delete(cb); };
function emitSelectionChange(): void { for (const listener of selectionListeners) listener(); }

export function getSidebarWorkspaceMode(): SidebarWorkspaceMode { return sidebarWorkspaceMode; }

export function setSidebarWorkspaceMode(mode: SidebarWorkspaceMode): void {
  if (sidebarWorkspaceMode === mode) return;
  sidebarWorkspaceMode = mode;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch { /* ignore */ }
  emitSelectionChange();
}

export function getBotsSubFilter(): BotsSubFilter { return botsSubFilter; }

export function setBotsSubFilter(next: BotsSubFilter): void {
  if (botsSubFilter === next) return;
  botsSubFilter = next;
  emitSelectionChange();
}

export function useBotsSubFilter(): BotsSubFilter {
  return useSyncExternalStore(subscribeSelection, () => botsSubFilter, () => "bots");
}

export function getExternalDockOpen(): boolean { return externalDockOpen; }

export function setExternalDockOpen(open: boolean): void {
  const prevOpen = externalDockOpen;
  const prevOverlay = externalDockOverlayOpen;
  externalDockOpen = open;
  externalDockOverlayOpen = open;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DOCK_OPEN_STORAGE_KEY, open ? "true" : "false");
    }
  } catch { /* ignore */ }
  if (prevOpen !== open || prevOverlay !== open) {
    emitSelectionChange();
  }
}

export function useExternalDockOpen(): boolean {
  return useSyncExternalStore(subscribeSelection, () => externalDockOpen, () => true);
}

export function getExternalDockOverlayOpen(): boolean { return externalDockOverlayOpen; }

export function setExternalDockOverlayOpen(open: boolean): void {
  if (externalDockOverlayOpen === open) return;
  externalDockOverlayOpen = open;
  emitSelectionChange();
}

export function useExternalDockOverlayOpen(): boolean {
  return useSyncExternalStore(subscribeSelection, () => externalDockOverlayOpen, () => false);
}

export function getExternalDockTab(): ExternalDockTab { return externalDockTab; }

export function setExternalDockTab(tab: ExternalDockTab): void {
  externalDockTabChosenByUser = true;
  if (externalDockTab === tab) return;
  externalDockTab = tab;
  emitSelectionChange();
}

export function useExternalDockTab(): ExternalDockTab {
  return useSyncExternalStore(subscribeSelection, () => externalDockTab, () => "agy");
}

export function openExternalDock(tab?: ExternalDockTab): void {
  const prevOpen = externalDockOpen;
  const prevOverlay = externalDockOverlayOpen;
  const prevTab = externalDockTab;
  const prevMode = sidebarWorkspaceMode;
  if (tab) {
    externalDockTab = tab;
    externalDockTabChosenByUser = true;
  }
  externalDockOpen = true;
  externalDockOverlayOpen = true;
  sidebarWorkspaceMode = "sessions";
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DOCK_OPEN_STORAGE_KEY, "true");
      localStorage.setItem(MODE_STORAGE_KEY, "sessions");
    }
  } catch { /* ignore */ }
  if (prevOpen !== true || prevOverlay !== true || prevTab !== externalDockTab || prevMode !== sidebarWorkspaceMode) {
    emitSelectionChange();
  }
}

export function toggleExternalDock(preferredTab?: ExternalDockTab): void {
  if (externalDockOpen) {
    setExternalDockOpen(false);
  } else {
    openExternalDock(preferredTab);
  }
}

export function getAgentAtelierOpen(): boolean { return agentAtelierOpen; }

export function openAgentAtelier(): void {
  const prevAtelier = agentAtelierOpen;
  const prevOverlay = externalDockOverlayOpen;
  agentAtelierOpen = true;
  externalDockOverlayOpen = false;
  if (!prevAtelier || prevOverlay) {
    emitSelectionChange();
  }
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

export function resetExternalDockForTests(): void {
  agentAtelierOpen = false;
  externalDockOpen = readInitialDockOpen();
  externalDockOverlayOpen = false;
  externalDockTab = "agy";
  externalDockTabChosenByUser = false;
  initialDockTabAutoPicked = false;
  emitSelectionChange();
}

function syncInitialDockTabFromAgents(agents: readonly ExternalAgentRecord[]): void {
  if (initialDockTabAutoPicked || externalDockTabChosenByUser || agents.length === 0) return;
  initialDockTabAutoPicked = true;
  const hasAgy = agents.some((a) => a.source === "agy-desktop");
  const hasCli = agents.some((a) => a.source === "codex-standalone" || a.source === "claude-standalone");
  const hasRunning = agents.some((a) => a.attention === "working" || a.attention === "blocked");
  const picked: ExternalDockTab = hasAgy ? "agy" : hasCli ? "cli" : hasRunning ? "running" : "agy";
  if (picked !== externalDockTab) {
    externalDockTab = picked;
    emitSelectionChange();
  }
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
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, "workspace");
    } catch { /* ignore */ }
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
  if (spaceId !== null) externalDockOverlayOpen = false;
  if (spaceId !== null && sidebarWorkspaceMode !== "workspace") {
    sidebarWorkspaceMode = "workspace";
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, "workspace");
    } catch { /* ignore */ }
  }
  emitSelectionChange();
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
}
let snapshot: Snapshot = {
  agents: [], agyProjects: [], spaces: [], machines: [], providers: { ...DEFAULT_EXTERNAL_DESKTOP_PROVIDERS },
  herdrConnected: false, agyConnected: false, available: false, loading: true,
};

const subscribers = new Set<() => void>();
let unsubEvents: (() => void) | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let providersInflight: Promise<void> | null = null;
let spacesInflight: Promise<void> | null = null;
let spacesRefreshTimer: ReturnType<typeof setTimeout> | null = null;

export async function refreshWorkspaceSpaces(): Promise<void> {
  if (spacesInflight) return spacesInflight;
  spacesInflight = Promise.all([
    api<HerdrWorkspaceSnapshot>("/api/external-agents/spaces", { background: true }).catch(() => null),
    api<{ machines?: ExternalAgentMachineInfo[] }>("/api/external-agents/machines", { background: true }).catch(() => null),
  ])
    .then(([spacesRes, machinesRes]) => {
      let changed = false;
      let nextSpaces = snapshot.spaces;
      let nextMachines = snapshot.machines;
      if (spacesRes && Array.isArray(spacesRes.spaces)) { nextSpaces = spacesRes.spaces; changed = true; }
      if (machinesRes && Array.isArray(machinesRes.machines)) { nextMachines = machinesRes.machines; changed = true; }
      if (changed) {
        snapshot = { ...snapshot, spaces: nextSpaces, machines: nextMachines, available: snapshot.available || nextSpaces.length > 0 };
        notify();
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

export function upsertWorkspaceSpace(space: HerdrSpace): void {
  const spaces = [...snapshot.spaces];
  const idx = spaces.findIndex(s => s.id === space.id);
  spaces[idx < 0 ? spaces.length : idx] = space;
  snapshot = { ...snapshot, spaces, available: true };
  notify();
}

/** Shows the new tabs at once and saves them; throws when the server refuses, leaving the optimistic layout. */
export async function saveWorkspaceSpaceTabs(space: HerdrSpace, tabs: HerdrTab[], activeTabId?: string): Promise<void> {
  upsertWorkspaceSpace({ ...space, tabs, activeTabId: activeTabId ?? space.activeTabId });
  const res = await api<{ space?: HerdrSpace }>(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
    method: "PUT",
    body: JSON.stringify({ tabs, ...(activeTabId ? { activeTabId } : {}) }),
    background: true,
  });
  if (res?.space) upsertWorkspaceSpace(res.space);
}

/** A herdr terminal can go to another Space on its own machine: each machine keeps its own Spaces. */
export function canMoveAgentToSpace(agent: ExternalAgentRecord, target: HerdrSpace, spaces: readonly HerdrSpace[]): boolean {
  return agent.source === "herdr" && Boolean(agent.terminalId)
    && normalizeWorkspaceMachineBucket(agent.machine) === normalizeWorkspaceMachineBucket(target.machine)
    && resolveSpaceForAgent(agent, spaces)?.id !== target.id;
}

/** Moves the agent's pane into a new tab of `target`, adding it there before taking it out of its old Space. */
export async function moveAgentToSpace(agent: ExternalAgentRecord, target: HerdrSpace): Promise<void> {
  const spaces = snapshot.spaces;
  if (!canMoveAgentToSpace(agent, target, spaces)) return;
  const source = resolveSpaceForAgent(agent, spaces);
  const detached = source ? detachHerdrAgentPane(source.tabs, agent.id, agent.terminalId) : null;
  const leaf: HerdrLeafPane = detached?.leaf
    ?? { kind: "leaf", id: `pane-${Date.now().toString(36)}`, terminalId: agent.terminalId, agentId: agent.id, viewMode: "terminal" };
  const tab: HerdrTab = { id: `tab-${Date.now().toString(36)}`, title: agent.title || agent.program, named: false, root: leaf };
  await saveWorkspaceSpaceTabs(target, [...target.tabs, tab], tab.id);
  await api(`/api/external-agents/${encodeURIComponent(agent.id)}/label`, {
    method: "POST", body: JSON.stringify({ space: target.id, tab: tab.id }),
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
  const idx = snapshot.agents.findIndex((a) => a.id === updated.id);
  const current = idx === -1 ? undefined : snapshot.agents[idx];
  if (
    current &&
    current.attention === updated.attention &&
    current.updatedAt === updated.updatedAt &&
    current.statusMessage === updated.statusMessage &&
    current.tokensUsed === updated.tokensUsed &&
    current.unreadDone === updated.unreadDone
  ) {
    return;
  }
  const next = idx === -1 ? [updated, ...snapshot.agents] : snapshot.agents.map((item, i) => (i === idx ? updated : item));
  snapshot = { ...snapshot, agents: next, available: true, loading: false };
  notify();
}

export function removeExternalAgentOptimistically(agentId: string): void {
  recentlyClosedAgentIds.set(agentId, Date.now() + TOMBSTONE_TTL_MS);
  if (selectedExternalAgentId === agentId) {
    selectedExternalAgentId = null;
    emitSelectionChange();
  }
  snapshot = { ...snapshot, agents: snapshot.agents.filter((a) => a.id !== agentId) };
  notify();
}

export function removeWorkspaceSpace(spaceId: string): void {
  if (selectedWorkspaceSpaceId === spaceId) {
    selectedWorkspaceSpaceId = null;
    emitSelectionChange();
  }
  snapshot = { ...snapshot, spaces: snapshot.spaces.filter((s) => s.id !== spaceId) };
  notify();
}

function notify() {
  for (const sub of subscribers) sub();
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
  providersInflight = api<{ providers?: Partial<ExternalDesktopProvidersConfig> }>("/api/external-agents/providers", { background: true })
    .then((res) => {
      if (res?.providers) {
        snapshot = { ...snapshot, providers: normalizeProviders(res.providers) };
        notify();
      }
    })
    .catch(() => {})
    .finally(() => { providersInflight = null; });
  return providersInflight;
}

/** Throws, with the previous choice put back, when the server does not save it. */
export async function updateExternalDesktopProviders(patch: Partial<ExternalDesktopProvidersConfig>): Promise<ExternalDesktopProvidersConfig> {
  const previous = snapshot.providers;
  const optimistic = normalizeProviders({ ...previous, ...patch });
  snapshot = { ...snapshot, providers: optimistic };
  notify();
  try {
    const res = await api<{ ok?: boolean; providers?: Partial<ExternalDesktopProvidersConfig> }>("/api/external-agents/providers", {
      method: "POST",
      body: JSON.stringify(patch),
    });
    const saved = res?.providers ? normalizeProviders(res.providers) : optimistic;
    snapshot = { ...snapshot, providers: saved };
    notify();
    await fetchSnapshot();
    return saved;
  } catch (cause) {
    snapshot = { ...snapshot, providers: previous };
    notify();
    throw cause;
  }
}

async function fetchSnapshot(): Promise<void> {
  if (inflight) return inflight;
  inflight = api<ExternalAgentsListResponse>("/api/external-agents", { background: true })
    .then((res) => {
      if (res && Array.isArray(res.agents)) {
        const available = res.agents.length > 0 || Boolean(res.herdrConnected) || Boolean(res.agyConnected) || snapshot.spaces.length > 0;
        const filteredAgents = res.agents.filter((a) => !isExternalAgentTombstoned(a.id));
        syncInitialDockTabFromAgents(filteredAgents);
        snapshot = { ...snapshot, agents: filteredAgents, agyProjects: res.agyProjects ?? [], herdrConnected: Boolean(res.herdrConnected), agyConnected: Boolean(res.agyConnected), available, loading: false };
        notify();
        if (available || sidebarWorkspaceMode === "workspace") void refreshWorkspaceSpaces();
      } else if (snapshot.loading) {
        snapshot = { ...snapshot, loading: false };
        notify();
      }
    })
    .catch(() => { if (snapshot.loading) { snapshot = { ...snapshot, loading: false }; notify(); } })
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
    if (Array.isArray(event.agents)) {
      snapshot = { ...snapshot, agents: event.agents.filter((a) => !isExternalAgentTombstoned(a.id)), available: true, loading: false };
      notify();
      scheduleWorkspaceSpacesRefresh();
      return;
    }
    if (event.removedId) {
      if (selectedExternalAgentId === event.removedId) selectExternalAgent(null);
      snapshot = { ...snapshot, agents: snapshot.agents.filter((a) => a.id !== event.removedId) };
      notify();
      scheduleWorkspaceSpacesRefresh();
      return;
    }
    if (event.agent) {
      const updated = event.agent;
      if (isExternalAgentTombstoned(updated.id)) return;
      const idx = snapshot.agents.findIndex((a) => a.id === updated.id);
      const next = idx === -1 ? [updated, ...snapshot.agents] : snapshot.agents.map((item, i) => (i === idx ? updated : item));
      snapshot = { ...snapshot, agents: next, available: true, loading: false };
      notify();
      if (idx === -1 || updated.source === "herdr") scheduleWorkspaceSpacesRefresh();
    }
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
