import { beforeEach, describe, expect, it, vi } from "vitest";
import { canMoveAgentToSpace, moveAgentToSpace, saveWorkspaceSpaceTabs, upsertWorkspaceSpace } from "@/lib/external-agents-store";
import { api } from "@/state/api";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { collectHerdrLeafPanes, detachHerdrAgentPane, placeHerdrAgentPane, type HerdrLeafPane, type HerdrSpace, type HerdrTab } from "../../shared/herdr-workspace-types";

vi.mock("@/state/api", () => ({ api: vi.fn(async () => ({})) }));

const leaf = (id: string, agentId: string): HerdrLeafPane => ({ kind: "leaf", id, terminalId: `wsl/${agentId}`, agentId, viewMode: "terminal" });
const split: HerdrTab = { id: "t1", title: "two", root: { kind: "split", id: "s1", direction: "row", ratio: 0.5, first: leaf("p1", "a1"), second: leaf("p2", "a2") } };
const single: HerdrTab = { id: "t2", title: "one", root: leaf("p3", "a3") };
const space = (id: string, machine: string, tabs: HerdrTab[]): HerdrSpace => ({ id, machine, name: id, cwd: "/w", color: "ansi4", tabs, activeTabId: tabs[0]?.id });
const agent = (id: string): ExternalAgentRecord => ({
  id, source: "herdr", terminalId: `wsl/${id}`, machine: "wsl", program: "claude", title: id, attention: "idle",
  canSend: true, canKeys: true, canInterrupt: true, updatedAt: "2026-12-03T09:00:00.000Z",
});
const puts = () => vi.mocked(api).mock.calls
  .filter(([, init]) => init?.method === "PUT")
  .map(([path, init]) => ({ path, tabs: (JSON.parse(String(init!.body)) as { tabs: HerdrTab[] }).tabs }));

