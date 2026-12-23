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
const { forgetHandledRevealForTests } = await import("./sidebar-folder-reveal");
const { forgetSearchDisclosuresForTests } = await import("@/lib/search-disclosure");
const { BotThreadsPane } = await import("./BotThreadsPane");
const { useAdvancedMode } = await import("@/lib/interface-mode");
const { setShowThreads, useShowThreads } = await import("@/lib/thread-preferences");
const { refreshPlaceMoves, resetPlaceMovesForTest } = await import("@/lib/place-move");
const { setPinnedCircles, setSidebarDensity, setUniversalPins } = await import("@/lib/sidebar-preferences");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setTeamPeople } = await import("@/state/team-people");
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
function Desk({ bot, wide }: { bot: Bot; wide: boolean | "collapsed" }) {
  const advanced = useAdvancedMode(), threads = useShowThreads(), pane = advanced && threads && wide;
  return [createElement(Sidebar, { key: "sidebar", open: true, onClose: () => {}, threadsPane: pane === "collapsed" ? pane : pane ? "open" : "unavailable" }),
    pane && createElement(BotThreadsPane, { key: "pane", bot, hidden: pane === "collapsed" })];
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function draw(bot = atlas, wide: boolean | "collapsed" = true, patch: Partial<AppState> = {}) {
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
// Advanced shows the search only once asked for, from the avatars' magnifier.
const search = (query: string) => {
  if (!searchInput()) {
    flushSync(() => setSidebarDensity("icons"));
    flushSync(() => sidebarRoot().querySelector<HTMLButtonElement>(`button[aria-label="${t("sidebar.searchAria")}"]`)!.click());
  }
  typeInto(searchInput(), query);
};
const botRow = (id = "atlas") => sidebarRoot().querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"]`)!;
const press = (target: Element, key: string) => flushSync(() => {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
});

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
  setSidebarDensity("comfortable");
  forgetHandledRevealForTests();
  forgetSearchDisclosuresForTests();
  closeEdges();
  vi.restoreAllMocks();
});

