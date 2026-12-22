// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

import { groupTodos, type TodoItem } from "../../../shared/todo-views";
import { publishLiveFrame } from "@/lib/live-events";
import { BotEditorStore, initialState } from "@/state/store";
import { TodosPage } from "./TodosPage";

const row = (title: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id: title, title, state: "open", sort: 1, planDate: null, planTime: null, dueDate: null, dueTime: null, updatedAt: 1, closedAt: null, deletedAt: null, ...over,
});
const sync = (seq: number, todos: TodoItem[], over: object = {}) => ({ epoch: "e1", seq, full: false, personZone: "UTC", todos, deleted: [], ...over });

/** The server's answers, in the order they are asked for. */
let answers: Array<object | Error>;
let asked: Array<{ path: string; signal?: AbortSignal | null; ops?: Array<{ kind: string; target?: { id?: string }; fields?: any }>; batchId?: string }>;

beforeEach(() => {
  answers = [];
  asked = [];
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T10:00:00Z") });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push({ path: String(url), signal: init?.signal, ...(init?.body ? JSON.parse(String(init.body)) : {}) });
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error("unexpected request");
    return new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } });
  });
  return () => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); };
});

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });

async function open(onTestFinished: (fn: () => void) => void) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => act(() => root.unmount()));
  const value = { state: initialState, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => root.render(createElement(BotEditorStore, { value, children: createElement(TodosPage) })));
  await settle();
  const titles = (name: string) => [...host.querySelectorAll(`[data-todo-group="${name}"] [data-todo-title]`)].map((el) => el.textContent);
  const press = (label: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!.click(); });
  const input = () => host.querySelector("input")!;
  const enter = async (text: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
  };
  return { host, titles, press, input, enter };
}

const DAY = [
  row("planned today", { planDate: "2026-12-21" }),
  row("due today", { dueDate: "2026-12-21" }),
  row("earlier", { planDate: "2026-12-18" }),
  row("tomorrow", { planDate: "2026-12-22" }),
  row("undated"),
  row("finished", { state: "done", closedAt: 5 }),
];

it("puts each todo in its column", async ({ onTestFinished }) => {
  const groups = groupTodos(DAY, "2026-12-21");
  const names = (rows: TodoItem[]) => rows.map((todo) => todo.title);
  expect(names(groups.today)).toEqual(["due today", "planned today", "earlier"]);
  expect(names(groups.later)).toEqual(["tomorrow", "undated"]);
  expect(names(groups.done)).toEqual(["finished"]);

  const timed = groupTodos([
    row("due, any time", { dueDate: "2026-12-21" }), row("due 17:00", { dueDate: "2026-12-21", dueTime: "17:00" }),
    row("tomorrow, any time", { planDate: "2026-12-22" }), row("tomorrow 09:00", { planDate: "2026-12-22", planTime: "09:00" }),
  ], "2026-12-21");
  expect(names(timed.today)).toEqual(["due 17:00", "due, any time"]);
  expect(names(timed.later)).toEqual(["tomorrow 09:00", "tomorrow, any time"]);

  answers.push(sync(6, DAY, { full: true }));
  const page = await open(onTestFinished);
  expect(page.titles("today")).toEqual(["due today", "planned today", "earlier"]);
  expect(page.titles("later")).toEqual(["tomorrow", "undated"]);
  expect(page.titles("done")).toEqual(["finished"]);
});

it("pulls once for newer changes and replaces everything under a new epoch", async ({ onTestFinished }) => {
  answers.push(sync(2, [row("old")], { full: true }));
  const page = await open(onTestFinished);
  const frames = async (...seqs: number[]) => {
    await act(async () => { for (const todoSeq of seqs) publishLiveFrame({ kind: "todos", todoSeq }); });
    await settle();
  };
  await frames(2, 1);
  expect(asked).toHaveLength(1);
  answers.push(sync(5, [row("new")]));
  await frames(3, 4, 5);
  expect(asked.map((request) => request.path)).toEqual(["/api/todos", "/api/todos?since=2&epoch=e1"]);
  expect(page.titles("later")).toEqual(["old", "new"]);
  answers.push(sync(9, [row("restored")], { epoch: "e2", full: true }));
  await frames(9);
  expect(page.titles("later")).toEqual(["restored"]);
});

