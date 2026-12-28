import { expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { collectHerdrLeafPanes } from "../../shared/herdr-workspace-types.ts";
import { createHerdrWorkspaceHost } from "./herdr-workspace.ts";

function layout(tabs: Record<string, string[]>) {
  let version = 1;
  let value = { spaces: Object.entries(tabs).map(([id, terminals]) => ({
    id, tabs: terminals.length ? [{ id: "tab" + id, root: { type: "row", children: terminals.map(terminal => ({
      id: "pane" + terminal, type: "block", content: { terminal },
    })) } }] : [],
  })) };
  const agents: ExternalAgentRecord[] = [];
  const closeAgent = vi.fn(async (_terminal: string) => ({ ok: true }));
  const workspace = createHerdrWorkspaceHost({
    herdrClient: {
      wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "win32-bridge" }),
      getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [], spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent,
    },
    rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
      if (method === "doc.get") return { version, value: structuredClone(value) } as T;
      if (method !== "doc.set") throw new Error(method);
      if (params.version !== version) throw Object.assign(new Error("conflict"), { kind: "conflict" });
      value = structuredClone(params.value) as typeof value;
      return { version: ++version } as T;
    },
  });
  const spaces = async () => (await workspace.listSpaces()).spaces;
  const terminals = async () => (await spaces()).flatMap(s => s.tabs.flatMap(t => collectHerdrLeafPanes(t.root).map(l => l.terminalId)));
  return { workspace, agents, closeAgent, spaces, terminals };
}

it("closes minimized terminals but excludes moved panes and other machines", async () => {
  const { workspace, agents, closeAgent, spaces } = layout({ a: [], b: ["t1"] });
  for (const terminalId of ["t1", "t2", "wsl/t2"]) {
    agents.push({ source: "herdr", machine: terminalId.includes("/") ? "wsl" : "win32", space: "a", terminalId } as ExternalAgentRecord);
  }
  await workspace.deleteSpace("a");
  expect(closeAgent.mock.calls).toEqual([["t2"]]);
  agents.splice(1);
  expect((await spaces()).map(s => s.id)).toEqual(["b"]);
});

it("keeps only failed panes when closing a space fails", async () => {
  const { workspace, closeAgent, terminals } = layout({ a: ["t1", "t2"] });
  closeAgent.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("busy"));
  await expect(workspace.deleteSpace("a")).rejects.toThrow("busy");
  expect(await terminals()).toEqual(["t2"]);
  await workspace.deleteSpace("a");
  expect(await terminals()).toEqual([]);
});

it("removes only explicitly removed panes and collapses their splits", async () => {
  const { workspace, terminals, spaces } = layout({ a: ["t1", "t2"] });
  expect(await terminals()).toEqual(["t1", "t2"]);
  await workspace.removeTerminal("t1");
  expect((await spaces())[0]?.tabs[0]?.root).toMatchObject({ kind: "leaf", terminalId: "t2" });
  await workspace.removeTerminal("t2");
  expect((await spaces())[0]?.tabs).toEqual([]);
});

it("rejects stale tab snapshots and never recreates a deleted space", async () => {
  const { workspace, spaces, terminals } = layout({ a: ["t1"] });
  const [base] = await spaces();
  const tab = (id: string) => ({ id, title: id, root: { kind: "leaf" as const, id, terminalId: id } });
  const results = await Promise.allSettled(["t2", "t3"].map(id => workspace.updateSpace("a", {
    version: base!.version, tabs: [...base!.tabs, tab(id)],
  })));
  expect.soft(results.filter(r => r.status === "rejected")).toMatchObject([{ reason: { status: 409 } }]);
  expect(await terminals()).toHaveLength(2);
  await workspace.deleteSpace("a", { closeTerminals: false });
  await expect(workspace.updateSpace("a", { tabs: base!.tabs, version: base!.version })).rejects.toMatchObject({ status: 404 });
  expect(await spaces()).toEqual([]);
});

it("collapses removed panes inside a nested split", async () => {
  const { workspace, spaces, terminals } = layout({ a: [] });
  const [space] = await spaces();
  const pane = (id: string) => ({ kind: "leaf" as const, id, terminalId: id });
  await workspace.updateSpace("a", { version: space!.version, tabs: [{ id: "tab", title: "", root: {
    kind: "split", id: "row", direction: "row", ratio: 0.5, first: pane("t1"),
    second: { kind: "split", id: "col", direction: "col", ratio: 0.5, first: pane("t2"), second: pane("t3") },
  } }] });
  await workspace.removeTerminal("t2");
  expect(await terminals()).toEqual(["t1", "t3"]);
});

it("gives a terminal of a space that is no more a tab where its folder is, unless a coordinator had it opened", async () => {
  const { agents, spaces } = layout({ a: ["t1"] });
  const at = (terminalId: string, more: Partial<ExternalAgentRecord>) => ({ source: "herdr", machine: "win32", cwd: "C:\\repo", terminalId, title: terminalId, space: "gone", ...more }) as ExternalAgentRecord;
  agents.push(at("t1", { space: "a" }), at("t2", {}), at("t3", { dispatched: true }));
  expect((await spaces())[0]!.tabs.map(({ root }) => collectHerdrLeafPanes(root).map(({ terminalId }) => terminalId))).toEqual([["t1"], ["t2"]]);
});
