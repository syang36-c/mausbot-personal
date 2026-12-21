// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, type AppState, type Bot } from "./state/store";
import { setSidebarDensity, SIDEBAR_DENSITY_KEY, SIDEBAR_WIDTH_KEY } from "./lib/sidebar-preferences";
import { clearWorkspaceSelection, openAgentAtelier, selectWorkspaceSpace, setSidebarWorkspaceMode } from "./lib/external-agents-store";
import { setLocale, t } from "./lib/i18n";
import { SidebarPinnedArea } from "./components/SidebarPinnedArea";
import { threadPrefetch } from "./state/use-thread-prefetch";
import { SWITCH_HOLD_MS } from "./hooks/use-switch-hold";
import { NOTIFICATION_FEED_KEY } from "./lib/notification-preferences";
import { ActivityPanel, ComputerPanel } from "./components/lazy-screens";

const dispatch = vi.fn();
let state: AppState;
let wide = true;
let showThreads = true;
let advanced = true;
let phone = false;
vi.mock("./components/ExternalAgentCenterView", () => ({ ExternalAgentCenterView: () => createElement("main") }));
vi.mock("./components/herdr/AgentAtelierPage", () => ({ AgentAtelierPage: () => createElement("main") }));
vi.mock("./state/store", async original => ({
  ...await original<typeof import("./state/store")>(),
  StoreProvider: ({ children }: { children: unknown }) => children,
  useStore: () => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }),
}));
vi.mock("./lib/analytics", () => ({ initAnalytics: () => {}, track: () => {}, emailGateDone: () => true }));
vi.mock("./lib/interface-mode", async original => ({ ...await original<typeof import("./lib/interface-mode")>(), useAdvancedMode: () => advanced }));
vi.mock("./lib/thread-preferences", async original => ({ ...await original<typeof import("./lib/thread-preferences")>(), useShowThreads: () => showThreads }));
vi.mock("./lib/use-media-query", async original => {
  const media = await original<typeof import("./lib/use-media-query")>();
  return { ...media, useMediaQuery: (query: string) => phone ? query === media.PHONE_LAYOUT : query === media.SIDEBAR_INLINE || (wide && query === media.SIDEBAR_AND_PANEL_FIT) };
});
const { default: App } = await import("./App");
const bot: Bot = {
  id: "atlas", threadId: "first", name: "Atlas", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "first", title: "Notes", createdAt: 1 }, { threadId: "next", title: "Ideas", createdAt: 2 }],
};
const collapsedKey = "openmausbot.threadsPaneCollapsed.v1";
const widthKey = "openmausbot.threadsPaneWidth";
const animate = vi.fn();
const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
let host: HTMLDivElement;
let root: Root;
const observed = new Map<ResizeObserver & { fire(width: number): void }, Element>();
const area = () => host.querySelector<HTMLElement>("[data-bot-chat-area]")!;
const sidebar = () => host.querySelector<HTMLElement>("[data-sidebar]")!;
const edge = () => host.querySelector<HTMLElement>("[data-sidebar-resize]");
const computer = () => host.querySelector<HTMLElement>("[data-computer-panel]");
const resize = (width = area().offsetWidth) => flushSync(() => {
  for (const observer of observed.keys()) observer.fire(width);
});
function notificationWidth() {
  const panel = host.querySelector(`aside[aria-label="${t("notifications.title")}"]`);
  return panel && !panel.classList.contains("absolute") ? 300 : 0;
}
function measureRow(room: number) {
  const width = (node: HTMLElement): number => {
    if (!node.isConnected) return 0;
    if (node.hasAttribute("data-sidebar")) {
      if (node.classList.contains("w-[80px]")) return 80;
      return Math.min(parseFloat(node.style.getPropertyValue("--sidebar-width")), parseFloat(node.style.getPropertyValue("--sidebar-max")) || Infinity);
    }
    if (node.hasAttribute("data-computer-panel")) return parseFloat(node.style.width);
    if (node.hasAttribute("data-bot-chat-area")) return Math.max(0, room - sidebar().offsetWidth - (computer()?.offsetWidth ?? 0) - notificationWidth());
    return 0;
  };
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return width(this); });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return new DOMRect(0, 0, width(this), 700); });
  return (next: number) => { room = next; resize(); };
}
const render = () => flushSync(() => root.render(createElement(App)));
const pane = () => host.querySelector<HTMLElement>("[data-bot-threads-pane]")!;
const toggle = () => host.querySelector<HTMLButtonElement>("[data-threads-pane-toggle]")!;
const click = () => flushSync(() => toggle().click());
const key = (target: Element, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: "|", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...init });
  flushSync(() => target.dispatchEvent(event));
  return event.defaultPrevented;
};

