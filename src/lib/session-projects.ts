import { useSyncExternalStore } from "react";

import { aggregateAgentsStatus, type AggregatedWorkspaceStatus } from "@/lib/external-agents-store";
import { extractExternalAgentFolder, type ExternalAgentProject, type ExternalAgentRecord } from "../../shared/external-agents";

/** A folder the person added to the projects tab. */
export interface SavedSessionProject {
  name: string;
  cwd: string;
  machine: string;
}

export interface SavedSessionProjects {
  added: SavedSessionProject[];
  /** Keys of the projects the person removed from the tab. */
  hidden: string[];
}

export const SESSION_PROJECTS_KEY = "openmausbot.sessionProjects.v1";
const EMPTY: SavedSessionProjects = { added: [], hidden: [] };

/** A project is one folder on one machine: two folders of the same name stay two projects. Windows paths ignore case. */
export function sessionProjectKey(machine: string | undefined, cwd: string): string {
  const where = machine === "win32" ? "win32" : machine || "wsl";
  const path = cwd.trim().replace(/[\\/]+$/, "");
  return `${where}:${where === "win32" ? path.toLowerCase() : path}`;
}

/** The folder's own name: the last part of its path. */
export function folderLeafName(cwd: string): string {
  return cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;
}

function load(): SavedSessionProjects {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(SESSION_PROJECTS_KEY) ?? "null") as Partial<SavedSessionProjects> | null;
    return {
      added: Array.isArray(raw?.added) ? raw.added.filter((p) => p && typeof p.name === "string" && typeof p.cwd === "string" && typeof p.machine === "string") : [],
      hidden: Array.isArray(raw?.hidden) ? raw.hidden.filter((k): k is string => typeof k === "string") : [],
    };
  } catch {
    return EMPTY;
  }
}

let saved: SavedSessionProjects | null = null;
const listeners = new Set<() => void>();

function current(): SavedSessionProjects {
  saved ??= load();
  return saved;
}

function save(next: SavedSessionProjects): void {
  saved = next;
  try {
    globalThis.localStorage?.setItem(SESSION_PROJECTS_KEY, JSON.stringify(next));
  } catch {
  }
  for (const listener of listeners) listener();
}

const keyOf = (p: SavedSessionProject) => sessionProjectKey(p.machine, p.cwd);

export function addSessionProject(project: SavedSessionProject): void {
  const key = keyOf(project);
  const { added, hidden } = current();
  save({ added: [...added.filter((p) => keyOf(p) !== key), project], hidden: hidden.filter((k) => k !== key) });
}

/** Removes the project from the tab; what it returns puts it back as it was. */
export function hideSessionProject(key: string): () => void {
  const before = current();
  save({ added: before.added.filter((p) => keyOf(p) !== key), hidden: before.hidden.includes(key) ? before.hidden : [...before.hidden, key] });
  return () => save(before);
}

export function useSavedSessionProjects(): SavedSessionProjects {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current,
    () => EMPTY,
  );
}

export interface ProjectSessionFolderGroup {
  key: string; folderName: string; cwd?: string; machine?: string;
  agents: ExternalAgentRecord[]; status: AggregatedWorkspaceStatus; latestUpdatedAt: string;
}

/** The projects tab, as Antigravity's own sidebar lists projects: each folder a conversation works in is a project, and
 * so is each folder the person added and each Antigravity project with no conversation yet; newest conversation first,
 * then the empty ones by name. A project is one folder on one machine, so folders of the same name stay apart. A project
 * the person removed is not listed, nor is a conversation in no project. A space is not a folder. */
export function groupSessionsIntoProjects(
  agents: readonly ExternalAgentRecord[],
  agyProjects: readonly ExternalAgentProject[],
  saved: SavedSessionProjects = { added: [], hidden: [] },
): ProjectSessionFolderGroup[] {
  const hidden = new Set(saved.hidden);
  const buckets = new Map<string, { folderName: string; cwd?: string; machine?: string; agents: ExternalAgentRecord[] }>();
  const bucket = (folderName: string, cwd: string | undefined, machine: string | undefined) => {
    const key = cwd?.trim() ? sessionProjectKey(machine, cwd) : `${machine ?? ""}:name:${folderName.toLowerCase()}`;
    if (hidden.has(key)) return null;
    const found = buckets.get(key) ?? { folderName, agents: [] };
    buckets.set(key, found);
    found.cwd ??= cwd;
    found.machine ??= machine;
    return found;
  };
  for (const project of saved.added) bucket(project.name, project.cwd, project.machine);
  for (const project of agyProjects) bucket(project.name, project.cwd, "win32");
  const newestFirst = (a: ExternalAgentRecord, b: ExternalAgentRecord) => b.updatedAt.localeCompare(a.updatedAt);
  for (const agent of agents) {
    const project = agent.source === "agy-desktop" ? agyProjects.find((p) => p.id === agent.projectId) : undefined;
    const folderName = agent.source === "agy-desktop" ? project?.name : extractExternalAgentFolder(agent.cwd, agent.workspace);
    const found = folderName ? bucket(folderName, project ? project.cwd : agent.cwd?.trim() || undefined, project ? "win32" : agent.machine) : null;
    found?.agents.push(agent);
  }
  const groups = [...buckets.entries()].map(([key, b]): ProjectSessionFolderGroup => {
    const sorted = [...b.agents].sort(newestFirst);
    return { key, folderName: b.folderName, cwd: b.cwd, machine: b.machine, agents: sorted, status: aggregateAgentsStatus(sorted), latestUpdatedAt: sorted[0]?.updatedAt ?? "" };
  });
  return [
    ...groups.filter((g) => g.agents.length > 0).sort((a, b) => b.latestUpdatedAt.localeCompare(a.latestUpdatedAt)),
    ...groups.filter((g) => g.agents.length === 0).sort((a, b) => a.folderName.localeCompare(b.folderName, undefined, { sensitivity: "base" })),
  ];
}
