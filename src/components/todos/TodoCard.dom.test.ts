// @vitest-environment happy-dom
// Todo cards, the "not noted" line and /todo in the real chat, over a fake server.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import { onArchiveNotice } from "@/components/bot-archive";
import { publishLiveFrame } from "@/lib/live-events";
import { noteTodo } from "@/lib/todo-capture";
import { BotEditorStore, initialState, type AppState, type Bot, type InstanceInfo, type Message } from "@/state/store";
import { ChatView } from "../ChatView";
import { GroupView } from "../GroupView";
import { row } from "./todo-test";

vi.mock("@/lib/interface-mode", async (original) => ({ ...(await original<typeof import("@/lib/interface-mode")>()), useAdvancedMode: () => mode.advanced }));
const mode = vi.hoisted(() => ({ advanced: true }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user", useSpeakerViewer: () => "me" }));
vi.mock("../DesktopCapabilities", async (original) => ({
  ...(await original<typeof import("../DesktopCapabilities")>()),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("../ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const bot: Bot = {
  id: "scout", threadId: "t", name: "Scout", title: "", description: "", color: "green", notifications: true, unread: false,
  busy: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
};
const titles = ["写论文", "写项目", "处理设备", "买药"];
const card = (todo: object): Message => ({ id: "card", at: Date.UTC(2026, 11, 21, 9), role: "bot", kind: "todo", text: "兜底文字", todo } as Message);
const saved = card({ kind: "saved", batchId: "b1", head: "x", items: titles.map((title) => ({ todoId: title, title })) });
const confirm = card({ kind: "confirm", source: "outside", items: ["交回执", "订酒店", "带电脑"].map((title) => ({ opId: `op-${title}`, title })) });

let root: Root;
let host: HTMLDivElement;
let data: Map<string, Record<string, any>>;
let ops: Array<{ kind: string; batchId?: string; target?: { id?: string }; fields?: any }>;
/** How the server answers one command, over "applied". */
let answers: (op: { kind: string; target?: { id?: string } }) => object | undefined;
let status = 200;
let extra: Record<string, unknown> = {};
const dispatch = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 21, 10) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await loadLocale("zh");
  data = new Map(titles.map((title) => [title, row(title)]));
  ops = [];
  status = 200;
  extra = {};
  answers = () => undefined;
  mode.advanced = true;
  let seq = 1;
  const sync = () => ({ epoch: "e1", seq: seq++, full: true, personZone: "UTC", todos: [...data.values()], deleted: [], ...extra });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith("/api/todos")) return new Promise(() => {});
    if (status !== 200) return new Response("{}", { status });
    if (!init?.body) return Response.json(sync());
    const request = JSON.parse(String(init.body));
    ops.push(...request.ops.map((op: object) => ({ ...op, batchId: request.batchId })));
    const already = new Set<string>();
    for (const op of request.ops) {
      const held = data.get(op.target?.id);
      if (op.kind === "done") data.set(held!.id, { ...held!, state: "done" });
      if (op.kind === "undo" && op.fields.batchId === "b1") for (const [id, each] of data) data.set(id, { ...each, deletedAt: 1 });
      if (op.kind === "set") data.set(held!.id, { ...held!, ...op.fields });
      if (op.kind === "skip") {
        data.set(held!.id, { ...held!, state: "cancelled" });
        data.set("next", row(held!.title, { id: "next", seriesId: held!.seriesId, planDate: "2026-12-28", occurrenceDate: "2026-12-28" }));
      }
      if (op.kind === "create" && held) already.add(op.opId);
      else if (op.kind === "create") data.set(op.target.id, row(op.fields.title, { ...op.fields, id: op.target.id }));
      if (op.kind === "restore") data.set(held!.id, { ...held!, deletedAt: null });
      if (op.kind === "stop") {
        data.set(held!.id, { ...held!, state: "cancelled" });
        extra = { series: (extra.series as object[]).map((each) => ({ ...each, endedAt: 1 })) };
      }
    }
    return Response.json({ ...sync(), results: request.ops.map((op: { opId: string }) => ({ opId: op.opId, status: already.has((op as { opId: string }).opId) ? "already" : "applied", ...answers(op as never) })) });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setLocale("en");
});

const wait = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done)); });
async function draw(children: ReturnType<typeof createElement>, state: Partial<AppState>) {
  const value = { state: { ...initialState, connected: true, ...state }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => root.render(createElement(BotEditorStore, { value, children })));
  await wait();
}
async function chat(messages: Message[], state: Partial<AppState> = {}) {
  const shown = { ...bot, messages };
  const instances = [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo];
  await draw(createElement(ChatView, { bot: shown }), { selectedId: bot.id, bots: [shown], instances, ...state });
}
const settled = (message: Message, outcome: object) => ({ ...message, todo: { ...message.todo!, outcome } } as Message);
const section = () => host.querySelector<HTMLElement>("[data-todo-card]")!;
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === label);
const click = async (target: string | Element) => {
  const element = typeof target === "string" ? button(target) : target;
  if (!element) throw new Error(`no button: ${String(target)}`);
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
  await wait();
};