beforeEach(() => {
  wide = true;
  showThreads = true;
  advanced = true;
  phone = false;
  setLocale("en");
  dispatch.mockReset();
  animate.mockReset();
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
  state = { ...initialState, connected: true, hydrated: true, selectedId: bot.id, bots: [bot], activeView: "chat" };
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (target.hasAttribute("data-bot-chat-area")) observed.set(this, target);
    }
    fire(width: number) {
      const target = observed.get(this)!;
      this.callback([{ target, contentRect: new DOMRect(0, 0, target.isConnected ? width : 0, 700) } as ResizeObserverEntry], this);
    }
    unobserve(target: Element) { if (observed.get(this) === target) observed.delete(this); }
    disconnect() { observed.delete(this); }
  });
  localStorage.clear();
  setSidebarDensity("comfortable");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  observed.clear();
  clearWorkspaceSelection();
  setSidebarWorkspaceMode("bots");
  host.remove();
  document.documentElement.removeAttribute("data-reduced-motion");
  if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("preserves manual collapse across 696 and 695 and after remount without taking an unavailable shortcut", () => {
  render();
  resize(696);
  const original = pane();
  expect(animate).not.toHaveBeenCalled();
  expect(original.hidden).toBe(false);
  expect(toggle().getAttribute("aria-controls")).toBe(original.id);
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  click();
  expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
  expect(original.hidden).toBe(true);
  expect(localStorage.getItem(collapsedKey)).toBe("1");
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  resize(695);
  expect(toggle()).toBeNull();
  expect(key(host)).toBe(false);
  resize(696);
  expect(pane()).toBe(original);
  expect(original.hidden).toBe(true);
  flushSync(() => root.render(null));
  render();
  resize(696);
  expect(pane().hidden).toBe(true);
  click();
  expect(animate).toHaveBeenCalledWith(expect.any(Array), { duration: 140, easing: "ease-out" });
  expect(localStorage.getItem(collapsedKey)).toBeNull();
  resize(695);
  expect(pane().hidden).toBe(true);
  resize(696);
  expect(pane().hidden).toBe(false);
});

it("keeps the same pane visible through icons and temporary panel folding without writing collapse", () => {
  render();
  resize(900);
  const original = pane();
  const events: string[] = [];
  for (const name of ["threadspanehide", "threadspaneshow"]) original.addEventListener(name, e => { expect(e.bubbles).toBe(false); events.push(e.type); });
  toggle().focus();
  flushSync(() => setSidebarDensity("icons"));
  expect(original.hidden).toBe(false);
  expect(toggle()).not.toBeNull();
  expect(document.activeElement).toBe(toggle());
  flushSync(() => setSidebarDensity("comfortable"));
  wide = false;
  state = { ...state, activityOpen: true };
  render();
  expect(pane()).toBe(original);
  expect(original.hidden).toBe(false);
  expect(toggle()).not.toBeNull();
  wide = true;
  render();
  expect(events).toEqual([]);
  expect(localStorage.getItem(collapsedKey)).toBeNull();
});

