import { useSyncExternalStore } from "react";

export interface CoordinatorFolds {
  /** By group, where the person chose; a group they never touched is as it first comes. */
  folded: Readonly<Record<string, boolean>>;
  /** The rows whose worker's last words are shown. */
  said: readonly string[];
}

const NONE: CoordinatorFolds = { folded: {}, said: [] };
const STORAGE_KEY = "omb-coordinator-folds";
const stored = (): Record<string, CoordinatorFolds> => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, CoordinatorFolds>; } catch { return {}; }
};
const bySpace = new Map<string, CoordinatorFolds>(Object.entries(stored()));
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const change = (space: string, next: Partial<CoordinatorFolds>) => {
  bySpace.set(space, { ...(bySpace.get(space) ?? NONE), ...next });
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(bySpace))); } catch { /* kept until the app closes */ }
  for (const listener of listeners) listener();
};

export function foldCoordinatorGroup(space: string, group: string, folded: boolean): void {
  change(space, { folded: { ...(bySpace.get(space) ?? NONE).folded, [group]: folded } });
}

export function showCoordinatorSaid(space: string, rows: readonly string[]): void {
  change(space, { said: rows });
}

/** What the person folded away on a space's task list, and whose words they opened; kept through a restart. */
export function useCoordinatorFolds(space: string): CoordinatorFolds {
  const read = () => bySpace.get(space) ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
