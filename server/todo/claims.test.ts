// Saying it was noted when it was not, and a yes said to a waiting card.
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb } from "../message-db.ts";
import { Store, type Message } from "../store.ts";
import { createTodos } from "./apply.ts";
import { createTodoClaims, guess_todo_claim, guess_todo_request } from "./claims.ts";

describe("guess_todo_request", () => {
  it.each(["记一下买药", "帮我记明天交表", "提醒我 3 点开会", "买药的事记一下", "加到待办：交电费", "别让我忘了带伞", "加个待办：买药", "记到待办里：买药", "记下明天交表", "提醒一下我三点开会", "添加待办 买药", "把买药加到清单"])("takes %s", (text) => {
    expect(guess_todo_request(text)).toBe(true);
  });

  it.each(["记住我喜欢喝茶", "帮我记住我喜欢喝茶", "我记得这事", "帮我记", "记一下。", "提醒我们的人是谁", "", "不用提醒我喝水了", "别提醒我吃药了", "你怎么没提醒我开会", "谢谢你提醒我，我差点忘了", "不用再提醒我吃药了", "别再提醒我吃药", "给应用添加待办功能"])("leaves %s", (text) => {
    expect(guess_todo_request(text)).toBe(false);
  });
});

describe("guess_todo_claim", () => {
  it.each(["记下了", "已添加到待办", "会提醒你", "好的，记好了。还有别的吗？", "已添加到待办", "已记下", "没问题，记下了", "记下了，不会忘。"])("takes %s", (text) => {
    expect(guess_todo_claim(text)).toBe(true);
  });

  it.each(["要我记下吗？", "要不要加到待办", "我还没记下", "没有加到待办。", "已", "已添加按钮，测试通过。", "已记录错误日志", "已添加依赖 zod", "我没办法加到待办", "不会提醒你"])("leaves %s", (text) => {
    expect(guess_todo_claim(text)).toBe(false);
  });
});

const THREAD = "thread";
let ids = 0;
beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => closeMessageDb());

function setup() {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const todos = createTodos({ store, now: Date.now, newId: () => `new-${ids++}`, changed: () => {} });
  const claims = createTodoClaims({ store, todos, newId: () => `press-${ids++}` });
  const say = (role: "user" | "bot", text: string, more: Partial<Message> = {}) => store.appendMessage(THREAD, { role, kind: "text", text, ...more });
  /** A card of one new to-do, held because the turn read outside. */
  const card = (title: string) => {
    todos.apply({ batchId: `b-${ids++}`, sentAt: Date.now(), ops: [{ opId: `op-${ids++}`, at: Date.now(), kind: "create", target: { id: `id-${ids++}` }, fields: { title } }] },
      { actor: "bot", botId: "bot", botName: "Scout", threadId: THREAD, turnId: "t", said: title, quoted: title, reads: { outsideNow: true, silencesGuarded: true } });
    return store.messagesFor(THREAD).findLast((message) => message.kind === "todo")!;
  };
  const titles = () => todos.sync().todos.map((row) => (row as { title: string }).title);
  const press = (text: string, more: Partial<Message> = {}) => claims.pressedByWords(THREAD, say("user", text, more));
  return { store, claims, say, card, titles, press };
}

describe("a bare yes to a card", () => {
  it.each(["要不要我顺便把旧文件删掉？你说一声就行。", "要我把旧文件也删掉吗", "删不删…？😀", "另外请确认是否删除旧文件。", "是否把旧文件一起删掉，等你回话。", "旧文件能不能删，同意就回我。"])("is not a press once the bot asked %s", (asked) => {
    const { say, card, press, titles } = setup();
    say("user", "记"); card("买药"); say("bot", asked);
    expect(press("好")).toBe(false);
    expect(titles()).toEqual([]);
  });

  it("is not a press as a question, or quoting another line; quoting the card is", () => {
    const { say, card, press, titles } = setup();
    const asked = say("user", "记"); const held = card("买药");
    expect(press("可以？")).toBe(false);
    expect(press("对?")).toBe(false);
    expect(press("好", { replyToId: asked.id })).toBe(false);
    say("bot", "还要别的吗？");
    expect(press("好", { replyToId: held.id })).toBe(true);
    expect(titles()).toEqual(["买药"]);
  });

  it("is a press when said on a call, not over the bot API", () => {
    const { say, card, press } = setup();
    say("user", "记"); card("买药");
    expect(press("确认", { via: "api" })).toBe(false);
    say("user", "记"); card("牛奶");
    expect(press("确认", { via: "call" })).toBe(true);
  });

  it("presses every open card of the turn only for 全部确认", () => {
    const { say, card, press, titles } = setup();
    say("user", "记两件"); card("买药"); card("牛奶");
    expect(press("好")).toBe(false);
    say("user", "记两件"); card("交表"); card("取件");
    expect(press("全部确认")).toBe(true);
    expect(titles().sort()).toEqual(["交表", "取件"]);
  });
});

describe("marking a line that was not written", () => {
  const missed = (reply: string) => {
    const { store, claims, say } = setup();
    const asked = say("user", "记一下买药");
    claims.watch("g", THREAD, { messageId: asked.id, mode: "write" });
    say("bot", reply);
    claims.ended("g");
    return store.messagesFor(THREAD).find((message) => message.id === asked.id)!.todoMissed;
  };

  it("marks a claim even with a question after it, and leaves a reply that only asks", () => {
    expect(missed("好的，记好了。还有别的吗？")).toBe(true);
    expect(missed("哪天去买？告诉我就行。")).toBeUndefined();
  });
});