describe("thread folders after Advanced mode comes back", () => {
  it("keeps the rail compact on manual collapse and reveals only a visible search hit", async () => {
    const bot = { ...atlas, threadId: "filed" };
    await draw(bot, "collapsed");
    expect(expand()).toBeNull();
    expect(botRow().className).toContain("min-h-9");
    search("Filed");
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    const patch = { revealThread: { threadId: "filed", nonce: 71 } };
    await draw(bot, "collapsed", patch);
    expect(scroll.mock.contexts).toEqual([sidebarRoot().querySelector('[data-sidebar-thread-row="filed"]')]);
    search("");
    await draw(bot, true, patch);
    await draw(bot, false, patch);
    expect(expand()).toBeNull();
    expect(sidebarRoot().querySelector("[data-sidebar-thread-row]")).toBeNull();
  });

  it("keeps a search folder edit alive when the pane appears", async () => {
    await draw(atlas, false);
    search("Taxes");
    flushSync(() => sidebarRoot().querySelector<HTMLButtonElement>('[aria-label="Change Taxes folder icon"]')!.click());
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    typeInto(input, "Tax forms");
    await draw();
    expect(document.querySelector('[role="dialog"] input')).toBe(input);
    expect(input.value).toBe("Tax forms");
    press(input, "Escape");
  });

  it.each(["view", "chat"] as const)("limits compact bot commands for a non-admin with %s access", async yourAccess => {
    setTeamPeople({ people: [], me: null, admin: false, needsYou: [] });
    try {
      await draw({ ...atlas, yourAccess }, true, { config: { team: { name: "Team" } } as AppState["config"] });
      const row = botRow();
      expect(row.getAttribute("aria-keyshortcuts") ?? "").not.toContain("F2");
      press(row, "F2");
      const name = [...row.querySelectorAll("span")].find(node => node.textContent === "Atlas" && !node.childElementCount)!;
      expect(name.title).not.toContain(t("rename.doubleClick"));
      flushSync(() => name.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      expect(row.querySelector("input")).toBeNull();
      flushSync(() => sidebarRoot().querySelector<HTMLButtonElement>('[data-bot-actions="atlas"]')!.click());
      const menu = document.querySelector("[data-bot-menu]")!;
      for (const key of ["task.newShort", "folder.new"] as const)
        expect(menu.textContent?.includes(t(key))).toBe(yourAccess === "chat");
    } finally {
      setTeamPeople(null);
    }
  });

  it("renames an unselected bot from its name or F2 without opening it and restores keyboard focus", async () => {
    const beacon = { ...atlas, id: "beacon", name: "Beacon", threadId: "b", tasks: [thread("b", "Other")] };
    const dispatch = await draw(atlas, true, { bots: [atlas, beacon] });
    const row = botRow("beacon");
    for (const key of ["Enter", " ", "F2"]) {
      const name = row.querySelector<HTMLElement>('[title*="Beacon"][tabindex="-1"]')!;
      expect(name.title).toContain(t("rename.doubleClick"));
      press(key === "F2" ? row : name, key);
      await settle();
      const input = row.querySelector("input")!;
      expect(document.activeElement).toBe(input);
      press(input, key === " " ? "Enter" : "Escape");
      await new Promise(requestAnimationFrame);
      expect(document.activeElement).toBe(row);
    }
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "select" }));
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "switchTask" }));
    press(row, "Enter");
    expect(dispatch).toHaveBeenCalledWith({ type: "select", id: "beacon" });
  });

  it("roves across compact rows and scrolls selection changes without stealing focus on updates", async () => {
    const beacon = { ...atlas, id: "beacon", name: "Beacon", threadId: "b", tasks: [thread("b", "Other")] };
    const bots = [atlas, beacon];
    await draw(atlas, true, { bots });
    botRow().focus();
    expect(botRow("beacon").tabIndex).toBe(-1);
    press(botRow(), "ArrowDown");
    expect(document.activeElement).toBe(botRow("beacon"));
    expect(sidebarRoot().querySelector<HTMLButtonElement>('[data-bot-actions="atlas"]')!.tabIndex).toBe(-1);
    press(botRow("beacon"), "Home");
    expect(document.activeElement).toBe(botRow());
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    await draw(beacon, true, { bots, selectedId: beacon.id });
    await draw(beacon, true, { bots: [atlas, { ...beacon, unread: true }], selectedId: beacon.id });
    expect(scroll.mock.contexts.filter(el => sidebarRoot().contains(el as Node))).toEqual([botRow("beacon")]);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(document.activeElement).toBe(botRow());
  });

  it("marks only ordinary head pins and keeps the waiting marker and full name together", async () => {
    const chief = { ...atlas, id: "chief", name: "Chief", chiefOfStaff: true, pinned: true };
    const pinned = { ...atlas, pinned: true, tasks: [{ ...atlas.tasks![0]!, activity: "waiting-on-you" as const }] };
    await draw(pinned, true, { bots: [chief, pinned] });
    expect(botRow("chief").querySelector('[data-testid="chief-crown"]')).not.toBeNull();
    expect(botRow("chief").querySelector(".lucide-pin")).toBeNull();
    expect(botRow().querySelector(".lucide-pin")).not.toBeNull();
    expect(botRow().getAttribute("aria-label")).toContain(t("sidebar.section.pinned"));
    const waiting = botRow().querySelector<HTMLElement>('[data-testid="waiting-dot"]')!;
    expect(waiting.className).toContain("size-3.5");
    expect(waiting.parentElement!.title).toBe(botRow().title);
    expect(botRow().title).toContain(t("sidebar.preview.waiting"));
  });

  it("keeps the last active routine reachable under another bot and its search results", async () => {
    const run = { ...thread("run", "Daily"), routineRunId: "daily", busy: true };
    const other = { ...atlas, id: "other", threadId: "run", tasks: [run, { ...thread("old", "Budget"), unread: true }] };
    const bots = [atlas, other];
    const dispatch = await draw(atlas, true, { bots });
    const routine = () => sidebarRoot().querySelector<HTMLButtonElement>('[data-sidebar-activity-row="run"]');
    expect(routine()).not.toBeNull();
    search("Budget");
    flushSync(() => routine()!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: "other", threadId: "run" });
    await draw(other, true, { bots, selectedId: "other" });
    expect(routine()).toBeNull();
    search("");
    flushSync(() => setPinnedCircles(true));
    try {
      await draw(atlas, true, { bots: [atlas, { ...other, pinned: true }] });
      expect(routine()?.closest("[data-sidebar-head-bots]")).not.toBeNull();
      expect(routine()).not.toBeNull();
    } finally {
      flushSync(() => setPinnedCircles(false));
    }
  });

  it("excludes a main thread from searches for its old folder", async () => {
    await draw({ ...atlas, mainThreadId: "filed" });
    search("Taxes");
    expect(sidebarRoot().querySelector("[data-sidebar-thread-row]")).toBeNull();
    expect(sidebarRoot().querySelector('[data-sidebar-folder-label="taxes"]')?.textContent).toContain("0");
  });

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

  it("keeps compact Advanced rows when the pane does not fit", async () => {
    await draw({ ...atlas, tasks: [...atlas.tasks!, { ...thread("pin", "Pinned chat"), pinned: true }] }, false);
    expect(expand()).toBeNull();
    expect(botRow().className).toContain("min-h-9");
    expect(document.querySelector('[data-sidebar-activity-row="pin"]')).toBeNull();
    expect(document.querySelector("[data-bot-threads-pane]")).toBeNull();
  });

  it("keeps only live routine runs under a compact bot and names work and unread together", async () => {
    const tasks = [...atlas.tasks!, { ...thread("busy", "Research"), busy: true, unread: true },
      { ...thread("run", "Daily"), routineRunId: "daily", busy: true }, { ...thread("ended", "Yesterday"), routineRunId: "ended" }];
    await draw({ ...atlas, tasks });
    const row = document.querySelector('[data-sidebar-bot-row="atlas"]')!;
    expect(row.getAttribute("aria-label")).toBe("Atlas · Working · Unread");
    expect(row.querySelector('[data-testid="working-dot"]')?.getAttribute("title")).toBe("Working");
    const work = row.querySelector('[data-testid="working-dot"]')!;
    const unread = row.querySelector('[data-testid="unread-dot"]')!;
    expect(unread.parentElement).toBe(work.parentElement);
    expect(unread.className).toContain("-top-0.5");
    expect(work.className).toContain("-bottom-0.5");
    expect(work.className).toContain("size-2");
    expect(row.className).toContain("bg-ink/[0.06]");
    expect(row.querySelector(".bg-accent.start-0")).not.toBeNull();
    expect(row.querySelector(".font-semibold")?.textContent).toContain("Atlas");
    expect([...document.querySelectorAll("[data-sidebar-activity-row]")].map((item) => item.getAttribute("data-sidebar-activity-row"))).toEqual(["run"]);
    expect(document.querySelector('[data-sidebar-thread-row="run"]')).toBeNull();
  });

  it("keeps a named pinned row without a thread expander beside the pane", async () => {
    flushSync(() => setPinnedCircles(true));
    try {
      await draw({ ...atlas, pinned: true });
      expect(document.querySelectorAll('[data-sidebar-bot-row="atlas"]')).toHaveLength(1);
      expect(botRow().textContent).toContain("Atlas");
      expect(botRow().hasAttribute("data-sidebar-pinned-circle")).toBe(false);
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
      expect([...toggles].map((button) => button.disabled)).toEqual([true, true]);
      const paneToggle = document.querySelector('[data-bot-threads-pane] [data-sidebar-folder-label="taxes"]')!;
      const previous = paneToggle.getAttribute("aria-expanded");
      for (const toggle of toggles) flushSync(() => toggle.click());
      expect(paneToggle.getAttribute("aria-expanded")).toBe(previous);
      flushSync(() => result.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: "atlas", threadId: "filed" });
      dispatch.mockClear();
    }
    search("");
    const openBot = await draw({ ...atlas, section: "Filed" }, false);
    search("Filed");
    expect(sidebar.querySelectorAll('[data-sidebar-thread-row="filed"]')).toHaveLength(1);
    flushSync(() => sidebar.querySelector<HTMLButtonElement>("button[data-sidebar-result-bot]")!.click());
    expect(openBot).toHaveBeenCalledWith({ type: "select", id: atlas.id });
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
      for (const query of ["主对话", "Main"]) {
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

  it("labels live runs and moves under a head pin and restores circles with threads off", async () => {
    flushSync(() => setPinnedCircles(true));
    const run = { ...thread("run", "Daily"), routineRunId: "daily", busy: true };
    const pinned = { ...atlas, pinned: true, tasks: [atlas.tasks![0]!, { ...thread("pin", "Pinned"), pinned: true }, run] };
    vi.stubGlobal("ogb", { placeMove: { onChanged: () => () => {}, state: async () => ({ on: true, places: [], moves: [
      { bot: atlas, to: { key: "cloud", name: "Cloud" }, state: "moving", step: "copy", cancel: true },
    ] }) } });
    try {
      const dispatch = await draw(pinned, false);
      refreshPlaceMoves();
      await settle();
      const details = sidebarRoot().querySelector("[data-sidebar-head-bots]")!;
      expect(details.querySelector('[data-row-move-note="moving"] [data-row-move-cancel]')).not.toBeNull();
      expect(sidebarRoot().querySelectorAll("[data-sidebar-activity-row]")).toHaveLength(1);
      flushSync(() => details.querySelector<HTMLButtonElement>('[data-sidebar-activity-row="run"]')!.click());
      expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: atlas.id, threadId: "run" });
      await draw({ ...pinned, tasks: pinned.tasks.slice(0, 2) });
      expect(sidebarRoot().querySelector("[data-sidebar-activity-row]")).toBeNull();
      flushSync(() => setShowThreads(false));
      expect(sidebarRoot().querySelector('[data-sidebar-pinned-circles] [data-sidebar-activity-row="pin"]')).not.toBeNull();
      expect(sidebarRoot().querySelectorAll('[data-sidebar-bot-row="atlas"]')).toHaveLength(1);
    } finally {
      flushSync(() => { setShowThreads(true); setPinnedCircles(false); });
      vi.stubGlobal("ogb", undefined);
      resetPlaceMovesForTest();
    }
  });
});

