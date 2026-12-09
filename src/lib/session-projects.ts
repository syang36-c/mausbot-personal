import { useSyncExternalStore } from "react";

/** A folder the person added to the projects tab: its key is its name in lower case, as the tab groups folders. */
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

export const sessionProjectKey = (name: string): string => name.trim().toLowerCase();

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

export function addSessionProject(project: SavedSessionProject): void {
  const key = sessionProjectKey(project.name);
  const { added, hidden } = current();
  save({ added: [...added.filter((p) => sessionProjectKey(p.name) !== key), project], hidden: hidden.filter((k) => k !== key) });
}

export function hideSessionProject(key: string): void {
  const { added, hidden } = current();
  save({ added: added.filter((p) => sessionProjectKey(p.name) !== key), hidden: hidden.includes(key) ? hidden : [...hidden, key] });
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
