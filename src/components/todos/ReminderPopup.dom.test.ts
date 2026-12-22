// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { TodoAlerts } from "../../../shared/todo";
import { setLocale } from "@/lib/i18n";
import { liveEventsUrl, publishLiveFrame } from "@/lib/live-events";
import { initialState, type AppState } from "@/state/store";

let state: AppState;
const dispatch = vi.fn();
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  StoreProvider: ({ children }: { children: unknown }) => children,
  useStore: () => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }),
}));
vi.mock("@/lib/analytics", () => ({ initAnalytics: () => {}, track: () => {}, emailGateDone: () => true }));
const { default: App } = await import("@/App");

const buttons = [{ action: "done", label: "完成" }, { action: "snooze10", label: "10 分钟后" }, { action: "close", label: "关闭" }];
const ringing = (seq: number, title: string, over: Partial<TodoAlerts> = {}): TodoAlerts => ({
  kind: "todo.alerts", epoch: "e7", seq, hideContent: false, older: 0, yields: [], notices: [],
  alerts: [{ id: "ring-1", attempt: 1, todoId: "todo-1", title, dueAt: 1, when: "20:00", loud: "full", insist: false, once: false, shownBefore: true, missed: false, buttons, open: { todoId: "todo-1" } }],
  ...over,
});

let posted: Array<{ path: string; method?: string; body: any }>;
let fail: boolean;
let hang: boolean;
let clock: number;
let banners: Array<{ title: string; body: string; closed?: boolean }>;
let opened: Array<() => void>;
let root: Root | undefined;

beforeEach(() => {
  setLocale("en");
  posted = [];
  fail = false;
  hang = false;
  clock = 1_000_000;
  banners = [];
  opened = [];
  dispatch.mockClear();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  state = { ...initialState, connected: true, hydrated: true, activeView: "chat" };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    // Only what is sent counts: the sidebar's own read of the list is not the popup's.
    if (!String(url).includes("/api/todos/ops")) return new Promise(() => {});
    const body = JSON.parse(String(init?.body ?? "null"));
    posted.push({ path: String(url), method: init?.method, body });
    if (hang) return new Promise(() => {});
    if (fail) return Promise.reject(new Error("offline"));
    const results = body?.ops.map((op: { opId: string }) => ({ opId: op.opId, status: "applied" }));
    return Promise.resolve(new Response(JSON.stringify({ epoch: "e7", seq: 1, full: true, personZone: "UTC", todos: [], deleted: [], results }), { headers: { "content-type": "application/json" } }));
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as unknown as { ogb?: unknown }).ogb;
  document.body.replaceChildren();
});

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
async function shell() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(App)));
  await settle();
}
const frame = async (data: TodoAlerts) => { await act(async () => publishLiveFrame({ kind: "todo.alerts", data })); await settle(); };
const popup = () => document.querySelector("[data-todo-alerts]");
const click = async (label: string) => { await act(async () => { [...popup()!.querySelectorAll("button")].find((b) => b.textContent === label)!.click(); }); await settle(); };
// past the 800 ms a popup ignores presses for
const press = async (label: string) => { clock += 800; await click(label); };
const key = async (name: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };
const labels = () => [...popup()!.querySelectorAll("button")].map((b) => b.textContent);
const kinds = () => posted.map((request) => [request.body.ops[0].kind, request.body.ops[0].target.ringId]);
const two = (seq: number, over: Partial<TodoAlerts> = {}) => {
  const data = ringing(seq, "Take the pill", over);
  data.alerts.push({ ...data.alerts[0]!, id: "ring-2", todoId: "todo-2", title: "Call mum" });
  return data;
};
function notifications() {
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    onclick?: () => void;
    note: { title: string; body: string; closed?: boolean };
    constructor(title: string, options: { body: string }) { banners.push((this.note = { title, body: options.body })); opened.push(() => this.onclick!()); }
    close() { this.note.closed = true; }
  });
}