it("shows what was noted with tool calls hidden, ticks, follows other places and undoes the batch", async () => {
  await chat([saved]);
  expect(section().textContent).toContain("已记下 4 件");
  expect(section().querySelectorAll("li")).toHaveLength(4);

  await click("完成：写论文");
  expect(ops.at(-1)).toMatchObject({ kind: "done", target: { id: "写论文" } });
  expect(button("完成：写论文")!.getAttribute("aria-checked")).toBe("true");

  data.set("买药", { ...data.get("买药")!, state: "done" });
  await act(async () => publishLiveFrame({ kind: "todos", todoSeq: 99 }));
  await wait();
  expect(button("完成：买药")!.getAttribute("aria-checked")).toBe("true");

  await click("撤销");
  expect(ops.at(-1)).toMatchObject({ kind: "undo", fields: { batchId: "b1" } });
  expect(section().textContent).toContain("已撤销：写论文、写项目、处理设备、买药");
  const undone = ops.at(-1)!.batchId;
  expect(undone).toBeTruthy();
  await click("恢复");
  expect(ops.at(-1)).toMatchObject({ kind: "undo", fields: { batchId: undone } });
});

const mum = "给妈妈打电话";
const one = card({ kind: "saved", batchId: "b1", items: [{ todoId: mum, title: mum }] });
const item = (title: string) => [...section().querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) => each.textContent!.startsWith(title))!;

it("says under one row what was done to it since", async () => {
  data.set(mum, row(mum, { planDate: "2026-12-21" }));
  await chat([one]);
  expect(section().querySelector("h3")).toBeNull();
  expect(section().textContent).toContain("已记下撤销");

  await click("改期 今天");
  await click(item("明天"));
  expect(section().textContent).toContain("已改到 明天 周二 12/22，原来今天撤销");
  expect(section().querySelectorAll("[aria-live]")).toHaveLength(1);
});

it.each([
  ["15:10 再提醒", { planDate: "2026-12-21", planTime: "09:00" }, { rings: [{ todoId: mum, kind: "snooze", dueAt: Date.UTC(2026, 11, 21, 15, 10) }] }],
  ["已过 15:00", { planDate: "2026-12-21", planTime: "15:00" }, {}],
  ["09:00 默认", { planDate: "2026-12-22", planTime: "09:00", timeAssumed: true }, {}],
])("ends the row with %s", async (words, todo, more) => {
  vi.setSystemTime(Date.UTC(2026, 11, 21, 15, 5));
  data.set(mum, row(mum, todo));
  extra = more;
  await chat([one]);
  expect(section().textContent).toContain(words);
});