it.each(["simple", "phone", "group", "cross-place", "atelier"])("leaves the native threads pane out of %s views even with icons", view => {
  setSidebarDensity("icons");
  if (view === "simple") advanced = false;
  if (view === "phone") phone = true;
  if (view === "group") state = { ...state, selectedId: "room", groups: [{
    id: "room", name: "Room", memberIds: [bot.id], threadId: "room-thread", defaultResponder: { kind: "mentions" },
    messages: [], bulletin: "", createdAt: 1, unread: false,
  }] };
  if (view === "cross-place") state = { ...state, selectedId: "cloud:atlas", bots: [{ ...bot, id: "cloud:atlas" }] };
  if (view === "atelier") openAgentAtelier();
  render();
  resize(900);
  expect(pane()).toBeNull();
  expect(toggle()).toBeNull();
  expect(key(host)).toBe(false);
});

it("unbinds the old chat in a space and measures the same bot again on return", () => {
  const change = measureRow(740);
  localStorage.setItem(SIDEBAR_WIDTH_KEY, "320");
  render();
  const first = area();
  expect(edge()?.getAttribute("aria-valuemax")).toBe("300");
  flushSync(() => selectWorkspaceSpace("space"));
  expect(pane()).toBeNull();
  expect(toggle()).toBeNull();
  expect([...observed.values()]).not.toContain(first);
  resize(0);
  expect(sidebar().offsetWidth).toBe(320);
  expect(edge()?.getAttribute("aria-valuemax")).toBe("480");
  flushSync(() => clearWorkspaceSelection());
  expect(area()).not.toBe(first);
  change(710);
  expect(edge()?.getAttribute("aria-valuemax")).toBe("270");
  expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("320");
});

it("binds a chat opened from a mounted space with threads turned off", () => {
  showThreads = false;
  measureRow(700);
  selectWorkspaceSpace("space");
  render();
  expect(area()).toBeNull();
  flushSync(() => clearWorkspaceSelection());
  expect(pane()).toBeNull();
  expect(edge()?.getAttribute("aria-valuemax")).toBe("260");
  key(edge()!, { key: "ArrowLeft", ctrlKey: false, shiftKey: false });
  expect(sidebar().offsetWidth).toBe(244);
});

it("folds below a 240 sidebar cap and restores the saved width and density", () => {
  const change = measureRow(680);
  localStorage.setItem(SIDEBAR_WIDTH_KEY, "330");
  render();
  expect(sidebar().offsetWidth).toBe(240);
  change(679);
  expect(sidebar().offsetWidth).toBe(80);
  expect(edge()).toBeNull();
  change(679);
  expect(sidebar().offsetWidth).toBe(80);
  change(900);
  expect(sidebar().offsetWidth).toBe(330);
  expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("330");
  expect(localStorage.getItem(SIDEBAR_DENSITY_KEY)).toBe("comfortable");
});

it("prefers a folded sidebar to losing a fitting threads pane beside activity at 1280", async () => {
  await ActivityPanel.preload();
  state = { ...state, activityOpen: true };
  const change = measureRow(1280 - 400);
  render();
  resize();
  expect(sidebar().offsetWidth).toBe(80);
  expect(pane().hidden).toBe(false);
  expect(area().offsetWidth - 256).toBe(544);
  change(976);
  resize();
  expect(sidebar().offsetWidth).toBe(280);
  expect(pane().hidden).toBe(false);
  click();
  change(880);
  expect(sidebar().offsetWidth).toBe(280);
  expect(pane().hidden).toBe(true);
});

it("reserves the sidebar before the first resize notification with a wide saved computer panel", async () => {
  await ComputerPanel.preload();
  localStorage.setItem("omb-computer-panel-width", "720");
  state = { ...state, computerOpen: true };
  measureRow(1280);
  render();
  expect([sidebar().offsetWidth, area().offsetWidth, computer()?.offsetWidth]).toEqual([280, 440, 560]);
});

