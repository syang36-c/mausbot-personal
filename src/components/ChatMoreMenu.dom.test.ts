// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, StoreContext, type Bot } from "@/state/store";
import { loadLocale, setLocale } from "@/lib/i18n";
import { ChatHeaderMenu } from "./ChatMoreMenu";
import { ChatActivityControls } from "./ChatActivity";
import { NewThreadHeaderButton } from "./NewThreadHeaderButton";
import { ThreadContextWarning } from "./ContextWarning";

const fixture = vi.hoisted(() => ({ copy: vi.fn(), transcript: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/export-transcript", async (original) => ({
  ...await original<typeof import("@/lib/export-transcript")>(),
  copyTranscriptToClipboard: fixture.copy,
  downloadMarkdownTranscript: fixture.download,
}));
vi.mock("@/lib/conversation-transcript", () => ({ conversationTranscript: fixture.transcript }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true }));
vi.mock("@/lib/use-feature", () => ({ useFeature: () => false }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const bot = {
  id: "kiwi", name: "Kiwi", threadId: "a", mainThreadId: "a", messages: [{ id: "m", at: 1, role: "bot", kind: "text", text: "Hi" }],
  activeLeafId: "m", tasks: [{ threadId: "a", title: "Main", createdAt: 1, usage: { input: 1, output: 0, costUsd: null, turns: 1, context: { tokens: 85000, window: 100000 } } }],
} as Bot;
let root: Root;
const dispatch = vi.fn();
const render = (element: ReactNode, confirmed = bot) => act(() => root.render(createElement(StoreContext.Provider, {
  value: { state: { ...initialState, bots: [confirmed] }, dispatch } as never,
}, element)));
const draw = (current = bot) => render(createElement(ChatHeaderMenu, { bot: current }));
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const trigger = () => button('[aria-haspopup="menu"]');
const row = (key: string) => button('[data-menu-key="' + key + '"]');
const click = (element: HTMLElement) => act(() => element.click());
const escape = () => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  vi.clearAllMocks();
  fixture.transcript.mockReturnValue("markdown");
});
afterEach(() => {
  act(() => root.unmount());
  setLocale("en");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("opens More on ArrowDown or keyboard click, never focus, then restores focus on one Escape", () => {
  draw();
  act(() => trigger().focus());
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  act(() => { trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect(document.activeElement).toBe(row("find"));
  expect(button('[role="menu"]').style.maxHeight).toContain("100vh");
  escape();
  expect(document.activeElement).toBe(trigger());
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  click(trigger());
  expect(document.activeElement).toBe(row("find"));
});

it.each(["success", "failure"])("blocks the inspector but allows copying a prefetched page until switch %s", async (result) => {
  const target = { ...bot, threadId: "b" };
  render(createElement(ChatHeaderMenu, { key: "b", bot: { ...target, switchingTo: "b" }, opening: true }));
  click(trigger());
  expect(row("copy").disabled).toBe(false);
  expect(row("inspector").disabled).toBe(true);
  click(row("inspector"));
  expect(dispatch).not.toHaveBeenCalled();
  fixture.copy.mockResolvedValueOnce(true);
  await act(async () => row("copy").click());
  expect(fixture.transcript).toHaveBeenCalledWith(expect.objectContaining({ threadId: "b" }));
  const confirmed = result === "success" ? target : bot;
  render(createElement(ChatHeaderMenu, { key: confirmed.threadId, bot: confirmed, opening: false }), confirmed);
  if (result === "failure") {
    expect(row("inspector")).toBeNull();
    click(trigger());
  }
  expect(row("inspector").disabled).toBe(false);
  click(row("inspector"));
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "toggleInspector" });
});

it("moves the hidden screen control into More and hands the action its persistent opener", () => {
  const onComputer = vi.fn();
  const callbacks: (() => void)[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { callbacks.push(callback); }
    observe() {}
    disconnect() {}
  });
  render(createElement("div", { "data-chathead-controls": "" },
    createElement("button", { "data-tour": "computer", style: { display: "none" } }),
    createElement(ChatHeaderMenu, { bot, onComputer, inForkPanel: true, computerLabel: "Show in main window" })));
  act(() => callbacks.forEach((callback) => callback()));
  click(trigger());
  expect(row("computer").textContent).toContain("Show in main window");
  click(row("computer"));
  expect(onComputer).toHaveBeenCalledWith(trigger(), expect.any(Boolean));
  button('[data-tour="computer"]').style.display = "flex";
  act(() => callbacks.forEach((callback) => callback()));
  click(trigger());
  expect(row("computer")).toBeNull();
});

it("prevents duplicate copies, clears stale results on new messages, timeout or close", async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<boolean>();
  fixture.copy.mockReturnValueOnce(pending.promise).mockResolvedValue(true);
  draw();
  click(trigger());
  click(row("copy"));
  expect(row("copy").disabled).toBe(true);
  expect(row("copy").textContent).toContain("Copying…");
  click(row("copy"));
  expect(fixture.copy).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(true));
  expect(row("copy").textContent).toContain("Copied");
  draw({ ...bot, messages: [...bot.messages, { ...bot.messages[0], id: "next", parentId: "m" }], activeLeafId: "next" });
  expect(row("copy").textContent).not.toContain("Copied");
  await act(async () => row("copy").click());
  expect(row("copy").textContent).toContain("Copied");
  act(() => vi.advanceTimersByTime(2600));
  expect(row("copy").textContent).not.toContain("Copied");
  const last = Promise.withResolvers<boolean>();
  fixture.copy.mockReturnValueOnce(last.promise);
  click(row("copy"));
  escape();
  click(trigger());
  expect(row("copy").disabled).toBe(true);
  await act(async () => last.resolve(true));
  expect(row("copy").disabled).toBe(false);
  expect(row("copy").textContent).not.toContain("Copied");
});

