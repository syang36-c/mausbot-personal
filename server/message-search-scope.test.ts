import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";

import { DATA_DIR } from "./config.ts";
import { closeMessageDb, closeMessageSearch, insertMessage, searchMessages, searchMessagesAsync } from "./message-db.ts";

beforeEach(async () => {
  await closeMessageSearch();
  closeMessageDb();
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  insertMessage("t", { id: "text", at: 1, role: "user", kind: "text", text: "run the Bash tool" });
  for (let at = 2; at < 6; at++) insertMessage("t", { id: `tool${at}`, at, role: "bot", kind: "activity", tool: { name: "Bash", ok: true } });
});
afterEach(async () => { await closeMessageSearch(); closeMessageDb(); });

it("leaves tool-call names out of a search that asks for text alone", async () => {
  expect(searchMessages("bash", 3, "t").map((hit) => hit.messageId)).toEqual(["tool5", "tool4", "tool3"]);
  expect(searchMessages("bash", 3, "t", { activity: false }).map((hit) => hit.messageId)).toEqual(["text"]);
  expect((await searchMessagesAsync("bash", 3, "t", { activity: false })).map((hit) => hit.messageId)).toEqual(["text"]);
});

it("reads the next page of older matches from a time, repeating the row at that time", async () => {
  const first = searchMessages("bash", 2, "t");
  const next = searchMessages("bash", 2, "t", { before: first.at(-1)!.at });
  expect(next.map((hit) => hit.messageId)).toEqual(["tool4", "tool3"]);
  expect((await searchMessagesAsync("bash", 2, "t", { before: 3 })).map((hit) => hit.messageId)).toEqual(["tool3", "tool2"]);
});