it("settles both resize observers at the sidebar target before allocating the computer panel", async () => {
  await ComputerPanel.preload();
  localStorage.setItem("omb-computer-panel-width", "720");
  state = { ...state, computerOpen: true };
  const change = measureRow(1680);
  render();
  expect(computer()?.offsetWidth).toBe(720);
  expect(observed.size).toBeGreaterThanOrEqual(2);
  change(1280);
  for (let round = 0; round < 3; round++) {
    resize();
    expect([sidebar().offsetWidth, area().offsetWidth, computer()?.offsetWidth]).toEqual([280, 440, 560]);
  }
  expect(computer()?.querySelector("[role=separator]")?.classList.contains("start-0")).toBe(true);
  change(1680);
  expect(computer()?.offsetWidth).toBe(720);
  expect(localStorage.getItem("omb-computer-panel-width")).toBe("720");
});

it("hands focus between header toggles beside activity and keeps the composer selection on shortcuts", () => {
  state = { ...state, config: { features: { threadTabs: true } } as AppState["config"] };
  render();
  resize(870);
  const activity = host.querySelector<HTMLButtonElement>("[data-chathead-row] section > button")!;
  flushSync(() => activity.click());
  click();
  expect(document.activeElement).toBe(toggle());
  expect(toggle().closest("[data-chathead-tabs=advanced]")).not.toBeNull();
  expect(toggle().closest("[data-chathead-row]")?.firstElementChild).toBe(toggle().parentElement);
  expect(toggle().nextElementSibling?.contains(activity)).toBe(true);
  expect(activity.getAttribute("aria-expanded")).toBe("true");
  click();
  expect(document.activeElement).toBe(toggle());
  const input = host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  input.focus();
  input.setSelectionRange(1, 4);
  expect(key(input)).toBe(true);
  expect(key(input, { repeat: true })).toBe(true);
  expect(pane().hidden).toBe(true);
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
  expect(input.value).toBe("draft");
  key(input);
  const current = pane().querySelector<HTMLElement>("[aria-current=page]")!;
  current.focus();
  key(current);
  expect(document.activeElement).toBe(toggle());
  resize(695);
  expect(document.activeElement?.closest("[data-sidebar-root]")).not.toBeNull();
});

it("cycles F6 through visible regions without switching threads and blocks navigation inside a folder dialog", () => {
  render();
  resize(900);
  const composer = host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!;
  composer.focus();
  key(composer, { key: "F6", ctrlKey: false });
  expect(document.activeElement?.getAttribute("data-sidebar-thread-row")).toBe("first");
  key(document.activeElement!, { key: "F6", ctrlKey: false });
  expect(document.activeElement?.closest("[data-sidebar-root]")).not.toBeNull();
  key(document.activeElement!, { key: "F6", ctrlKey: false });
  expect(document.activeElement).toBe(composer);
  flushSync(() => pane().querySelector<HTMLButtonElement>("[data-bot-threads-more] button")!.click());
  flushSync(() => document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
  const field = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  dispatch.mockClear();
  for (const chord of ["|", "1", "t", "l", "\\"]) expect(key(field, { key: chord, shiftKey: chord === "|" })).toBe(false);
  expect(dispatch).not.toHaveBeenCalled();
  resize(695);
  expect(document.activeElement).toBe(field);
  expect(document.querySelector('[role="dialog"] input')).toBe(field);
  flushSync(() => document.querySelector<HTMLButtonElement>('[aria-label="Close folder settings"]')!.click());
  expect(document.activeElement?.closest("[data-sidebar-root]")).not.toBeNull();
});

it("keeps switching locally when preference reads and writes fail and skips motion when reduced", () => {
  document.documentElement.dataset.reducedMotion = "true";
  const storage = localStorage;
  vi.stubGlobal("localStorage", {
    getItem(k: string) { if (k === collapsedKey) throw new Error("blocked"); return storage.getItem(k); },
    setItem(k: string, value: string) { if (k === collapsedKey) throw new Error("full"); storage.setItem(k, value); },
    removeItem: storage.removeItem.bind(storage),
  });
  render();
  resize(696);
  expect(pane().hidden).toBe(false);
  click();
  expect(pane().hidden).toBe(true);
  click();
  expect(pane().hidden).toBe(false);
  expect(animate).not.toHaveBeenCalled();
});

it("keeps tab edges aligned with the activity panel and limits both desktop tool lists", () => {
  state = { ...state, config: { features: { threadTabs: true } } as AppState["config"] };
  render();
  resize(900);
  const tabs = () => host.querySelector("[data-thread-tabs]")!;
  expect(tabs().hasAttribute("data-panel-beside")).toBe(false);
  state = { ...state, activityOpen: true };
  render();
  expect(tabs().hasAttribute("data-panel-beside")).toBe(true);
  const tool = () => host.querySelector<HTMLButtonElement>('[data-sidebar-nav="automations"]')!;
  expect(tool().title).toBe("Automations");
  expect(tool().querySelector("span")?.classList.contains("text-[13px]")).toBe(true);
  expect(tool().closest("nav")?.classList.contains("max-h-[min(30dvh,240px)]")).toBe(true);
  flushSync(() => setSidebarDensity("icons"));
  expect(tool().closest("nav")?.classList.contains("overflow-y-auto")).toBe(true);
});

it("bounds non-resizable desktop pins by the footer and leaves 96 pixels for bots", () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.glassBar === "top" ? 220 : this.dataset.glassBar === "bottom" ? 150 : 120;
  });
  flushSync(() => root.render(createElement("div", null,
    createElement("div", { "data-glass-bar": "top" }, createElement(SidebarPinnedArea, { resizable: false, children: "Pins" })),
    createElement("div", { "data-glass-bar": "bottom" }))));
  expect(host.querySelector<HTMLElement>("[data-sidebar-universal-pins]")?.style.maxHeight).toContain("154px");
  expect(host.querySelector("[role=separator]")).toBeNull();
});

