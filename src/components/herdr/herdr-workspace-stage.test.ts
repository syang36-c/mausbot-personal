import { describe, expect, it, beforeEach } from "vitest";
import { findSpawnTargetSpace } from "./SpawnExternalAgentDialog";
import {
  agentRevealed,
  aggregateAgentsStatus,
  clearExternalAgentTombstonesForTests,
  clearWorkspaceSelection,
  filterWorkspaceSidebarAgents,
  isInWorkspaceSpace,
  closeAgentAtelier,
  getAgentAtelierOpen,
  getBotsSubFilter,
  openAgentAtelier,
  toggleAgentAtelier,
  getExternalDockOpen,
  getExternalDockOverlayOpen,
  getExternalDockTab,
  openExternalDock,
  resetExternalDockForTests,
  selectExternalAgent,
  setExternalDockOpen,
  setExternalDockTab,
  toggleExternalDock,
  getSelectedExternalAgentId,
  getAgentToReveal,
  getSelectedWorkspaceSpaceId,
  getSidebarWorkspaceMode,
  hasWorkspaceSelection,
  isExternalAgentTombstoned,
  openNewProjectSessionDialog,
  closeNewProjectSessionDialog,
  removeExternalAgentOptimistically,
  visibleSpaceSessions,
  removeWorkspaceSpace,
  resolveSpaceForAgent,
  revealWorkspaceAgent,
  selectWorkspaceSpace,
  setBotsSubFilter,
  setSidebarWorkspaceMode,
  upsertExternalAgentSnapshot,
  upsertWorkspaceSpace,
} from "@/lib/external-agents-store";
import {
  isLiveExternalAgent,
  type ExternalAgentRecord,
} from "../../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  findHerdrPane,
  herdrAgentsOutsideTabs,
  pickHerdrSpaceColor,
  removeHerdrPane,
  resolveHerdrSpaceHexColor,
  restoreHerdrAgentPane,
  splitHerdrPane,
  updateHerdrSplitRatio,
  type HerdrLeafPane,
  type HerdrSpace,
  type HerdrTab,
} from "../../../shared/herdr-workspace-types";

function makeAgent(overrides: Partial<ExternalAgentRecord> & Pick<ExternalAgentRecord, "id" | "source">): ExternalAgentRecord {
  return {
    machine: "wsl",
    program: "claude",
    title: overrides.id,
    attention: "idle",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    updatedAt: "2026-11-28T04:00:00.000Z",
    ...overrides,
  };
}

