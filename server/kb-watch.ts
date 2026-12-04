// Tells the page that something under the knowledge base changed, so it fetches again.
import { watch as fsWatch, type FSWatcher } from "node:fs";

const QUIET_MS = 300;

/** The only file inside `.git` the page cares about: the backup marker. */
const BACKUP_MARKER = [".git", "kb-push-failed"];

/** Whether a changed path, from either kind of disk, is worth a reload: everything outside `.git/`, and the backup marker. */
function relevant(name: string): boolean {
  const parts = name.split(/[\\/]+/).filter(Boolean).map((part) => part.toLowerCase());
  if (parts[0] !== ".git") return true;
  return parts.length === BACKUP_MARKER.length && parts.every((part, i) => part === BACKUP_MARKER[i]);
}

/** Calls `onChange` once after a burst of changes under `root` goes quiet. */
export function watchKb(root: string, onChange: () => void, options: { watch?: typeof fsWatch; onError?: () => void } = {}): { close(): void } {
  let timer: NodeJS.Timeout | undefined;
  const watcher: FSWatcher = (options.watch ?? fsWatch)(root, { recursive: true }, (_event, name) => {
    if (name !== null && !relevant(String(name))) return;
    clearTimeout(timer);
    timer = setTimeout(onChange, QUIET_MS);
  });
  // A folder removed under the watch ends it; the caller drops this watch and starts another.
  watcher.on("error", () => options.onError?.());
  return {
    close() {
      clearTimeout(timer);
      watcher.close();
    },
  };
}
