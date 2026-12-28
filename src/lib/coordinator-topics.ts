import { useSyncExternalStore } from "react";

const STORAGE_KEY = "omb-coordinator-topics";
const NONE: readonly string[] = [];
const stored = (): Record<string, readonly string[]> => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, readonly string[]>; } catch { return {}; }
};
let open: Readonly<Record<string, readonly string[]>> = stored();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function openCoordinatorTopics(space: string, topics: readonly string[]): void {
  open = { ...open, [space]: topics };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(open)); } catch { /* kept until the app closes */ }
  for (const listener of listeners) listener();
}

/** The big things of a space the person has unfolded; kept through a restart. */
export function useOpenTopics(space: string): readonly string[] {
  const read = () => open[space] ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
