// @vitest-environment happy-dom
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, StoreProvider, useStore, type AppState, type Bot } from "@/state/store"; import type { Action } from "@/state/actions";
import { archiveThreadsInBulk, BulkSelectFilters, ThreadListFooter, useBulkSelect } from "./BulkSelectBar";

const bot: Bot = {
  id: "bot", name: "Test", threadId: "a", title: "", description: "", color: "green", unread: false, notifications: true,
  messages: [], modelSelection: { instanceId: "fake", model: "test" },
  tasks: [{ threadId: "a", title: "A", createdAt: 1, pinned: true }, { threadId: "b", title: "B", createdAt: 2 }, { threadId: "c", title: "C", createdAt: 3, archivedAt: 0 }],
};
const original = { bots: initialState.bots, selectedId: initialState.selectedId };
const requests = vi.fn<typeof fetch>();
const onDelete = vi.fn(async (ids: string[]) => ({ responses: [{ deleted: ids, refused: [] }] }));
const onRetitle = vi.fn<() => Promise<{ named: number; failed: number }>>();
let root: Root, host: HTMLElement, state: AppState, dispatch: Dispatch<Action>, bulk: ReturnType<typeof useBulkSelect>, selected: ReadonlySet<string>;

function Fixture() {
  ({ state, dispatch } = useStore());
  bulk = useBulkSelect();
  const rows = state.bots[0]!.tasks!;
  selected = bulk.forRows(rows);
  return createElement("aside", { "data-bot-threads-pane": bot.id },
    createElement("button", { "data-threads-pane-toggle": "" }, "Toggle"),
    rows.length > 1 && createElement("div", { "data-bot-threads-more": "" }, createElement("button", { onClick: bulk.start }, "More")),
    createElement("div", { "data-bot-threads-scroll": "" },
      bulk.active && createElement(BulkSelectFilters, { pane: true, busy: bulk.busy, rows, selected, now: 0, onChange: bulk.setSelected, onDone: bulk.finish }),
      createElement(ThreadListFooter, { pane: true, bulk, rows, selected, total: rows.length, canSelect: rows.length > 1, freshConversation: true,
        onDelete, onRetitle, onArchive: (ids) => archiveThreadsInBulk(bot.id, ids, dispatch) })));
}

