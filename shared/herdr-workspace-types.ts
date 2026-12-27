import type { TerminalModelChoice } from "./external-agents.ts";

/** Shared wire types and pure split-tree helpers for Herdr Spaces, Tabs, Panes, Files, and Git Changes. */

export type HerdrSpaceColor =
  | "ansi1"
  | "ansi2"
  | "ansi3"
  | "ansi4"
  | "ansi5"
  | "ansi6"
  | (string & {});

export const HERDR_SPACE_COLORS: Readonly<Record<string, string>> = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

const COLOR_KEYS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"] as const;

export interface HerdrLeafPane {
  kind: "leaf";
  id: string;
  terminalId?: string;
  agentId?: string;
  viewMode?: "terminal" | "chat";
}

export interface HerdrSplitPane {
  kind: "split";
  id: string;
  direction: "row" | "col";
  ratio: number;
  first: HerdrPaneNode;
  second: HerdrPaneNode;
}

export type HerdrPaneNode = HerdrLeafPane | HerdrSplitPane;

export interface HerdrTab {
  id: string;
  title: string;
  named?: boolean;
  root: HerdrPaneNode;
}

export interface HerdrSpace {
  version?: number;
  id: string;
  machine: string;
  name: string;
  rawName?: string;
  cwd: string;
  color: HerdrSpaceColor;
  detached?: boolean;
  branch?: string;
  tabs: HerdrTab[];
  activeTabId?: string;
}

export interface HerdrWorkspaceSnapshot {
  spaces: HerdrSpace[];
  versions: Record<string, number>;
}

/** The AIs a space's coordinator can run on; each has a herdr template `coordinator-<name>`. */
export const COORDINATOR_ENGINES = ["claude", "codex", "agy"] as const;
export type CoordinatorEngine = (typeof COORDINATOR_ENGINES)[number];

export interface HerdrCreateSpaceRequest extends TerminalModelChoice {
  machine?: string;
  name?: string;
  cwd?: string;
  color?: HerdrSpaceColor;
  program?: string;
  task?: string;
  /** Starts the space's coordinator on this AI in place of `program`; a folder whose space has one keeps it. */
  coordinator?: CoordinatorEngine;
}

export interface HerdrUpdateSpaceRequest {
  version?: number;
  name?: string;
  cwd?: string;
  color?: HerdrSpaceColor;
  activeTabId?: string;
  tabs?: HerdrTab[];
}

export interface HerdrCreateWorktreeRequest {
  machine?: string;
  cwd: string;
  branch: string;
  name?: string;
  program?: string;
  task?: string;
}

export interface HerdrCreateWorktreeResult {
  ok: boolean;
  worktreePath: string;
  branch: string;
  space: HerdrSpace;
}

/** VS Code's git letters: Modified, Added, Deleted, Renamed, Copied, Type changed, Untracked, conflict (`!`). */
export type HerdrGitChangeStatus = "M" | "A" | "D" | "R" | "C" | "T" | "U" | "!";

/** VS Code's Source Control groups: Merge Changes, Staged Changes, Changes. */
export type HerdrGitChangeGroup = "merge" | "index" | "workingTree";

export interface HerdrFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  hidden: boolean;
  size?: number;
  /** On a folder: the mark of a change inside it. */
  gitStatus?: HerdrGitChangeStatus;
  /** Matched by .gitignore; the tree greys it out as VS Code does. */
  ignored?: boolean;
}

export interface HerdrDirectoryResponse {
  cwd: string;
  path: string;
  entries: HerdrFileEntry[];
  truncated?: boolean;
}

export interface HerdrFileContentResponse {
  path: string;
  relativePath?: string;
  absolutePath?: string;
  mimeType?: string;
  content: string;
  readOnly?: boolean;
  size: number;
  binary: boolean;
  truncated: boolean;
}

export interface HerdrRawFileResponse {
  stream(start: number, end: number): AsyncIterable<Uint8Array>;
  mimeType: string;
  size: number;
  fileName: string;
}

export interface HerdrRevealResponse {
  ok: boolean;
  revealedPath: string;
  /** Asked to open: true when the default program opened it, false when a file that would run was only selected. */
  opened?: boolean;
}

