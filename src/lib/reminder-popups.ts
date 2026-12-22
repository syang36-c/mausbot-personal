import type { NotifyFrame } from "./notify";

let waiting: readonly NotifyFrame[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly NotifyFrame[]) => { waiting = next; for (const listener of listeners) listener(); };

/** Reminders that came due while this page is open and the person has not answered yet, oldest first. */
export const reminderPopups = {
  current: () => waiting,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  add: (reminder: NotifyFrame) => { if (!waiting.some((known) => known.id === reminder.id)) set([...waiting, reminder]); },
  close: (id: string) => set(waiting.filter((reminder) => reminder.id !== id)),
};
