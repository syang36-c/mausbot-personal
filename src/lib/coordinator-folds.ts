import { useSyncExternalStore } from "react";

const STORAGE_KEY = "omb-coordinator-folds";
const stored = (): string[] => {
  try { const spaces: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]"); return Array.isArray(spaces) ? spaces : []; } catch { return []; }
};
let folded: ReadonlySet<string> = new Set(stored());
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function foldCoordinatorDoing(space: string, fold: boolean): void {
  folded = new Set(fold ? [...folded, space] : [...folded].filter((each) => each !== space));
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...folded])); } catch { /* kept until the app closes */ }
  for (const listener of listeners) listener();
}

/** Whether the person folded away what is being done in a space; kept through a restart. */
export function useCoordinatorFolds(space: string): { doingFolded: boolean } {
  const read = () => folded.has(space);
  return { doingFolded: useSyncExternalStore(subscribe, read, read) };
}
