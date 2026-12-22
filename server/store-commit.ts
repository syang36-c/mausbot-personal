// Rows and their chat messages in one durable transaction; memory and frames change only after it commits.
import type { DatabaseSync } from "node:sqlite";

import { durableTransaction } from "./message-db.ts";
import type { Message, Store } from "./store.ts";

export type MessageWrite<T> = (database: DatabaseSync) => {
  result: T;
  /** `patchId` rewrites that message with these fields instead of adding one. */
  messages: Array<{ threadId: string; message: Omit<Message, "id" | "at">; patchId?: string }>;
};

export function commitWithMessages<T>(store: Store, threadIds: string[], write: MessageWrite<T>): T {
  // A first read of an old conversation opens its own transaction, so it cannot happen inside this one.
  for (const threadId of threadIds) store.messagesFor(threadId);
  const publish: Array<() => unknown> = [];
  const result = durableTransaction((database) => {
    const outcome = write(database);
    const leaves = new Map<string, string>();
    for (const { threadId, message, patchId } of outcome.messages) {
      if (patchId) {
        store.patchMessage(threadId, patchId, message, undefined, publish);
        continue;
      }
      // Nothing is in memory yet, so a second message is chained to the first here.
      const parentId = leaves.get(threadId);
      leaves.set(threadId, store.appendMessage(threadId, parentId ? { ...message, parentId } : message, undefined, publish).id);
    }
    return outcome.result;
  });
  for (const run of publish) run();
  return result;
}
