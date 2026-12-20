// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), navigate: vi.fn(), api: vi.fn(), olderPending: false }));
vi.mock("@/lib/focus-message", () => ({ landOnSearchHit: fixture.navigate }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({ state: { ...original.initialState,
      forkPanel: { kind: "bot", ownerId: "bot", threadId: "fork", messages: [], activeLeafId: null,
        loading: false, loadId: "load", loadFailed: false, olderPending: fixture.olderPending } }, dispatch: fixture.dispatch }),
    api: fixture.api,
  };
});

import { ChatFindBar } from "./ChatFindBar";

afterEach(() => { fixture.olderPending = false; vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("focuses a fork search hit without selecting or switching the main conversation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.api.mockImplementation(async (path: string) => path.startsWith("/api/search?") ? { hits: [{
    botId: "bot", name: "Bot", threadId: "fork", messageId: "copied", role: "bot", kind: "text", at: 1,
    snippet: "Matching text", matchStart: 0, matchLength: 8, onActivePath: true,
  }] } : {});
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ChatFindBar, { threadId: "fork", inForkPanel: true, messages: [{ id: "copied", role: "bot", kind: "text", at: 1 }], showToolCalls: false, onClose: () => {} })));
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Matching");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await vi.waitFor(() => expect(fixture.dispatch).toHaveBeenCalledWith({
    type: "focusMessage", threadId: "fork", messageId: "copied", matchText: "Matching",
  }));
  expect(fixture.navigate).not.toHaveBeenCalled();
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "focusMessage", threadId: "fork", messageId: "copied", matchText: "Matching" });
  await act(async () => root.unmount());
  host.remove();
});

it.each([
  { name: "old versions", hidden: { messageId: "old", onActivePath: false, kind: "text" }, inForkPanel: true },
  { name: "hidden tool calls", hidden: { messageId: "tool", onActivePath: true, kind: "activity" }, inForkPanel: false },
])("ignores $name and locates the visible status without changing branches", async ({ hidden, inForkPanel }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const hit = { botId: "bot", threadId: "fork", kind: "activity", onActivePath: true, snippet: "Matching", matchStart: 0, matchLength: 8 };
  fixture.api.mockResolvedValue({ hits: [{ ...hit, ...hidden }, { ...hit, messageId: "status" }] });
  fixture.navigate.mockResolvedValue(undefined);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ChatFindBar, { threadId: "fork", inForkPanel, onClose: () => {}, showToolCalls: false, messages: [
      { id: "tool", role: "bot", at: 1, kind: "activity", tool: { name: "Matching", ok: true } },
      { id: "status", role: "bot", at: 2, kind: "activity", tool: { name: "notice: Matching" } },
    ] })));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Matching");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.waitFor(() => expect(fixture.api).toHaveBeenCalled()));
    expect(host.textContent).toContain("1 of 1");
    expect(fixture.api).toHaveBeenCalledTimes(1);
    if (inForkPanel) expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "focusMessage", messageId: "status" }));
    else expect(fixture.navigate.mock.calls[0][0].messageId).toBe("status");
  } finally { await act(async () => root.unmount()); }
});

it("says nothing about a search that fails after the bar closed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let fail!: (error: Error) => void;
  fixture.api.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(ChatFindBar, { threadId: "fork", inForkPanel: true, messages: [], showToolCalls: false, onClose: () => {} })));
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Matching");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.waitFor(() => expect(fixture.api).toHaveBeenCalled()));
  await act(async () => root.unmount());
  fail(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
});

it.each([{ olderPending: true, shown: "1 of 1" }, { olderPending: false, shown: "No results" }])(
  "counts a match in a fork panel's older pages still on their way: $olderPending", async ({ olderPending, shown }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    fixture.olderPending = olderPending;
    fixture.api.mockResolvedValue({ hits: [{ botId: "bot", threadId: "fork", messageId: "old", kind: "text", at: 1, onActivePath: true, snippet: "Matching", matchStart: 0, matchLength: 8 }] });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(ChatFindBar, { threadId: "fork", inForkPanel: true, onClose: () => {}, showToolCalls: false,
        messages: [{ id: "new", role: "bot", at: 9, kind: "text", text: "newest" }] })));
      const input = host.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Matching");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => vi.waitFor(() => expect(fixture.api).toHaveBeenCalled()));
      expect(host.textContent).toContain(shown);
    } finally { await act(async () => root.unmount()); }
  });

it("reads older pages of matches until enough are visible, as hidden tool calls fill the first", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const tool = (n: number) => ({ botId: "bot", threadId: "fork", messageId: `tool${n}`, kind: "activity", at: 1000 - n, onActivePath: true, snippet: "Bash", matchStart: 0, matchLength: 4 });
  const pages = [Array.from({ length: 100 }, (_, n) => tool(n)),
    [{ botId: "bot", threadId: "fork", messageId: "text", kind: "text", at: 5, onActivePath: true, snippet: "Bash", matchStart: 0, matchLength: 4 }]];
  fixture.api.mockImplementation(async (path: string) => ({ hits: path.includes("before=") ? pages[1] : pages[0] }));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ChatFindBar, { threadId: "fork", inForkPanel: true, onClose: () => {}, showToolCalls: false,
      messages: [{ id: "text", role: "user", at: 5, kind: "text", text: "Bash" }, ...pages[0].map((hit) => ({ id: hit.messageId, role: "bot" as const, at: hit.at, kind: "activity" as const, tool: { name: "Bash", ok: true } }))] })));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Bash");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.waitFor(() => expect(fixture.api).toHaveBeenCalledTimes(2)));
    await act(async () => {});
    expect(host.textContent).toContain("1 of 1");
    expect(fixture.api.mock.calls[1]![0]).toContain("before=901");
  } finally { await act(async () => root.unmount()); }
});
