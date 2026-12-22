// @vitest-environment happy-dom
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";
import { saveSidebarDensity } from "@/lib/sidebar-preferences";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type AppState, type Bot, type Group } from "@/state/store"; import type { Action } from "@/state/actions";
import { Sidebar } from "./Sidebar";

const fixture = vi.hoisted(() => ({ land: vi.fn(), api: vi.fn(), advanced: false }));
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), api: fixture.api }));
vi.mock("./lazy-views", async () => import("./SearchResults"));
vi.mock("@/lib/focus-message", async (original) => ({ ...await original<typeof import("@/lib/focus-message")>(), landOnSearchHit: fixture.land }));
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => fixture.advanced }));
vi.mock("@/lib/thread-preferences", async (original) => ({ ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => false }));
vi.mock("@/lib/use-media-query", async (original) => {
  const actual = await original<typeof import("@/lib/use-media-query")>();
  return { ...actual, useMediaQuery: (query: string) => query === actual.PHONE_LAYOUT };
});
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: false, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, name: id, threadId: id, mainThreadId: id, title: "", description: "", color: "green", unread: false,
  notifications: true, messages: [], modelSelection: { instanceId: "test", model: "test" }, ...extra,
});
const bots = [bot("chief", { chiefOfStaff: true }), bot("Ada", { tasks: [
  { threadId: "Ada", title: "Main", createdAt: 2 }, { threadId: "older", title: "Conference budget", createdAt: 1 },
] }), bot("Ben", { section: "Purchasing" }), bot("Hidden", { section: "Purchasing", hidden: true })];
const room: Group = { id: "room", name: "Launch", section: "Purchasing", threadId: "room-thread", memberIds: ["Ben"], messages: [],
  defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 1 };
const sent = vi.fn();

function Phone({ start }: { start: string }) {
  const [selectedId, select] = useState(start);
  const state: AppState = { ...initialState, connected: true, hydrated: true, bots, groups: [room], sections: ["Purchasing"], selectedId };
  const dispatch = (action: Action) => {
    sent(action);
    if (action.type === "select") select(action.id);
  };
  const drawer = useBotListDrawer({ selectedId, botThread: bots.find(b => b.id === selectedId)?.threadId,
    groupThread: selectedId === room.id ? room.threadId : undefined, view: "chat", pluginsOpen: false, settingsOpen: false });
  const props = { open: drawer.open, onClose: drawer.hide, onOpened: drawer.leave };
  return h("div", { onClickCapture: drawer.open ? drawer.noteAction : undefined },
    h("button", { id: "list", onClick: drawer.show, "aria-expanded": drawer.open }),
    h("button", { id: "back", onClick: drawer.back, disabled: !drawer.backSteps }),
    h(BotEditorStore, { value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
      children: h(Sidebar, props) }));
}

