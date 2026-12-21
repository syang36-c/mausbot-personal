// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, type AppState, type Bot, type Message } from "./state/store";
import { threadPrefetch } from "./state/use-thread-prefetch";
import { SWITCH_HOLD_MS } from "./hooks/use-switch-hold";
import { SIDE_PANEL_OPEN_KEY } from "./hooks/use-remembered-side-panel";
import { openAppPreview, closeAppPreview } from "./lib/app-preview";
import { t } from "./lib/i18n";
import { failedComposerSends, rememberFailedComposerSend } from "./lib/drafts";
import { RECONNECTING_AFTER_MS } from "./components/LiveConnectionStrip";

const dispatch = vi.fn();
let state: AppState;
let allowed = true;
vi.mock("./state/store", async original => ({
  ...await original<typeof import("./state/store")>(),
  StoreProvider: ({ children }: { children: unknown }) => children,
  useStore: () => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }),
}));
vi.mock("./lib/analytics", () => ({ initAnalytics: () => {}, track: () => {}, emailGateDone: () => true }));
vi.mock("./lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => allowed }));
vi.mock("./lib/interface-mode", async original => ({ ...await original<typeof import("./lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("./lib/use-media-query", async original => {
  const media = await original<typeof import("./lib/use-media-query")>();
  return { ...media, useMediaQuery: (query: string) => query === media.SIDEBAR_INLINE || query === media.SIDEBAR_AND_PANEL_FIT };
});
const { default: App } = await import("./App");
const line = (text: string): Message => ({ id: text, text, role: "bot", kind: "text", at: 1 });
const bot: Bot = {
  id: "atlas", threadId: "first", name: "Atlas", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [line("Original answer")], modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "first", title: "Notes", createdAt: 1 }, { threadId: "next", title: "Ideas", createdAt: 2 }],
};
let host: HTMLDivElement;
let root: Root;
const render = () => flushSync(() => root.render(createElement(App)));
const log = () => host.querySelector('[role="log"]')!;
const composer = () => host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!;
const type = (text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(composer(), text);
  composer().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => flushSync(() => composer().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
const sends = () => dispatch.mock.calls.filter(([action]) => action.type === "send");
beforeEach(() => {
  vi.useFakeTimers();
  allowed = true;
  dispatch.mockClear();
  localStorage.clear();
  state = { ...initialState, connected: true, hydrated: true, selectedId: bot.id, bots: [bot], activeView: "chat" };
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  closeAppPreview();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([true, false])("freezes the old composer then shows only the requested thread while waiting (same bot %s)", same => {
  render();
  type("Old draft");
  composer().focus();
  const target = same ? bot : { ...bot, id: "other", threadId: "unrelated", messages: [line("Unrelated answer")] };
  const select = (shown: Bot) => {
    state = { ...state, selectedId: target.id, bots: same ? [shown] : [bot, shown] };
    render();
  };
  select({ ...target, switchingTo: "next" });
  expect(log().closest("[inert]")).not.toBeNull();
  expect(log().getAttribute("aria-busy")).toBe("true");
  expect(composer().disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[data-tour="computer"]')?.disabled).toBe(true);
  enter();
  expect(composer().value).toBe("Old draft");
  expect(sends()).toEqual([]);
  flushSync(() => vi.advanceTimersByTime(SWITCH_HOLD_MS - 1));
  expect(log().textContent).toContain("Original answer");
  flushSync(() => vi.advanceTimersByTime(1));
  expect(log().textContent).not.toContain("Original answer");
  expect(log().textContent).not.toContain("Unrelated answer");
  expect(log().textContent).not.toContain(t("chat.emptyPrompt"));
  expect(log().querySelectorAll(".h-9")).toHaveLength(2);
  expect(composer().disabled).toBe(true);
  select({ ...target, threadId: "next", messages: [line("Target answer")] });
  expect(log().textContent).toContain("Target answer");
  expect(log().closest("[inert]")).toBeNull();
  expect(composer().disabled).toBe(false);
  expect(sends()).toEqual([]);
});

it("keeps the prefetched target editable without sending until confirmation and a new Enter", () => {
  const page = { messages: [line("Prefetched answer")] };
  vi.spyOn(threadPrefetch, "peek").mockReturnValue(page);
  render();
  state = { ...state, bots: [{ ...bot, switchingTo: "next" }] };
  render();
  expect(log().textContent).toContain("Prefetched answer");
  expect(composer().disabled).toBe(false);
  expect(composer().closest("[inert]")).toBeNull();
  type("Next draft");
  enter();
  expect(composer().value).toBe("Next draft");
  expect(sends()).toEqual([]);
  state = { ...state, bots: [{ ...bot, ...page, threadId: "next" }] };
  render();
  expect(composer().value).toBe("Next draft");
  expect(sends()).toEqual([]);
  enter();
  expect(sends()).toEqual([[expect.objectContaining({ botId: bot.id, threadId: "next", text: "Next draft" })]]);
});

it.each([true, false])("blocks the inspector until a prefetched switch settles (success %s)", success => {
  const page = { messages: [line("Prefetched answer")] };
  vi.spyOn(threadPrefetch, "peek").mockReturnValue(page);
  state = { ...state, bots: [{ ...bot, switchingTo: "next" }] };
  render();
  const trigger = () => host.querySelector('[data-testid="chat-more"]')!.closest("button")!;
  const inspector = () => document.querySelector<HTMLButtonElement>('[data-menu-key="inspector"]')!;
  flushSync(() => trigger().click());
  expect(inspector().disabled).toBe(true);
  flushSync(() => inspector().click());
  expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleInspector" });
  flushSync(() => trigger().click());
  state = { ...state, bots: [success ? { ...bot, ...page, threadId: "next" } : bot] };
  render();
  expect(log().textContent).toContain(success ? "Prefetched answer" : "Original answer");
  flushSync(() => trigger().click());
  expect(inspector().disabled).toBe(false);
  flushSync(() => inspector().click());
  expect(dispatch).toHaveBeenCalledWith({ type: "toggleInspector" });
});

it("keeps the discard deadline active after switching away from the original composer", () => {
  const draftId = `bot:${bot.id}:${bot.threadId}`;
  rememberFailedComposerSend(draftId, { threadId: bot.threadId, sendId: "discard", text: "Failed", requestText: "Failed" });
  render();
  const discard = [...host.querySelectorAll("button")].find(button => button.textContent === t("composer.failed.discard"))!;
  flushSync(() => discard.click());
  state = { ...state, bots: [{ ...bot, threadId: "next" }] };
  render();
  expect(document.body.textContent).toContain(t("composer.failed.discarded", { count: 1 }));
  flushSync(() => vi.advanceTimersByTime(6000));
  expect(failedComposerSends(draftId)).toEqual([]);
});

it("offers first bot creation only in a loaded writable workspace and blocks double creation", () => {
  state = { ...state, bots: [{ ...bot, hidden: true }], hydrated: undefined };
  const create = () => host.querySelector<HTMLButtonElement>("[data-app-loading] button");
  render();
  expect(create()).toBeNull();
  state = { ...state, hydrated: true };
  allowed = false;
  render();
  expect(create()).toBeNull();
  allowed = true;
  render();
  expect(create()?.textContent).toBe(t("app.loading.createFirstBot"));
  flushSync(() => create()!.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "newBot" });
  state = { ...state, botCreationPending: true };
  render();
  expect(create()?.disabled).toBe(true);
});

it("keeps an explicit published app preview over the remembered computer even after closing it", () => {
  localStorage.setItem(SIDE_PANEL_OPEN_KEY, "computer");
  state = { ...state, activeView: "published-apps" };
  render();
  state = { ...state, activeView: "chat" };
  openAppPreview({ url: "https://fixture.invalid/", title: "Fixture", loginOnly: true });
  render();
  expect(host.querySelector("[data-app-preview]")).not.toBeNull();
  flushSync(() => closeAppPreview());
  expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleComputer", open: true });
});

it("passes the syncing stage through to the desktop connection strip", () => {
  state = { ...state, connected: false, liveStage: "syncing" };
  render();
  flushSync(() => vi.advanceTimersByTime(RECONNECTING_AFTER_MS));
  expect(host.querySelector("[data-live-connection=syncing]")?.textContent).toContain(t("liveConnection.syncing"));
});
