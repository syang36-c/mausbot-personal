// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, beforeEach, onTestFinished, vi } from "vitest";
import * as requests from "@/state/api";
import * as projects from "@/lib/session-projects";
import { EMPTY_BOT_DEFAULTS } from "@/lib/bot-creation-draft";
import { NewProjectSessionDialog } from "./NewProjectSessionDialog";
import { findSpawnTargetSpace } from "./SpawnExternalAgentDialog";
import {
  agentRevealed,
  agentsMark,
  clearExternalAgentTombstonesForTests,
  clearWorkspaceSelection,
  filterWorkspaceSidebarAgents,
  isInWorkspaceSpace,
  closeAgentAtelier,
  getAgentAtelierOpen,
  openAgentAtelier,
  toggleAgentAtelier,
  selectExternalAgent,
  getSelectedExternalAgentId,
  getAgentToReveal,
  getSelectedWorkspaceSpaceId,
  getSidebarWorkspaceMode,
  hasWorkspaceSelection,
  isExternalAgentTombstoned,
  openNewProjectSessionDialog,
  closeNewProjectSessionDialog,
  removeExternalAgentOptimistically,
  spaceTerminals,
  removeWorkspaceSpace,
  resolveSpaceForAgent,
  revealWorkspaceAgent,
  selectWorkspaceSpace,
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
  placeHerdrAgentPane,
  removeHerdrPane,
  resolveHerdrSpaceHexColor,
  splitHerdrPane,
  updateHerdrSplitRatio,
  type HerdrProjectContextResponse,
  type HerdrLeafPane,
  type HerdrSpace,
  type HerdrTab,
} from "../../../shared/herdr-workspace-types";

vi.mock("@/state/store-select", () => ({
  useStoreDispatch: () => vi.fn(),
  useStoreSelector: () => [],
}));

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