function desktop(ownPage: boolean) {
  let run: ((ask: any) => void) | undefined;
  const bridge = {
    show: async () => true, dismiss: async () => true, onOpen: () => () => {},
    todoAlerts: vi.fn(async (_alerts: TodoAlerts) => true),
    onTodoOps: (next: (ask: any) => void) => { run = next; return () => { run = undefined; }; },
    todoOpsResult: vi.fn(),
  };
  (window as unknown as { ogb: unknown }).ogb = { app: { version: "1", ownPage }, desktopNotifications: bridge };
  return { bridge, ask: async (ask: object) => { await act(async () => run!(ask)); await settle(); }, listening: () => run !== undefined };
}

it("asks the event stream for what is ringing", () => {
  expect(liveEventsUrl()).toContain("todos=1");
});

it("hands a remote server's alerts to the desktop app and submits its answers there", async () => {
  const { bridge, ask } = desktop(false);
  await shell();
  const data = ringing(5, "Take the pill");
  await frame(data);
  expect(bridge.todoAlerts.mock.calls).toEqual([[data]]);
  expect(popup()).toBeNull();

  const request = { sentAt: 9, ops: [{ opId: "op-1", at: 9, kind: "done", target: { id: "todo-1", ringId: "ring-1", attempt: 1 } }] };
  await ask({ requestId: "q1", request });
  expect(posted).toEqual([{ path: expect.stringContaining("/api/todos/ops"), method: "POST", body: request }]);
  expect(bridge.todoOpsResult.mock.calls).toEqual([[{ requestId: "q1", results: [{ opId: "op-1", status: "applied" }] }]]);

  fail = true;
  await ask({ requestId: "q2", request });
  expect(bridge.todoOpsResult.mock.calls[1]).toEqual([{ requestId: "q2", error: "offline" }]);

  await frame(ringing(4, "older"));
  expect(bridge.todoAlerts).toHaveBeenCalledTimes(1);
  await frame(ringing(5, "same seq"));
  await frame(ringing(1, "new epoch", { epoch: "e8" }));
  expect(bridge.todoAlerts).toHaveBeenCalledTimes(3);
});

it("neither draws nor forwards this computer's own alerts in the desktop app", async () => {
  const { bridge, listening } = desktop(true);
  await shell();
  await frame(ringing(5, "Take the pill"));
  expect(popup()).toBeNull();
  expect(bridge.todoAlerts).not.toHaveBeenCalled();
  expect(listening()).toBe(false);
  expect(posted).toEqual([]);
});

it("draws them in a browser with the server's buttons, and takes a finished one down", async () => {
  await shell();
  expect(popup()).toBeNull();
  await frame(ringing(5, "Take the pill"));
  expect(popup()!.textContent).toContain("Take the pill");
  expect(labels()).toEqual(["完成", "10 分钟后", "关闭", "Open todos"]);
  await frame(ringing(4, "older"));
  expect(popup()!.textContent).not.toContain("older");
  expect(posted).toEqual([]);

  fail = true;
  await press("10 分钟后");
  expect(posted.at(-1)!.body.ops[0]).toMatchObject({ kind: "snooze", fields: { minutes: 10 } });
  expect(popup()!.textContent).toContain("Not saved");
  fail = false;
  await press("完成");
  expect(posted.at(-1)!.body.ops[0]).toMatchObject({ kind: "done", target: { id: "todo-1", ringId: "ring-1", attempt: 1 } });
  expect(popup()).toBeNull();
});

it("rings again after a restore, though the same ring was answered before it", async () => {
  await shell();
  await frame(ringing(5, "Take the pill"));
  await press("完成");
  expect(popup()).toBeNull();
  await frame(ringing(1, "Take the pill", { epoch: "e8" }));
  expect(popup()!.textContent).toContain("Take the pill");
});

it("opens the todos from the popup, which takes the ring down, and from a banner", async () => {
  notifications();
  await shell();
  await frame(two(5));
  expect(labels().filter((label) => label === "Open todos")).toHaveLength(2);
  await press("Close all (2)");
  expect(kinds()).toEqual([["close", "ring-1"], ["close", "ring-2"]]);
  expect(popup()).toBeNull();

  await frame(ringing(1, "Take the pill", { epoch: "e8" }));
  await press("Open todos");
  expect(posted.at(-1)!.body.ops[0].kind).toBe("close");
  expect(popup()).toBeNull();
  expect(dispatch.mock.calls).toContainEqual([{ type: "showTodos", todoId: "todo-1" }]);
  dispatch.mockClear();

  const data = ringing(1, "Bins out", { epoch: "e9" });
  data.alerts[0]!.loud = "banner";
  await frame(data);
  await act(async () => opened.at(-1)!());
  expect(dispatch.mock.calls).toContainEqual([{ type: "showTodos", todoId: "todo-1" }]);
});

