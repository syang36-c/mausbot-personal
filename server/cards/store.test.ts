import { mkdirSync, rmSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../message-db.ts";
import { createCards, reportItems, type ReportLeft } from "./store.ts";

const DAY = 86_400_000;
let at = 0, ids = 0, changes = 0, left: ReportLeft[] = [];
const cards = createCards({ now: () => at, newId: () => `c${++ids}`, changed: () => { changes++; }, report: (one) => { left.push(one); } });
beforeEach(() => {
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
  at = 100 * DAY; ids = 0; changes = 0; left = [];
});

const DAILY = `今天两条。

**1. Opus 5.6：同价发布**
对你有什么用：写代码更强
怎么上手：切过去 · https://example.com/a

**2. skills.sh：供应链攻击**
对你有什么用：先别装`;
const source = { key: "run1", kind: "learn" as const, from: "每日值得学", botId: "b1", threadId: "t1", messageId: "m1" };
const titles = () => cards.view().cards.map((card) => card.title);

it("makes one item of each numbered heading and keeps every word", () => {
  const items = reportItems(DAILY, "学习：两条");
  expect(items.map((item) => item.title)).toEqual(["Opus 5.6：同价发布", "skills.sh：供应链攻击"]);
  const said = items.map((item) => item.blocks.flatMap((block) => block.parts.map((part) => part.text)).join(""));
  expect(said[0]).toContain("今天两条。");
  expect(said[0]).toContain("https://example.com/a");
  expect(said[1]).toContain("先别装");
});

it("takes a long heading's headline as the title and puts the rest first in the text", () => {
  const story = "一个覆盖 8 个学科 45 个物理仿真实验的自主科学实验基准，最好的也只完成 57.8%。";
  const [item] = reportItems(`**1. LabAtlas（arXiv:2612.35038）：${story}**\n有什么用：看\n\n**2. 短的：同价发布**\n内容`, "x");
  expect(item!.title).toBe("LabAtlas（arXiv:2612.35038）");
  expect(item!.blocks[0]).toEqual({ kind: "text", parts: [{ text: story }] });
  expect(item!.blocks[1]!.parts[0]!.text).toContain("有什么用");
});

it("keeps a report whole when its headings are only its sections", () => {
  for (const note of ["**今天读什么**\n一篇\n\n**为什么**\n有用", "**1. 只有一条**\n内容", "一句话", ""]) {
    expect(reportItems(note, "处理：读一篇"), note).toMatchObject([{ title: "处理：读一篇" }]);
  }
});

it("adds a run's cards once and never replaces an older run's", () => {
  cards.add(source, reportItems(DAILY, "x"));
  cards.add(source, reportItems(DAILY, "x"));
  expect(changes).toBe(1);
  at += DAY;
  cards.add({ ...source, key: "run2", messageId: "m2" }, [{ title: "第二天", blocks: [] }]);
  expect(titles()).toEqual(["第二天", "Opus 5.6：同价发布", "skills.sh：供应链攻击"]);
  expect(cards.view().reports).toEqual({ m1: { total: 2, left: 2 }, m2: { total: 1, left: 1 } });
});

it("folds learning away after 7 days and keeps what needs them", () => {
  cards.add(source, reportItems(DAILY, "x"));
  cards.add({ ...source, key: "act", kind: "act", messageId: "m3" }, [{ title: "回邮件", blocks: [] }]);
  expect(titles()[0]).toBe("回邮件");
  cards.change("c1", { action: "later", until: at + 9 * DAY });
  at += 7 * DAY;
  expect(titles()).toEqual(["回邮件", "Opus 5.6：同价发布"]);
  at += 9 * DAY;
  expect(titles()).toEqual(["回邮件"]);
  expect(cards.view().reports.m1).toEqual({ total: 2, left: 0 });
});

it("takes each press, and undo brings the card back", () => {
  cards.add(source, reportItems(DAILY, "x"));
  cards.change("c1", { action: "done" });
  expect(titles()).toEqual(["skills.sh：供应链攻击"]);
  expect(cards.view().reports.m1).toEqual({ total: 2, left: 1 });
  cards.change("c1", { action: "reopen" });
  cards.change("c1", { action: "deleted" });
  expect(titles()).toEqual(["skills.sh：供应链攻击"]);
  cards.change("c1", { action: "reopen" });
  cards.change("c1", { action: "saved" });
  expect(cards.view().cards[0]).toMatchObject({ id: "c1", state: "open", savedAt: at });
  expect(cards.change("gone", { action: "done" })).toBe(false);
});

it("closes a question only when they write one of its answers in its chat, and drops a deleted chat's cards", () => {
  const act = { ...source, kind: "act" as const };
  cards.add({ ...act, key: "q1" }, [{ title: "旧问题", blocks: [] }], true);
  cards.add({ ...act, key: "q2" }, [{ title: "新问题", blocks: [], choices: ["留：<用途>", "弃"] }], true);
  cards.add({ ...act, key: "do" }, [{ title: "要做的事", blocks: [] }]);
  expect(cards.answered("elsewhere", "弃")).toBe(true);
  for (const words of ["这个什么情况", "弃用是什么意思", "留："]) expect(cards.answered("t1", words)).toBe(false);
  expect(titles()).toEqual(["旧问题", "新问题", "要做的事"].sort((a, b) => titles().indexOf(a) - titles().indexOf(b)));
  expect(cards.answered("t1", "留：用在 autolab")).toBe(false);
  expect(titles()).toEqual(["旧问题", "要做的事"]);
  cards.forget("t1");
  expect(cards.view()).toEqual({ cards: [], reports: {} });
});

it("closes a report's question when its answer is written in the chat, though the report only offered choices", () => {
  cards.add({ ...source, key: "todo", kind: "act" }, [{ title: "留还是弃", blocks: [], choices: ["留", "弃"] }]);
  expect(cards.answered("t1", "这篇讲什么")).toBe(false);
  expect(cards.answered("t1", "弃")).toBe(false);
  expect(titles()).toEqual([]);
  expect(cards.answered("t1", "弃")).toBe(true);
});

it("keeps a card's own conversation, and forgets only that when it is deleted", () => {
  cards.add(source, reportItems(DAILY, "x"));
  cards.talkIn("c1", "talk1");
  expect(cards.view().cards.map((card) => card.talkThreadId)).toEqual(["talk1", undefined]);
  cards.forget("talk1");
  expect(cards.card("c1")).toMatchObject({ id: "c1", threadId: "t1" });
  expect(cards.card("c1")!.talkThreadId).toBeUndefined();
});

it("says a report is handled once no other card of it waits, and open again after Undo", () => {
  const daily = { ...source, automationId: "a1" };
  cards.add(daily, reportItems(DAILY, "x"));
  cards.change("c1", { action: "done" });
  cards.change("c2", { action: "deleted" });
  cards.change("c2", { action: "reopen" });
  expect(left).toEqual([false, true].map((open) => ({ automationId: "a1", threadId: "t1", messageId: "m1", newest: true, open })));
  cards.change("c1", { action: "reopen" });
  expect(left).toHaveLength(2);
  cards.change("c1", { action: "done" });
  at += DAY;
  cards.add({ ...daily, key: "run2", messageId: "m2" }, [{ title: "第二天", blocks: [] }]);
  cards.change("c2", { action: "done" });
  expect(left.at(-1)).toMatchObject({ messageId: "m1", newest: false, open: false });
});

it("counts a card folded away after its week as handled", () => {
  cards.add({ ...source, automationId: "a1" }, reportItems(DAILY, "x"));
  cards.change("c1", { action: "later", until: at + 9 * DAY });
  at += 9 * DAY;
  cards.change("c1", { action: "done" });
  expect(left).toMatchObject([{ open: false }]);
});

it("drops the closing line that asks for an item's number, and keeps a heading's link", () => {
  const items = reportItems("### 1. [论文甲](https://example.com/p)\n看\n\n### 2. 乙\n合同 500 元，想好了回「同意」再做。\n\n另外两句\n\n想收进知识库回「学 1」，想让我细讲回「讲 1」。", "x");
  expect(items[0]!.blocks[0]).toEqual({ kind: "text", parts: [{ text: "论文甲", href: "https://example.com/p" }] });
  expect(items[1]!.blocks.map((block) => block.parts[0]!.text)).toEqual(["合同 500 元，想好了回「同意」再做。", "另外两句"]);
});
