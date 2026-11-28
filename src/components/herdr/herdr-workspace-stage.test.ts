import { describe, expect, it, beforeEach } from "vitest";
import {
  aggregateAgentsStatus,
  clearWorkspaceSelection,
  filterWorkspaceSidebarAgents,
  getSelectedExternalAgentId,
  getSelectedWorkspaceSpaceId,
  getSidebarWorkspaceMode,
  hasWorkspaceSelection,
  removeWorkspaceSpace,
  resolveSpaceForAgent,
  selectExternalAgent,
  selectWorkspaceSpace,
  setSidebarWorkspaceMode,
  upsertWorkspaceSpace,
} from "@/lib/external-agents-store";
import {
  isLiveExternalAgent,
  type ExternalAgentRecord,
} from "../../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  findHerdrPane,
  pickHerdrSpaceColor,
  removeHerdrPane,
  resolveHerdrSpaceHexColor,
  splitHerdrPane,
  updateHerdrSplitRatio,
  type HerdrLeafPane,
  type HerdrSpace,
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
    updatedAt: "2026-11-28T02:00:00.000Z",
    ...overrides,
  };
}

describe("F-Pattern workspace mode & selection store", () => {
  beforeEach(() => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  });

  it("switches cleanly between bots and workspace modes and clears selection on reset", () => {
    expect(getSidebarWorkspaceMode()).toBe("bots");
    expect(hasWorkspaceSelection()).toBe(false);

    selectWorkspaceSpace("wsl:OpenMontage", "herdr:wsl/t3f");
    expect(getSidebarWorkspaceMode()).toBe("workspace");
    expect(getSelectedWorkspaceSpaceId()).toBe("wsl:OpenMontage");
    expect(getSelectedExternalAgentId()).toBe("herdr:wsl/t3f");
    expect(hasWorkspaceSelection()).toBe(true);

    clearWorkspaceSelection();
    expect(hasWorkspaceSelection()).toBe(false);
    expect(getSelectedWorkspaceSpaceId()).toBeNull();
    expect(getSelectedExternalAgentId()).toBeNull();
  });

  it("auto-switches to workspace mode when selecting an external agent directly", () => {
    setSidebarWorkspaceMode("bots");
    selectExternalAgent("agy-desktop:conv-1");
    expect(getSidebarWorkspaceMode()).toBe("workspace");
    expect(hasWorkspaceSelection()).toBe(true);
  });

  it("upserts and removes optimistic Herdr spaces cleanly", () => {
    const sampleSpace: HerdrSpace = {
      id: "wsl/sp62a26465acceaf5f122ba692590571c1",
      machine: "wsl",
      name: "StoraGent",
      cwd: "/home/yangshuo/project/StoraGent",
      color: pickHerdrSpaceColor("StoraGent"),
      detached: true,
      tabs: [
        {
          id: "tab-1",
          title: "Claude",
          root: { kind: "leaf", id: "pane-1", terminalId: "wsl/t36", agentId: "herdr:wsl:t36" },
        },
      ],
    };
    upsertWorkspaceSpace(sampleSpace);
    selectWorkspaceSpace(sampleSpace.id, "herdr:wsl:t36");
    expect(getSelectedWorkspaceSpaceId()).toBe("wsl/sp62a26465acceaf5f122ba692590571c1");

    removeWorkspaceSpace(sampleSpace.id);
    expect(getSelectedWorkspaceSpaceId()).toBeNull();
    expect(resolveHerdrSpaceHexColor(sampleSpace.color)).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("Workspace Space resolution, status ring aggregation, and live agent filtering", () => {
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

  it("resolves shared-cwd Spaces (storagent 子代理 vs StoraGent) accurately without stealing panes and lights StoraGent status ring", () => {
    const t2t = makeAgent({
      id: "herdr:wsl:t2t",
      source: "herdr",
      terminalId: "wsl/t2t",
      space: "wsl/sp210ac114",
      cwd: "/home/yangshuo/project/StoraGent",
      attention: "idle",
    });
    const t36Working = makeAgent({
      id: "herdr:wsl:t36",
      source: "herdr",
      terminalId: "wsl/t36",
      space: "wsl/sp62a26465",
      cwd: "/home/yangshuo/project/StoraGent",
      attention: "working",
    });
    const t3fIdle = makeAgent({
      id: "herdr:wsl:t3f",
      source: "herdr",
      terminalId: "wsl/t3f",
      space: "wsl/sp62a26465",
      cwd: "/home/yangshuo/project/StoraGent",
      attention: "idle",
    });
    // Unmounted terminal with space ID pointing to StoraGent still resolves to StoraGent, never storagent 子代理
    const pendingTabAgent = makeAgent({
      id: "herdr:wsl:t99",
      source: "herdr",
      terminalId: "wsl/t99",
      space: "wsl/sp62a26465",
      cwd: "/home/yangshuo/project/StoraGent",
      attention: "working",
    });

    expect(resolveSpaceForAgent(t2t, spaces)?.id).toBe("wsl/sp210ac114");
    expect(resolveSpaceForAgent(t36Working, spaces)?.id).toBe("wsl/sp62a26465");
    expect(resolveSpaceForAgent(t3fIdle, spaces)?.id).toBe("wsl/sp62a26465");
    expect(resolveSpaceForAgent(pendingTabAgent, spaces)?.id).toBe("wsl/sp62a26465");

    const subStatus = aggregateAgentsStatus([t2t]);
    expect(subStatus.hasActiveRing).toBe(false);

    const mainStatus = aggregateAgentsStatus([t36Working, t3fIdle]);
    expect(mainStatus.hasActiveRing).toBe(true);
    expect(mainStatus.attention).toBe("working");
  });

  it("filters out idle desktop/CLI chats and deleted unmounted idle terminals, keeping only workspace terminals and actively running sessions", () => {
    const mountedIdleHerdr = makeAgent({
      id: "herdr:wsl:t2t",
      source: "herdr",
      terminalId: "wsl/t2t",
      attention: "idle",
    });
    const deletedOrphanIdleHerdr = makeAgent({
      id: "herdr:wsl:orphan",
      source: "herdr",
      terminalId: "wsl/orphan",
      attention: "idle",
    });
    const idleAgyChat = makeAgent({
      id: "agy-desktop:idle-conv",
      source: "agy-desktop",
      attention: "idle",
    });
    const workingAgyChat = makeAgent({
      id: "agy-desktop:running-conv",
      source: "agy-desktop",
      attention: "working",
    });
    const doneStandaloneClaude = makeAgent({
      id: "claude-standalone:done-1",
      source: "claude-standalone",
      attention: "done",
    });

    expect(isLiveExternalAgent(idleAgyChat)).toBe(false);
    expect(isLiveExternalAgent(doneStandaloneClaude)).toBe(false);
    expect(isLiveExternalAgent(workingAgyChat)).toBe(true);
    expect(isLiveExternalAgent(mountedIdleHerdr)).toBe(true);

    const kept = filterWorkspaceSidebarAgents(
      [mountedIdleHerdr, deletedOrphanIdleHerdr, idleAgyChat, workingAgyChat, doneStandaloneClaude],
      spaces,
      null,
    );
    expect(kept.map((a) => a.id)).toEqual(["herdr:wsl:t2t", "agy-desktop:running-conv"]);
  });
});

describe("Herdr binary split pane tree operations", () => {
  it("splits right and down, adjusts ratios, resolves zoomed panes, and collapses splits on close", () => {
    const leaf1: HerdrLeafPane = { kind: "leaf", id: "p1", terminalId: "wsl/t1", viewMode: "terminal" };
    const leaf2: HerdrLeafPane = { kind: "leaf", id: "p2", terminalId: "wsl/t2", viewMode: "terminal" };
    const leaf3: HerdrLeafPane = { kind: "leaf", id: "p3", terminalId: "wsl/t3", viewMode: "chat" };

    const afterRight = splitHerdrPane(leaf1, "p1", "row", leaf2, "s1");
    expect(afterRight.kind).toBe("split");
    expect(collectHerdrLeafPanes(afterRight).map((p) => p.id)).toEqual(["p1", "p2"]);

    const afterDown = splitHerdrPane(afterRight, "p2", "col", leaf3, "s2");
    expect(collectHerdrLeafPanes(afterDown).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);

    const resized = updateHerdrSplitRatio(afterDown, "s1", 0.65);
    expect(resized.kind === "split" ? resized.ratio : 0).toBeCloseTo(0.65, 3);
    expect(findHerdrPane(resized, "p3")).toEqual(leaf3);

    const afterRemoveP2 = removeHerdrPane(resized, "p2");
    expect(afterRemoveP2).not.toBeNull();
    expect(collectHerdrLeafPanes(afterRemoveP2!).map((p) => p.id)).toEqual(["p1", "p3"]);

    const afterRemoveP3 = removeHerdrPane(afterRemoveP2!, "p3");
    expect(afterRemoveP3).toEqual(leaf1);
    expect(removeHerdrPane(afterRemoveP3!, "p1")).toBeNull();
  });
});
