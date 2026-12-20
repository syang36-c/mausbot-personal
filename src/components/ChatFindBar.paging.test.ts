// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), navigate: vi.fn(), api: vi.fn() }));
vi.mock("@/lib/focus-message", () => ({ landOnSearchHit: fixture.navigate }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: fixture.dispatch }), api: fixture.api };
});

import { ChatFindBar } from "./ChatFindBar";

afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("says a long match list continues and loads the next page when Next passes the last loaded match", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // 103 matches, newest first: the server serves 100 per page.
  const messages = Array.from({ length: 103 }, (_, i) => ({ id: `m${i}`, role: "bot" as const, kind: "text" as const, at: 1000 - i }));
  const hit = (m: { id: string; at: number }) => ({ botId: "bot", threadId: "t", messageId: m.id, kind: "text", role: "bot", at: m.at,
    snippet: "match", matchStart: 0, matchLength: 5, onActivePath: true });
  fixture.api.mockImplementation(async (path: string) => ({ hits: (path.includes("before=") ? messages.slice(100) : messages.slice(0, 100)).map(hit) }));
  fixture.navigate.mockResolvedValue(undefined);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ChatFindBar, { threadId: "t", onClose: () => {}, showToolCalls: false, messages })));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "match");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.textContent).toContain("1 of 100+"));
    const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    await act(async () => button("Previous result").click());
    expect(host.textContent).toContain("100 of 100+");
    await act(async () => button("Next result").click());
    await vi.waitFor(() => expect(host.textContent).toContain("101 of 103"));
    expect(fixture.navigate.mock.calls.at(-1)![0].messageId).toBe("m100");
  } finally { await act(async () => root.unmount()); }
});
