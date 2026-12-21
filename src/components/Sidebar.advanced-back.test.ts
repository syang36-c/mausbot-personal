// @vitest-environment happy-dom
// The real mode and thread preferences: a browser put back on Advanced mode at boot sees its thread folders again, in the
// threads pane beside the sidebar as the app draws it; Simple mode keeps one conversation per bot in the sidebar.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeEdges, setEdgePin } from "@/lib/edge-pull";
import { shownBotIds } from "@/lib/sidebar-shortcut-order";
import type { AppState, Bot, InstanceInfo, Task } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/window-pref-changes", () => ({ windowPrefChanged: vi.fn(), onWindowPrefChanged: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));

// What the one-time cleanup left: the record that this browser was on Advanced, no mode key, no threads choice.
const stored = new Map<string, string>([["omb-new-look", "seen"], ["omb-skin", "midnight"]]);
vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, String(value)),
  removeItem: (key: string) => void stored.delete(key) });
const { settleInterfaceMode } = await import("@/lib/new-look");
settleInterfaceMode();
const { readAdvancedMode, setAdvancedMode } = await import("@/lib/interface-mode");
const { Sidebar } = await import("./Sidebar");
const { BotThreadsPane } = await import("./BotThreadsPane");
const { useAdvancedMode } = await import("@/lib/interface-mode");
const { setShowThreads, useShowThreads } = await import("@/lib/thread-preferences");
const { refreshPlaceMoves, resetPlaceMovesForTest } = await import("@/lib/place-move");
const { setPinnedCircles } = await import("@/lib/sidebar-preferences");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale, t } = await import("@/lib/i18n");