describe("F-Pattern workspace mode, Bots sub-filter, and project dialog store", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    clearExternalAgentTombstonesForTests();
    setSidebarWorkspaceMode("bots");
    setBotsSubFilter("bots");
    closeNewProjectSessionDialog();
  });

  it("switches cleanly between bots, agy, and cli sub-filters and workspace mode", () => {
    expect(getSidebarWorkspaceMode()).toBe("bots");
    expect(getBotsSubFilter()).toBe("bots");
    setBotsSubFilter("agy");
    expect(getBotsSubFilter()).toBe("agy");
    setBotsSubFilter("cli");
    expect(getBotsSubFilter()).toBe("cli");

    selectWorkspaceSpace("wsl:OpenMontage", "herdr:wsl/t3f");
    expect(getSidebarWorkspaceMode()).toBe("workspace");
    expect(getSelectedWorkspaceSpaceId()).toBe("wsl:OpenMontage");
    expect(getSelectedExternalAgentId()).toBe("herdr:wsl/t3f");
    expect(hasWorkspaceSelection()).toBe(true);

    clearWorkspaceSelection();
    expect(hasWorkspaceSelection()).toBe(false);
  });

  it("opens and closes project session dialog state", () => {
    openNewProjectSessionDialog({ kind: "bot", cwd: "/home/yangshuo/project/StoraGent", machine: "wsl" });
    closeNewProjectSessionDialog();
    expect(resolveHerdrSpaceHexColor(pickHerdrSpaceColor("StoraGent"))).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("15s closed-ID tombstones and 4-pass Space resolution", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    clearExternalAgentTombstonesForTests();
  });

  const storagentSubSpace: HerdrSpace = {
    id: "wsl/sp210ac114",
    machine: "wsl",
    name: "storagent 子代理",
    cwd: "/home/yangshuo/project/StoraGent",
    color: "ansi2",
    detached: true,
    tabs: [
      {
        id: "tab-sub",
        title: "storagent 子代理",
        root: { kind: "leaf", id: "p-t2t", terminalId: "wsl/t2t", agentId: "herdr:wsl:t2t" },
      },
    ],
  };

  const mainStoraGentSpace: HerdrSpace = {
    id: "wsl/sp62a26465",
    machine: "wsl",
    name: "StoraGent",
    cwd: "/home/yangshuo/project/StoraGent",
    color: "ansi1",
    detached: true,
    tabs: [
      {
        id: "tab-main",
        title: "Conformer-search",
        root: {
          kind: "split",
          id: "s-main",
          direction: "row",
          ratio: 0.5,
          first: { kind: "leaf", id: "p-t36", terminalId: "wsl/t36", agentId: "herdr:wsl:t36" },
          second: { kind: "leaf", id: "p-t3f", terminalId: "wsl/t3f", agentId: "herdr:wsl:t3f" },
        },
      },
    ],
  };

  const spaces = [storagentSubSpace, mainStoraGentSpace];

  it("never resurfaces tombstoned closed terminals or finished sessions", () => {
    const t2tIdle = makeAgent({
      id: "herdr:wsl:t2t",
      source: "herdr",
      terminalId: "wsl/t2t",
      space: "wsl/sp210ac114",
      attention: "idle",
    });
    const t36Working = makeAgent({
      id: "herdr:wsl:t36",
      source: "herdr",
      terminalId: "wsl/t36",
      space: "wsl/sp62a26465",
      attention: "working",
    });
    const finishedTerm = makeAgent({
      id: "herdr:wsl:t3f",
      source: "herdr",
      terminalId: "wsl/t3f",
      attention: "finished",
    });
    const runningCodex = makeAgent({
      id: "codex-standalone:live",
      source: "codex-standalone",
      attention: "working",
    });

    const filteredBeforeClose = filterWorkspaceSidebarAgents(
      [t2tIdle, t36Working, finishedTerm, runningCodex],
      spaces,
    );
    expect(filteredBeforeClose.map((a) => a.id)).toEqual([
      "herdr:wsl:t2t",
      "herdr:wsl:t36",
    ]);

    // Close t2tIdle -> tombstone blocks race poll resurrection
    removeExternalAgentOptimistically("herdr:wsl:t2t");
    expect(isExternalAgentTombstoned("herdr:wsl:t2t")).toBe(true);
    const afterClose = filterWorkspaceSidebarAgents([t2tIdle, t36Working, runningCodex], spaces);
    expect(afterClose.map((a) => a.id)).toEqual(["herdr:wsl:t36"]);

    expect(resolveSpaceForAgent(t36Working, spaces)?.id).toBe("wsl/sp62a26465");
    expect(aggregateAgentsStatus([t36Working]).hasActiveRing).toBe(true);
    expect(isLiveExternalAgent(runningCodex)).toBe(true);

    upsertWorkspaceSpace(mainStoraGentSpace);
    removeWorkspaceSpace(mainStoraGentSpace.id);
  });
});

describe("visibleSpaceSessions", () => {
  const row = (id: string, attention: ExternalAgentRecord["attention"], unreadDone = false) => ({ id, attention, unreadDone });

  it("shows every session that needs a look, then fills up to the limit with quiet ones in order", () => {
    const sessions = [row("w1", "working"), row("w2", "working"), row("b", "blocked"), ...Array.from({ length: 9 }, (_, i) => row(`i${i}`, "idle"))];
    expect(visibleSpaceSessions(sessions, null, 5).map((a) => a.id)).toEqual(["w1", "w2", "b", "i0", "i1"]);
  });

  it("keeps all pinned sessions past the limit and hides only quiet ones", () => {
    const sessions = [...Array.from({ length: 6 }, (_, i) => row(`w${i}`, "working")), row("i0", "idle"), row("i1", "idle")];
    expect(visibleSpaceSessions(sessions, null, 5).map((a) => a.id)).toEqual(["w0", "w1", "w2", "w3", "w4", "w5"]);
  });

  it("pins the selected session, an error and an unread finish even when they sort among quiet ones", () => {
    const sessions = [row("e", "error"), ...Array.from({ length: 6 }, (_, i) => row(`i${i}`, "idle")), row("u", "idle", true), row("sel", "idle")];
    expect(visibleSpaceSessions(sessions, "sel", 5).map((a) => a.id)).toEqual(["e", "i0", "i1", "u", "sel"]);
  });

  it("returns a short list whole", () => {
    expect(visibleSpaceSessions([row("i0", "idle"), row("i1", "idle")], null, 5).map((a) => a.id)).toEqual(["i0", "i1"]);
  });
});

