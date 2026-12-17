import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { DATA_DIR } from "./config.ts";
import { appendMessage, closeMessageDb, deleteThreads, importThread, prepared, readThread } from "./message-db.ts";
import { Store, type Message } from "./store.ts";
import { ensureThreadPurges, THREAD_PURGES_TABLE } from "./thread-purges.ts";

const row = (id: string, text: string): Message => ({ id, at: 1, role: "user", kind: "text", text });
const queued = () => prepared(`SELECT thread_id FROM ${THREAD_PURGES_TABLE}`).all();

beforeEach(() => {
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});

describe("the thread_purges table in the real messages.db", () => {
  it("is made when the file is opened, with the three columns, and leaves user_version alone", () => {
    appendMessage("thread", row("m1", "hello"));
    const columns = prepared(`PRAGMA table_info(${THREAD_PURGES_TABLE})`).all().map((column) => `${column.name}:${column.type}:${column.pk}`);
    expect(columns).toEqual(["thread_id:TEXT:1", "requested_at:INTEGER:0", "attempts:INTEGER:0"]);
    expect(prepared("PRAGMA user_version").get()).toEqual({ user_version: 0 });
  });

  it("opening again keeps the table and whatever it holds", () => {
    appendMessage("thread", row("m1", "hello"));
    prepared(`INSERT INTO ${THREAD_PURGES_TABLE}(thread_id, requested_at) VALUES ('gone', 5)`).run();
    closeMessageDb();
    expect(queued()).toEqual([{ thread_id: "gone" }]);
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try { ensureThreadPurges(db); ensureThreadPurges(db); } finally { db.close(); }
    expect(prepared(`SELECT thread_id, requested_at, attempts FROM ${THREAD_PURGES_TABLE}`).all()).toEqual([{ thread_id: "gone", requested_at: 5, attempts: 0 }]);
  });

  it("a file an older release made gains the table, and its transcripts are untouched", () => {
    appendMessage("thread", row("m1", "hello"));
    prepared(`DROP TABLE ${THREAD_PURGES_TABLE}`).run();
    closeMessageDb();
    expect(readThread("thread", "").messages).toEqual([row("m1", "hello")]);
    expect(queued()).toEqual([]);
  });

  const open = () => new Store(() => ({ instanceId: "test", model: "test" }));

  it.each(["bot", "room", "thread"])("finishes a %s deletion after a failed SQLite commit", (kind) => {
    const store = open();
    const bot = store.createBot({}, { seedMessages: false });
    const room = store.createGroup("Room", [bot.id]);
    const threadId = kind === "room" ? room.threadId : bot.threadId;
    store.appendMessage(threadId, { role: "user", kind: "text", text: "private" });
    prepared("CREATE TABLE fail_commit (id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)").run();
    prepared("CREATE TABLE parent (id INTEGER PRIMARY KEY)").run();
    prepared("CREATE TRIGGER fail_delete AFTER DELETE ON messages BEGIN INSERT INTO fail_commit VALUES (1); END").run();
    expect(() => kind === "bot" ? store.deleteBot(bot.id) : kind === "room" ? store.deleteGroup(room.id)
      : store.deleteTask(bot.id, threadId)).toThrow(/FOREIGN KEY/);
    expect(readThread(threadId, "").messages).not.toHaveLength(0);
    prepared("DROP TRIGGER fail_delete").run();
    closeMessageDb();
    const again = open();
    expect(again.taskByThread(bot.id, threadId)).toBeUndefined();
    if (kind === "room") expect(again.group(room.id)).toBeFalsy();
    expect(readThread(threadId, "").messages).toEqual([]);
    expect(queued()).toEqual([]);
  });

  it("cancels a pending purge if the roster still owns the thread", () => {
    const store = open();
    const { threadId } = store.createBot({}, { seedMessages: false });
    store.appendMessage(threadId, { role: "user", kind: "text", text: "kept" });
    prepared("INSERT INTO thread_purges(thread_id, requested_at) VALUES (?, 1)").run(threadId);
    closeMessageDb();
    expect(open().messagesFor(threadId)[0].text).toBe("kept");
    expect(queued()).toEqual([]);
  });

  it("a delete removes the transcript and queue entry at once, and an import writes no row", () => {
    appendMessage("doomed", row("m1", "hello"));
    appendMessage("kept", row("m2", "still here"));
    deleteThreads(["doomed"]);
    importThread("imported", [row("m3", "from a backup")], "m3");
    expect(queued()).toEqual([]);
    expect(readThread("doomed", "").messages).toEqual([]);
    expect(readThread("kept", "").messages).toEqual([row("m2", "still here")]);
    expect(readThread("imported", "").messages).toEqual([row("m3", "from a backup")]);
  });
});