it.each(["comfortable", "icons"] as const)("orders Chief then named pins exactly once in the %s rail", async density => {
  const bots = [
    { ...atlas, id: "ordinary", name: "Ordinary" },
    { ...atlas, pinned: true, tasks: [...atlas.tasks!, { ...thread("work", "Work"), busy: true }, { ...thread("run", "Run"), routineRunId: "r", busy: true }] },
    { ...atlas, id: "chief", name: "Chief", chiefOfStaff: true, pinned: true },
  ];
  setUniversalPins(true);
  setPinnedCircles(true);
  setSidebarDensity(density);
  try {
    const dispatch = await draw(atlas, false, { bots });
    expect(shownBotIds(sidebarRoot())).toEqual(["chief", "atlas", "ordinary"]);
    expect(sidebarRoot().querySelectorAll("[data-sidebar-bot-row]")).toHaveLength(3);
    expect(sidebarRoot().querySelector("[data-sidebar-thread-row], [data-sidebar-pinned-circle]")).toBeNull();
    const row = botRow();
    expect(row.querySelector(".truncate")!.closest(".hidden")).toBeNull();
    expect(row.title).toContain("Atlas");
    expect(row.getAttribute("aria-label")).toContain("Atlas");
    expect(row.querySelector('[data-testid="working-dot"]')).not.toBeNull();
    if (density === "icons") {
      expect(row.classList.contains("flex-col")).toBe(true);
      expect(sidebarRoot().querySelector("[data-sidebar-activity-row]")).toBeNull();
    }
    press(botRow("ordinary"), " ");
    expect(dispatch).toHaveBeenCalledWith({ type: "select", id: "ordinary" });
  } finally {
    flushSync(() => { setPinnedCircles(false); setUniversalPins(false); setSidebarDensity("comfortable"); });
  }
});

