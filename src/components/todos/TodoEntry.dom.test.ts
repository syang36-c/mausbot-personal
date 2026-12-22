// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi, type TestContext } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import { publishMissedFrames } from "@/lib/live-events";
import { BotEditorStore, initialState, type AppState } from "@/state/store";
import { row } from "./todo-test";
import { TodoEntry } from "./TodoEntry";

async function entry(onTestFinished: TestContext["onTestFinished"], rows: unknown[], state: Partial<AppState> = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T10:00:00Z") });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ epoch: "e1", seq: 1, full: true, personZone: "UTC", todos: rows, deleted: [] }), { headers: { "content-type": "application/json" } }));
  await loadLocale("zh"); setLocale("zh");
  const host = document.createElement("div"), root = createRoot(host), dispatch = vi.fn();
  document.body.append(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); setLocale("en"); vi.useRealTimers(); vi.unstubAllGlobals(); });
  await act(async () => root.render(createElement(BotEditorStore, { value: { state: { ...initialState, ...state }, dispatch } as never, children: createElement(TodoEntry, { className: "", iconSize: 16 }) })));
  await vi.waitFor(async () => { await act(async () => {}); expect(host.querySelector("[data-sidebar-todos]")!.getAttribute("data-sidebar-todos")).not.toBe(""); });
  return { button: host.querySelector<HTMLButtonElement>("[data-sidebar-todos]")!, dispatch };
}
const today = (title: string, over = {}) => row(title, { planDate: "2026-12-21", ...over });

it("counts what is left today, not what stands from earlier days or the steps, and opens the page in one press", async ({ onTestFinished }) => {
  const earlier = ["a", "b", "c", "d"].map((title) => row(title, { planDate: "2026-12-18" }));
  const { button, dispatch } = await entry(onTestFinished, [today("买药"), row("报销", { dueDate: "2026-12-19" }), today("步骤", { parentId: "买药" }), today("好了", { state: "done", closedAt: 1 }), ...earlier]);
  expect(button.textContent).toBe("2");
  expect(button.getAttribute("aria-label")).toBe("待办，今天还剩 2 件");
  await act(async () => button.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "showTodos" });
});

it("has no number at zero, says 9+ past nine, and goes back to the chat when pressed again", async ({ onTestFinished }) => {
  const none = await entry(onTestFinished, []);
  expect(none.button.textContent).toBe("");
  expect(none.button.getAttribute("aria-label")).toBe("待办");
  const ten = await entry(onTestFinished, Array.from({ length: 10 }, (_, i) => today(`t${i}`)), { activeView: "todos" });
  expect(ten.button.textContent).toBe("9+");
  expect(ten.button.getAttribute("aria-current")).toBe("page");
  await act(async () => ten.button.click());
  expect(ten.dispatch).toHaveBeenCalledWith({ type: "showChat" });
});

/** The entry over a server that answers every read with `reply.status`; 0 is no answer at all. */
async function reading(onTestFinished: TestContext["onTestFinished"], status: number) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const reply = { status }, reads: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).startsWith("/api/todos")) reads.push(String(url));
    if (!reply.status) throw new Error("offline");
    return new Response(JSON.stringify({ epoch: "e1", seq: 1, full: true, personZone: "UTC", todos: [], deleted: [] }), { status: reply.status, headers: { "content-type": "application/json" } });
  });
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => root.render(createElement(BotEditorStore, { value: { state: initialState, dispatch: vi.fn() } as never, children: createElement(TodoEntry, { className: "", iconSize: 16 }) })));
  await wait(0);
  const reconnect = async () => { await act(async () => publishMissedFrames()); await wait(0); };
  return { reply, reads, wait, reconnect, button: () => host.querySelector("[data-sidebar-todos]") };
}

it.for([401, 403, 404])("goes away once refused with %i, and tries once more on a new connection", async (status, { onTestFinished }) => {
  const page = await reading(onTestFinished, status);
  expect(page.button()).toBeNull();
  await page.wait(120_000);
  expect(page.reads).toHaveLength(1);
  await page.reconnect();
  await page.wait(120_000);
  expect(page.reads).toHaveLength(2);
  page.reply.status = 200;
  await page.reconnect();
  expect(page.button()).not.toBeNull();
});

it("keeps one chain of retries however often the connection comes back", async ({ onTestFinished }) => {
  const page = await reading(onTestFinished, 0);
  for (let i = 0; i < 3; i++) await page.reconnect();
  expect(page.reads).toHaveLength(4);
  await page.wait(22_000);
  expect(page.reads).toHaveLength(7);
});