it("names the next turn of a skipped repeat and can stop it", async () => {
  data.set(mum, row(mum, { planDate: "2026-12-21", occurrenceDate: "2026-12-21", seriesId: "s" }));
  extra = { series: [{ id: "s", rule: { unit: "week", every: 1, basis: "schedule", weekdays: [1] } }] };
  await chat([one]);
  await click(section().querySelector('[aria-label="更多"]')!);
  await click(item("跳过这次"));
  expect(section().textContent).toContain("已跳过这次，下一次 周一 12/28");
  await click("以后都停");
  expect(ops.at(-1)).toMatchObject({ kind: "stop", target: { id: "next" } });
  const stopped = ops.at(-1)!.batchId;
  expect(stopped).toBeTruthy();
  expect(section().textContent).toContain("已停止重复撤销");
  expect(button("恢复")).toBeUndefined();
  await click("撤销");
  expect(ops.at(-1)).toMatchObject({ kind: "undo", fields: { batchId: stopped } });
});

it("shrinks an undone card to one line that restores", async () => {
  data.set(mum, row(mum));
  await chat([one]);
  await click("撤销");
  expect(section().textContent).toContain(`已撤销：${mum}恢复`);
  expect(section().querySelectorAll("li")).toHaveLength(0);
});

it("asks which one and sends that one", async () => {
  const ask = card({ kind: "ask", items: [{ opId: "op-a", todoId: "a", title: "早上吃药" }, { opId: "op-b", todoId: "b", title: "晚上吃药" }] });
  await chat([ask]);
  expect(section().textContent).toContain("哪一件？");
  expect(section().querySelectorAll("li button")).toHaveLength(2);
  await click("晚上吃药");
  expect(ops.at(-1)).toMatchObject({ kind: "confirm", fields: { messageId: "card", rows: [{ opId: "op-b" }] } });
  expect(button("早上吃药")!.disabled).toBe(true);
  await chat([settled(ask, { kind: "applied", count: 1, batchId: "b7" })]);
  expect(section().textContent).toContain("已改 1 件");
  expect(section().textContent).not.toContain("哪一件");
});

const many = ["写论文", "写项目", "处理设备", "整理书架", "回邮件", "约牙医", "交报销单", "交回执"];
const bulk = card({ kind: "confirm", source: "bulk", items: [
  ...many.map((title) => ({ opId: `op-${title}`, todoId: title, title, before: "今天", after: "周二 12/22" })),
  ...["晨跑", "吃药"].map((title) => ({ todoId: title, title })),
] });
function bulkRows() {
  for (const title of [...many, "晨跑", "吃药"]) data.set(title, row(title));
  for (const title of ["交报销单", "交回执"]) data.set(title, row(title, { dueDate: "2026-12-25" }));
}

it("shows a bulk change due rows first and undoes all of it", async () => {
  bulkRows();
  await chat([bulk]);
  expect(section().querySelector("h3")!.textContent).toBe("要把 8 件改到明天");
  expect([...section().querySelectorAll("li span[title]")].map((each) => each.textContent)).toEqual(["交报销单", "交回执", "写论文"]);
  expect(section().textContent).toContain("周五 12/25 截止，今天 → 周二 12/22");
  expect(section().textContent).toContain("还有 5 件");
  expect(section().textContent).toContain("2 件重复的不动");

  await click("确认这 8 件");
  expect(button("确认这 8 件")!.closest("fieldset")!.disabled).toBe(true);
  await chat([settled(bulk, { kind: "applied", count: 7, batchId: "b9", kept: [{ title: "交报销单", code: "changed" }] })]);
  expect(section().textContent).toContain("已改 7 件。「交报销单」后来改过，没动");
  await click("撤销");
  expect(ops.at(-1)).toMatchObject({ kind: "undo", fields: { batchId: "b9" } });
  expect(section().textContent).toContain("已撤销");
});

