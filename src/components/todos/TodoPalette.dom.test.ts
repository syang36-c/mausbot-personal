// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BotSettingsDialog } from "@/components/BotSettingsDialog";
import { CommandPalette, openCommandPalette } from "@/components/CommandPalette";
import { setAdvancedMode } from "@/lib/interface-mode";
import { loadLocale, setLocale } from "@/lib/i18n";
import { StoreProvider, useStore } from "@/state/store";
import { openPage, row } from "./todo-test";

class Source {
  static made: Source[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string; lastEventId?: string }) => void) | null = null;
  constructor(readonly url: string) { Source.made.push(this); }
  close() {}
}

const bot = { id: "scout", name: "Scout", threadId: "t1", title: "", description: "", color: "blue", notifications: true, unread: false, createdAt: 1,
  modelSelection: { instanceId: "claude", model: "opus" }, tasks: [{ threadId: "t1", title: "Chat", createdAt: 1 }], messages: [] };

let store!: ReturnType<typeof useStore>;
let todos: Array<Record<string, any>>;
let ops: Array<{ kind: string; fields: Record<string, unknown> }>;
let patches: Array<Record<string, unknown>>;
let saved: Record<string, unknown>;
let failPatch: boolean;
let failOps: boolean;
let hits: object[];
/** Holds the next write until the test lets it go. */
let held: Promise<void> | null;
let unmount: (() => Promise<void>) | null;

const wait = (ms = 0) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

function Page({ settings }: { settings: boolean }) {
  store = useStore();
  const shown = store.state.bots[0];
  return settings ? (shown ? createElement(BotSettingsDialog, { bot: shown }) : null) : createElement(CommandPalette);
}

async function mount(settings: boolean, over: Record<string, unknown> = {}) {
  saved = { ...bot, ...over };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(async () => root.unmount());
  await act(async () => root.render(createElement(StoreProvider, null, createElement(Page, { settings }))));
  await act(async () => Source.made[0]!.onmessage?.({ data: JSON.stringify({ kind: "hello", cursor: "s:1", resumed: false }) }));
  await wait(20);
}

/** The simple settings keep this switch behind the gear, in the permissions pop-up. */
async function openSettingsPage() {
  await act(async () => document.querySelector<HTMLButtonElement>("[data-panel-gear]")!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-panel-row="access"]')!.click());
  await wait(20);
}

beforeEach(async () => {
  Source.made = [];
  todos = [];
  ops = [];
  patches = [];
  failPatch = false;
  failOps = false;
  hits = [];
  held = null;
  unmount = null;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T10:00:00Z") });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("fetch", async (path: unknown, init?: RequestInit) => {
    const url = String(path);
    const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const sync = { epoch: "e1", seq: 1, full: true, personZone: "UTC", todos, deleted: [] };
    if (url.startsWith("/api/todos/ops")) {
      await held;
      if (failOps) throw new Error("offline");
      const request = JSON.parse(String(init!.body));
      ops.push(...request.ops);
      return answer({ ...sync, results: request.ops.map((op: { opId: string }) => ({ opId: op.opId, status: "applied" })) });
    }
    if (url.startsWith("/api/todos")) return answer(sync);
    if (url.startsWith("/api/search")) return answer({ hits });
    if (init?.method === "PATCH") {
      const patch = JSON.parse(String(init.body));
      patches.push(patch);
      if (failPatch) return answer({ error: "no" }, 500);
      return answer({ bot: (saved = { ...saved, ...patch }) });
    }
    if (url.startsWith("/api/bots/scout?")) return answer({ bot: saved });
    if (url.startsWith("/api/bots?") || url === "/api/bots") return answer({ bots: [saved], groups: [], sections: [], botQueuedMessages: {}, computerControl: {} });
    if (url.includes("/memory")) return answer({ error: "none" }, 404);
    return answer({});
  });
  await loadLocale("zh");
});

