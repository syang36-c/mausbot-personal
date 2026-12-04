import { expect, it } from "vitest";

import { assetMarkdown, editReducer, type EditState } from "./kb-edit";

const start: EditState = { text: "旧", hash: "h1", draft: "旧", savedDraft: null, conflict: null };
const conflicted = editReducer(editReducer(start, { type: "edit", draft: "我的草稿" }), { type: "conflict", current: "别人的", currentHash: "h2" });

it("keeps the draft through a conflict and parks it when the other version is loaded", () => {
  expect(conflicted.draft).toBe("我的草稿");
  expect(conflicted.conflict).toEqual({ current: "别人的", currentHash: "h2" });
  expect(editReducer(conflicted, { type: "reloadFromConflict" })).toEqual({ text: "别人的", draft: "别人的", hash: "h2", savedDraft: "我的草稿", conflict: null });
});

it("overwrites against the newer hash with the same draft, and a save settles the state", () => {
  const over = editReducer(conflicted, { type: "overwrite" });
  expect(over.hash).toBe("h2");
  expect(over.draft).toBe("我的草稿");
  expect(over.conflict).toBeNull();
  expect(editReducer(over, { type: "saved", text: "我的草稿", hash: "h3" })).toMatchObject({ text: "我的草稿", draft: "我的草稿", hash: "h3", savedDraft: null, conflict: null });
});

it("keeps what was typed while a save was in flight", () => {
  const typing = editReducer(start, { type: "edit", draft: "甲乙" });
  expect(editReducer(typing, { type: "saved", text: "甲", hash: "h2" })).toEqual({ text: "甲", hash: "h2", draft: "甲乙", savedDraft: null, conflict: null });
});

it("writes an image link relative to the document", () => {
  expect(assetMarkdown("wiki/sub/a.md", "raw/assets/x.png")).toBe("![](../../raw/assets/x.png)");
  expect(assetMarkdown("index.md", "raw/assets/x.png")).toBe("![](raw/assets/x.png)");
});