const thread = (threadId: string, title: string, projectId?: string): Task =>
  ({ threadId, title, createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask", projectId });
const atlas: Bot = {
  id: "atlas", threadId: "loose", name: "Atlas", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
  projects: [{ id: "taxes", name: "Taxes" }],
  tasks: [thread("loose", "Loose chat"), thread("filed", "Filed chat", "taxes")],
};
const state: AppState = {
  ...initialState, connected: true, selectedId: "atlas", activeView: "chat", bots: [atlas],
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo],
};
let root: Root;
/** The sidebar, and the threads pane App draws beside it in Advanced with threads shown. */
function Desk({ bot, wide }: { bot: Bot; wide: boolean }) {
  const advanced = useAdvancedMode(), threads = useShowThreads(), pane = advanced && threads && wide;
  return [createElement(Sidebar, { key: "sidebar", open: true, onClose: () => {}, threadsPane: pane }), pane && createElement(BotThreadsPane, { key: "pane", bot })];
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function draw(bot = atlas, wide = true, patch: Partial<AppState> = {}) {
  const value = { state: { ...state, bots: [bot], ...patch }, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  flushSync(() => root.render(createElement(BotEditorStore, { value, children: createElement(Desk, { bot, wide }) })));
  await settle();
  return value.dispatch;
}
// Simple mode's hover list carries the same name as the tree's disclosure, so the tree's is the one that is not the list's.
const expand = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${t("task.expandNamed", { name: "Atlas" })}"]:not([data-bot-threads-fold])`);
const peek = () => document.querySelector('[data-bot-threads-fold="atlas"]');
const folder = () => document.querySelector('[data-sidebar-folder-row="taxes"]');
const sidebarRoot = () => document.querySelector<HTMLElement>("[data-sidebar-root]")!;
const searchInput = () => sidebarRoot().querySelector<HTMLInputElement>(`input[aria-label="${t("sidebar.searchAria")}"]`)!;
const typeInto = (input: HTMLInputElement, value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const search = (query: string) => typeInto(searchInput(), query);

beforeAll(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  setLocale("en");
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterAll(() => {
  root.unmount();
  vi.unstubAllGlobals();
});

// Simple on a desktop pulls the sidebar in from the window's edge; these draw it kept open.
beforeEach(() => setEdgePin("left", true));
afterEach(() => {
  flushSync(() => root.render(null));
  closeEdges();
  vi.restoreAllMocks();
});

describe("thread folders after Advanced mode comes back", () => {
  it("shows a browser put back on Advanced its thread folders, threads being on by default", async () => {
    expect(readAdvancedMode()).toBe(true);
    expect(stored.has("omb-show-threads")).toBe(false);
    await draw();
    expect(expand(), "the sidebar row is a face and a name").toBeNull();
    expect(folder()?.textContent).toContain("Taxes");
    expect(document.querySelector('[data-sidebar-thread-row="loose"]')).not.toBeNull();
  });

  it("hides them in Simple mode and shows them again when switched back", async () => {
    flushSync(() => setAdvancedMode(false));
    await draw();
    expect(folder()).toBeNull();
    expect(expand()).toBeNull();
    expect(peek(), "the chevron unfolds the threads under the row instead").not.toBeNull();
    flushSync(() => setAdvancedMode(true));
    await draw();
    expect(peek()).toBeNull();
    expect(folder()?.textContent).toContain("Taxes");
  });

  it("restores expandable Advanced rows and activity when the pane does not fit", async () => {
    await draw({ ...atlas, tasks: [...atlas.tasks!, { ...thread("pin", "Pinned chat"), pinned: true }] }, false);
    expect(expand()).not.toBeNull();
    expect(document.querySelector('[data-sidebar-activity-row="pin"]')).not.toBeNull();
    expect(document.querySelector("[data-bot-threads-pane]")).toBeNull();
  });

  it("keeps only live routine runs under a compact bot and names work and unread together", async () => {
    const tasks = [...atlas.tasks!, { ...thread("busy", "Research"), busy: true, unread: true },
      { ...thread("run", "Daily"), routineRunId: "daily", busy: true }, { ...thread("ended", "Yesterday"), routineRunId: "ended" }];
    await draw({ ...atlas, tasks });
    const row = document.querySelector('[data-sidebar-bot-row="atlas"]')!;
    expect(row.getAttribute("aria-label")).toBe("Atlas · Working · Unread");
    expect(row.querySelector('[data-testid="working-dot"]')?.getAttribute("title")).toBe("Working");
    expect(row.querySelector(".font-semibold")?.textContent).toContain("Atlas");
    expect([...document.querySelectorAll("[data-sidebar-activity-row]")].map((item) => item.getAttribute("data-sidebar-activity-row"))).toEqual(["run"]);
    expect(document.querySelector('[data-sidebar-thread-row="run"]')).toBeNull();
  });

  it("keeps one pinned circle without a thread expander beside the pane", async () => {
    flushSync(() => setPinnedCircles(true));
    try {
      await draw({ ...atlas, pinned: true });
      expect(document.querySelectorAll('[data-sidebar-pinned-circle="atlas"]')).toHaveLength(1);
      expect(document.querySelector("[data-sidebar-pinned-circle-threads]")).toBeNull();
      expect(expand()).toBeNull();
    } finally {
      flushSync(() => setPinnedCircles(false));
    }
  });

  it("opens one keyboard-accessible Advanced search result for a thread title or folder name", async () => {
    const dispatch = await draw();
    const sidebar = sidebarRoot();
    for (const query of ["Filed", "Taxes"]) {
      search(query);
      expect(sidebar.querySelector("[data-sidebar-bot-row]")).toBeNull();
      expect(sidebar.querySelectorAll("[data-sidebar-thread-row]")).toHaveLength(1);
      const result = sidebar.querySelector<HTMLButtonElement>('[data-sidebar-thread-row="filed"]')!;
      expect(result.tabIndex).toBe(0);
      expect(sidebar.textContent).not.toContain("Select threads");
      const toggles = sidebar.querySelectorAll<HTMLButtonElement>('[data-sidebar-folder-row="taxes"] button[aria-expanded=true]');
      expect([...toggles].map((button) => button.disabled)).toEqual([false, false]);
      flushSync(() => result.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: "atlas", threadId: "filed" });
      dispatch.mockClear();
    }
    search("");
    await draw({ ...atlas, section: "Filed" }, false);
    search("Filed");
    expect(sidebar.querySelectorAll('[data-sidebar-thread-row="filed"]')).toHaveLength(1);
    search("");
  });

  it("orders shortcut targets by title results and regular bot rows together", async () => {
    const beacon = { ...atlas, id: "beacon", name: "Beacon", threadId: "b", tasks: [thread("b", "Planet notes")] };
    const comet = { ...atlas, id: "comet", name: "Planet", threadId: "c", tasks: [thread("c", "Travel")] };
    await draw(atlas, true, { bots: [atlas, comet, beacon] });
    search("Planet notes");
    expect(shownBotIds(sidebarRoot())).toEqual(["beacon"]);
    search("Planet");
    expect(shownBotIds(sidebarRoot())).toEqual(["beacon", "comet"]);
    expect(sidebarRoot().querySelector('[data-sidebar-bot-row="beacon"]')).toBeNull();
  });

  it("opens a matching bot by name even when an empty folder or an old thread also matches", async () => {
    for (const bot of [{ ...atlas, projects: [{ id: "empty", name: "Atlas" }] }, { ...atlas, tasks: [...atlas.tasks!, thread("old", "Atlas")] }]) {
      const dispatch = await draw(bot);
      search("Atlas");
      const sidebar = sidebarRoot();
      expect(sidebar.querySelectorAll('[data-sidebar-result-bot="atlas"]')).toHaveLength(1);
      expect(sidebar.querySelectorAll("[data-sidebar-thread-row]")).toHaveLength(bot.projects === atlas.projects ? 1 : 0);
      expect(sidebar.querySelector("[data-sidebar-bot-row]")).toBeNull();
      flushSync(() => sidebar.querySelector<HTMLButtonElement>("button[data-sidebar-result-bot]")!.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "select", id: atlas.id });
      search("");
    }
  });

  it("finds the displayed and stored main thread titles and keeps only live routines alongside results", async () => {
    setLocale("zh");
    try {
      const run = { ...thread("run", "Daily"), routineRunId: "daily", busy: true };
      const main = thread("loose", "Main");
      const dispatch = await draw({ ...atlas, mainThreadId: "loose", tasks: [main, run] });
      for (const query of ["主线程", "Main"]) {
        search(query);
        expect(sidebarRoot().querySelectorAll('[data-sidebar-thread-row="loose"]')).toHaveLength(1);
        expect(sidebarRoot().querySelectorAll("[data-sidebar-activity-row]")).toHaveLength(1);
      }
      flushSync(() => sidebarRoot().querySelector<HTMLButtonElement>('[data-sidebar-activity-row="run"]')!.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: atlas.id, threadId: "run" });
      await draw({ ...atlas, mainThreadId: "loose", tasks: [main, { ...run, busy: false }] });
      expect(sidebarRoot().querySelector("[data-sidebar-activity-row]")).toBeNull();
      search("Daily");
      expect(sidebarRoot().querySelector("[data-sidebar-result-bot]")).toBeNull();
    } finally {
      setLocale("en");
    }
  });

  it("scrolls only the pane for a search switch and another click on the loaded current thread", async () => {
    let dispatch = await draw();
    const toggle = () => document.querySelector<HTMLButtonElement>('[data-bot-threads-pane] [data-sidebar-folder-label="taxes"]')!;
    const result = () => sidebarRoot().querySelector<HTMLButtonElement>('[data-sidebar-thread-row="filed"]')!;
    const paneRow = () => document.querySelector('[data-bot-threads-pane] [data-sidebar-thread-row="filed"]');
    search("Filed");
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    for (const nonce of [1, 2]) {
      flushSync(() => toggle().click());
      expect(paneRow()).toBeNull();
      flushSync(() => result().click());
      expect(dispatch).toHaveBeenCalledWith(nonce === 1 ? { type: "switchTask", botId: atlas.id, threadId: "filed" } : { type: "revealThread", threadId: "filed" });
      dispatch = await draw({ ...atlas, threadId: "filed" }, true, { revealThread: { threadId: "filed", nonce } });
      expect(result()).not.toBeNull();
      expect(paneRow()).not.toBeNull();
      expect(scroll.mock.contexts).toEqual([paneRow()]);
      scroll.mockClear();
    }
  });

  it("focuses the surviving search row or the search field after Enter saves a rename", async () => {
    let dispatch = await draw();
    search("Filed");
    const row = () => sidebarRoot().querySelector<HTMLButtonElement>('[data-sidebar-thread-row="filed"]');
    for (const title of ["Filed notes", "Other"]) {
      flushSync(() => row()!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      const input = sidebarRoot().querySelector<HTMLInputElement>('input[aria-label="Rename thread"]')!;
      typeInto(input, title);
      flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      expect(dispatch).toHaveBeenCalledWith({ type: "renameTask", botId: atlas.id, threadId: "filed", title });
      dispatch = await draw({ ...atlas, tasks: [atlas.tasks![0]!, thread("filed", title, "taxes")] });
      await new Promise(requestAnimationFrame);
      expect(document.activeElement).toBe(title === "Other" ? searchInput() : row());
    }
  });

  it("labels live runs and moves under a single pinned circle and shows other activity with threads off", async () => {
    flushSync(() => setPinnedCircles(true));
    const run = { ...thread("run", "Daily"), routineRunId: "daily", busy: true };
    const pinned = { ...atlas, pinned: true, tasks: [atlas.tasks![0]!, { ...thread("pin", "Pinned"), pinned: true }, run] };
    vi.stubGlobal("ogb", { placeMove: { onChanged: () => () => {}, state: async () => ({ on: true, places: [], moves: [
      { bot: atlas, to: { key: "cloud", name: "Cloud" }, state: "moving", step: "copy", cancel: true },
    ] }) } });
    try {
      const dispatch = await draw(pinned);
      refreshPlaceMoves();
      await settle();
      const grid = sidebarRoot().querySelector("[data-sidebar-pinned-circles]")!;
      const details = grid.querySelector('[role="group"][aria-label="Atlas"]')!;
      expect(details.querySelector('[data-row-move-note="moving"] [data-row-move-cancel]')).not.toBeNull();
      expect(sidebarRoot().querySelectorAll("[data-sidebar-activity-row]")).toHaveLength(1);
      flushSync(() => details.querySelector<HTMLButtonElement>('[data-sidebar-activity-row="run"]')!.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: atlas.id, threadId: "run" });
      await draw({ ...pinned, tasks: pinned.tasks.slice(0, 2) });
      expect(sidebarRoot().querySelector("[data-sidebar-activity-row]")).toBeNull();
      flushSync(() => setShowThreads(false));
      expect(details.querySelector('[data-sidebar-activity-row="pin"]')).not.toBeNull();
      expect(sidebarRoot().querySelectorAll('[data-sidebar-bot-row="atlas"]')).toHaveLength(1);
    } finally {
      flushSync(() => { setShowThreads(true); setPinnedCircles(false); });
      vi.stubGlobal("ogb", undefined);
      resetPlaceMovesForTest();
    }
  });
});