it("says all of a bulk change was made", async () => {
  bulkRows();
  await chat([settled(bulk, { kind: "applied", count: 8, batchId: "b9" })]);
  expect(section().textContent).toBe("已改 8 件撤销");
});

it("closes a refused bulk change to one line", async () => {
  bulkRows();
  await chat([bulk]);
  await click("不用了");
  expect(ops.at(-1)).toMatchObject({ kind: "reject", fields: { messageId: "card" } });
  await chat([settled(bulk, { kind: "rejected", count: 0 })]);
  expect(section().textContent).toBe("没有改");
});

it("keeps yesterday's unanswered card to one line until opened", async () => {
  await chat([{ ...confirm, at: Date.UTC(2026, 11, 20, 9) }]);
  expect(section().textContent).toContain("还没确认：");
  expect(button("记下这 3 件")).toBeUndefined();
  await click("展开");
  expect(button("记下这 3 件")).toBeDefined();
});

const asked = (items: object[]) => card({ kind: "confirm", source: "outside", items });
const ends = () => [...section().querySelectorAll("li")].map((each) => each.lastElementChild!.textContent);

it("writes a new row's days from its when, due first", async () => {
  vi.setSystemTime(new Date(2026, 11, 22, 10));
  const items = [{ planDate: "2026-12-23", planTime: "15:00" }, { dueDate: "2026-12-26" }, { planDate: "2026-12-23", dueDate: "2026-12-26", dueTime: "18:00" }, {}]
    .map((when, at) => ({ opId: `op-${at}`, title: `件${at}`, after: "12/1", when }));
  await chat([{ ...asked(items), at: Date.UTC(2026, 11, 22, 9) }]);
  expect(ends()).toEqual(["明天 周三 12/23 15:00", "周六 12/26 截止", "周六 12/26 18:00 截止，明天 周三 12/23", "没定日期"]);
});

it("says where a changed row moves from and to, and offers a time only on a row with a when", async () => {
  await chat([asked([
    { opId: "op-a", todoId: "写论文", title: "写论文", before: "12/21", after: "12/25", when: { planDate: "2026-12-25" } },
    { opId: "op-b", todoId: "写项目", title: "写项目", before: "12/21", after: "12/21", when: { planDate: "2026-12-21", dueDate: "2026-12-25" } },
    { opId: "op-c", todoId: "买药", title: "买药", after: "不做了" },
  ])]);
  expect(ends()).toEqual(["改期 今天 → 周五 12/25", "改期 今天 → 周五 12/25 截止", "不做了"]);
  expect(section().querySelectorAll("[data-todo-when]")).toHaveLength(2);
});

it("moves only the planned day, keeping the planned clock and leaving the due date alone", async () => {
  await chat([asked([
    { opId: "op-a", title: "交回执", when: { dueDate: "2026-12-26", dueTime: "18:00" } },
    { opId: "op-b", title: "订酒店", when: { planDate: "2026-12-23", planTime: "09:00" } },
  ])]);
  for (const title of ["交回执", "订酒店"]) {
    await click(`改期 ${title}`);
    await click(item("明天"));
  }
  expect(ends()).toEqual(["周六 12/26 18:00 截止，明天 周二 12/22", "明天 周二 12/22 09:00"]);
  await click("记下这 2 件");
  expect(ops.at(-1)!.fields.rows).toEqual([{ opId: "op-a", fields: { planDate: "2026-12-22" } }, { opId: "op-b", fields: { planDate: "2026-12-22" } }]);
});

