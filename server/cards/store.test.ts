import { mkdirSync, rmSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../message-db.ts";
import { createCards, reportItems } from "./store.ts";

const DAY = 86_400_000;
let at = 0, ids = 0, changes = 0, handled: string[] = [];
const cards = createCards({ now: () => at, newId: () => `c${++ids}`, zone: () => "Asia/Hong_Kong", changed: () => { changes++; }, handled: (_threadId, messageId) => { handled.push(messageId); } });
beforeEach(() => {
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
  at = 100 * DAY; ids = 0; changes = 0; handled = [];
});

const DAILY = `今天两条。

**1. Opus 5.6：同价发布**
对你有什么用：写代码更强
怎么上手：切过去
原文：[X](https://example.com/a)

**2. skills.sh：供应链攻击**
对你有什么用：先别装
讨论：https://www.news.example/b`;
const source = { key: "run1", kind: "learn" as const, from: "每日值得学", botId: "b1", threadId: "t1", messageId: "m1" };
const titles = () => cards.view().cards.map((card) => card.title);

it("makes one item of each numbered heading and keeps every word", () => {
  const items = reportItems(DAILY, "两条", "learn");
  expect(items.map((item) => item.title)).toEqual(["Opus 5.6：同价发布", "skills.sh：供应链攻击"]);
  const said = items.map((item) => item.blocks.flatMap((block) => block.parts.map((part) => part.text)).join(""));
  expect(said[0]).toContain("今天两条。");
  expect(said[0]).toContain("怎么上手：切过去");
  expect(items.map((item) => item.blocks[0])).toEqual([{ kind: "links", parts: [{ text: "原文 · X", href: "https://example.com/a" }] }, { kind: "links", parts: [{ text: "讨论 · news.example", href: "https://www.news.example/b" }] }]);
  expect(said[1]).toContain("先别装");
});

it("takes a long heading's headline as the title and puts the rest first in the text", () => {
  const story = "一个覆盖 8 个学科 45 个物理仿真实验的自主科学实验基准，最好的也只完成 57.8%。";
  const [item] = reportItems(`**1. LabAtlas（arXiv:2612.35038）：${story}**\n有什么用：看\n\n**2. 短的：同价发布**\n内容`, "x", "act");
  expect(item!.title).toBe("LabAtlas（arXiv:2612.35038）");
  expect(item!.blocks[0]).toEqual({ kind: "text", parts: [{ text: story }] });
  expect(item!.blocks[1]!.parts[0]!.text).toContain("有什么用");
});

it("keeps a report whole when its headings are only its sections", () => {
  for (const note of ["**今天读什么**\n一篇\n\n**为什么**\n有用", "**1. 只有一条**\n内容", "一句话", ""]) {
    expect(reportItems(note, "处理：读一篇", "act"), note).toMatchObject([{ title: "处理：读一篇" }]);
  }
});

it("adds a run's cards once and never replaces an older run's", () => {
  cards.add(source, reportItems(DAILY, "x", "learn"));
  cards.add(source, reportItems(DAILY, "x", "learn"));
  expect(changes).toBe(1);
  at += DAY;
  cards.add({ ...source, key: "run2", messageId: "m2" }, [{ title: "第二天", blocks: [] }]);
  expect(titles()).toEqual(["第二天", "Opus 5.6：同价发布", "skills.sh：供应链攻击"]);
  expect(cards.view().reports).toEqual({ m1: { kind: "learn", total: 2, left: 2 }, m2: { kind: "learn", total: 1, left: 1 } });
});

it("makes one card of an issue of news, and leaves out what names no source", () => {
  const dropped: string[] = [];
  const [issue, ...more] = reportItems("开场白\n\n**1. 额度重置**\n今晚就跑。\n原文：[X](https://x.com/a) 中文：[IT之家](https://ithome.com/b)\n\n**2. 没有链接**\n[某人](https://x.com/c)说的\n\n**3. 新协议**\n讨论：[HN](https://hn.example/d)", "额度重置", "news", (title) => dropped.push(title));
  expect(more).toEqual([]);
  expect(issue).toEqual({ title: "额度重置", blocks: [
    { kind: "heading", parts: [{ text: "1. 额度重置" }] }, { kind: "text", parts: [{ text: "今晚就跑。" }] },
    { kind: "links", parts: [{ text: "原文 · X", href: "https://x.com/a" }, { text: "中文 · IT之家", href: "https://ithome.com/b" }] },
    { kind: "heading", parts: [{ text: "3. 新协议" }] }, { kind: "links", parts: [{ text: "讨论 · HN", href: "https://hn.example/d" }] },
  ] });
  expect(dropped).toEqual(["2. 没有链接"]);
  expect(reportItems("**1. 没有链接**\n说完了", "x", "news")).toEqual([]);
  expect(reportItems("讲一篇，没说出处", "x", "learn", (title) => dropped.push(title))).toEqual([]);
  expect(dropped).toHaveLength(2);
});

it("takes news away after a day or when the next issue comes, learning after 3 days, and keeps what needs them", () => {
  const news = { ...source, kind: "news" as const, automationId: "n1", only: true as const };
  cards.add(source, reportItems(DAILY, "x", "learn"));
  cards.add({ ...source, key: "act", kind: "act", messageId: "m3" }, [{ title: "回邮件", blocks: [] }]);
  cards.add({ ...news, key: "n1", messageId: "m4" }, [{ title: "第一期", blocks: [] }]);
  expect(cards.view().cards.map((card) => card.kind)).toEqual(["act", "learn", "learn", "news"]);
  at += DAY / 2;
  cards.add({ ...news, key: "n2", messageId: "m5" }, [{ title: "第二期", blocks: [] }]);
  cards.add({ ...news, key: "n2", messageId: "m5" }, [{ title: "第二期", blocks: [] }]);
  expect(titles()).toEqual(["回邮件", "Opus 5.6：同价发布", "skills.sh：供应链攻击", "第二期"]);
  at += DAY;
  expect(titles()).not.toContain("第二期");
  at += 2 * DAY;
  expect(titles()).toEqual(["回邮件"]);
  expect(cards.view().reports.m1).toEqual({ kind: "learn", total: 2, left: 0 });
});

it("takes each press, and undo brings the card back", () => {
  cards.add(source, reportItems(DAILY, "x", "learn"));
  cards.change("c1", { action: "done" });
  expect(titles()).toEqual(["skills.sh：供应链攻击"]);
  expect(cards.view().reports.m1).toEqual({ kind: "learn", total: 2, left: 1 });
  cards.change("c1", { action: "reopen" });
  cards.change("c1", { action: "deleted" });
  expect(titles()).toEqual(["skills.sh：供应链攻击"]);
  cards.change("c1", { action: "reopen" });
  expect(cards.view().cards[0]).toMatchObject({ id: "c1", state: "open" });
  expect(cards.change("gone", { action: "done" })).toBe(false);
});

it("closes a question only when they write one of its answers in its chat, and drops a deleted chat's cards", () => {
  const act = { ...source, kind: "act" as const };
  cards.add({ ...act, key: "q1" }, [{ title: "旧问题", blocks: [] }], true);
  cards.add({ ...act, key: "q2" }, [{ title: "新问题", blocks: [], choices: ["留：<用途>", "弃"] }], true);
  cards.add({ ...act, key: "do" }, [{ title: "要做的事", blocks: [] }]);
  cards.answered("elsewhere", "弃");
  for (const words of ["这个什么情况", "弃用是什么意思", "留："]) cards.answered("t1", words);
  expect(titles()).toEqual(["旧问题", "新问题", "要做的事"].sort((a, b) => titles().indexOf(a) - titles().indexOf(b)));
  cards.answered("t1", "留：用在 autolab");
  expect(titles()).toEqual(["旧问题", "要做的事"]);
  cards.forget("t1");
  expect(cards.view()).toMatchObject({ cards: [], reports: {} });
});

it("closes a report's question when its answer is written in the chat, though the report only offered choices", () => {
  cards.add({ ...source, key: "todo", kind: "act" }, [{ title: "留还是弃", blocks: [], choices: ["留", "弃"] }]);
  cards.answered("t1", "这篇讲什么");
  expect(titles()).toEqual(["留还是弃"]);
  cards.answered("t1", "弃");
  expect(titles()).toEqual([]);
});

it("keeps a card's own conversation, and forgets only that when it is deleted", () => {
  cards.add(source, reportItems(DAILY, "x", "learn"));
  cards.talkIn("c1", "talk1");
  expect(cards.view().cards.map((card) => card.talkThreadId)).toEqual(["talk1", undefined]);
  cards.forget("talk1");
  expect(cards.card("c1")).toMatchObject({ id: "c1", threadId: "t1" });
  expect(cards.card("c1")!.talkThreadId).toBeUndefined();
});

it("says a report is handled once no other card of it waits", () => {
  cards.add(source, reportItems(DAILY, "x", "learn"));
  cards.change("c1", { action: "done" });
  expect(handled).toEqual([]);
  cards.change("c2", { action: "deleted" });
  cards.change("c2", { action: "reopen" });
  expect(handled).toEqual(["m1"]);
  at += 4 * DAY;
  cards.change("c1", { action: "done" });
  expect(handled, "the other one is gone by itself").toEqual(["m1", "m1"]);
});

it("drops the closing line that asks for an item's number, and keeps a heading's link", () => {
  const items = reportItems("### 1. [论文甲](https://example.com/p)\n看\n\n### 2. 乙\n合同 500 元，想好了回「同意」再做。\n\n另外两句\n\n想收进知识库回「学 1」，想让我细讲回「讲 1」。", "x", "act");
  expect(items[0]!.blocks[0]).toEqual({ kind: "text", parts: [{ text: "论文甲", href: "https://example.com/p" }] });
  expect(items[1]!.blocks.map((block) => block.parts[0]!.text)).toEqual(["合同 500 元，想好了回「同意」再做。", "另外两句"]);
});
