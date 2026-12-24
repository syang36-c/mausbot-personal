import { mkdirSync, rmSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../message-db.ts";
import { createCards, reportItems } from "./store.ts";

const DAY = 86_400_000;
let at = 0, ids = 0, changes = 0;
const cards = createCards({ now: () => at, newId: () => `c${++ids}`, changed: () => { changes++; } });
beforeEach(() => {
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
  at = 100 * DAY; ids = 0; changes = 0;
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
  expect(cards.answered("t1", "留：用在 autolab")).toBe(true);
  expect(titles()).toEqual(["旧问题", "要做的事"]);
  cards.forget("t1");
  expect(cards.view()).toEqual({ cards: [], reports: {} });
});