it("uses saved width plus 440 and bounds keyboard and pointer resizing without persisting cancellation", () => {
  localStorage.setItem(widthKey, "320");
  render();
  resize(759);
  expect(pane().hidden).toBe(true);
  resize(760);
  expect(pane().style.width).toBe("320px");
  const handle = pane().querySelector<HTMLElement>("[role=separator]")!;
  expect(handle.getAttribute("aria-valuemax")).toBe("320");
  key(handle, { key: "ArrowLeft", ctrlKey: false, shiftKey: false });
  expect(localStorage.getItem(widthKey)).toBe("304");
  resize(1000);
  const pointer = (type: string, clientX: number) => flushSync(() => handle.dispatchEvent(new PointerEvent(type, { pointerId: 2, clientX, bubbles: true })));
  pointer("pointerdown", 304);
  pointer("pointermove", 500);
  expect(pane().style.width).toBe("400px");
  expect(localStorage.getItem(widthKey)).toBe("304");
  pointer("lostpointercapture", 500);
  expect(pane().style.width).toBe("304px");
  pointer("pointerdown", 304);
  pointer("pointermove", 360);
  pointer("pointercancel", 360);
  expect(handle.getAttribute("aria-valuenow")).toBe("304");
  expect(pane().style.width).toBe("304px");
  pointer("pointerdown", 304);
  pointer("pointermove", 80);
  pointer("pointerup", 80);
  expect(localStorage.getItem(widthKey)).toBe("256");
  resize(696);
  expect(pane().querySelector("[role=separator]")).toBeNull();
});

it("ignores malformed preferences, follows storage changes and reverses arrow resizing in RTL", () => {
  localStorage.setItem(widthKey, "401");
  localStorage.setItem(collapsedKey, "true");
  render();
  resize(1000);
  expect(pane().hidden).toBe(false);
  expect(pane().style.width).toBe("256px");
  pane().style.direction = "rtl";
  key(pane().querySelector("[role=separator]")!, { key: "ArrowLeft", ctrlKey: false, shiftKey: false });
  expect(localStorage.getItem(widthKey)).toBe("272");
  localStorage.setItem(widthKey, "380");
  flushSync(() => window.dispatchEvent(new StorageEvent("storage", { key: widthKey })));
  expect(pane().style.width).toBe("380px");
  localStorage.setItem(collapsedKey, "1");
  flushSync(() => window.dispatchEvent(new StorageEvent("storage", { key: collapsedKey })));
  expect(pane().hidden).toBe(true);
  expect(animate).not.toHaveBeenCalled();
});