it("writes what every row rests on once, and each its own when they differ", async () => {
  const said = "记几件事：" + "很长".repeat(40);
  const shown = `你说：“${said.slice(0, 60)}”`;
  for (const items of [["投稿", "装系统"], ["投稿"]]) {
    await chat([asked(items.map((title) => ({ opId: title, title, basis: said })))]);
    expect(section().textContent!.split(shown)).toHaveLength(2);
    expect(section().querySelector("li")!.textContent).not.toContain("很长");
  }
  await chat([asked([{ opId: "a", title: "投稿", basis: "投稿那句" }, { opId: "b", title: "装系统", basis: "装系统那句" }])]);
  expect(section().textContent).not.toContain("你说");
  expect([...section().querySelectorAll("li")].map((each) => each.textContent)).toEqual([expect.stringContaining("投稿那句"), expect.stringContaining("装系统那句")]);
});

it("hints once under the first noted card", async () => {
  const config = { onboarding: { completedAt: "2026-01-01", version: 1, hintsSeen: [] } } as unknown as AppState["config"];
  await chat([saved, { ...one, id: "card2" }], { config });
  expect(host.querySelectorAll('[data-card-hint="todo.card"]')).toHaveLength(1);
});

it("hints in Simple mode too", async () => {
  vi.resetModules();
  mode.advanced = false;
  const { CardHint } = await import("@/components/CardHint");
  const { BotEditorStore: Store } = await import("@/state/store");
  const state = { ...initialState, config: { onboarding: { completedAt: "2026-01-01", version: 1, hintsSeen: [] } } };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => root.render(createElement(Store, { value: value as never, children: createElement(CardHint, { id: "todo.card" }) })));
  expect(host.querySelector('[data-card-hint="todo.card"]')).not.toBeNull();
});

it("asks on a card, keeps only the ticked rows and takes its buttons away", async () => {
  await chat([confirm]);
  expect(section().textContent).toContain("还没记下，请先看一眼");
  expect(section().textContent).toContain("来自刚看的网页");
  expect(button("记下这 3 件")).toBeDefined();

  await click(section().querySelectorAll("input[type=checkbox]")[1]!);
  await click("记下这 2 件");
  expect(ops.at(-1)).toMatchObject({ kind: "confirm", fields: { messageId: "card", rows: [{ opId: "op-交回执" }, { opId: "op-带电脑" }] } });
  expect(button("记下这 2 件")!.closest("fieldset")!.disabled).toBe(true);
  await chat([settled(confirm, { kind: "applied", count: 2, batchId: "b8" })]);
  expect(section().textContent).toContain("已记下 2 件");
  expect(button("不用了")).toBeUndefined();
});

it("is read-only once settled, disabled offline and plain text without permission", async () => {
  await chat([settled(confirm, { kind: "expired", count: 0 })]);
  expect(section().textContent).toBe("没有记这 3 件");
  expect(button("不用了")).toBeUndefined();

  await chat([settled(bulk, { kind: "applied", count: 5, kept: [{ title: "买书", code: "parent" }, { title: "写信", code: "gone" }, { title: "跑步", code: "done" }] })]);
  expect(section().textContent).toBe("已改 5 件。「买书」的上一级没记，没动。「写信」已经不在了，没动。「跑步」刚完成了，没动");

  await chat([confirm], { connected: false });
  expect(button("记下这 3 件")!.closest("fieldset")!.disabled).toBe(true);
  expect(section().textContent).toContain("连上后再改");

  act(() => root.unmount());
  root = createRoot(host);
  status = 403;
  await chat([confirm]);
  expect(host.textContent).toContain("兜底文字");
  expect(button("不用了")).toBeUndefined();
});

it("offers to note a missed sentence, once", async () => {
  await chat([{ id: "ask", at: 1, role: "user", kind: "text", text: "记一下买药", todoMissed: true } as Message]);
  expect(host.textContent).toContain("这句还没记进待办");
  await click("记为待办");
  expect(ops).toMatchObject([{ kind: "create", fields: { title: "买药" } }]);
  expect(ops[0]!.fields).not.toHaveProperty("planDate");
  expect(ops[0]!.fields).not.toHaveProperty("planTime");
  expect(host.textContent).not.toContain("这句还没记进待办");
});