it("shows pending downloads, then saves the loaded text or reports failure", async () => {
  const pending = Promise.withResolvers<string>();
  fixture.transcript.mockReturnValueOnce(pending.promise);
  draw({ ...bot, hasMore: true });
  click(trigger());
  click(row("download"));
  expect(row("download").disabled).toBe(true);
  expect(row("download").textContent).toContain("Preparing download…");
  await act(async () => pending.resolve("whole"));
  expect(fixture.download).toHaveBeenCalledWith(expect.any(String), "whole");
  expect(row("download").disabled).toBe(false);
  fixture.transcript.mockImplementationOnce(() => Promise.reject(new Error("lost connection")));
  await act(async () => row("download").click());
  expect(dispatch).toHaveBeenCalledWith({ type: "error", message: "lost connection" });
  expect(row("download").disabled).toBe(false);
});

it("labels filtered routines and dismisses the 240px sheet with Escape or an outside press", () => {
  render(createElement(ChatActivityControls, { desktopAdvanced: true, botId: bot.id, activity: { routines: false, toggleRoutines: vi.fn() } }));
  const opener = button("[data-routine-trigger]");
  expect(opener.getAttribute("aria-label")).toBe("Routines · Filtered");
  click(opener);
  const toggle = button('[role="switch"]');
  expect(toggle.closest(".w-60")?.textContent).toContain("need your attention");
  act(() => toggle.focus());
  escape();
  expect(document.activeElement).toBe(opener);
  expect(button('[role="switch"]')).toBeNull();
  click(opener);
  act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(opener.getAttribute("aria-expanded")).toBe("false");
});

it("explains context compression in Traditional Chinese on both header controls", async () => {
  await loadLocale("zh-tw");
  render(createElement(ThreadContextWarning, { desktopAdvanced: true, bot, messages: bot.messages }));
  const hint = "Kiwi 的上下文已使用 85%。將較早的訊息壓縮為摘要，完整的對話仍會保留在這裡。";
  expect(button("[data-testid=context-warning]").title).toBe(hint);
  expect(button("[data-header-context] > button").title).toBe(hint);
});

it("shows a compact warning with full reading, suspending compression until the target is drawn", () => {
  const drawWarning = (extra: Partial<Bot>) => render(createElement(ThreadContextWarning, { desktopAdvanced: true, bot: { ...bot, ...extra }, messages: bot.messages }));
  drawWarning({ switchingTo: "b" });
  const opener = button("[data-header-context] > button");
  expect(opener.textContent).toBe("85%");
  click(opener);
  const compact = () => button("[data-header-context] .popover-surface button");
  expect(compact().disabled).toBe(true);
  expect(compact().parentElement?.textContent).toContain("85k (85% of 100k)");
  drawWarning({ switchingTo: "a", awaitingThreadSnapshot: true });
  expect(compact().disabled).toBe(true);
  drawWarning({ switchingTo: "a" });
  expect(compact().disabled).toBe(false);
  act(() => compact().focus());
  escape();
  expect(document.activeElement).toBe(opener);
  drawWarning({ yourAccess: "view" });
  click(opener);
  expect(compact()).toBeNull();
  expect(button("[data-testid=context-warning] button")).toBeNull();
});

it("keeps the new conversation button for a chat guest but removes it for a view-only bot", () => {
  const drawAccess = (yourAccess: Bot["yourAccess"]) => render(createElement(NewThreadHeaderButton, { botId: bot.id, desktopAdvanced: true, yourAccess }));
  drawAccess("view");
  expect(button("[data-new-thread]")).toBeNull();
  drawAccess("chat");
  click(button("[data-new-thread]"));
  expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: "kiwi" });
});