it.each([false, true])("marks only the drawn thread current and keeps a missing page busy (prefetched %s)", hit => {
  vi.useFakeTimers();
  if (hit) vi.spyOn(threadPrefetch, "peek").mockReturnValue({ messages: [] });
  render();
  resize(900);
  const row = (id: string) => pane().querySelector<HTMLElement>(`[data-sidebar-thread-row="${id}"]`)!;
  state = { ...state, bots: [{ ...bot, switchingTo: "next" }] };
  render();
  const check = () => {
    expect(row("first").hasAttribute("aria-current")).toBe(!hit);
    expect(row("next").hasAttribute("aria-current")).toBe(hit);
    expect(row("next").getAttribute("aria-busy")).toBe(hit ? null : "true");
  };
  check();
  flushSync(() => vi.advanceTimersByTime(SWITCH_HOLD_MS));
  check();
  state = { ...state, bots: [{ ...bot, threadId: "next" }] };
  render();
  expect(row("next").getAttribute("aria-current")).toBe("page");
  expect(row("next").hasAttribute("aria-busy")).toBe(false);
});

it("keeps same-bot header navigation available during the hold and skeleton", () => {
  vi.useFakeTimers();
  state = { ...state, config: { features: { threadTabs: true } } as AppState["config"] };
  render();
  resize(900);
  click();
  state = { ...state, bots: [{ ...bot, switchingTo: "next" }] };
  render();
  for (const wait of [0, SWITCH_HOLD_MS]) {
    flushSync(() => vi.advanceTimersByTime(wait));
    expect(toggle().closest("[inert]")).toBeNull();
    expect(host.querySelector("[data-chathead-pill]")!.closest("[inert]")).toBeNull();
    expect(host.querySelector("[data-chathead-controls]")!.closest("[inert]")).not.toBeNull();
    expect(host.querySelector("[role=log]")!.closest("[inert]")).not.toBeNull();
    const first = host.querySelector<HTMLElement>('[data-tab-id="first"]')!;
    expect(first.closest("[inert]")).toBeNull();
    dispatch.mockClear();
    flushSync(() => first.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "first" });
  }
  click();
  expect(pane().hidden).toBe(false);
});

it.each(["activity", "notifications"])("floats %s beside a second panel only while the chat lacks room", async panel => {
  localStorage.setItem(collapsedKey, "1");
  if (panel === "activity") {
    await ActivityPanel.preload();
    state = { ...state, activityOpen: true, forkPanel: { kind: "bot", ownerId: bot.id, threadId: "next", messages: [],
      activeLeafId: null, loading: true, loadId: "loading", loadFailed: false } };
  } else {
    localStorage.setItem(NOTIFICATION_FEED_KEY, "1");
    state = { ...state, notificationsOpen: true, notificationsPinned: true, computerOpen: true };
  }
  render();
  const label = panel === "activity" ? t("activity.panel.aria", { name: bot.name }) : t("notifications.title");
  const aside = host.querySelector<HTMLElement>(`aside[aria-label="${label}"]`)!;
  const panelWidth = panel === "activity" ? 400 : 300;
  resize(960);
  expect(aside.classList.contains("absolute")).toBe(false);
  resize(439);
  expect(aside.classList.contains("absolute")).toBe(true);
  resize(439 + panelWidth);
  expect(aside.classList.contains("absolute")).toBe(true);
  resize(440 + panelWidth);
  expect(aside.classList.contains("absolute")).toBe(false);
  expect(localStorage.getItem(collapsedKey)).toBe("1");
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "toggleNotificationsPinned" }));
});