const button = (name: string, scope: ParentNode = host) => [...scope.querySelectorAll("button")].find((item) => item.textContent === name)!;
const click = (name: string, scope: ParentNode = host) => flushSync(() => button(name, scope).click());
const escape = (node: Element) => flushSync(() => { node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const send = (action: Action) => flushSync(() => dispatch(action));
const switchTo = (threadId: string, signal?: AbortSignal) => send({ type: "switchTask", botId: bot.id, threadId, signal });
const fail = (status: number) => Response.json({ error: "offline" }, { status });

beforeEach(() => {
  Object.assign(initialState, { bots: [bot, { ...bot, id: "other", threadId: "other", tasks: [] }], selectedId: bot.id });
  requests.mockReset().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal("fetch", requests);
  vi.stubGlobal("EventSource", class { close() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Fixture))));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  Object.assign(initialState, original);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("freezes the delete targets and warning when a running selection becomes idle", async () => {
  click("More");
  flushSync(() => bulk.setSelected(new Set(["a", "b"])));
  const tasks = bot.tasks!.map((task) => ({ ...task, busy: task.threadId === "a" }));
  send({ type: "botPatched", bot: { ...bot, tasks } });
  click("Delete 1");
  const dialog = document.querySelector('[role="alertdialog"]')!;
  send({ type: "botPatched", bot });
  expect(selected.size).toBe(2);
  expect(dialog.textContent).toContain("Delete selected threads (1)?");
  expect(dialog.textContent).not.toContain("Pinned threads included");
  click("Delete 1", dialog);
  expect(onDelete).toHaveBeenCalledWith(["b"]);
  await vi.waitFor(() => expect([...selected]).toEqual(["a"]));
});

it("resets the shift anchor, announces the count and returns focus after Escape", () => {
  expect(host.textContent).not.toContain("Select threads");
  click("More");
  expect(document.activeElement).toBe(button("Select all"));
  flushSync(() => bulk.toggle({ threadId: "a" }, false));
  click("Clear");
  flushSync(() => bulk.toggle({ threadId: "c" }, true));
  expect([...selected]).toEqual(["c"]);
  expect(host.querySelector('[role="status"][aria-atomic="true"]')?.textContent).toBe("1 selected");
  expect(button("Archive 0").disabled).toBe(true);
  click("Delete 1");
  escape(document.querySelector('[role="alertdialog"]')!);
  expect(bulk.active).toBe(true);
  escape(button("Done"));
  expect(bulk.active).toBe(false);
  expect(document.activeElement).toBe(button("More"));
  click("More");
  send({ type: "botPatched", bot: { ...bot, tasks: bot.tasks!.slice(0, 1) } });
  click("Cancel");
  expect(document.activeElement).toBe(button("Toggle"));
});

it("blocks selection changes and exit while naming is pending", async () => {
  const naming = Promise.withResolvers<{ named: number; failed: number }>();
  onRetitle.mockReturnValueOnce(naming.promise);
  click("More");
  click("Select all");
  click("Name by content");
  for (const name of ["Cancel", "Done", "Clear", "Select all", "Naming…", "Delete 3", "Archive 2"]) expect(button(name).disabled).toBe(true);
  escape(button("More"));
  flushSync(() => { bulk.toggle({ threadId: "a" }, false); bulk.finish(); });
  expect(selected.size).toBe(3);
  expect(bulk.active).toBe(true);
  naming.resolve({ named: 3, failed: 0 });
  await vi.waitFor(() => expect(host.textContent).toContain("Named by content: 3."));
  click("Done");
  expect(document.activeElement).toBe(button("More"));
});

it("counts actual archive writes, skips archived rows and leaves failed rows selected for retry", async () => {
  const write = Promise.withResolvers<Response>();
  const saved = { ...bot, tasks: bot.tasks!.map((task) => task.threadId === "a" ? { ...task, archivedAt: 1 } : task) };
  requests.mockImplementation(async (path) => {
    if (path === "/api/bots/bot/tasks/a") return Response.json({ bot: saved });
    if (path === "/api/bots/bot/tasks/b") return write.promise;
    if (String(path).startsWith("/api/bots/bot?")) return Response.json({ bot: saved });
    return new Promise(() => {});
  });
  click("More");
  click("Select all");
  button("Archive 2").focus();
  click("Archive 2");
  await vi.waitFor(() => expect(requests.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([path]) => path)).toEqual(["/api/bots/bot/tasks/a", "/api/bots/bot/tasks/b"]));
  expect(host.textContent).not.toContain("Archived:");
  expect(button("Done").disabled).toBe(true);
  write.resolve(fail(500));
  await vi.waitFor(() => expect(host.textContent).toContain("Archived: 1."));
  expect([...selected]).toEqual(["b", "c"]);
  expect(button("Archive 1").disabled).toBe(false);
  expect(document.activeElement).toBe(button("Cancel"));
});

it("lets an offline archive be retried before the reload completes", async () => {
  const reload = Promise.withResolvers<Response>();
  requests.mockImplementation(async (path) => path === "/api/bots/bot/tasks/b" ? fail(500) : reload.promise);
  click("More");
  flushSync(() => bulk.toggle({ threadId: "b" }, false));
  click("Archive 1");
  await vi.waitFor(() => expect(host.textContent).toContain("Archived: 0."));
  expect(button("Archive 1").disabled).toBe(false);
  expect([...selected]).toEqual(["b"]);
  const saved = { ...bot, tasks: bot.tasks!.map((task) => task.threadId === "b" ? { ...task, archivedAt: 1 } : task) };
  requests.mockImplementation(async () => Response.json({ bot: saved }));
  click("Archive 1");
  await vi.waitFor(() => expect(host.textContent).toContain("Archived: 1."));
  expect(selected.size).toBe(0);
  reload.resolve(Response.json({ bot }));
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(state.bots[0]!.tasks![1]!.archivedAt).toBe(1);
});

it("discards a late 404 after another thread has opened on the same bot", async () => {
  const slow = Promise.withResolvers<Response>();
  requests.mockImplementation(async (path) => String(path).includes("tasks/b?") ? slow.promise : Response.json({ bot: { ...bot, threadId: "c" } }));
  switchTo("b");
  switchTo("c");
  await vi.waitFor(() => expect(state.bots[0]!.threadId).toBe("c"));
  slow.resolve(fail(404));
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(state.notice).toBeNull();
  expect(state.error).toBeNull();
  expect(state.threadSwitchError).toBeFalsy();
});

it("keeps an old failure out of a newer switch and clears pending after leaving the bot", async () => {
  const previous = Promise.withResolvers<Response>(), current = Promise.withResolvers<Response>();
  requests.mockImplementation(async (path) => String(path).includes("tasks/b?") ? previous.promise : current.promise);
  switchTo("b");
  switchTo("c");
  previous.resolve(fail(404));
  send({ type: "select", id: "other" });
  current.resolve(fail(500));
  await vi.waitFor(() => expect(state.bots[0]!.switchingTo).toBeUndefined());
  expect(state.notice).toBeNull();
  expect(state.error).toBeNull();
  expect(state.threadSwitchError).toBeFalsy();
});

it("keeps a retryable switch error in the visible pane and clears it on retry", async () => {
  requests.mockImplementation(async () => fail(500));
  switchTo("b");
  await vi.waitFor(() => expect(state.threadSwitchError).toEqual({ botId: bot.id, threadId: "b", message: "offline" }));
  expect(state.error).toBeNull();
  expect(state.bots[0]!.threadId).toBe("a");
  requests.mockImplementation(async () => fail(404));
  switchTo("b");
  expect(state.threadSwitchError).toBeNull();
  await vi.waitFor(() => expect(state.notice?.kind).toBe("thread-gone"));
  expect(state.threadSwitchError).toBeNull();
});

it("keeps the global error when the visible pane belongs to another bot", async () => {
  host.querySelector("aside")!.dataset.botThreadsPane = "other";
  requests.mockImplementation(async () => fail(500));
  switchTo("b");
  await vi.waitFor(() => expect(state.error).toBe("offline"));
  expect(state.threadSwitchError).toBeFalsy();
});

it("ignores cancelled switches and keeps failures outside the pane on the global channel", async () => {
  const controller = new AbortController();
  requests.mockImplementation(async () => fail(500));
  switchTo("b", controller.signal);
  controller.abort();
  await vi.waitFor(() => expect(state.bots[0]!.switchingTo).toBeUndefined());
  expect(state.threadSwitchError).toBeFalsy();
  expect(state.error).toBeNull();
  host.querySelector("aside")!.hidden = true;
  switchTo("b");
  await vi.waitFor(() => expect(state.error).toBe("offline"));
  expect(state.threadSwitchError).toBeFalsy();
});

it("focuses only the active blank chat composer and respects a later editor or dialog", () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
  const frame = () => { while (frames.length) frames.shift()!(0); };
  host.insertAdjacentHTML("beforeend", '<main data-look="chat"><textarea></textarea><div data-tour="composer"><textarea disabled></textarea><textarea id="composer"></textarea></div></main><input>');
  const input = host.querySelector("input")!, composer = host.querySelector("#composer")!;
  const draft = () => send({ type: "newTask", botId: bot.id });
  draft();
  frame();
  expect(document.activeElement).toBe(composer);
  draft();
  input.focus();
  frame();
  expect(document.activeElement).toBe(input);
  input.blur();
  draft();
  input.setAttribute("aria-modal", "true");
  frame();
  expect(document.activeElement).not.toBe(composer);
  input.removeAttribute("aria-modal");
  draft();
  send({ type: "select", id: "other" });
  frame();
  expect(document.activeElement).not.toBe(composer);
});
