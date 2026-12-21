// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as mode from "@/lib/interface-mode";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { UnifiedTranscriptView } from "./UnifiedTranscriptView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agent = (id: string): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "shell", title: id, attention: "idle",
  updatedAt: "2026-12-20T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const store = { state: { ...initialState } as AppState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };
const show = (id: string, onSendMessage: (text: string) => Promise<void> | void = vi.fn()) =>
  act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, { agent: agent(id), steps: [], onSendMessage }))));
const box = () => host.querySelector("textarea")!;
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

it.each([["true", "auto"], ["false", "smooth"]])("uses the chat column and respects reduced motion %s on jump to latest", (reduced, behavior) => {
  const advanced = vi.spyOn(mode, "useAdvancedMode").mockReturnValue(true);
  document.documentElement.dataset.reducedMotion = reduced;
  try {
    show("agent-text");
    expect(box().closest("[data-advanced-composer]")).not.toBeNull();
    const scroller = host.querySelector(".chat-column.w-full")!.parentElement!;
    Object.defineProperty(scroller, "scrollHeight", { value: 1200 });
    const scroll = vi.spyOn(scroller, "scrollTo");
    act(() => { scroller.dispatchEvent(new Event("scroll")); });
    act(() => host.querySelector<HTMLButtonElement>("button.-top-10")!.click());
    expect(scroll).toHaveBeenCalledWith({ top: 1200, behavior });
  } finally {
    delete document.documentElement.dataset.reducedMotion;
    advanced.mockRestore();
  }
});

it("keeps an unsent draft with its own agent when the pane shows another one", () => {
  show("a");
  type("for A");
  show("b");
  expect(box().value).toBe("");
  show("a");
  expect(box().value).toBe("for A");
});

it("clears the composer as soon as a message is sent, so text typed while it settles is kept and the old text is not sent twice", async () => {
  let settle = () => {};
  const send = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
  show("a", send);
  type("first");
  enter();
  expect(box().value).toBe("");
  enter();
  type("second");
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => { settle(); });
  expect(box().value).toBe("second");
});

it("puts a message back in the composer when its send fails", async () => {
  show("a", () => Promise.reject(new Error("offline")));
  type("first");
  enter();
  await act(async () => {});
  expect(box().value).toBe("first");
});
