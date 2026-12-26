// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi, type TestContext } from "vitest";

import { publishMissedFrames } from "@/lib/live-events";
import { BotEditorStore, initialState } from "@/state/store";
import { TodoEntry } from "./TodoEntry";

/** The entry over a server that answers every read with `reply.status`; 0 is no answer at all. */
async function reading(onTestFinished: TestContext["onTestFinished"], status: number, dispatch = vi.fn(), activeView = initialState.activeView) {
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
  await act(async () => root.render(createElement(BotEditorStore, { value: { state: { ...initialState, activeView }, dispatch } as never, children: createElement(TodoEntry, { className: "", iconSize: 16 }) })));
  await wait(0);
  const reconnect = async () => { await act(async () => publishMissedFrames()); await wait(0); };
  return { reply, reads, wait, reconnect, button: () => host.querySelector<HTMLButtonElement>("[data-sidebar-todos]") };
}

it("opens the page in one press, and goes back to the chat when pressed again", async ({ onTestFinished }) => {
  for (const [view, action] of [["chat", "showTodos"], ["todos", "showChat"]] as const) {
    const dispatch = vi.fn(), page = await reading(onTestFinished, 200, dispatch, view);
    await act(async () => page.button()!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: action });
  }
});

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