describe("revealWorkspaceAgent", () => {
  it("selects the agent and leaves one request for the stage to bring it into view", () => {
    revealWorkspaceAgent("wsl/sp1", "herdr:wsl:t1");
    expect(getSelectedWorkspaceSpaceId()).toBe("wsl/sp1");
    expect(getSelectedExternalAgentId()).toBe("herdr:wsl:t1");
    expect(getAgentToReveal()).toBe("herdr:wsl:t1");
    agentRevealed();
    expect(getAgentToReveal()).toBeNull();
    expect(getSelectedExternalAgentId()).toBe("herdr:wsl:t1");
    clearWorkspaceSelection();
  });
});

describe("findSpawnTargetSpace", () => {
  const space = (id: string, name: string, cwd: string, machine = "wsl"): HerdrSpace => ({ id, machine, name, cwd, color: "ansi4", tabs: [] });
  const spaces = [space("a", "api", "/a/api"), space("b", "api", "/b/api/"), space("h", "~", "~"), space("w", "api", "C:\\api", "win32")];

  it("joins the space with both the name and the folder when two spaces on a machine share a name", () => {
    expect(findSpawnTargetSpace(spaces, "wsl", "api", "/b/api")?.id).toBe("b");
  });

  it("falls back to the id or name alone, then to the folder alone, then to home, all on the chosen machine", () => {
    expect(findSpawnTargetSpace(spaces, "wsl", "api", "/c/api")?.id).toBe("a");
    expect(findSpawnTargetSpace(spaces, "wsl", "b", "")?.id).toBe("b");
    expect(findSpawnTargetSpace(spaces, "wsl", "", "/b/api")?.id).toBe("b");
    expect(findSpawnTargetSpace(spaces, "wsl", "", "")?.id).toBe("h");
    expect(findSpawnTargetSpace(spaces, "win32", "api", "/b/api")?.id).toBe("w");
    expect(findSpawnTargetSpace(spaces, "wsl", "missing", "")).toBeUndefined();
  });
});

describe("Herdr binary split pane tree operations", () => {
  it("splits right and down, adjusts ratios, resolves zoomed panes, and collapses splits on close", () => {
    const leaf1: HerdrLeafPane = { kind: "leaf", id: "p1", terminalId: "wsl/t1", viewMode: "terminal" };
    const leaf2: HerdrLeafPane = { kind: "leaf", id: "p2", terminalId: "wsl/t2", viewMode: "terminal" };
    const leaf3: HerdrLeafPane = { kind: "leaf", id: "p3", terminalId: "wsl/t3", viewMode: "chat" };

    const afterRight = splitHerdrPane(leaf1, "p1", "row", leaf2, "s1");
    const afterDown = splitHerdrPane(afterRight, "p2", "col", leaf3, "s2");
    const resized = updateHerdrSplitRatio(afterDown, "s1", 0.65);
    expect(resized.kind === "split" ? resized.ratio : 0).toBeCloseTo(0.65, 3);
    expect(findHerdrPane(resized, "p3")).toEqual(leaf3);
    expect(collectHerdrLeafPanes(resized).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);

    const afterRemoveP2 = removeHerdrPane(resized, "p2");
    expect(collectHerdrLeafPanes(afterRemoveP2!).map((p) => p.id)).toEqual(["p1", "p3"]);
  });
});