export interface HerdrResolveFileRequest {
  rawRef: string;
  cwd?: string;
  machine?: string;
}

export interface HerdrResolveFileResponse {
  ok: boolean;
  found: boolean;
  isDir: boolean;
  machine: string;
  cwd: string;
  path: string;
  absolutePath: string;
  hostPath?: string;
  title: string;
  line?: number;
  endLine?: number;
}

export interface HerdrProjectSkillInfo {
  name: string;
  description: string;
  text: string;
}

export interface HerdrProjectContextResponse {
  cwd: string;
  winPath: string;
  name: string;
  contextFiles: string[];
  instructionText: string;
  skills: HerdrProjectSkillInfo[];
  hasMcpJson: boolean;
}

export interface HerdrGitChange {
  path: string;
  /** The path before a staged rename or copy. */
  originalPath?: string;
  group: HerdrGitChangeGroup;
  status: HerdrGitChangeStatus;
}

export interface HerdrGitStatusResponse {
  isRepo: boolean;
  root?: string;
  branch?: string;
  detached?: boolean;
  linkedWorktree?: boolean;
  ahead?: number;
  behind?: number;
  changes: HerdrGitChange[];
  truncated?: boolean;
}

export interface HerdrGitDiffResponse {
  path: string;
  diff: string;
  additions: number;
  deletions: number;
  binary: boolean;
  truncated: boolean;
}

export type HerdrPtyClientMessage =
  | { type: "input"; data: string }
  | { type: "resize"; cols: number; rows: number }
  | { type: "focus"; focused: boolean }
  | { type: "ping" };

export type HerdrPtyServerMessage =
  | { type: "ready"; terminal: string; cols: number; rows: number }
  | { type: "data"; data: string }
  | { type: "exit"; reason?: string }
  | { type: "error"; message: string }
  | { type: "pong" };

export function pickHerdrSpaceColor(seed: string, explicitColor?: string): HerdrSpaceColor {
  if (explicitColor && explicitColor.trim()) return explicitColor.trim();
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return COLOR_KEYS[(hash >>> 0) % COLOR_KEYS.length]!;
}

export function resolveHerdrSpaceHexColor(color: HerdrSpaceColor | undefined, seed = ""): string {
  const key = color || pickHerdrSpaceColor(seed);
  if (key.startsWith("#")) return key;
  return HERDR_SPACE_COLORS[key] ?? HERDR_SPACE_COLORS.ansi4!;
}

export function collectHerdrLeafPanes(node: HerdrPaneNode): HerdrLeafPane[] {
  if (node.kind === "leaf") return [node];
  return [...collectHerdrLeafPanes(node.first), ...collectHerdrLeafPanes(node.second)];
}

export function findHerdrPane(node: HerdrPaneNode, paneId: string): HerdrPaneNode | null {
  if (node.id === paneId) return node;
  if (node.kind === "leaf") return null;
  return findHerdrPane(node.first, paneId) ?? findHerdrPane(node.second, paneId);
}

export function splitHerdrPane(
  root: HerdrPaneNode,
  targetPaneId: string,
  direction: "row" | "col",
  newLeaf: HerdrLeafPane,
  splitId: string,
  before = false,
): HerdrPaneNode {
  if (root.id === targetPaneId) {
    return {
      kind: "split",
      id: splitId,
      direction,
      ratio: 0.5,
      first: before ? newLeaf : root,
      second: before ? root : newLeaf,
    };
  }
  if (root.kind === "leaf") return root;
  return {
    ...root,
    first: splitHerdrPane(root.first, targetPaneId, direction, newLeaf, splitId, before),
    second: splitHerdrPane(root.second, targetPaneId, direction, newLeaf, splitId, before),
  };
}