let root: Root, host: HTMLElement;
const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
const open = async (start = "Ada") => {
  await act(async () => root.render(h(Phone, { start })));
  await click("#list");
};
const listOpen = () => host.querySelector("#list")!.getAttribute("aria-expanded") === "true";
const search = async (value: string) => {
  const input = host.querySelector<HTMLInputElement>("[data-sidebar-phone-bar] input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  localStorage.clear();
  setLocale("en");
  fixture.land.mockReset();
  fixture.api.mockReset().mockResolvedValue({ hits: [] });
  fixture.advanced = false;
  sent.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("returns to the phone list on Back after picking a different bot", async () => {
  await open();
  await click('[data-sidebar-bot-row="Ben"]');
  expect(sent).toHaveBeenCalledWith({ type: "select", id: "Ben" });
  expect(listOpen()).toBe(false);
  await click("#back");
  expect(listOpen()).toBe(true);
});

it("dismisses the phone list when reopening the current group", async () => {
  await open("room");
  await click('[data-sidebar-group-row="room"]');
  expect(listOpen()).toBe(false);
});

it("dismisses the phone list only after landing on a message in the current chat", async () => {
  vi.useFakeTimers();
  try {
    fixture.api.mockResolvedValue({ hits: [{ botId: "Ada", threadId: "Ada", messageId: "1", at: 5,
      snippet: "invoice", matchStart: 0, matchLength: 7, onActivePath: true }] });
    await open();
    const input = await search("invoice");
    expect(host.textContent).toContain("Messages");
    await act(async () => { await vi.advanceTimersByTimeAsync(251); });
    expect(fixture.api).toHaveBeenCalledWith("/api/search?q=invoice&limit=40&activity=0");
    expect(host.querySelector("mark")?.textContent).toBe("invoice");
    fixture.land.mockRejectedValueOnce(new Error("offline"));
    await click("mark");
    expect(listOpen()).toBe(true);
    expect(input.value).toBe("invoice");
    await click("mark");
    expect(input.value).toBe("");
    expect(listOpen()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("leaves profile editing but no inline rename on the phone hero", async () => {
  await open();
  expect(host.querySelector('[data-sidebar-hero="chief"]')).not.toBeNull();
  await click('[data-bot-actions="chief"]');
  const labels = () => [...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent);
  expect(labels()).not.toContain("Rename");
  await click("[data-bot-menu-more]");
  expect(labels()).toContain("Edit profile");
});

it("finds the main thread by its Chinese display title and raw name without message hits", async () => {
  setLocale("zh");
  await open();
  for (const query of ["主对话", "MAIN"]) {
    await search(query);
    expect(host.querySelector('[data-sidebar-thread-row="Ada"]')?.textContent).toContain("主对话");
    expect(host.querySelector('[data-sidebar-thread-row="older"]')).toBeNull();
  }
});

it("opens a folded matching title without a misleading bot destination", async () => {
  await open();
  await search("budget");
  expect(host.querySelector('[data-sidebar-thread-row="older"]')).not.toBeNull();
  expect(host.querySelector("[data-sidebar-bot-row]")).toBeNull();
  expect(host.querySelector('[data-sidebar-thread-row="Ada"]')).toBeNull();
  await click('[data-sidebar-thread-row="older"]');
  expect(sent).toHaveBeenCalledWith({ type: "switchTask", botId: "Ada", threadId: "older" });
});

it("lists visible members and rooms for a department name", async () => {
  await open();
  await search("purchasing");
  expect(host.querySelector('[data-sidebar-bot-row="Ben"]')).not.toBeNull();
  expect(host.querySelector('[data-sidebar-group-row="room"]')).not.toBeNull();
  expect(host.querySelector('[data-sidebar-bot-row="Hidden"]')).toBeNull();
  expect(host.querySelector('[data-sidebar-bot-row="Ada"]')).toBeNull();
});

it("searches messages for a single Han character after the debounce", async () => {
  vi.useFakeTimers();
  try {
    await open();
    await search("税");
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(fixture.api).toHaveBeenCalledWith("/api/search?q=%E7%A8%8E&limit=40&activity=0");
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])("opens the archive from phone tools only, advanced %s", async advanced => {
  fixture.advanced = advanced;
  await open();
  await click('button[aria-label="New or share"]');
  expect(document.querySelector('[role="menu"]')!.textContent).not.toContain("Archived bots");
  await click('button[aria-label="New or share"]');
  await click('[data-sidebar-phone-bar] button[aria-label="Tools"]');
  expect(document.querySelector('[data-menu-key="archived"]')?.textContent).toContain("Archived bots");
  await click('[data-menu-key="archived"]');
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Hidden");
  expect(dialog?.textContent).toContain("Restore");
});

it("keeps the phone archive reachable after collapsing the desktop sidebar", async () => {
  saveSidebarDensity("icons");
  await open();
  const tools = host.querySelector<HTMLButtonElement>('[data-sidebar-phone-bar] button[aria-label="Tools"]');
  expect(tools).not.toBeNull();
  await act(async () => tools!.click());
  expect(document.querySelector('[data-menu-key="archived"]')).not.toBeNull();
});

it("keeps phone tools together and out of the profile menu", async () => {
  await open();
  await click('[data-sidebar-top-row] button[aria-haspopup="menu"]');
  expect(document.querySelector('[data-menu-key="settings"]')).not.toBeNull();
  expect(document.querySelector('[data-menu-key="team-map"]')).toBeNull();
  await click('[data-sidebar-top-row] button[aria-haspopup="menu"]');
  await click('[data-sidebar-phone-bar] button[aria-label="Tools"]');
  for (const key of ["automations", "agent-atelier", "team-map", "published-apps", "apps"]) {
    expect(document.querySelectorAll(`[data-menu-key="${key}"]`), key).toHaveLength(1);
  }
});