it.each(["/todo 买药 明天", "/待办 买药 明天"])("%s saves without starting a turn", async (text) => {
  await chat([]);
  const area = host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!;
  dispatch.mockClear();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await wait();
  expect(ops).toMatchObject([{ kind: "create", fields: { title: "买药", planDate: "2026-12-22" } }]);
  expect(dispatch.mock.calls.filter(([action]) => action.type === "send")).toEqual([]);
  expect(area.value).toBe("");
});

it("draws the same card in a group chat", async () => {
  const group: AppState["groups"][number] = {
    id: "room", threadId: "room-thread", name: "Planning", memberIds: [bot.id], defaultResponder: { kind: "member", botId: bot.id },
    bulletin: "", unread: false, createdAt: 1, messages: [{ ...saved, from: { botId: bot.id, name: "Scout" } } as Message],
  };
  await draw(createElement(GroupView, { group }), { bots: [bot], groups: [group], selectedId: group.id });
  await click("完成：写项目");
  expect(ops.at(-1)).toMatchObject({ kind: "done", target: { id: "写项目" } });
});

const shanghai = async () => {
  vi.setSystemTime(Date.UTC(2026, 11, 21, 2));
  extra = { personZone: "Asia/Shanghai" };
  await chat([saved]);
};
const notices = () => {
  const said: Array<{ error: boolean; text: string }> = [];
  const stop = onArchiveNotice((notice) => notice && said.push(notice));
  return { said, stop };
};

it.each([
  ["提醒我明天交表", "交表", "2026-12-22", "09:00"],
  ["明天提醒我交表", "交表", "2026-12-22", "09:00"],
  ["提醒我晚上吃药", "吃药", "2026-12-21", "20:00"],
  ["提醒我一会儿关火", "关火", "2026-12-21", "10:30"],
  ["记下周三开会", "开会", "2026-12-30", undefined],
  ["帮我记上午10点开会", "开会", "2026-12-22", "10:00"],
  ["帮我记下个月交房租", "交房租", "2027-01-01", undefined],
  ["帮我记上海出差", "上海出差", undefined, undefined],
  ["帮我记个人所得税申报", "个人所得税申报", undefined, undefined],
])("notes %s", async (said, title, date, time) => {
  await shanghai();
  await act(async () => { await noteTodo(said, "said:x"); });
  const { fields } = ops.at(-1)!;
  expect([fields.title, fields.planDate, fields.planTime]).toEqual([title, date, time]);
});

it("says the default clock it saved", async () => {
  await shanghai();
  const notice = notices();
  await act(async () => { await noteTodo("提醒我明天交表", "said:x"); });
  notice.stop();
  expect(notice.said.at(-1)!.text).toBe("已记进待办：交表 · 明天 周二 12/22 09:00 默认");
});

it.each([["in the trash", 1], ["still listed", null]])("restores the same todo noted again while it is %s", async (_, deletedAt) => {
  data.set("said:x", row("买药", { id: "said:x", deletedAt }));
  let why: string | null = "";
  await act(async () => { why = await noteTodo("记一下买药", "said:x"); });
  expect(why).toBeNull();
  expect(ops.map((op) => [op.kind, op.target?.id])).toEqual([["create", "said:x"], ["restore", "said:x"]]);
  expect(data.get("said:x")!.deletedAt).toBeNull();
});

const timedCard = (when: object) => asked([{ opId: "op-交回执", title: "交回执", when }]);

it("offers a clock only once the row has a day, and shows the clock that will be saved", async () => {
  extra = { personZone: "Pacific/Kiritimati" };
  vi.setSystemTime(Date.UTC(2026, 11, 21, 2));
  await chat([timedCard({})]);
  await click("改期 交回执");
  expect(item("提醒")).toBeUndefined();
  await chat([timedCard({ planDate: "2026-12-22", planTime: "09:00" })]);
  await click(item("今天"));
  expect(button("改期 交回执")!.textContent).toBe("09:00");
  await click("改期 交回执");
  await click(item("提醒"));
  const clock = section().querySelector<HTMLInputElement>("input[type=time]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(clock, "12:00");
    clock.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("保存")!.disabled).toBe(true);
});