it("writes a todo, finishes it, undoes that, and keeps the words when saving fails", async ({ onTestFinished }) => {
  answers.push(sync(0, [], { full: true }));
  const page = await open(onTestFinished);
  const applied = (seq: number, todos: TodoItem[]) => sync(seq, todos, { results: [{ opId: "x", status: "applied" }] });

  answers.push(applied(1, [row("买药")]));
  await page.enter("买药");
  expect(page.titles("later")).toEqual(["买药"]);
  expect(page.input().value).toBe("");
  expect(asked[1]!.ops).toMatchObject([{ kind: "create", fields: { title: "买药" } }]);

  answers.push(applied(2, [row("买药", { state: "done", closedAt: 2 })]), applied(3, [row("买药")]));
  await page.press("Done: 买药");
  await settle();
  expect(page.titles("done")).toEqual(["买药"]);
  await page.press("Undo");
  await settle();
  expect(asked.slice(2).map((request) => request.ops![0]!.kind)).toEqual(["done", "undo"]);
  expect(asked[3]!.ops![0]!.fields).toEqual({ batchId: asked[2]!.batchId });
  expect(page.titles("later")).toEqual(["买药"]);

  answers.push(new Error("offline"));
  await page.enter("交房租");
  expect(page.input().value).toBe("交房租");
  expect(page.host.textContent).toContain("Not saved");

  answers.push(sync(3, [], { results: [{ opId: "x", status: "rejected", code: "too_long" }] }));
  await page.enter("交房租");
  expect(page.input().value).toBe("交房租");
  expect(page.host.textContent).toContain("Too long");
});

it("undoes the finish though its circle was pressed twice", async ({ onTestFinished }) => {
  answers.push(sync(1, [row("买药")], { full: true }));
  const page = await open(onTestFinished);
  const done = [row("买药", { state: "done", closedAt: 2 })];
  answers.push(sync(2, done, { results: [{ opId: "x", status: "applied" }] }), sync(2, done, { results: [{ opId: "y", status: "already" }] }), sync(3, [row("买药")], { results: [{ opId: "z", status: "applied" }] }));
  await act(async () => {
    const circle = page.host.querySelector<HTMLButtonElement>('[aria-label="Done: 买药"]')!;
    circle.click(); circle.click();
  });
  await settle();
  await page.press("Undo");
  await settle();
  expect(asked[3]!.ops![0]!.fields).toEqual({ batchId: asked[1]!.batchId });
});

it("sends the same todo again when an answer was lost, and a new one once the words change", async ({ onTestFinished }) => {
  answers.push(sync(0, [], { full: true }), new Error("lost"), new Error("lost"), sync(1, [row("交房租")], { results: [{ opId: "x", status: "already" }] }), new Error("lost"));
  const page = await open(onTestFinished);
  await page.enter("交房租");
  await page.enter("交房租和水费");
  await page.enter("交房租和水费");
  expect(page.input().value).toBe("");
  await page.enter("交房租和水费");
  const ids = asked.slice(1).map((request) => request.ops![0]!.target!.id);
  expect(ids[1]).not.toBe(ids[0]);
  expect(ids[2]).toBe(ids[1]);
  expect(ids[3]).not.toBe(ids[2]);
});

it("reads again by itself after a failed read, and gives up on a request that hangs", async ({ onTestFinished }) => {
  const real = setTimeout;
  vi.stubGlobal("setTimeout", (run: () => void, ms?: number) => real(run, ms === 2_000 ? 0 : ms));
  answers.push(new Error("offline"), sync(1, [row("买药")], { full: true }));
  const page = await open(onTestFinished);
  await settle();
  expect(page.titles("later")).toEqual(["买药"]);
  expect(page.host.querySelector('[role="alert"]')).toBeNull();
  answers.push(new Error("offline"));
  await page.enter("交房租");
  expect(asked.map((request) => request.signal instanceof AbortSignal)).toEqual([true, true, true]);
});
