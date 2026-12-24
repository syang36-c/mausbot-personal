// A page over a fake server that keeps the rows and records every command.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { vi, type TestContext } from "vitest";

import { nextDate, type Rule } from "../../../shared/todo-rule";

import { loadLocale, setLocale } from "@/lib/i18n";
import { publishLiveFrame } from "@/lib/live-events";
import { BotEditorStore, initialState } from "@/state/store";
import { TodosPage } from "./TodosPage";

export const row = (title: string, over: Record<string, unknown> = {}): Record<string, any> => ({
  id: title, title, note: "", state: "open", sort: 1, planDate: null, planTime: null, dueDate: null, dueTime: null, updatedAt: 1, closedAt: null, deletedAt: null, ...over,
});

export async function openPage(onTestFinished: TestContext["onTestFinished"], rows: Array<Record<string, any>>, extra: Record<string, unknown> = {}) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-12-21T10:00:00Z") });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await loadLocale("zh");
  const data = new Map(rows.map((each) => [each.id, each]));
  const state: Record<string, unknown> = { ...extra };
  const requests: Array<{ batchId?: string; ops: Array<{ kind: string; target?: { id?: string }; fields?: any }> }> = [];
  const reads: string[] = [];
  const history: Record<string, unknown[]> = {};
  let seq = 1;
  const undone = new Map<string, () => void>();
  /** How the next writes come back, in order: "lost" is saved but never answered, "offline" never arrives. */
  const replies: Array<"ok" | "lost" | "offline" | { status: string; code?: string; kept?: string[]; keptCount?: number }> = [];
  const sync = () => ({ epoch: "e1", seq, full: true, personZone: "UTC", todos: [...data.values()], deleted: [], ...state });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const answer = (body: object) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (String(url).startsWith("/api/todos/history")) {
      reads.push(String(url));
      return answer({ items: history[new URL(String(url), "http://x").searchParams.get("todoId")!] ?? [], next: null });
    }
    if (!init?.body) return answer(sync());
    const request = JSON.parse(String(init.body));
    requests.push(request);
    const reply = replies.shift() ?? "ok";
    if (reply === "offline") throw new Error("offline");
    if (typeof reply === "object") return answer({ ...sync(), results: request.ops.map((op: { opId: string }) => ({ opId: op.opId, ...reply })) });
    const refused = new Set<string>();
    for (const op of request.ops) {
      if (op.kind === "set" && repeatSet(op.target.id, op.fields)) { refused.add(op.opId); continue; }
      const lists = (state.lists ?? []) as Array<{ id: string; name: string }>;
      if (op.kind === "list_create") state.lists = [...lists, { id: op.target.id, name: op.fields.name }];
      else if (op.kind === "list_rename") state.lists = lists.map((each) => (each.id === op.target.id ? { ...each, name: op.fields.name } : each));
      else if (op.kind === "list_delete") {
        const filed = [...data.values()].filter((each) => each.listId === op.target.id);
        undone.set(request.batchId, () => { state.lists = lists; for (const each of filed) data.set(each.id, each); });
        state.lists = lists.filter((each) => each.id !== op.target.id);
        for (const each of filed) data.set(each.id, { ...each, listId: null });
      } else if (op.kind === "undo") undone.get(op.fields.batchId)?.();
      const held = data.get(op.target?.id);
      if (op.kind === "create") data.set(op.target.id, row(op.fields.title, { ...op.fields, id: op.target.id }));
      else if (op.kind === "meta_set") state.settings = op.fields;
      else if (held && op.kind === "skip") {
        // The server makes the next one as this one closes.
        data.set(held.id, { ...held, state: "cancelled", closedAt: Date.now() });
        data.set(`${held.id}+`, { ...held, id: `${held.id}+`, planDate: "2026-12-28", occurrenceDate: "2026-12-28" });
      }
      else if (held && op.kind === "done") data.set(held.id, { ...held, state: "done", closedAt: Date.now() });
      else if (held && op.kind === "unmark") data.set(held.id, { ...held, state: "missed" });
    }
    seq++;
    if (reply === "lost") throw new Error("lost");
    return answer({ ...sync(), results: request.ops.map((op: { opId: string }) => ({ opId: op.opId, ...(refused.has(op.opId) ? { status: "rejected", code: "not_allowed" } : { status: "applied" }) })) });
  });

  /** `set` as server/todo/apply.ts and series.ts::restart treat a repeat. True when it is refused. */
  function repeatSet(id: string, { rule, scope, ...fields }: { rule?: Rule | null; scope?: string; planDate?: string | null; dueDate?: string | null }): boolean {
    const held = data.get(id);
    if (!held) return false;
    const all = (state.series ?? []) as Array<{ id: string; rule: Rule; endedAt?: number | null }>;
    const series = all.find((each) => each.id === held.seriesId);
    const today = new Date().toISOString().slice(0, 10);
    if (series && !series.endedAt && scope === "this" && series.rule.basis === "schedule") {
      const next = nextDate(series.rule, held.occurrenceDate ?? today, today);
      if ([fields.planDate, fields.dueDate].some((date) => date && date >= next)) return true;
    }
    const updated: Record<string, any> = { ...held, ...fields };
    data.set(id, updated);
    if (rule === undefined) return false;
    if (!series) {
      if (rule) {
        state.series = [...all, { id: `s-${id}`, rule }];
        data.set(id, { ...updated, seriesId: `s-${id}`, occurrenceDate: updated.dueDate ?? updated.planDate });
      }
      return false;
    }
    state.series = all.map((each) => (each === series ? { ...each, ...(rule ? { rule, endedAt: null } : { endedAt: Date.now() }) } : each));
    if (!rule || JSON.stringify(rule) === JSON.stringify(series.rule) || updated.state !== "open") return false;
    const firstFrom = (day: string) => nextDate({ ...rule, every: 1 }, new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10), day);
    const own = updated.dueDate ?? updated.planDate;
    const date = rule.basis === "done" ? held.occurrenceDate : own && own > today && firstFrom(own) === own ? own : firstFrom(today);
    if (date === held.occurrenceDate) return false;
    data.set(id, { ...updated, state: "cancelled", closedAt: Date.now() });
    data.set(`${id}+`, { ...updated, id: `${id}+`, planDate: date, occurrenceDate: date });
    return false;
  }

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const value = { state: { ...initialState, connected: true }, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setLocale("en");
    document.body.replaceChildren();
  });
  const wait = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  let asked: { id?: string } | null = null;
  const draw = (connected: boolean) => act(async () => root.render(createElement(BotEditorStore, { value: { ...value, state: { ...value.state, connected, todoAsked: asked } }, children: createElement(TodosPage) })));
  await draw(true);
  await wait();
  /** The page loses the server, or finds it again. */
  const connect = async (on: boolean) => { await draw(on); await wait(); };

  const find = (selector: string) => document.querySelector<HTMLElement>(selector);
  const button = (label: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === label || each.textContent === label);
  const click = async (target: string | Element, init: MouseEventInit = {}) => {
    const element = typeof target === "string" ? button(target) : target;
    if (!element) throw new Error(`no button: ${String(target)}`);
    await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
    await wait();
  };
  const type = async (element: Element, text: string) => {
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      (element as HTMLElement).focus();
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, text);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const key = async (element: Element, name: string, init: KeyboardEventInit = {}) => {
    await act(async () => { element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
    await wait();
  };
  const blur = async (element: Element) => { await act(async () => { (element as HTMLElement).blur(); }); await wait(); };
  /** Something changed on another device. */
  const elsewhere = async (id: string, over: Record<string, unknown>) => {
    data.set(id, { ...data.get(id)!, ...over });
    seq++;
    await act(async () => publishLiveFrame({ kind: "todos", todoSeq: seq }));
    await wait();
  };
  const group = (name: string) => find(`[data-todo-group="${name}"]`);
  const titles = (name: string) => [...document.querySelectorAll(`[data-todo-group="${name}"] [data-todo-title]`)].map((each) => each.textContent);
  const line = (title: string) => [...document.querySelectorAll<HTMLElement>("[data-todo-row]")].find((each) => each.querySelector("[data-todo-title]")?.textContent === title)!;
  const ops = () => requests.flatMap((request) => request.ops);
  /** A banner or the command palette asks for one todo, or for the input line. */
  const ask = (id?: string) => { asked = { id }; return draw(true); };
  return { host, replies, connect, ask, requests, reads, history, ops, find, button, click, type, key, blur, wait, elsewhere, group, titles, line };
}