it("says a page out of sight showed nothing until it is seen or a banner is out, and takes the banner down with the ring", async () => {
  const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await shell();
  const data = ringing(5, "Take the pill");
  data.alerts[0]!.shownBefore = false;
  await frame(data);
  expect(posted).toEqual([]);
  seen.mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await settle();
  expect(kinds()).toEqual([["shown", "ring-1"]]);

  seen.mockReturnValue("hidden");
  notifications();
  await frame({ ...data, epoch: "e8" });
  expect(banners).toEqual([{ title: "Take the pill", body: "" }]);
  expect(kinds()).toHaveLength(2);
  await frame({ ...data, epoch: "e8", seq: 6, alerts: [] });
  expect(banners[0]!.closed).toBe(true);
});

it("notifies of what was missed long ago on a page out of sight, and takes that down once it was seen", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  notifications();
  await shell();
  await frame(ringing(5, "", { alerts: [], older: 3, hideContent: true }));
  await frame(ringing(6, "", { alerts: [], older: 3, hideContent: true }));
  expect(banners.map((banner) => [banner.title, banner.closed])).toEqual([["Missed a while ago: 3", undefined]]);
  await press("Close");
  expect(banners.map((banner) => banner.closed)).toEqual([true]);
});

it("shows how many were missed long ago once, and says it was seen", async () => {
  await shell();
  await frame(ringing(5, "", { alerts: [], older: 3 }));
  expect(popup()!.textContent).toContain("Missed a while ago: 3");
  await press("Close");
  expect(popup()).toBeNull();
  expect(posted.at(-1)!.body.ops[0].kind).toBe("older_seen");
  await frame(ringing(6, "", { alerts: [], older: 3 }));
  expect(popup()).toBeNull();
  await frame(ringing(7, "", { alerts: [], older: 0 }));
  await frame(ringing(8, "", { alerts: [], older: 1 }));
  await press("Open todos");
  expect(popup()).toBeNull();
  expect(dispatch.mock.calls).toContainEqual([{ type: "showTodos" }]);
});

it("reports a ring it drew for the first time, once", async () => {
  await shell();
  const data = ringing(5, "Take the pill");
  data.alerts[0]!.shownBefore = false;
  await frame(data);
  await frame({ ...data, seq: 6 });
  expect(posted.map((request) => request.body.ops[0])).toMatchObject([{ kind: "shown", target: { id: "todo-1", ringId: "ring-1", attempt: 1 }, fields: { on: "web" } }]);
});

it("writes only the count while content is hidden", async () => {
  await shell();
  await frame(ringing(5, "Take the pill", { hideContent: true }));
  expect(popup()!.textContent).toContain("Todos due: 1");
  expect(popup()!.textContent).not.toContain("Take the pill");
  await press("Show content");
  expect(popup()!.textContent).toContain("Take the pill");
});

it("forgets “Show content” once the popup closes", async () => {
  await shell();
  await frame(ringing(5, "Take the pill", { hideContent: true }));
  await press("Show content");
  await press("完成");
  const next = ringing(6, "Call mum", { hideContent: true });
  next.alerts[0]!.id = "ring-2";
  await frame(next);
  expect(popup()!.textContent).not.toContain("Call mum");
});

it("ignores presses for 800 ms after it opens, reveals or changes its rows", async () => {
  await shell();
  await frame(ringing(5, "Take the pill", { hideContent: true }));
  clock += 799;
  await click("Show content");
  expect(popup()!.textContent).not.toContain("Take the pill");
  await press("Show content");
  await click("完成");
  expect(posted).toEqual([]);
  clock += 800;
  await frame(two(6, { hideContent: true }));
  await click("完成");
  await key("Escape");
  expect(posted).toEqual([]);
  await press("完成");
  expect(kinds()).toEqual([["done", "ring-1"]]);
});