it("targets the newly selected bot during a held chat switch and restores scroll on return", () => {
  render();
  resize(900);
  pane().querySelector<HTMLElement>("[data-bot-threads-scroll]")!.scrollTop = 95;
  const next = { ...bot, id: "luna", name: "Luna", switchingTo: "next" };
  state = { ...state, bots: [bot, next], selectedId: next.id };
  render();
  expect(pane().querySelector("h2")?.textContent).toBe("Luna");
  expect(host.querySelector("[data-chathead-identity]")!.closest("[inert]")).not.toBeNull();
  flushSync(() => pane().querySelector<HTMLButtonElement>('[aria-label="New thread with Luna"]')!.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: next.id });
  state = { ...state, selectedId: bot.id };
  render();
  expect(pane().querySelector<HTMLElement>("[data-bot-threads-scroll]")!.scrollTop).toBe(95);
});

it("settles pinned notifications and a saved computer width across both observers", async () => {
  await ComputerPanel.preload();
  localStorage.setItem(NOTIFICATION_FEED_KEY, "1");
  localStorage.setItem("omb-computer-panel-width", "720");
  state = { ...state, notificationsOpen: true, notificationsPinned: true, computerOpen: true };
  const change = measureRow(1900);
  render();
  expect(notificationWidth()).toBe(300);
  expect(computer()?.offsetWidth).toBe(720);
  expect(observed.size).toBeGreaterThanOrEqual(2);
  for (const [width, expected] of [
    [1440, [280, 440, 420, 300]],
    [1380, [280, 440, 360, 300]],
    [1379, [280, 440, 659, 0]],
    [1440, [280, 440, 420, 300]],
  ] as const) {
    change(width);
    resize();
    for (let round = 0; round < 3; round++) {
      resize();
      expect([sidebar().offsetWidth, area().offsetWidth, computer()?.offsetWidth, notificationWidth()], String(width)).toEqual(expected);
    }
  }
  expect(localStorage.getItem("omb-computer-panel-width")).toBe("720");
});

it.each(["pointerup", "pointercancel"])("defers automatic folding until sidebar %s", async end => {
  await ActivityPanel.preload();
  state = { ...state, activityOpen: true };
  const change = measureRow(1400 - 400);
  render();
  const handle = edge()!;
  const pointer = (type: string, clientX: number) => flushSync(() => handle.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, bubbles: true })));
  pointer("pointerdown", 280);
  for (const width of [304, 305, 299, 305]) {
    pointer("pointermove", width);
    resize();
    expect(edge() === handle).toBe(true);
    expect(sidebar().offsetWidth).toBe(width);
  }
  pointer(end, 305);
  expect(document.body.style.cursor).toBe("");
  expect(sidebar().offsetWidth).toBe(80);
  expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("305");
  change(1100);
  expect(sidebar().offsetWidth).toBe(305);
  expect(sidebar().classList.contains("transition-none")).toBe(false);
});

it("clears a sidebar drag when phone layout removes its handle", () => {
  measureRow(1400);
  render();
  flushSync(() => edge()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 })));
  expect(document.body.style.cursor).toBe("col-resize");
  phone = true;
  render();
  expect(edge()).toBeNull();
  expect(document.body.style.cursor).toBe("");
  expect(sidebar().classList.contains("transition-none")).toBe(false);
});

it("keeps the captured edge but never draws a full sidebar below 240 during a drag", () => {
  const change = measureRow(900);
  render();
  const handle = edge()!;
  const pointer = (type: string) => flushSync(() => handle.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true })));
  pointer("pointerdown");
  change(679);
  expect(sidebar().offsetWidth).toBe(80);
  expect(edge() === handle).toBe(true);
  pointer("lostpointercapture");
  expect(document.body.style.cursor).toBe("");
  expect(edge()).toBeNull();
  change(900);
  expect(sidebar().offsetWidth).toBe(280);
});