describe("detachHerdrAgentPane", () => {
  it("takes the agent's pane out of a split, drops a tab it empties, and finds nothing for an agent with no pane", () => {
    const fromSplit = detachHerdrAgentPane([split, single], "a1");
    expect(fromSplit?.leaf.id).toBe("p1");
    expect(fromSplit?.tabs.map((t) => collectHerdrLeafPanes(t.root).map((l) => l.id))).toEqual([["p2"], ["p3"]]);
    expect(detachHerdrAgentPane([split, single], "other", "wsl/a3")?.tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(detachHerdrAgentPane([split], "nobody")).toBeNull();
  });
});

describe("moveAgentToSpace", () => {
  beforeEach(() => vi.mocked(api).mockClear());

  it("adds the pane to the target in a tab of its own before taking it out of its old Space", async () => {
    const from = space("wsl/spA", "wsl", [split]);
    const to = space("wsl/spB", "wsl", [single]);
    upsertWorkspaceSpace(from);
    upsertWorkspaceSpace(to);

    await moveAgentToSpace(agent("a1"), to);

    const [first, second] = puts();
    expect(first!.path).toBe("/api/external-agents/spaces/wsl%2FspB");
    expect(first!.tabs.map((t) => collectHerdrLeafPanes(t.root).map((l) => l.id))).toEqual([["p3"], ["p1"]]);
    expect(vi.mocked(api).mock.calls).toContainEqual(["/api/external-agents/a1/label", expect.objectContaining({
      method: "POST", body: JSON.stringify({ space: to.id, tab: first!.tabs[1]!.id }),
    })]);
    expect(second!.path).toBe("/api/external-agents/spaces/wsl%2FspA");
    expect(second!.tabs.map((t) => collectHerdrLeafPanes(t.root).map((l) => l.id))).toEqual([["p2"]]);
  });

  it("gives a terminal a coordinator had opened to the target without a pane there", async () => {
    const to = space("wsl/spB", "wsl", [single]);
    upsertWorkspaceSpace(to);
    await moveAgentToSpace({ ...agent("a9"), space: "wsl/spA", dispatched: true }, to);
    expect(puts()).toEqual([]);
    expect(vi.mocked(api).mock.calls).toContainEqual(["/api/external-agents/a9/label", { method: "POST", body: JSON.stringify({ space: to.id }) }]);
  });

  it("leaves a pane where it is when the target is on another machine or already holds it", async () => {
    const from = space("wsl/spA", "wsl", [split]);
    upsertWorkspaceSpace(from);
    expect(canMoveAgentToSpace(agent("a1"), space("win32/spC", "win32", []), [from])).toBe(false);
    expect(canMoveAgentToSpace(agent("a1"), from, [from])).toBe(false);
    expect(canMoveAgentToSpace({ ...agent("a1"), coordinator: true }, space("wsl/spB", "wsl", []), [from])).toBe(false);
    expect(canMoveAgentToSpace({ ...agent("a1"), source: "agy-desktop" }, space("wsl/spB", "wsl", []), [from])).toBe(false);
    await moveAgentToSpace(agent("a1"), space("win32/spC", "win32", []));
    expect(puts()).toEqual([]);
  });
});

it("replays the local split and removal on top of concurrent tabs", async () => {
  vi.mocked(api).mockClear();
  const base = { ...space("wsl/a", "wsl", [single, split]), version: 5 };
  const other = { id: "remote", title: "phone", root: leaf("p4", "a4") };
  const current = { ...base, tabs: [...base.tabs, other], version: 6 };
  const local: HerdrTab = { ...single, root: { kind: "split", id: "s2", direction: "col", ratio: 0.5, first: single.root, second: leaf("p5", "a5") } };
  vi.mocked(api).mockRejectedValueOnce(Object.assign(new Error("stale"), { status: 409 }))
    .mockResolvedValueOnce({ spaces: [current], versions: { wsl: 6 } });
  await saveWorkspaceSpaceTabs(base, [local]);
  expect(puts()[1]?.tabs.map(t => collectHerdrLeafPanes(t.root).map(l => l.id))).toEqual([["p3", "p5"], ["p4"]]);
  const versions = vi.mocked(api).mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => JSON.parse(String(init!.body)).version);
  expect(versions).toEqual([5, 6]);
});

it.each([
  ["another tab", [split, single], "a3", [["p1", "p-new", "p2"], ["p4"]]],
  ["the same tab", [split], "a2", [["p-new", "p1"], ["p4"]]],
] as const)("replays a pane moved to the left of another from %s on top of a concurrent tab", async (_from, tabs, moved, expected) => {
  vi.mocked(api).mockClear();
  const base = { ...space("wsl/a", "wsl", [...tabs]), version: 5 };
  const current = { ...base, tabs: [...base.tabs, { id: "remote", title: "phone", root: leaf("p4", "a4") }], version: 6 };
  const target = moved === "a3" ? "p2" : "p1";
  const next = placeHerdrAgentPane(base.tabs, agent(moved), target, "left", { paneId: "p-new", splitId: "s-new" })!;
  vi.mocked(api).mockRejectedValueOnce(Object.assign(new Error("stale"), { status: 409 }))
    .mockResolvedValueOnce({ spaces: [current], versions: { wsl: 6 } });
  await saveWorkspaceSpaceTabs(base, next.tabs, next.activeTabId);
  expect(puts()[1]?.tabs.map(t => collectHerdrLeafPanes(t.root).map(l => l.id))).toEqual(expected);
});

it("keeps remote panes on their actual machine when moving between spaces", () => {
  const remote = { ...agent("a1"), machine: "win32" as const, terminalId: "gpu-box/t1" };
  expect.soft(canMoveAgentToSpace(remote, space("local", "win32", []), [])).toBe(false);
  expect(canMoveAgentToSpace(remote, space("gpu-box/b", "gpu-box", []), [])).toBe(true);
});