it("offers a repeat only the days before its next turn", async () => {
  data.set(mum, row(mum, { planDate: "2026-12-21", occurrenceDate: "2026-12-21", seriesId: "s" }));
  extra = { series: [{ id: "s", rule: { unit: "week", every: 1, basis: "schedule", weekdays: [1] } }] };
  await chat([one]);
  await click("改期 今天");
  expect(item("今天")).toBeDefined();
  expect(item("下周一")).toBeUndefined();
});

const keptAnswer = () => { answers = (op) => (op.kind === "undo" ? { kept: ["写论文"], keptCount: 2 } : undefined); };

it.each([["a noted card", saved], ["a settled card", settled(confirm, { kind: "applied", count: 3, batchId: "b8" })]])("names what undoing %s left alone", async (_, message) => {
  keptAnswer();
  await chat([message]);
  await click("撤销");
  expect(section().textContent).toContain("「写论文」后来又改过，没有还原，另有 1 件");
  expect(section().textContent).not.toContain("已撤销");
});

it.each([["ignored", "别处后来改过，这次没改"], ["gone", "这件事已经不在了"]])("says why a command was %s and offers no retry", async (status, words) => {
  answers = () => ({ status });
  await chat([saved]);
  await click("完成：写论文");
  expect(section().textContent).toContain(words);
  expect(button("重试")).toBeUndefined();
  const notice = notices();
  await act(async () => { await noteTodo("买药", "said:x"); });
  notice.stop();
  expect(notice.said.at(-1)).toEqual({ error: true, text: words });
});

it("reports the first of several commands that did not save", async () => {
  answers = (op) => (op.target?.id === "吃药" ? { status: "gone" } : undefined);
  bulkRows();
  await chat([bulk]);
  await click("跳过这次");
  expect(section().textContent).toContain("这件事已经不在了");
});

it.each([["12/22", true], ["12/24", false]])("keeps undo on a changed row that now stands on %s", async (now, same) => {
  data.set(mum, row(mum, { planDate: `2026-${now.replace("/", "-")}` }));
  await chat([card({ kind: "saved", batchId: "b1", items: [{ todoId: mum, title: mum, before: "12/21", after: "12/22" }] })]);
  expect(button("撤销")).toBeDefined();
  expect(section().textContent!.includes("原来12/21")).toBe(same);
  expect(section().textContent).toContain(now);
});

it("is named by its title when a single row has no second line", async () => {
  data.set(mum, row(mum));
  await chat([{ ...one, at: Date.UTC(2026, 11, 19, 9) }]);
  expect(document.getElementById(section().getAttribute("aria-labelledby")!)?.textContent).toBe(mum);
});

it("leaves the notice to say why a missed sentence or /todo did not save", async () => {
  await chat([{ id: "ask", at: 1, role: "user", kind: "text", text: "记一下买药", todoMissed: true } as Message]);
  status = 500;
  await click("记为待办");
  expect(host.querySelector("[data-todo-missed]")!.textContent).toBe("这句还没记进待办记为待办");
  const area = host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!;
  dispatch.mockClear();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "/todo 买药");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await wait();
  expect(dispatch.mock.calls.filter(([action]) => action.type === "error")).toEqual([]);
  expect(area.value).toBe("/todo 买药");
});

it("shows the missed line beside where the message came from", async () => {
  await chat([{ id: "ask", at: 1, role: "user", kind: "text", text: "记一下买药", todoMissed: true, via: "api" } as Message]);
  expect(host.querySelector("[data-todo-missed]")).not.toBeNull();
  expect(host.querySelector("[data-via-bot-api]")).not.toBeNull();
});
