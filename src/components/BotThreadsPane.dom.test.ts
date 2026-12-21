// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Task } from "@/state/store";

vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("@/lib/thread-preferences", async (original) => ({ ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => true }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));

const { BotThreadsPane } = await import("./BotThreadsPane");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");

const thread = (threadId: string, title: string, updatedAt: number): Task =>
  ({ threadId, title, createdAt: 1, updatedAt, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" });
const atlas: Bot = {
  id: "atlas", threadId: "a-now", name: "Atlas", title: "", description: "", color: "green", notifications: true, unread: false, busy: false,
  messages: [], modelSelection: { instanceId: "test", model: "m" },
  tasks: [thread("a-now", "Report draft", 3), thread("a-earlier", "Budget check", 2), thread("a-old", "Old notes", 1)],
};
const dispatch = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  setLocale("en");
  dispatch.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(BotEditorStore, {
    value: { state: { ...initialState, connected: true, bots: [atlas], selectedId: "atlas", activeView: "chat" }, dispatch,
      flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
    children: createElement(BotThreadsPane, { bot: atlas }),
  })));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the threads pane beside the sidebar", () => {
  it("lists every thread of the open bot unfolded, and starts a new one from its header", () => {
    const pane = host.querySelector("[data-bot-threads-pane]")!;
    expect(pane.getAttribute("aria-label")).toContain("Atlas");
    for (const title of ["Report draft", "Budget check", "Old notes"]) expect(pane.textContent).toContain(title);
    flushSync(() => pane.querySelector<HTMLButtonElement>('button[aria-label="New thread"]')!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
  });

  it("keeps every thread listed after one of them is opened", () => {
    const pane = host.querySelector("[data-bot-threads-pane]")!;
    const row = [...pane.querySelectorAll<HTMLElement>("button, [role=button], a")].find((node) => node.textContent?.includes("Budget check"))!;
    flushSync(() => row.click());
    for (const title of ["Report draft", "Budget check", "Old notes"]) expect(pane.textContent).toContain(title);
  });
});