describe("minimized panes dock", () => {
  const p1: HerdrLeafPane = { kind: "leaf", id: "p1", terminalId: "wsl/t1", agentId: "herdr:wsl:t1", viewMode: "terminal" };
  const p2: HerdrLeafPane = { kind: "leaf", id: "p2", terminalId: "wsl/t2", viewMode: "terminal" };
  const back: HerdrLeafPane = { kind: "leaf", id: "p9", terminalId: "wsl/t9", agentId: "herdr:wsl:t9", viewMode: "terminal" };
  const tabs: HerdrTab[] = [
    { id: "tab-a", title: "a", root: p1 },
    { id: "tab-b", title: "b", root: { kind: "split", id: "s1", direction: "row", ratio: 0.5, first: p1, second: p2 } },
  ];

  it("lists the agents no tab holds, matched by agent id or by terminal", () => {
    const agents = [
      makeAgent({ id: "herdr:wsl:t1", source: "herdr", terminalId: "wsl/t1" }),
      makeAgent({ id: "herdr:wsl:t2", source: "herdr", terminalId: "wsl/t2" }),
      makeAgent({ id: "herdr:wsl:t9", source: "herdr", terminalId: "wsl/t9" }),
    ];
    expect(herdrAgentsOutsideTabs(tabs, agents).map((a) => a.id)).toEqual(["herdr:wsl:t9"]);
    expect(herdrAgentsOutsideTabs([], agents).map((a) => a.id)).toEqual(["herdr:wsl:t1", "herdr:wsl:t2", "herdr:wsl:t9"]);
  });

  it("puts a minimized agent back to the right of the pane named in the space's active tab", () => {
    const next = restoreHerdrAgentPane(tabs, "tab-b", "p2", back, { splitId: "s9", tabId: "tab-new" });
    expect(next.activeTabId).toBe("tab-b");
    expect(next.tabs[0]).toBe(tabs[0]);
    expect(next.tabs[1]!.root).toEqual({ kind: "split", id: "s1", direction: "row", ratio: 0.5, first: p1, second: { kind: "split", id: "s9", direction: "row", ratio: 0.5, first: p2, second: back } });
  });

  it("puts it beside the tab's last pane when the named pane is elsewhere, and in a tab of its own when the space has none", () => {
    const beside = restoreHerdrAgentPane(tabs, "tab-b", "elsewhere", back, { splitId: "s9", tabId: "tab-new" });
    expect(collectHerdrLeafPanes(beside.tabs[1]!.root).map((p) => p.id)).toEqual(["p1", "p2", "p9"]);
    const firstTab = restoreHerdrAgentPane(tabs, "gone", null, back, { splitId: "s9", tabId: "tab-new" });
    expect(firstTab.activeTabId).toBe("tab-a");
    expect(firstTab.tabs[0]!.root).toEqual({ kind: "split", id: "s9", direction: "row", ratio: 0.5, first: p1, second: back });
    expect(restoreHerdrAgentPane([], undefined, null, back, { splitId: "s9", tabId: "tab-new" })).toEqual({
      tabs: [{ id: "tab-new", title: "", root: back }], activeTabId: "tab-new",
    });
  });
});

describe("Wave 4 ExternalSessionsSideDock store, 48rem column alignment, and non-Herdr selection", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
    resetExternalDockForTests();
  });

  it("defaults ExternalDockOpen to true, persists to localStorage, and opens requested tab cleanly", () => {
    const storage = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
      },
    });
    try {
      resetExternalDockForTests();
      expect(getExternalDockOpen()).toBe(true);
      expect(getExternalDockOverlayOpen()).toBe(false);
      expect(getExternalDockTab()).toBe("agy");

      toggleExternalDock();
      expect(getExternalDockOpen()).toBe(false);
      expect(storage.get("omb.externalDock.open")).toBe("false");

      openExternalDock("running");
      expect(getExternalDockOpen()).toBe(true);
      expect(getExternalDockOverlayOpen()).toBe(true);
      expect(getExternalDockTab()).toBe("running");
      expect(getSidebarWorkspaceMode()).toBe("sessions");
      expect(storage.get("omb.externalDock.open")).toBe("true");
      expect(storage.get("omb.sidebar.workspaceMode")).toBe("sessions");

      setExternalDockTab("cli");
      expect(getExternalDockTab()).toBe("cli");

      setExternalDockOpen(false);
      resetExternalDockForTests();
      expect(getExternalDockOpen()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevStorage });
    }
  });

  it("keeps [机器人] mode active when selecting AGY/CLI sessions while clearing any stale Space stage", () => {
    selectWorkspaceSpace("wsl/sp62a26465", "herdr:wsl:t36");
    expect(getSidebarWorkspaceMode()).toBe("workspace");

    setSidebarWorkspaceMode("bots");
    selectExternalAgent("agy-desktop:win32:conv-1");
    expect(getSelectedWorkspaceSpaceId()).toBeNull();
    expect(getSelectedExternalAgentId()).toBe("agy-desktop:win32:conv-1");
    expect(getSidebarWorkspaceMode()).toBe("bots");

    // A terminal in no space is a project's: clicking into it leaves the sidebar where it is.
    upsertExternalAgentSnapshot(makeAgent({ id: "herdr:wsl:t2t", source: "herdr", terminalId: "wsl/t2t" }));
    selectExternalAgent("herdr:wsl:t2t");
    expect(getSidebarWorkspaceMode()).toBe("bots");

    upsertExternalAgentSnapshot(makeAgent({ id: "herdr:wsl:t2u", source: "herdr", terminalId: "wsl/t2u" }));
    upsertWorkspaceSpace({
      id: "wsl/sp-t2u", machine: "wsl", name: "libTV", cwd: "/home/u/libTV", color: "ansi2",
      tabs: [{ id: "tab-1", title: "t2u", root: { kind: "leaf", id: "pane-1", terminalId: "wsl/t2u", agentId: "herdr:wsl:t2u", viewMode: "terminal" } }],
    });
    selectExternalAgent("herdr:wsl:t2u");
    expect(getSidebarWorkspaceMode()).toBe("workspace");
  });
});

