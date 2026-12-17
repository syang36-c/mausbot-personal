// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type AppState } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { NotificationsPanel } from "./NotificationsPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (id: string, botId: string, botName: string, at: number) =>
  ({ id, at, read: false, kind: "done" as const, botId, botName, threadId: `t-${botId}`, title: `${botName} finished`, body: "" });

describe("the notifications panel's bulk actions", () => {
  let root: Root, host: HTMLElement, posts: string[];
  const dispatch = vi.fn();
  const render = (open: boolean) => act(async () => root.render(createElement(StoreContext.Provider, {
    value: { state: { ...initialState, notificationsOpen: open, notificationsLoaded: true, notifications: [entry("a", "ada", "Ada", 1), entry("b", "bo", "Bo", 2)] } as AppState, dispatch } as never,
  }, createElement(NotificationsPanel))));
  const button = (label: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent === label);

  beforeEach(() => {
    setLocale("en");
    posts = [];
    vi.stubGlobal("fetch", (path: string) => { posts.push(path); return Promise.resolve(new Response("{}")); });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    dispatch.mockReset();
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
