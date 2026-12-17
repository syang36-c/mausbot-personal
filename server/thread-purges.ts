import type { DatabaseSync } from "node:sqlite";

/** In messages.db, beside the content it names, so a restore of that file carries its own queue. */
export const THREAD_PURGES_TABLE = "thread_purges";

/** Additive and safe to repeat. `user_version` is not changed. */
export function ensureThreadPurges(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${THREAD_PURGES_TABLE} (
      thread_id TEXT PRIMARY KEY,
      requested_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export function queueThreadPurges(db: DatabaseSync, ids: readonly string[]): void {
  const add = db.prepare("INSERT OR IGNORE INTO thread_purges(thread_id, requested_at) VALUES (?, ?)");
  const now = Date.now();
  for (const id of ids) add.run(id, now);
}

export function pendingThreadPurges(db: DatabaseSync, owned: ReadonlySet<string>): string[] {
  const pending = db.prepare("SELECT thread_id FROM thread_purges").all();
  const ids: string[] = [];
  for (const { thread_id } of pending) {
    const id = String(thread_id);
    if (owned.has(id)) db.prepare("DELETE FROM thread_purges WHERE thread_id = ?").run(id);
    else ids.push(id);
  }
  return ids;
}