describe("Wave 5 Agent Atelier store state and auto-exit on selection", () => {
  beforeEach(() => {
    resetExternalDockForTests();
    clearWorkspaceSelection();
  });

  it("opens, toggles, and auto-closes Atelier when selecting any Space, external agent, or clearing selection", () => {
    expect(getAgentAtelierOpen()).toBe(false);
    openAgentAtelier();
    expect(getAgentAtelierOpen()).toBe(true);

    // Selecting a Space exits Atelier even if that Space was already selected
    selectWorkspaceSpace("wsl/sp62a26465", "herdr:wsl:t36");
    expect(getAgentAtelierOpen()).toBe(false);

    openAgentAtelier();
    expect(getAgentAtelierOpen()).toBe(true);
    selectWorkspaceSpace("wsl/sp62a26465", "herdr:wsl:t36");
    expect(getAgentAtelierOpen()).toBe(false);

    toggleAgentAtelier();
    expect(getAgentAtelierOpen()).toBe(true);
    selectExternalAgent("agy-desktop:win32:conv-1");
    expect(getAgentAtelierOpen()).toBe(false);

    openAgentAtelier();
    clearWorkspaceSelection();
    expect(getAgentAtelierOpen()).toBe(false);

    const replaceState = (href: string) => { replacedHref = href; };
    let replacedHref = "";
    const prevWin = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { href: "http://127.0.0.1:5199/?atelier=1", search: "?atelier=1", hash: "" },
        history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => replaceState(url) },
      },
    });
    try {
      openAgentAtelier();
      closeAgentAtelier();
      expect(getAgentAtelierOpen()).toBe(false);
      expect(replacedHref).toBe("/");
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWin });
    }
  });
});

describe("spaces and projects apart", () => {
  it("counts a terminal as a space's only when it sits in one", () => {
    const space: HerdrSpace = { id: "wsl/sp1", machine: "wsl", name: "wiki", cwd: "/home/u/wiki", color: "ansi2", tabs: [{ id: "tab", title: "t", root: { kind: "leaf", id: "p", terminalId: "wsl/t1", agentId: "herdr:wsl:t1" } }] };
    const inSpace = makeAgent({ id: "herdr:wsl:t1", source: "herdr", terminalId: "wsl/t1" });
    const loose = makeAgent({ id: "herdr:wsl:t2", source: "herdr", terminalId: "wsl/t2", attention: "working" });
    const desktop = makeAgent({ id: "codex-standalone:x", source: "codex-standalone", attention: "working" });
    expect([inSpace, loose, desktop].map((a) => isInWorkspaceSpace(a, [space]))).toEqual([true, false, false]);
    expect(filterWorkspaceSidebarAgents([inSpace, loose, desktop], [space]).map((a) => a.id)).toEqual(["herdr:wsl:t1"]);
  });
});