it.each(["team", "view"] as const)("keeps %s search results read-only even when the bot last opened a private chat", async access => {
  const { setTeamChats } = await import("@/state/team-chats");
  const { showTeamSide } = await import("@/state/team-side");
  const bot: Bot = { ...atlas, yourAccess: access === "team" ? "chat" : "view", tasks: [
    { ...thread("loose", "Private", "taxes"), private: true },
    { ...thread("filed", "Report", "taxes"), sharedChat: true },
  ] };
  if (access === "team") {
    setTeamChats({ teamId: "team", person: "ada", member: true });
    showTeamSide("team");
  }
  try {
    await draw(bot, false, { selectedId: "another", config: { team: { id: "team", name: "Team" } } as AppState["config"] });
    search("Taxes");
    const group = sidebarRoot().querySelector('[data-sidebar-project="taxes"]')!;
    expect(group.querySelector('[data-sidebar-thread-row="filed"]')).not.toBeNull();
    if (access === "team") expect(group.querySelector('[data-sidebar-thread-row="loose"]')).toBeNull();
    expect(group.querySelector('[draggable="true"], [aria-label="Change Taxes folder icon"], .lucide-plus, [aria-keyshortcuts]')).toBeNull();
  } finally {
    flushSync(() => setTeamChats(null));
  }
});