export function removeHerdrPane(root: HerdrPaneNode, targetPaneId: string): HerdrPaneNode | null {
  if (root.id === targetPaneId) return null;
  if (root.kind === "leaf") return root;
  const nextFirst = removeHerdrPane(root.first, targetPaneId);
  const nextSecond = removeHerdrPane(root.second, targetPaneId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

/** `tabs` without the pane holding the agent (by id, or by its terminal), dropping a tab it leaves empty; null when no pane holds it. */
export function detachHerdrAgentPane(
  tabs: readonly HerdrTab[],
  agentId: string,
  terminalId?: string,
): { tabs: HerdrTab[]; leaf: HerdrLeafPane } | null {
  for (const [index, tab] of tabs.entries()) {
    const leaf = collectHerdrLeafPanes(tab.root).find((l) => l.agentId === agentId || (Boolean(terminalId) && l.terminalId === terminalId));
    if (!leaf) continue;
    const root = removeHerdrPane(tab.root, leaf.id);
    return { tabs: [...tabs.slice(0, index), ...(root ? [{ ...tab, root }] : []), ...tabs.slice(index + 1)], leaf };
  }
  return null;
}

export function herdrSpaceTerminals(
  spaceId: string, machine: string,
  spaces: readonly { id: string; tabs: { root: HerdrPaneNode }[] }[],
  agents: readonly { source: string; terminalId?: string; space?: string }[],
): Set<string> {
  const owned = new Set<string>(), elsewhere = new Set<string>();
  const onMachine = (id: string) => machine === "win32" ? !id.includes("/") : id.startsWith(`${machine}/`);
  for (const { source, terminalId, space } of agents) {
    if (source === "herdr" && space === spaceId && terminalId && onMachine(terminalId)) owned.add(terminalId);
  }
  for (const space of spaces) {
    for (const tab of space.tabs) {
      for (const { terminalId } of collectHerdrLeafPanes(tab.root)) {
        if (terminalId && onMachine(terminalId)) (space.id === spaceId ? owned : elsewhere).add(terminalId);
      }
    }
  }
  for (const id of elsewhere) owned.delete(id);
  return owned;
}

/** The agents no tab's pane holds, by id or by terminal: minimized ones, or ones started outside the layout. */
export function herdrAgentsOutsideTabs<T extends { id: string; terminalId?: string }>(tabs: readonly HerdrTab[], agents: readonly T[]): T[] {
  const leaves = tabs.flatMap((tab) => collectHerdrLeafPanes(tab.root));
  return agents.filter((a) => !leaves.some((l) => l.agentId === a.id || (Boolean(a.terminalId) && l.terminalId === a.terminalId)));
}

export type HerdrPaneSide = "left" | "right" | "top" | "bottom";

/** `tabs` with the agent's pane, taken from its old place if it had one, on that side of `targetPaneId`; null when the target is that pane or in no tab. */
export function placeHerdrAgentPane(
  tabs: readonly HerdrTab[],
  agent: { id: string; terminalId?: string },
  targetPaneId: string,
  side: HerdrPaneSide,
  ids: { paneId: string; splitId: string },
): { tabs: HerdrTab[]; activeTabId: string } | null {
  const detached = detachHerdrAgentPane(tabs, agent.id, agent.terminalId);
  const rest = detached?.tabs ?? tabs;
  const target = rest.find((t) => findHerdrPane(t.root, targetPaneId));
  if (!target) return null;
  const leaf: HerdrLeafPane = {
    ...(detached?.leaf ?? { kind: "leaf", terminalId: agent.terminalId, agentId: agent.id, viewMode: "terminal" }),
    id: ids.paneId,
  };
  const direction = side === "left" || side === "right" ? "row" : "col";
  const root = splitHerdrPane(target.root, targetPaneId, direction, leaf, ids.splitId, side === "left" || side === "top");
  return { tabs: rest.map((t) => (t === target ? { ...t, root } : t)), activeTabId: target.id };
}

export function updateHerdrSplitRatio(
  root: HerdrPaneNode,
  splitId: string,
  ratio: number,
): HerdrPaneNode {
  if (root.kind === "leaf") return root;
  if (root.id === splitId) return { ...root, ratio };
  return {
    ...root,
    first: updateHerdrSplitRatio(root.first, splitId, ratio),
    second: updateHerdrSplitRatio(root.second, splitId, ratio),
  };
}