it("disables a row's buttons while its answer is on the way", async () => {
  await shell();
  await frame(two(5));
  hang = true;
  await press("完成");
  expect([...popup()!.querySelectorAll("button")].map((b) => b.disabled)).toEqual([true, true, true, true, false, false, false, false, false]);
});

it("keeps Tab inside, closes everything on Escape and gives the focus back", async () => {
  const opener = document.body.appendChild(document.createElement("button"));
  await shell();
  opener.focus();
  await frame(two(5));
  expect(document.activeElement).toBe(popup());
  const all = [...popup()!.querySelectorAll("button")];
  all.at(-1)!.focus();
  await key("Tab");
  expect(document.activeElement).toBe(all[0]);
  await press("完成");
  expect(document.activeElement).toBe(popup());
  clock += 800;
  await key("Escape");
  expect(kinds()).toEqual([["done", "ring-1"], ["close", "ring-2"]]);
  expect(popup()).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it("shows banner alerts and notices as browser notifications, once each, and reports only what appeared", async () => {
  await shell();
  const data = ringing(5, "Take the pill", { notices: [{ kind: "deadline", key: "n1", text: "Paper is due" }] });
  Object.assign(data.alerts[0]!, { loud: "banner", shownBefore: false });
  await frame(data);
  expect(popup()).toBeNull();
  expect(posted).toEqual([]);
  notifications();
  await frame({ ...data, seq: 6 });
  await frame({ ...data, seq: 7 });
  expect(banners.map((banner) => banner.title)).toEqual(["Take the pill", "Paper is due"]);
  expect(kinds()).toEqual([["shown", "ring-1"]]);
});

it("keeps titles out of notifications while content is hidden", async () => {
  notifications();
  await shell();
  const data = ringing(5, "Take the pill", { hideContent: true, notices: [{ kind: "deadline", key: "n1", text: "Paper is due" }] });
  data.alerts[0]!.loud = "banner";
  await frame(data);
  expect(banners).toHaveLength(2);
  expect(JSON.stringify(banners)).not.toMatch(/pill|Paper/);
});

it("offers snooze and close while content is hidden, for one or all", async () => {
  await shell();
  await frame(ringing(5, "Take the pill", { hideContent: true }));
  expect(labels()).toEqual(["Show content", "10 分钟后", "关闭"]);
  await frame(two(6, { hideContent: true }));
  expect(labels()).toEqual(["Show content", "All in 10 minutes", "Close all (2)"]);
  await press("All in 10 minutes");
  expect(kinds()).toEqual([["snooze", "ring-1"], ["snooze", "ring-2"]]);
  expect(popup()).toBeNull();
});

async function connection(connected: boolean) {
  state = { ...state, connected };
  await act(async () => root!.render(createElement(App)));
}
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

it("takes a remote server's alerts down after 30 seconds offline, and hands them over again on return", async () => {
  const { bridge } = desktop(false);
  await shell();
  const data = ringing(5, "Take the pill", { older: 2 });
  await frame(data);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await connection(false);
  await wait(29_000);
  expect(bridge.todoAlerts).toHaveBeenCalledTimes(1);
  await wait(1_000);
  expect(bridge.todoAlerts.mock.calls[1]).toEqual([{ ...data, alerts: [], notices: [], older: 0 }]);
  vi.useRealTimers();
  await connection(true);
  await frame(data);
  expect(bridge.todoAlerts.mock.calls[2]).toEqual([data]);
});

it("keeps them when the connection is back within 10 seconds, and never touches this computer's own", async () => {
  for (const ownPage of [false, true]) {
    const { bridge } = desktop(ownPage);
    await shell();
    await frame(ringing(5, "Take the pill"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await connection(false);
    await wait(10_000);
    await connection(true);
    await wait(60_000);
    expect(bridge.todoAlerts).toHaveBeenCalledTimes(ownPage ? 0 : 1);
    vi.useRealTimers();
    await act(async () => root!.unmount());
    state = { ...state, connected: true };
  }
  root = undefined;
});