it("marks routine work on a folded avatar and leaves the named entry to the pane", async () => {
  setSidebarDensity("icons");
  try {
    await draw({ ...atlas, tasks: [...atlas.tasks!, { ...thread("run", "Daily"), routineRunId: "daily", busy: true }] });
    expect(botRow().querySelector('[data-testid="working-dot"]')).not.toBeNull();
    expect(sidebarRoot().querySelector("[data-sidebar-activity-row]")).toBeNull();
    expect(document.querySelector('[data-bot-threads-pane] [data-sidebar-activity-row="run"]')?.textContent).toContain("Daily");
  } finally {
    flushSync(() => setSidebarDensity("comfortable"));
  }
});

it("finds group chats by the displayed main title in Advanced search", async () => {
  setLocale("zh");
  try {
    await draw(atlas, false, { groups: [{
      id: "room", name: "Room", threadId: "room-main", tasks: [{ threadId: "room-main", title: "Main", createdAt: 1 }, { threadId: "r2", title: "Other", createdAt: 2 }],
      memberIds: ["atlas"], defaultResponder: { kind: "mentions" }, messages: [], bulletin: "", createdAt: 1, unread: false,
    }] });
    search("主对话");
    expect(sidebarRoot().querySelector('[data-sidebar-group-row="room"]')).not.toBeNull();
  } finally {
    setLocale("en");
  }
});

it.each([true, false])("keeps thread creation out of the team bot menu even for a private current chat, advanced %s", async advanced => {
  const { setTeamChats } = await import("@/state/team-chats");
  const { showTeamSide } = await import("@/state/team-side");
  const bot: Bot = { ...atlas, yourAccess: "chat", tasks: [
    { ...thread("loose", "Private"), private: true },
    { ...thread("filed", "Team"), sharedChat: true },
  ] };
  setAdvancedMode(advanced);
  setTeamChats({ teamId: "team", person: "ada", member: true });
  showTeamSide("team");
  try {
    await draw(bot, false, { config: { team: { id: "team", name: "Team" } } as AppState["config"] });
    flushSync(() => botRow().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
    const menu = document.querySelector("[data-bot-menu]")!;
    expect(menu).not.toBeNull();
    for (const name of [t("task.newShort"), t("folder.new"), t("task.folder.new"), t("task.deleteAll")]) expect(menu.textContent).not.toContain(name);
    flushSync(() => showTeamSide("me"));
    expect(menu.textContent).toContain(t("task.newShort"));
  } finally {
    flushSync(() => { setTeamChats(null); setAdvancedMode(true); });
  }
});