afterEach(async () => {
  await unmount?.();
  setAdvancedMode(false);
  setLocale("en");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const palette = () => document.querySelector('[role="dialog"]');
const input = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
async function ask(words: string) {
  await act(async () => openCommandPalette());
  await wait(20);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), words);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = async () => {
  await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await wait(200);
};
const escape = () => act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const results = () => [...palette()!.querySelectorAll("button")].map((each) => each.textContent);
const click = async (text: string) => {
  await act(async () => button(text)!.click());
  await wait(20);
};
const hit = { botId: "scout", threadId: "t1", messageId: "m1", name: "Scout", snippet: "买药了吗", matchStart: 0, matchLength: 2, onActivePath: true };
const gate = () => {
  let release!: () => void;
  held = new Promise<void>((done) => { release = done; });
  return async () => { held = null; release(); await wait(20); };
};
const button = (text: string) => [...document.querySelectorAll("button")].find((each) => each.textContent?.includes(text));

it("records a todo from the command palette, reading its date and repeat", async () => {
  await mount(false);
  await ask("买药");
  expect(button("记为待办：买药")).toBeTruthy();
  await enter();
  expect(ops.map((op) => [op.kind, op.fields])).toEqual([["create", { title: "买药", planDate: "2026-12-21" }]]);
  expect(palette()).toBeNull();

  await ask("明天买药");
  expect(results().at(-1)).toBe("记为待办：买药明天 周二 12/22");
  await enter();
  expect(ops[1]!.fields).toEqual({ title: "买药", planDate: "2026-12-22" });

  await ask("每周三下午三点开组会");
  expect(results().at(-1)).toBe("记为待办：开组会每周三 15:00，从 12/23 开始");
  await ask("每天买药");
  await enter();
  expect(ops[2]!.fields).toMatchObject({ title: "买药", planDate: "2026-12-21", rule: { unit: "day" } });
});

it("lists the open todo of the same name, and keeps the words when nothing was saved", async () => {
  todos = [row("买药")];
  await mount(false);
  await ask("买药");
  expect(button("记为待办：买药")).toBeTruthy();
  expect(button("已经有一件同名的")?.textContent).toContain("买药");

  failOps = true;
  await click("记为待办：买药");
  expect(palette()?.querySelector('[role="alert"]')?.textContent).toBe("没存上");
  expect(input().value).toBe("买药");

  await act(async () => button("已经有一件同名的")!.click());
  expect(store.state.activeView).toBe("todos");
  expect(store.state.todoAsked?.id).toBe("买药");
  expect(palette()).toBeNull();
});

it("keeps recording last, so Enter opens a message hit even while the search is still running", async () => {
  hits = [hit];
  await mount(false);
  await ask("买药");
  await enter();
  expect(ops).toEqual([]);
  expect(palette()).toBeNull();

  await ask("买药");
  await wait(200);
  expect(results().at(-1)).toBe("记为待办：买药今天");
  await enter();
  expect(ops).toEqual([]);
  expect(palette()).toBeNull();
});

it("says which words were not saved when the palette closed before the answer", async () => {
  await mount(false);
  await ask("买药");
  const release = gate();
  failOps = true;
  await enter();
  expect(input().readOnly).toBe(true);
  await escape();
  expect(palette()).toBeNull();
  await release();
  expect(store.state.error).toContain("没存上");
  expect(store.state.error).toContain("买药");
});

it("leaves a reopened palette alone when the earlier save succeeds", async () => {
  await mount(false);
  await ask("买药");
  const release = gate();
  await enter();
  await escape();
  await ask("买菜");
  expect(input().readOnly).toBe(false);
  await release();
  expect(palette()).not.toBeNull();
  expect(input().value).toBe("买菜");
});

it("lists up to five open todos whose title has the words, with their time", async () => {
  todos = [
    row("去买药", { planDate: "2026-12-22" }), row("买药", { planDate: "2026-12-21", planTime: "20:00" }),
    row("买药做完了", { state: "done" }), row("买药删掉了", { deletedAt: 1 }),
    ...[1, 2, 3, 4].map((n) => row(`买药${n}`)),
  ];
  await mount(false);
  await ask("买药");
  expect(results()).toEqual(["买药已经有一件同名的20:00", "去买药明天 周二 12/22", "买药1", "买药2", "买药3", "记为待办：买药今天"]);
  expect(palette()!.textContent).toContain("待办买药已经有一件同名的");
});

it("opens the todo page, or its input line, from the commands", async () => {
  await mount(false);
  await ask("");
  expect(input().placeholder).toContain("待办");
  expect(results()).toContain("记一条待办…");
  await click("记一条待办…");
  expect(store.state.activeView).toBe("todos");
  expect(store.state.todoAsked).toEqual({});
  expect(palette()).toBeNull();

  await ask("待办");
  await click("待办");
  expect(store.state.todoAsked).toBeNull();
  expect(palette()).toBeNull();
});

it("puts the cursor in the input line when the page is asked for a new todo", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, []);
  await page.ask();
  await page.wait();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("记一条");
});

const sees = () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="能看到我的待办"]')!;

it.each([["simple", false], ["advanced", true]])("switches a bot's todo access in the %s settings, and springs back when the save fails", async (_name, advanced) => {
  setAdvancedMode(advanced);
  await mount(true, { todoWrites: "confirm" });
  if (advanced) await act(async () => store.dispatch({ type: "toggleSettings", open: true, section: "permissions" }));
  else await openSettingsPage();
  await wait(20);
  expect(sees().getAttribute("aria-checked")).toBe("true");
  expect(document.body.textContent).toContain("关掉后，它看不到也不能记你的待办");
  expect(document.body.textContent).toContain("这个模型要点一下才记");

  failPatch = true;
  await act(async () => sees().click());
  expect(sees().getAttribute("aria-checked")).toBe("false");
  await wait(600);
  expect(patches).toEqual([{ seesTodos: false }]);
  expect(sees().getAttribute("aria-checked")).toBe("true");
});

it.each([["none", true], ["direct", false]])("says a tap is needed when todo writes are %s: %s", async (todoWrites, said) => {
  setAdvancedMode(false);
  await mount(true, { todoWrites });
  await openSettingsPage();
  expect(sees()).toBeTruthy();
  expect(document.body.textContent!.includes("这个模型要点一下才记")).toBe(said);
});