describe("Workspace mode and project dialog store", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    clearExternalAgentTombstonesForTests();
    setSidebarWorkspaceMode("bots");
    closeNewProjectSessionDialog();
  });

  it("switches between bots and workspace mode", () => {
    expect(getSidebarWorkspaceMode()).toBe("bots");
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

  async function renderDialog() {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    onTestFinished(() => {
      act(() => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
    await act(async () => root.render(createElement(NewProjectSessionDialog, { initialCwd: "/a", onClose: vi.fn() })));
    const form = document.querySelector("form")!;
    return { form, submit: form.querySelector<HTMLButtonElement>('button[type="submit"]')! };
  }

  it.each([
    { machine: "wsl", cwd: "/b" },
    { machine: "win32", cwd: "/a" },
  ])("waits for the selected project before creating a bot on $machine in $cwd", async ({ machine, cwd }) => {
    const a = { name: "A", machine: "wsl", cwd: "/a" };
    const b = { name: "B", machine, cwd };
    const context = (project: typeof a): HerdrProjectContextResponse => ({
      ...project, winPath: `D:\\${project.name}`, contextFiles: ["AGENTS.md"], hasMcpJson: false,
      instructionText: `instructions-${project.name}`,
      skills: [{ name: `skill-${project.name}`, description: "", text: `content-${project.name}` }],
    });
    const pending = Promise.withResolvers<HerdrProjectContextResponse>();
    const writes: [string, unknown][] = [];
    vi.spyOn(projects, "useSavedSessionProjects").mockReturnValue({ added: [a, b], hidden: [] });
    vi.spyOn(requests, "api").mockImplementation(async (path, init) => {
      if (path.startsWith("/api/external-agents/project-context?")) {
        const params = new URL(path, location.href).searchParams;
        if (params.get("machine") === a.machine && params.get("cwd") === a.cwd) return context(a);
        if (params.get("machine") === machine && params.get("cwd") === cwd) return pending.promise;
        throw new Error(`Unexpected project: ${path}`);
      }
      if (path === "/api/bot-defaults") return { defaults: EMPTY_BOT_DEFAULTS };
      if (init?.body) writes.push([path, JSON.parse(String(init.body))]);
      return { bot: { id: "created", threadId: "thread" } };
    });
    const { form, submit } = await renderDialog();
    const select = form.querySelector("select")!;
    expect(form.textContent).toContain("skill-A");
    await act(async () => {
      select.value = projects.sessionProjectKey(machine, cwd);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    expect(writes).toEqual([]);
    expect(submit.disabled).toBe(true);
    expect(form.textContent).not.toContain("skill-A");

    await act(async () => pending.resolve(context(b)));
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    expect(writes).toEqual([
      ["/api/bots", expect.objectContaining({ name: "B" })],
      ["/api/bots/created", expect.objectContaining({ cwd: context(b).winPath })],
      ["/api/bots/created/memory/file", { path: "MEMORY.md", text: `# Project Workspace: B\n- Directory: \`${context(b).winPath}\` (${machine})\n\ninstructions-B` }],
      ["/api/bots/created/skill-template", expect.objectContaining({ name: "skill-B", text: "content-B" })],
    ]);
  });

  it("blocks bot creation after context lookup fails but still allows a shell", async () => {
    const api = vi.spyOn(requests, "api").mockRejectedValue(new Error("Cannot inspect project"));
    const { form, submit } = await renderDialog();
    await act(async () => form.requestSubmit());
    expect(api).not.toHaveBeenCalledWith("/api/bot-defaults");
    expect(form.querySelector('[role="alert"]')?.textContent).toContain("Cannot inspect project");
    expect(submit.disabled).toBe(true);
    await act(async () => [...form.querySelectorAll("button")].find(button => button.textContent === "Shell")!.click());
    expect(submit.disabled).toBe(false);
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
    expect(agentsMark([t36Working])).toBe("working");
    expect(isLiveExternalAgent(runningCodex)).toBe(true);

    upsertWorkspaceSpace(mainStoraGentSpace);
    removeWorkspaceSpace(mainStoraGentSpace.id);
  });
});

describe("spaceTerminals", () => {
  const of = (n: number, extra: Partial<ExternalAgentRecord> = {}) => makeAgent({ id: `herdr:wsl:t${n}`, source: "herdr", terminalId: `wsl/t${n}`, attention: "idle", ...extra });
  const leaf = (n: number): HerdrLeafPane => ({ kind: "leaf", id: `p${n}`, terminalId: `wsl/t${n}`, agentId: `herdr:wsl:t${n}` });
  const pair = (id: string, a: number, b: number): HerdrTab => ({ id, title: "", root: { kind: "split", id: `s-${id}`, direction: "row", ratio: 0.5, first: leaf(a), second: leaf(b) } });
  const space: HerdrSpace = { id: "wsl/sp1", machine: "wsl", name: "资料库", cwd: "/p", color: "ansi1", tabs: [pair("A", 5, 2), { id: "B", title: "", root: leaf(7) }, pair("C", 1, 3)] };
  const listed = (agents: ExternalAgentRecord[], of = space) => spaceTerminals(of, agents, agents).map((row) => [Number(row.agent.id.split(":t")[1]), row.split?.id ?? null, row.minimized]);

  it("lists every terminal, shells too, in the space's own order whatever each is doing, with the minimized ones last", () => {
    const agents = [of(12), of(9, { attention: "working", program: "shell" }), of(3, { attention: "blocked" }), of(1), of(2, { attention: "working" }), of(5), of(7, { program: "shell" })];
    expect(listed(agents)).toEqual([[5, "A", false], [2, "A", false], [7, null, false], [1, "C", false], [3, "C", false], [9, null, true], [12, null, true]]);
  });

  it("keeps a minimized pane among those it shares the split with", () => {
    const tab = pair("A", 5, 2);
    const parked = { ...space, tabs: [{ ...tab, root: { ...tab.root, first: { ...leaf(5), minimized: true } } as HerdrTab["root"] }, space.tabs[1]!] };
    expect(listed([of(2), of(5), of(7)], parked)).toEqual([[5, "A", true], [2, "A", false], [7, null, false]]);
  });

  it("puts the coordinator first with the split it is in, and first of all when minimized", () => {
    const agents = [1, 2, 3, 5, 7].map((n) => of(n, n === 3 ? { coordinator: true } : {}));
    expect(listed(agents).map(([n]) => n)).toEqual([3, 1, 5, 2, 7]);
    expect(listed([...agents.filter((a) => !a.coordinator), of(9, { coordinator: true })], { ...space, tabs: space.tabs.slice(0, 2) })[0]).toEqual([9, null, true]);
  });

  it("keeps a row for a pane whose terminal has ended, but not for a minimized one or one just closed", () => {
    const only = { ...space, tabs: [{ id: "B", title: "导出", named: true, root: leaf(7) }] };
    expect(spaceTerminals(only, [of(9, { attention: "finished" })], [])).toEqual([
      { agent: expect.objectContaining({ id: "herdr:wsl:t7", terminalId: "wsl/t7", title: "导出", attention: "finished" }), minimized: false }]);
    removeExternalAgentOptimistically("herdr:wsl:t7");
    expect(spaceTerminals(only, [], [])).toEqual([]);
    clearExternalAgentTombstonesForTests();
  });

  it("gives no ended row to a pane whose terminal is live in another space", () => {
    const moving = { ...space, tabs: [{ id: "B", title: "", root: leaf(7) }] };
    expect(spaceTerminals(moving, [], [of(7, { attention: "working" })])).toEqual([]);
  });

  it("names the coordinator over what it started, at any depth and through another space, and over nothing the person opened", () => {
    const lead = of(1, { coordinator: true });
    const agents = [lead, of(2, { parent: lead.id }), of(3, { parent: "herdr:wsl:t20" }), of(5), of(7, { parent: "herdr:wsl:t5" }), of(9, { parent: "herdr:wsl:t8" })];
    const elsewhere = of(20, { parent: "herdr:wsl:t2", space: "wsl/sp2" });
    const led = (list: ExternalAgentRecord[]) => spaceTerminals(space, list, [...list, elsewhere]).filter((row) => row.lead).map((row) => [row.agent.id, row.lead!.id]);
    expect(led(agents).sort()).toEqual([["herdr:wsl:t2", lead.id], ["herdr:wsl:t3", lead.id]]);
    expect(led(agents.slice(1))).toEqual([]);
    for (const gone of [{ coordinator: undefined }, { program: "shell" }, { attention: "finished" as const }]) {
      expect(led([{ ...lead, ...gone }, ...agents.slice(1)])).toEqual([]);
    }
  });

  it("leaves a terminal alone whose coordinator is in another space, and one started in a ring", () => {
    const agents = [of(2, { parent: "herdr:wsl:t20" }), of(5, { parent: "herdr:wsl:t7" }), of(7, { parent: "herdr:wsl:t5" })];
    expect(spaceTerminals(space, agents, [...agents, of(20, { coordinator: true, space: "wsl/sp2" })]).filter((row) => row.lead)).toEqual([]);
  });
});

describe("agentsMark", () => {
  const of = (...attentions: ExternalAgentRecord["attention"][]) => agentsMark(attentions.map((attention) => ({ attention })));
  it("puts a blocked or errored agent over a working one, and marks nothing for a finished one", () => {
    expect(of("working", "blocked")).toBe("needs");
    expect(of("working", "error")).toBe("needs");
    expect(of("working")).toBe("working");
    expect(of("done")).toBeNull();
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

  const ids = { paneId: "p-new", splitId: "s9" };
  const placed = { ...back, id: "p-new" };

  it.each([
    ["left", "row", placed, p2], ["right", "row", p2, placed], ["top", "col", placed, p2], ["bottom", "col", p2, placed],
  ] as const)("puts a minimized agent on the %s of the pane it is dropped on", (side, direction, first, second) => {
    const next = placeHerdrAgentPane(tabs, { id: "herdr:wsl:t9", terminalId: "wsl/t9" }, "p2", side, ids)!;
    expect(next.activeTabId).toBe("tab-b");
    expect(next.tabs[0]).toBe(tabs[0]);
    expect(next.tabs[1]!.root).toEqual({ kind: "split", id: "s1", direction: "row", ratio: 0.5, first: p1, second: { kind: "split", id: "s9", direction, ratio: 0.5, first, second } });
  });

  it("moves a pane out of its old place, drops the tab it empties, and leaves a pane dropped on itself alone", () => {
    const alone: HerdrTab[] = [{ id: "tab-a", title: "a", root: p1 }, { id: "tab-c", title: "c", root: { ...p2, viewMode: "chat" } }];
    const agent = { id: "herdr:wsl:t2", terminalId: "wsl/t2" };
    expect(placeHerdrAgentPane(alone, agent, "p1", "left", ids)).toEqual({ activeTabId: "tab-a", tabs: [{ id: "tab-a", title: "a",
      root: { kind: "split", id: "s9", direction: "row", ratio: 0.5, first: { ...p2, id: "p-new", viewMode: "chat" }, second: p1 } }] });
    expect(placeHerdrAgentPane(alone, agent, "p2", "left", ids)).toBeNull();
  });
});

it("restores the projects sidebar without consulting a separate dock preference", async () => {
  const getItem = vi.fn((key: string) => key === "omb.sidebar.workspaceMode" ? "sessions" : null);
  vi.stubGlobal("localStorage", { getItem });
  vi.resetModules();
  try {
    const store = await import("@/lib/external-agents-store");
    expect(store.getSidebarWorkspaceMode()).toBe("sessions");
    expect(getItem).not.toHaveBeenCalledWith("omb.externalDock.open");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("Sidebar session selection", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
    closeAgentAtelier();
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
    closeAgentAtelier();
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
