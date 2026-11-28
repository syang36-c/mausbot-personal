import { describe, expect, it, beforeEach } from "vitest";
import {
  clearWorkspaceSelection,
  getSelectedExternalAgentId,
  getSelectedWorkspaceSpaceId,
  getSidebarWorkspaceMode,
  hasWorkspaceSelection,
  removeWorkspaceSpace,
  selectExternalAgent,
  selectWorkspaceSpace,
  setSidebarWorkspaceMode,
  upsertWorkspaceSpace,
} from "@/lib/external-agents-store";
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
      id: "wsl:StoraGent",
      machine: "wsl",
      name: "StoraGent",
      cwd: "/home/yangshuo/project/StoraGent",
      color: pickHerdrSpaceColor("StoraGent"),
      detached: true,
      tabs: [
        {
          id: "tab-1",
          title: "Claude",
          root: { kind: "leaf", id: "pane-1", terminalId: "wsl/t2y", agentId: "herdr:wsl/t2y" },
        },
      ],
    };
    upsertWorkspaceSpace(sampleSpace);
    selectWorkspaceSpace(sampleSpace.id, "herdr:wsl/t2y");
    expect(getSelectedWorkspaceSpaceId()).toBe("wsl:StoraGent");

    removeWorkspaceSpace(sampleSpace.id);
    expect(getSelectedWorkspaceSpaceId()).toBeNull();
    expect(resolveHerdrSpaceHexColor(sampleSpace.color)).toMatch(/^#[0-9a-f]{6}$/i);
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
