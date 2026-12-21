// @vitest-environment happy-dom
import { act, createElement, Fragment, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, reducer, StoreContext, type AppState, type Bot } from "@/state/store";
import { ADVANCED_MODE_KEY } from "@/lib/interface-mode";
import { rememberNotificationEntry, usePanelKeys } from "@/hooks/use-panel-keys";
import { setLocale } from "@/lib/i18n";
import { NotificationBell, NotificationRail, NotificationsPanel } from "./NotificationsPanel";
import { ActivityPanel } from "./ActivityPanel";

vi.mock("./DesktopCapabilities", async (original) => {
  const desktop = await original<typeof import("./DesktopCapabilities")>();
  return { ...desktop, useCaptionChrome: () => desktop.captionChrome("win-caption") };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (id: string, botId: string, botName: string, at: number) =>
  ({ id, at, read: false, kind: "done" as const, botId, botName, threadId: `t-${botId}`, title: `${botName} finished`, body: "" });

describe("the notifications panel's bulk actions", () => {
  let root: Root, host: HTMLElement, posts: string[];
  const dispatch = vi.fn();
  const render = (open: boolean, patch: Partial<AppState> = {}) => act(async () => root.render(createElement(StoreContext.Provider, {
    value: { state: { ...initialState, notificationsOpen: open, notificationsLoaded: true, notifications: [entry("a", "ada", "Ada", 1), entry("b", "bo", "Bo", 2)], ...patch } as AppState, dispatch } as never,
  }, createElement(NotificationBell), createElement(NotificationsPanel))));
  const button = (label: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent === label);

  beforeEach(() => {
    setLocale("en");
    localStorage.setItem(ADVANCED_MODE_KEY, "1");
    posts = [];
    vi.stubGlobal("fetch", (path: string) => { posts.push(path); return Promise.resolve(new Response("{}")); });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    localStorage.removeItem(ADVANCED_MODE_KEY);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    dispatch.mockReset();
  });

  it("reports scoped unread counts, keeps the bell global and marks unread entries for screen readers", async () => {
    const ada = { ...entry("a", "ada", "Ada", 1), read: true }, bo = entry("b", "bo", "Bo", 2);
    await render(true, { notifications: [ada, bo] });
    const header = host.querySelector<HTMLElement>("header[data-window-drag]")!;
    expect(header.textContent).toContain("1 unread");
    for (const control of header.querySelectorAll("button")) {
      const props = Object.keys(control).find((key) => key.startsWith("__reactProps$"))!;
      expect(Reflect.get(control, props).style.WebkitAppRegion).toBe("no-drag");
    }
    expect(host.querySelector(".sr-only")?.textContent).toBe("Unread");
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "ada";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(header.textContent).not.toContain("unread");
    expect(host.querySelector("[data-notification-bell]")!.getAttribute("aria-label")).toContain("1 unread");
    expect(host.querySelector(".sr-only")).toBeNull();
    await render(true, { notifications: [{ ...bo, read: true }] });
    expect(button("Mark all read")).toBeUndefined();
    expect(button("Clear all")).toBeTruthy();
  });

  it("reports initial and stale feed errors, offers immediate retry and keeps existing rows", async () => {
    await render(true, { notificationsLoaded: false, notificationsLoadFailed: true, notifications: [] });
    expect(host.textContent).toContain("Can’t get notifications right now");
    expect(host.textContent).not.toContain("Getting notifications…");
    await act(async () => button("Retry now")!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "retryNotifications" });
    await render(true, { notificationsLoadFailed: true });
    expect(host.textContent).toContain("Couldn’t update notifications");
    expect(host.textContent).toContain("Ada finished");
    await render(true);
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("focuses the filter from the shortcut or bell and restores the opening control only on dismissal", async () => {
    function Content() {
      usePanelKeys({ notifications: true, uncover: () => {} });
      return createElement(Fragment, null, createElement("textarea"), createElement(NotificationRail), createElement(NotificationsPanel));
    }
    function Shell() {
      const [state, send] = useReducer(reducer, initialState);
      return createElement(StoreContext.Provider, { value: { state, dispatch: send } as never }, createElement(Content));
    }
    await act(async () => root.render(createElement(Shell)));
    const composer = host.querySelector("textarea")!;
    composer.focus();
    const key = (init: KeyboardEventInit) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
    });
    await key({ key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
    const trigger = host.querySelector<HTMLElement>("[data-select-trigger]")!;
    expect(document.activeElement).toBe(trigger);
    await key({ key: "ArrowDown" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await key({ key: "Escape" });
    expect(trigger.isConnected).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await key({ key: "Escape" });
    expect(document.activeElement).toBe(composer);
    const bell = () => host.querySelector<HTMLButtonElement>("[data-notification-bell]")!;
    await act(async () => { bell().focus(); bell().click(); });
    expect(document.activeElement).toBe(host.querySelector("[data-select-trigger]"));
    await act(async () => button("Close Notifications")!.click());
    expect(document.activeElement).toBe(bell());
  });

  it("floats activity and pinned notifications only while the chat needs the space", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ rows: [] }));
    const state = { ...initialState, notificationsOpen: true, notificationsPinned: true };
    const draw = (overlay: boolean) => act(async () => root.render(createElement(StoreContext.Provider, {
      value: { state, dispatch } as never,
    }, createElement(ActivityPanel, { bot: { id: "ada", threadId: "t", name: "Ada" } as Bot, overlay }), createElement(NotificationsPanel, { overlay }))));
    await draw(true);
    expect(host.querySelectorAll("aside.absolute.inset-y-0.right-0.z-30")).toHaveLength(2);
    await draw(false);
    expect(host.querySelectorAll("aside")).toHaveLength(2);
    expect(host.querySelector("aside.absolute")).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each(["collapse", "resize"])("restores keyboard focus after the thread pane hides on %s", async reason => {
    const pane = document.createElement("aside");
    const start = document.createElement("button");
    pane.append(start);
    const toggle = document.createElement("button");
    toggle.dataset.threadsPaneToggle = "";
    toggle.setAttribute("aria-expanded", "false");
    document.body.append(pane);
    try {
      await render(false);
      start.focus();
      rememberNotificationEntry(start, true);
      await render(true);
      const filter = host.querySelector<HTMLElement>("[data-select-trigger]")!;
      expect(document.activeElement).toBe(filter);
      pane.hidden = true;
      if (reason === "collapse") document.body.append(toggle);
      await act(async () => { filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(dispatch).toHaveBeenCalledWith({ type: "toggleNotifications", open: false });
      await render(false);
      expect(document.activeElement).toBe(reason === "collapse" ? toggle : host.querySelector("[data-notification-bell]"));
    } finally {
      pane.remove();
      toggle.remove();
    }
  });

  it("requests the waiting card on a notification even outside the first loaded page", async () => {
    const notice = { ...entry("a", "ada", "Ada", 1), kind: "question" as const, read: true };
    const bot = { id: "ada", name: "Ada", threadId: "t-ada", messages: [], activity: "waiting-on-you", hasMore: true, color: "green" } as unknown as Bot;
    await render(true, { notifications: [notice], bots: [bot] });
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Ada finished"]')!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", threadId: "t-ada", botId: "ada", focusWait: true });
    expect(dispatch).toHaveBeenCalledWith({ type: "toggleNotifications", open: false });
  });

  it.each(["commit", "undo"])("keeps a second clear isolated from an earlier failed request through %s", async outcome => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const a = entry("a", "ada", "Ada", 1), b = entry("b", "bo", "Bo", 2), c = entry("c", "cy", "Cy", 3);
    const fetch = vi.fn(async (path: string) => {
      if (path.endsWith("clear?before=2")) throw new Error("offline");
      return Response.json(path.endsWith("/notifications") ? { notifications: [b, a] } : {});
    });
    vi.stubGlobal("fetch", fetch);
    let state = { ...initialState, notificationsOpen: true, notifications: [a] } as AppState;
    dispatch.mockImplementation(action => { state = reducer(state, action); });
    await render(true, state);
    await act(async () => button("Clear all")!.click());
    dispatch({ type: "notificationReceived", entry: b });
    await render(true, state);
    await act(async () => button("Clear all")!.click());
    dispatch({ type: "notificationReceived", entry: c });
    dispatch({ type: "notificationsHydrated", notifications: [b, a] });
    expect(state.notificationsClearedBefore).toBe(3);
    expect(state.notifications).toEqual([c]);
    if (outcome === "undo") {
      await act(async () => button("Undo")!.click());
      expect(state.notifications).toEqual([c, b, a]);
    } else {
      await act(async () => { vi.advanceTimersByTime(6_000); });
      expect(fetch).toHaveBeenCalledWith("/api/notifications/clear?before=3", expect.objectContaining({ method: "POST" }));
      expect(state.notifications).toEqual([c]);
    }
    expect(state.notificationsClearedBefore).toBeNull();
  });

  it("restores the in-flight cutoff on Undo and ignores a stale settlement", async () => {
    const request = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", () => request.promise);
    const a = entry("a", "ada", "Ada", 1), b = entry("b", "bo", "Bo", 2);
    let state = { ...initialState, notificationsOpen: true, notifications: [a] } as AppState;
    dispatch.mockImplementation(action => { state = reducer(state, action); });
    await render(true, state);
    await act(async () => button("Clear all")!.click());
    dispatch({ type: "notificationReceived", entry: b });
    await render(true, state);
    await act(async () => button("Clear all")!.click());
    await act(async () => button("Undo")!.click());
    dispatch({ type: "notificationsClearSettled", before: 3 });
    dispatch({ type: "notificationsHydrated", notifications: [a, b] });
    expect(state.notifications).toEqual([b]);
    expect(state.notificationsClearedBefore).toBe(2);
    await act(async () => request.resolve(Response.json({})));
    expect(state.notificationsClearedBefore).toBeNull();
  });

  it("ignores an earlier resync that arrives after a newer clear succeeded", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sync = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(sync.promise).mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const a = entry("a", "ada", "Ada", 1), b = entry("b", "bo", "Bo", 2);
    await render(true, { notifications: [a] });
    await act(async () => button("Clear all")!.click());
    await act(async () => { vi.advanceTimersByTime(6_000); });
    await render(true, { notifications: [b] });
    await act(async () => button("Clear all")!.click());
    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(fetch).toHaveBeenCalledTimes(3);
    await act(async () => sync.resolve(Response.json({ notifications: [a, b] })));
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "notificationsHydrated" }));
  });

  it("offers sync again after an unconfirmed clear and keeps newer live entries when it succeeds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const old = entry("a", "ada", "Ada", 1), fresh = entry("c", "cy", "Cy", 3);
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ notifications: [old] }));
    vi.stubGlobal("fetch", fetch);
    await render(true, { notifications: [old] });
    await act(async () => button("Clear all")!.click());
    await render(false, { notifications: [fresh] });
    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(host.textContent).toContain("Couldn’t confirm whether notifications were cleared");
    await render(true, { notifications: [fresh] });
    expect(host.textContent).toContain("Cy finished");
    await act(async () => button("Sync again")!.click());
    expect(button("Sync again")).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
    const state = dispatch.mock.calls.reduce<AppState>((state, [action]) => reducer(state, action), { ...initialState, notifications: [fresh, old] });
    expect(state.notifications).toEqual([fresh, old]);
  });

  it("offers Mark all read and Clear only while every bot is shown, since they act on every bot", async () => {
    await render(true);
    expect(button("Mark all read")).toBeTruthy();
    expect(button("Clear all")).toBeTruthy();
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "ada";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Mark all read")).toBeUndefined();
    expect(button("Clear all")).toBeUndefined();
  });

  it("shows every bot again after the panel closes, so a filter picked days ago doesn't hide the bulk actions", async () => {
    await render(true);
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "ada";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await render(false);
    await render(true);
    expect(button("Mark all read")).toBeTruthy();
    expect(button("Clear all")).toBeTruthy();
  });

  it("says it is still getting notifications before the first list arrives, and offers no bulk action on nothing", async () => {
    const draw = (loaded: boolean) => act(async () => root.render(createElement(StoreContext.Provider, {
      value: { state: { ...initialState, notificationsOpen: true, notificationsLoaded: loaded, notifications: [] } as AppState, dispatch } as never,
    }, createElement(NotificationsPanel))));
    await draw(false);
    expect(host.textContent).toContain("Getting notifications…");
    expect(host.textContent).not.toContain("Nothing yet.");
    expect(button("Mark all read")).toBeUndefined();
    expect(button("Clear all")).toBeUndefined();
    await draw(true);
    expect(host.textContent).toContain("Nothing yet.");
    expect(button("Mark all read")).toBeUndefined();
  });

  it("keeps Undo for its full time after the panel closes, and clears on the server only then", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render(true);
    await act(async () => button("Clear all")!.click());
    await render(false);
    expect(host.querySelector("aside")).toBeNull();
    expect(document.body.textContent).toContain("Undo");
    expect(posts.filter((path) => path.includes("/clear"))).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(posts.filter((path) => path.includes("/clear"))).toEqual(["/api/notifications/clear?before=3"]);
  });
});
