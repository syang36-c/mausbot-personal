import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  collectHerdrLeafPanes,
  removeHerdrPane,
  splitHerdrPane,
  updateHerdrSplitRatio,
} from "../../shared/herdr-workspace-types.ts";
import { createHerdrWorkspaceHost } from "./herdr-workspace.ts";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

function sampleAgent(overrides: Partial<ExternalAgentRecord>): ExternalAgentRecord {
  return {
    id: "herdr:wsl:t36",
    source: "herdr",
    machine: "wsl",
    program: "claude",
    title: "Claude Code",
    attention: "working",
    cwd: "/home/yangshuo/project/StoraGent",
    terminalId: "wsl/t36",
    updatedAt: "2026-11-28T00:00:00.000Z",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    ...overrides,
  };
}

describe("shared split-tree helpers", () => {
  it("splits, updates ratios, and removes panes cleanly", () => {
    const leafA = { kind: "leaf" as const, id: "p1", terminalId: "wsl/t1", agentId: "herdr:wsl:t1" };
    const leafB = { kind: "leaf" as const, id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" };

    const split = splitHerdrPane(leafA, "p1", "row", leafB, "s1");
    expect(split.kind).toBe("split");
    expect(collectHerdrLeafPanes(split).map((l) => l.id)).toEqual(["p1", "p2"]);

    const resized = updateHerdrSplitRatio(split, "s1", 0.35);
    expect(resized.kind === "split" && resized.ratio).toBe(0.35);

    const collapsed = removeHerdrPane(resized, "p1");
    expect(collapsed).toEqual(leafB);
  });
});

describe("createHerdrWorkspaceHost", () => {
  it("shows a phone launch in the space of its folder, and opens that folder again in the same space", async () => {
    const cwd = "/home/yangshuo/project/StoraGent";
    const agents = [
      sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", program: "antigravity", space: "wsl/sp1" }),
      sampleAgent({ id: "herdr:wsl:t2ct", terminalId: "wsl/t2ct", program: "shell", space: "wsl/sp2", cwd: cwd + "/" }),
      sampleAgent({ space: "wsl/StoraGent" }),
    ];
    const tab = (terminal: string) => ({ id: "tab-" + terminal, root: { type: "block", content: { terminal } } });
    let version = 1;
    let value: unknown = { spaces: [
      { id: "sp1", folder: cwd, color: "ansi1", tabs: [tab("t1"), tab("t2ct")] },
      { id: "sp3", folder: cwd.toLowerCase(), tabs: [] },
    ] };
    const closed: string[] = [];
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [],
        spawn: async request => {
          expect(request).toMatchObject({ space: "sp1", machine: "wsl", cwd, program: "codex" });
          return { ok: true, terminalId: "wsl/t4" };
        },
        labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: async id => { closed.push(id); return { ok: true }; },
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { version, value: structuredClone(value) } as T;
        if (method === "doc.set") {
          value = structuredClone(params.value);
          return { version: ++version } as T;
        }
        return { code: 128 } as T;
      },
    });

    const { spaces } = await host.listSpaces();
    expect(spaces.map(s => s.id)).toEqual(["wsl/sp1", "wsl/sp3"]);
    const space = spaces[0]!;
    expect(space).toMatchObject({ version: 1, color: "ansi1", cwd });
    expect(space.tabs.flatMap(t => collectHerdrLeafPanes(t.root).map(p => p.agentId))).toEqual([
      "herdr:wsl:t1", "herdr:wsl:t2ct", "herdr:wsl:t36",
    ]);
    await host.updateSpace(space.id, { version: space.version, tabs: space.tabs });
    const reopened = await host.createSpace({ machine: "wsl", cwd, program: "codex" });
    expect(reopened.id).toBe("wsl/sp1");
    expect(reopened.tabs).toHaveLength(4);
    expect((await host.listSpaces()).spaces.map(s => [s.id, s.tabs.length])).toEqual([["wsl/sp1", 4], ["wsl/sp3", 0]]);
    await host.deleteSpace(space.id);
    expect(closed.sort()).toEqual(["wsl/t1", "wsl/t2ct", "wsl/t36", "wsl/t4"]);
    expect(value).toEqual({ spaces: [{ id: "sp3", folder: cwd.toLowerCase(), tabs: [] }] });
  });

  it("starts a folder's coordinator from its template once, and keeps the one its space already has", async () => {
    const cwd = "/home/yangshuo/project/StoraGent";
    const agents = [sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", space: "wsl/sp1", cwd })];
    let version = 1;
    let value: unknown = { spaces: [{ id: "sp1", folder: cwd, tabs: [{ id: "tab-t1", root: { type: "block", content: { terminal: "t1" } } }] }] };
    const spawn = vi.fn(async () => {
      const agent = sampleAgent({ id: "herdr:wsl:t9", terminalId: "wsl/t9", space: "wsl/sp1", cwd, coordinator: true });
      agents.push(agent);
      return { ok: true, terminalId: "wsl/t9", agent };
    });
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [], spawn, announceClosing: vi.fn(), closeAgent: vi.fn(), labelAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { version, value: structuredClone(value) } as T;
        if (method === "doc.set") {
          value = structuredClone(params.value);
          return { version: ++version } as T;
        }
        return { code: 128 } as T;
      },
    });

    const first = await host.createSpace({ machine: "wsl", cwd, coordinator: "codex", model: "gpt-6.3-astra", effort: "high" });
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ template: "coordinator-codex", space: "sp1", cwd, model: "gpt-6.3-astra", effort: "high" }));
    expect(first.tabs).toHaveLength(2);
    const again = await host.createSpace({ machine: "wsl", cwd, coordinator: "claude" });
    expect(spawn).toHaveBeenCalledOnce();
    expect(again).toMatchObject({ id: "wsl/sp1", version: 2 });
    expect(again.tabs).toHaveLength(2);
  });

  it.each([["t1", "wsl/t9"], ["wsl/t1", "t9"]])("puts one terminal in another's pane whichever way the layout wrote them down: %s, %s", async (old, next) => {
    let value: unknown = { spaces: [{ id: "sp1", folder: "/work", tabs: [old, next].map((terminal, i) => ({ id: `tab${i}`, root: { type: "block", content: { terminal } } })) }] };
    const host = createHerdrWorkspaceHost({
      herdrClient: { getAgents: () => [], listAgents: async () => [], endpoint: () => ({ kind: "command", command: "x", args: [], hostKind: "win32-bridge" }), wslMachineName: "wsl" } as never,
      rpcCall: async <T,>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.set") value = structuredClone(params.value);
        return { version: 1, value: structuredClone(value) } as T;
      },
    });
    await host.replacePane("wsl/t1", "wsl/t9");
    expect((value as { spaces: { tabs: { root: unknown }[] }[] }).spaces[0]!.tabs.map(({ root }) => root)).toEqual([{ type: "block", content: { terminal: "t9" } }]);
  });

  it("replacePane clears minimized, falls back to spaceId when from is missing, and updates lastSpaces cache", async () => {
    let version = 1, state = "connected";
    let value: { spaces: Array<{ id: string; folder: string; tabs: Array<{ id: string; root: Record<string, unknown> }> }> } = {
      spaces: [{ id: "sp1", folder: "/work", tabs: [{ id: "tab0", root: { id: "p1", type: "block", minimized: true, content: { terminal: "t1" } } }] }],
    };
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        getAgents: () => [], listAgents: async () => [], listMachines: async () => [{ name: "wsl", target: "wsl.exe", state, via: true }],
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }), wslMachineName: "wsl",
      } as never,
      rpcCall: async <T,>(method: string, params: Record<string, unknown>) => {
        if (params.on !== "wsl") return { version: 1, value: { spaces: [] } } as T;
        if (method === "doc.set") { value = structuredClone(params.value) as typeof value; version += 1; }
        return { version, value: structuredClone(value) } as T;
      },
    });
    await host.listSpaces();
    await host.replacePane("wsl/t1", "wsl/t9", "wsl/sp1");
    expect(value.spaces[0]!.tabs[0]!.root).toEqual({ id: "p1", type: "block", content: { terminal: "t9" } });
    // Calling replacePane again when t1 is already gone keeps t9 in place (idempotent)
    await host.replacePane("wsl/t1", "wsl/t9", "wsl/sp1");
    expect(value.spaces[0]!.tabs).toHaveLength(1);
    // When neither from nor to is in doc, fallback mounts to into spaceId
    value.spaces[0]!.tabs = [];
    await host.replacePane("wsl/t1", "wsl/t8", "wsl/sp1");
    expect(JSON.stringify(value.spaces[0]!.tabs)).toContain('"terminal":"t8"');
    // Cached lastSpaces reflects the update even if machine goes unreachable
    state = "unreachable";
    const cached = (await host.listSpaces()).spaces.find(s => s.id === "wsl/sp1")!;
    expect(cached.tabs.flatMap(t => collectHerdrLeafPanes(t.root).map(l => [l.terminalId, Boolean(l.minimized)]))).toContainEqual(["wsl/t8", false]);
  });

  it("openSpace targets explicit spaceId among spaces sharing the same folder", async () => {
    const cwd = "/work/shared";
    const agents: ExternalAgentRecord[] = [
      sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", space: "wsl/sp1", cwd, coordinator: true }),
    ];
    let version = 1;
    let value: { spaces: Array<{ id: string; folder: string; tabs: unknown[] }> } = {
      spaces: [
        { id: "sp1", folder: cwd, tabs: [{ id: "tab1", root: { type: "block", content: { terminal: "t1" } } }] },
        { id: "sp2", folder: cwd, tabs: [] },
      ],
    };
    const spawn = vi.fn(async (req: { space?: string }) => {
      const a = sampleAgent({ id: "herdr:wsl:t2", terminalId: "wsl/t2", space: `wsl/${req.space}`, cwd, coordinator: true });
      agents.push(a);
      return { ok: true, terminalId: "wsl/t2", agent: a };
    });
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [], spawn, announceClosing: vi.fn(), closeAgent: vi.fn(), labelAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { version, value: structuredClone(value) } as T;
        if (method === "doc.set") { value = structuredClone(params.value) as typeof value; return { version: ++version } as T; }
        return { code: 128 } as T;
      },
    });
    const created = await host.createSpace({ machine: "wsl", cwd, spaceId: "wsl/sp2", coordinator: "codex" });
    expect(created.id).toBe("wsl/sp2");
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ space: "sp2", template: "coordinator-codex" }));
  });

  it("savedSpaces restores an unmounted coordinator into its space while excluding successorOf and former", async () => {
    const cwd = "/work/repo";
    const agents = [
      sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", space: "wsl/sp1", cwd, coordinator: true }),
      sampleAgent({ id: "herdr:wsl:t2", terminalId: "wsl/t2", space: "wsl/sp1", cwd, successorOf: "herdr:wsl:t1" }),
      sampleAgent({ id: "herdr:wsl:t3", terminalId: "wsl/t3", space: "wsl/sp1", cwd }),
      sampleAgent({ id: "herdr:wsl:t4", terminalId: "wsl/t4", space: "wsl/sp1", cwd }),
    ];
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [],
        getTerminal: (id: string) => id.endsWith("t3") ? { address: "t3", state: "live", labels: { "herdr.role": "former" } } as never : null,
        spawn: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(), labelAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string) => {
        if (method === "doc.get") return { version: 1, value: { spaces: [{ id: "sp1", folder: cwd, tabs: [] }] } } as T;
        return { code: 128 } as T;
      },
    });
    const { spaces } = await host.listSpaces();
    expect(spaces[0]!.tabs.flatMap(t => collectHerdrLeafPanes(t.root).map(l => l.terminalId))).toEqual(["wsl/t1"]);
  });

  it("deleteSpace cleans up orphan former terminals when no active coordinator exists", async () => {
    const cwd = "/work/repo";
    const liveAgents: ExternalAgentRecord[] = [];
    const allAgents: ExternalAgentRecord[] = [
      sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", space: "wsl/sp1", cwd, attention: "finished" }),
      sampleAgent({ id: "herdr:wsl:t2", terminalId: "wsl/t2", space: "wsl/sp2", cwd, attention: "finished" }),
    ];
    const closed: string[] = [];
    let value: unknown = { spaces: [{ id: "sp1", folder: cwd, tabs: [] }, { id: "sp2", folder: "/work/other", tabs: [] }] };
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => liveAgents,
        listAgents: async (opts?: { includeFinished?: boolean }) => opts?.includeFinished ? allAgents : liveAgents,
        listMachines: async () => [], spawn: vi.fn(), announceClosing: vi.fn(), labelAgent: vi.fn(),
        closeAgent: async (id: string) => { closed.push(id); return { ok: true }; },
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { version: 1, value: structuredClone(value) } as T;
        if (method === "doc.set") { value = structuredClone(params.value); return { version: 2 } as T; }
        return { code: 128 } as T;
      },
    });
    await host.deleteSpace("wsl/sp1");
    expect(closed).toEqual(["wsl/t1"]);
  });

  it("keeps a terminal minimized when its label names a space that is gone", async () => {
    const cwd = "/home/yangshuo/project/StoraGent";
    const agents = [
      sampleAgent({ id: "herdr:wsl:t1", terminalId: "wsl/t1", space: "wsl/sp1" }),
      sampleAgent({ id: "herdr:wsl:t2", terminalId: "wsl/t2", space: "wsl/sp2" }),
      sampleAgent({ id: "herdr:wsl:t3", terminalId: "wsl/t3", space: "wsl/elsewhere" }),
    ];
    const tab = (terminal: string) => ({ id: "tab-" + terminal, root: { type: "block", content: { terminal } } });
    let version = 1;
    let value: unknown = { spaces: [
      { id: "sp1", folder: cwd, tabs: [tab("t1"), tab("t3")] },
      { id: "elsewhere", folder: "/home/yangshuo/other", tabs: [] },
    ] };
    const labelAgent = vi.fn(async (address: string, { space }: { space?: string }) => {
      const agent = agents.find(a => a.terminalId === address)!;
      agent.space = space;
      return agent;
    });
    const host = createHerdrWorkspaceHost({
      herdrClient: {
        wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [], spawn: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(), labelAgent,
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { version, value: structuredClone(value) } as T;
        if (method === "doc.set") {
          value = structuredClone(params.value);
          return { version: ++version } as T;
        }
        return { code: 128 } as T;
      },
    });
    const space = (await host.listSpaces()).spaces.find(s => s.id === "wsl/sp1")!;
    expect(space.tabs.map(t => t.id)).toEqual(["wsl/tab-t1", "wsl/tab-t3", "wsl/tb-t2"]);
    await host.updateSpace(space.id, { version: space.version, tabs: space.tabs.slice(0, 1) });
    expect((await host.listSpaces()).spaces.find(s => s.id === "wsl/sp1")!.tabs.map(t => t.id)).toEqual(["wsl/tab-t1"]);
    expect(labelAgent).toHaveBeenCalledExactlyOnceWith("wsl/t2", { space: "wsl/sp1" });
  });

  describe("a space the person did not delete", () => {
    const tab = (terminal: string) => ({ id: "tab-" + terminal, root: { type: "block", content: { terminal } } });
    /** t1 works in /work/a, t2 in /work/b. */
    function twoTerminals(spaces: unknown[]) {
      const agents = [["t1", "/work/a", "wsl/a"], ["t2", "/work/b", "wsl/b"]].map(([t, cwd, space]) =>
        sampleAgent({ id: `herdr:wsl:${t}`, terminalId: `wsl/${t}`, cwd, space }));
      const doc = { version: 1, value: { spaces } as { spaces: Array<Record<string, unknown>> } };
      const host = createHerdrWorkspaceHost({
        herdrClient: {
          wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
          getAgents: () => agents, listAgents: async () => agents, listMachines: async () => [], announceClosing: vi.fn(), closeAgent: vi.fn(async () => ({ ok: true })),
          spawn: vi.fn(async () => ({ ok: true, terminalId: "wsl/t9" })), labelAgent: vi.fn(),
        },
        rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
          if (method === "doc.get") return structuredClone(doc) as T;
          if (method === "doc.set") {
            doc.value = structuredClone(params.value) as typeof doc.value;
            return { version: ++doc.version } as T;
          }
          return { code: 128 } as T;
        },
      });
      const shown = async () => (await host.listSpaces()).spaces.map(s =>
        [s.id, s.cwd, s.tabs.flatMap(t => collectHerdrLeafPanes(t.root).map(p => p.terminalId))]);
      return { host, agents, doc, shown };
    }

    it("stays with a terminal of another space's folder in it, moved into it while empty", async () => {
      const { host, agents, doc, shown } = twoTerminals([
        { id: "a", folder: "/work/a", tabs: [tab("t1")] }, { id: "b", folder: "/work/b", tabs: [tab("t2")] }, { id: "e", folder: "/work/e", tabs: [] },
      ]);
      const [a, , e] = (await host.listSpaces()).spaces;
      await host.updateSpace(e!.id, { version: e!.version, tabs: a!.tabs });
      agents[0]!.space = "wsl/e";
      await host.updateSpace(a!.id, { version: e!.version! + 1, tabs: [] });
      expect(await shown()).toEqual([["wsl/a", "/work/a", []], ["wsl/b", "/work/b", ["wsl/t2"]], ["wsl/e", "/work/e", ["wsl/t1"]]]);
      expect(doc.value.spaces.map(s => s.id)).toEqual(["a", "b", "e"]);
    });

    it("saves a split with its minimized panes, giving every part back under the id it was saved with", async () => {
      const { host } = twoTerminals([{ id: "a", folder: "/work/a", tabs: [] }]);
      const pane = (id: string, minimized?: true) => ({ kind: "leaf" as const, id: `wsl/p-${id}`, terminalId: `wsl/${id}`, agentId: `herdr:wsl:${id}`, viewMode: "terminal" as const, ...(minimized ? { minimized } : {}) });
      const root = { kind: "split" as const, id: "wsl/s", direction: "row" as const, ratio: 0.3, first: pane("t1", true), second: pane("t2") };
      const [space] = (await host.listSpaces()).spaces;
      await host.updateSpace(space!.id, { version: space!.version, tabs: [{ id: "wsl/tab", title: "", root }, { id: "wsl/lone", title: "", root: pane("t3") }] });
      expect((await host.listSpaces()).spaces[0]!.tabs.map((tab) => tab.root)).toEqual([root, pane("t3")]);
      expect([await host.isInSplit("wsl/t1"), await host.isInSplit("wsl/t2"), await host.isInSplit("wsl/t3"), await host.isInSplit("t1"), await host.isInSplit("t3")]).toEqual([true, true, false, true, false]);
      await host.removeTerminal("wsl/t2");
      expect((await host.listSpaces()).spaces[0]!.tabs[0]!.root).toEqual(pane("t1", true));
    });

    it("keeps its folder and the terminals moved into it when its own terminal is closed", async () => {
      const { host, agents, shown } = twoTerminals([{ id: "a", folder: "/work/a", tabs: [] }, { id: "b", folder: "/work/b", tabs: [tab("t2"), tab("t1")] }]);
      agents.splice(1, 1);
      await host.removeTerminal("wsl/t2");
      expect(await shown()).toEqual([["wsl/a", "/work/a", []], ["wsl/b", "/work/b", ["wsl/t1"]]]);
    });

    it("saves the folder of an older space that has none, before a terminal from elsewhere can stand for it", async () => {
      const { host, agents, shown } = twoTerminals([{ id: "a", folder: "/work/a", tabs: [tab("t1")] }, { id: "b", tabs: [tab("t2")] }]);
      const [a, b] = (await host.listSpaces()).spaces;
      await host.updateSpace(b!.id, { version: b!.version, tabs: [...b!.tabs, ...a!.tabs] });
      agents.splice(1, 1);
      await host.removeTerminal("wsl/t2");
      expect((await shown())[1]).toEqual(["wsl/b", "/work/b", ["wsl/t1"]]);
    });

    it("is not merged with another of the same folder, nor deleted with it", async () => {
      const { host, shown } = twoTerminals([{ id: "a", folder: "/work/a", tabs: [tab("t1")] }, { id: "b", folder: "/work/a", tabs: [] }]);
      expect((await shown()).map(([id]) => id)).toEqual(["wsl/a", "wsl/b"]);
      await host.deleteSpace("wsl/a");
      expect((await shown()).map(([id]) => id)).toEqual(["wsl/b"]);
    });

    it("is found by its own folder when one is opened there, not by the folder of a terminal in it", async () => {
      const { host, shown } = twoTerminals([{ id: "a", folder: "/work/a", tabs: [tab("t2")] }, { id: "b", folder: "/work/b", tabs: [tab("t1")] }]);
      expect((await host.createSpace({ machine: "wsl", cwd: "/work/b" })).id).toBe("wsl/b");
      expect((await shown()).map(([, , terminals]) => terminals)).toEqual([["wsl/t2"], ["wsl/t1", "wsl/t9"]]);
    });
  });

  it("cleans up only an uncommitted launch and reuses its verified worktree on retry", async () => {
    const closeAgent = vi.fn(async () => ({ ok: true }));
    const worktree = "/home/test/.herdr/worktrees/repo/feature";
    let adds = 0, attempts = 0;
    let doc: unknown = { spaces: [] };
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl",
        endpoint: () => ({ kind: "socket", path: "", hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [], listMachines: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent,
        spawn: async () => ({ ok: true, terminalId: "wsl/t" + ++attempts }),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { value: doc, version: 1 } as T;
        if (method === "doc.set") {
          if (attempts === 2) doc = params.value;
          throw new Error("write failed");
        }
        const args = params.argv as string[];
        if (args.includes("add") && ++adds > 1) throw new Error("duplicate worktree");
        const out = args[0] === "sh" ? "/home/test" : args.includes("--git-common-dir") ? "/repo/.git"
          : args.includes("--show-toplevel") ? "/repo" : args.includes("list") && adds
            ? `worktree ${worktree}\0HEAD abc\0branch refs/heads/feature\0\0` : "";
        return { code: 0, stdout: b64(out) } as T;
      },
    });
    const request = { cwd: "/repo", branch: "feature", program: "codex", task: "task" };
    await expect(host.createWorktreeSpace(request)).rejects.toThrow("write failed");
    expect.soft(closeAgent).toHaveBeenCalledWith("wsl/t1");
    expect(await host.createWorktreeSpace(request)).toMatchObject({ ok: true, worktreePath: worktree });
    expect(closeAgent).toHaveBeenCalledOnce();
    expect(adds).toBe(1);
  });

  it("reads each space's branch with one Git command", async () => {
    const git: string[][] = [];
    const heads: Record<string, { code: number; stdout?: string }> = { "/main": { code: 0, stdout: "main\n" }, "/loose": { code: 1 }, "/plain": { code: 128 } };
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "wsl-local" }),
        getAgents: () => [], listAgents: async () => [], listMachines: async () => [], spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn() },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { value: { spaces: Object.keys(heads).map((folder, i) => ({ id: `sp${i}`, name: folder.slice(1), folder, tabs: [] })) }, version: 1 } as T;
        git.push(params.argv as string[]);
        const head = heads[String(params.cwd)]!;
        return { code: head.code, stdout: b64(head.stdout ?? "") } as T;
      },
    });
    const { spaces } = await host.listSpaces();
    expect(spaces.map((s) => [s.cwd, s.branch, s.detached ?? false])).toEqual([["/main", "main", false], ["/loose", "detached", true], ["/plain", undefined, false]]);
    expect(git).toHaveLength(3);
  });

  it("reads remote paths on the selected machine without overwriting local files", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "herdr-remote-"));
    const path = "src.ts";
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "win32-bridge" }), getAgents: vi.fn(), listAgents: vi.fn(), listMachines: vi.fn(), spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn() },
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        expect(method).toBe("file.read");
        expect(params).toMatchObject({ on: "gpu-box", cwd, path });
        return { text: "remote" } as T;
      },
    });
    try {
      await writeFile(join(cwd, path), "local");
      const file = { machine: "gpu-box", cwd, path };
      expect.soft((await host.readFileContent(file)).content).toBe("remote");
      expect.soft((await host.readFileContent({ ...file, path: join(cwd, path) })).content).toBe("remote");
      await expect.soft(host.writeFileContent({ ...file, base: "local", content: "oops" })).rejects.toMatchObject({ status: 400 });
      expect(await readFile(join(cwd, path), "utf8")).toBe("local");
    } finally {
      await rm(cwd, { recursive: true });
    }
  });

  it("reads and saves files on this computer's WSL when herdr gives it its own name", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "herdr-wsl-named-"));
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "ubuntu", endpoint: () => ({ kind: "socket", path: "", hostKind: "win32-bridge" }), getAgents: vi.fn(), listAgents: vi.fn(), listMachines: vi.fn(), spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn() },
      rpcCall: async (method: string) => { throw new Error(`unexpected ${method}`); },
    });
    try {
      await writeFile(join(cwd, "AGENTS.md"), "rules");
      const file = { machine: "ubuntu", cwd, path: "AGENTS.md" };
      expect.soft(await host.writeFileContent({ ...file, base: "rules", content: "new rules" })).toMatchObject({ ok: true });
      expect.soft((await host.readFileContent(file)).content).toBe("new rules");
      expect(await host.inspectProjectContext({ machine: "ubuntu", cwd })).toMatchObject({ contextFiles: ["AGENTS.md"] });
    } finally {
      await rm(cwd, { recursive: true });
    }
  });

  it("saves the coordinator's rules in their one place, beside what stood there before", async () => {
    const home = await mkdtemp(join(tmpdir(), "herdr-rules-"));
    const rules = join(home, ".config", "herdr-core", "coordinator.md");
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl", endpoint: () => ({ kind: "socket", path: "", hostKind: "win32-bridge" }), getAgents: vi.fn(), listAgents: vi.fn(), listMachines: vi.fn(), spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn() },
      rpcCall: async <T>() => ({ code: 0, stdout: Buffer.from(home).toString("base64"), stderr: "" }) as T,
    });
    try {
      await mkdir(dirname(rules), { recursive: true });
      await writeFile(rules, "first");
      await host.writeCoordinatorRules({ machine: "wsl", base: "first", content: "second" });
      expect([await readFile(rules, "utf8"), await readFile(`${rules}.previous`, "utf8")]).toEqual(["second", "first"]);
      await expect(host.writeCoordinatorRules({ machine: "wsl", base: "first", content: "third" })).rejects.toMatchObject({ status: 409 });
      expect([await readFile(rules, "utf8"), await readFile(`${rules}.previous`, "utf8")]).toEqual(["second", "first"]);
      await expect(host.writeCoordinatorRules({ machine: "gpu-box", base: "second", content: "third" })).rejects.toMatchObject({ status: 400 });
    } finally {
      await rm(home, { recursive: true });
    }
  });

  it("keeps a machine's last spaces while it does not answer or is not connected, and drops them once it is removed", async () => {
    let wslDoc = { version: 7, value: { spaces: [{ id: "sp1", name: "wiki", folder: "/wiki", tabs: [] }, { id: "sp2", name: "blog", folder: "/blog", tabs: [] }] } };
    let failDoc = false, failMachines = false, removed = false, wslState = "connected";
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl",
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [],
        listMachines: async () => {
          if (failMachines) throw new Error("machine.list timed out");
          return removed ? [] : [{ name: "wsl", target: "wsl.exe", state: wslState, via: true }];
        },
        spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (method === "doc.set") { wslDoc = { version: wslDoc.version + 1, value: params.value as typeof wslDoc.value }; return { version: wslDoc.version } as T; }
        if (method !== "doc.get") throw new Error(`unexpected ${method}`);
        if (params.on !== "wsl") return { version: 1, value: { spaces: [] } } as T;
        if (wslState !== "connected") throw new Error("wsl was asked while it is down");
        if (failDoc) throw new Error("doc.get timed out");
        return structuredClone(wslDoc) as T;
      },
    } as never);
    const names = async () => (await host.listSpaces()).spaces.map((space) => `${space.machine}:${space.name}`);

    const both = ["wsl:wiki", "wsl:blog"];
    expect(await names()).toEqual(both);
    failDoc = true;
    expect(await names(), "WSL's document did not answer this time").toEqual(both);
    failDoc = false; failMachines = true;
    expect(await names(), "herdr's machine list did not answer this time").toEqual(both);
    failMachines = false; wslState = "unreachable";
    expect(await names(), "WSL is down").toEqual(both);
    wslState = "connected";
    await host.deleteSpace("wsl/sp2");
    wslState = "unreachable";
    expect(await names(), "WSL is down, and one was closed just before").toEqual(["wsl:wiki"]);
    wslState = "connected";
    expect(await names(), "WSL is back").toEqual(["wsl:wiki"]);
    removed = true;
    expect(await names(), "WSL was removed from herdr").toEqual([]);
  });

  it("no longer shows a terminal that was removed just before its machine went down", async () => {
    const pane = (terminal: string) => ({ id: `pane-${terminal}`, type: "block", content: { terminal } });
    let state = "connected", doc: { version: number; value: unknown } = { version: 1, value: { spaces: [{ id: "sp1", name: "wiki", folder: "/wiki", tabs: [
      { id: "split", root: { id: "row", type: "row", children: [pane("t1"), pane("t2")] } }, { id: "alone", root: pane("t3") },
    ] }] } };
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl", endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [], listMachines: async () => [{ name: "wsl", target: "wsl.exe", state, via: true }],
        spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (params.on !== "wsl") return { version: 1, value: { spaces: [] } } as T;
        if (method === "doc.set") doc = { version: doc.version + 1, value: params.value };
        return structuredClone(doc) as T;
      },
    } as never);
    const shown = async () => (await host.listSpaces()).spaces.flatMap(({ tabs }) => tabs.map(({ root }) => collectHerdrLeafPanes(root).map(({ terminalId }) => terminalId)));
    expect(await shown()).toEqual([["wsl/t1", "wsl/t2"], ["wsl/t3"]]);
    await host.removeTerminal("wsl/t1");
    await host.removeTerminal("wsl/t3");
    state = "unreachable";
    expect(await shown()).toEqual([["wsl/t2"]]);
  });

  it("reconstructs real Win + WSL Spaces/Tabs/Splits from doc.get(herdr-app), preserves unknown fields on update, and detects detached git HEAD", async () => {
    const docs = new Map<string, { version: number; value: unknown }>([
      [
        "local",
        {
          version: 2,
          value: {
            spaces: [
              {
                id: "sp-win",
                name: "",
                folder: "C:\\Users\\admin",
                tabs: [
                  {
                    id: "tb-win",
                    name: "~",
                    root: {
                      id: "tb-win",
                      type: "row",
                      children: [{ id: "p-win", type: "block", content: { terminal: "t1" } }],
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
      [
        "wsl",
        {
          version: 274,
          value: {
            spaces: [
              {
                id: "sp210",
                name: "storagent 子代理",
                folder: "/home/yangshuo/project/StoraGent",
                color: "ansi5",
                extraFutureField: { pinned: true },
                tabs: [
                  {
                    id: "tb1",
                    name: "Antigravity",
                    root: {
                      id: "tb1",
                      type: "row",
                      children: [{ id: "p1", type: "block", content: { terminal: "t2t" } }],
                    },
                  },
                ],
              },
              {
                id: "sp62a",
                name: "",
                folder: "",
                tabs: [
                  {
                    id: "tb2",
                    name: "Conformer-search 合并后审查计划",
                    root: {
                      id: "tb2",
                      type: "row",
                      children: [
                        { id: "p2", type: "block", size: { weight: 0.44 }, content: { terminal: "t36" } },
                        { id: "p3", type: "block", size: { weight: 0.56 }, content: { terminal: "t3f" } },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);

    const agents: ExternalAgentRecord[] = [
      sampleAgent({ id: "herdr:win32:t1", machine: "win32", terminalId: "t1", cwd: "C:\\Users\\admin" }),
      sampleAgent({ id: "herdr:wsl:t2t", terminalId: "wsl/t2t", cwd: "/home/yangshuo/.herdr/worktrees/StoraGent/fix-1" }),
      sampleAgent({ id: "herdr:wsl:t36", terminalId: "wsl/t36", cwd: "/home/yangshuo/project/StoraGent" }),
      sampleAgent({ id: "herdr:wsl:t3f", terminalId: "wsl/t3f", cwd: "/home/yangshuo/project/StoraGent" }),
    ];

    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl",
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => agents, listAgents: async () => agents,
        listMachines: async () => [
          { name: "wsl", target: "wsl.exe", state: "connected", via: true },
        ],
        spawn: vi.fn(async () => ({
          ok: true,
          terminalId: "wsl/t99",
          agent: sampleAgent({ id: "herdr:wsl:t99", terminalId: "wsl/t99", cwd: "/home/yangshuo/.herdr/worktrees/StoraGent/feat-ui" }),
        })),
        labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(async () => ({ ok: true })),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (method === "doc.get") {
          const slot = docs.get(typeof params.on === "string" ? params.on : "local")!;
          return structuredClone(slot) as T;
        }
        if (method === "doc.set") {
          const key = typeof params.on === "string" ? params.on : "local";
          const slot = docs.get(key)!;
          if (params.version !== slot.version) {
            throw Object.assign(new Error("conflict"), { kind: "conflict" });
          }
          slot.version += 1;
          slot.value = structuredClone(params.value);
          return { version: slot.version } as T;
        }
        if (method === "machine.exec") {
          const argv = params.argv as string[];
          const cwd = String(params.cwd ?? "");
          if (argv[0] === "git") {
            if (cwd.startsWith("C:\\")) return { code: 128, stdout: "", stderr: b64("fatal: not a git repository") } as T;
            if (argv.includes("--show-toplevel")) return { code: 0, stdout: b64(`${cwd}\n`), stderr: "" } as T;
            if (argv.includes("--git-common-dir")) return { code: 0, stdout: b64("/home/yangshuo/project/StoraGent/.git\n"), stderr: "" } as T;
            if (argv.includes("symbolic-ref")) return { code: 1, stdout: "", stderr: "" } as T; // detached HEAD!
            if (argv.includes("rev-list")) return { code: 0, stdout: b64("2\t1\n"), stderr: "" } as T;
            if (argv.includes("show-ref")) return { code: 1, stdout: "", stderr: "" } as T;
            if (argv.includes("worktree")) return { code: 0, stdout: "", stderr: "" } as T;
          }
          if (argv[0] === "sh" && String(argv[2]).includes("$HOME")) {
            return { code: 0, stdout: b64("/home/yangshuo"), stderr: "" } as T;
          }
          return { code: 0, stdout: "", stderr: "" } as T;
        }
        throw new Error(`Unexpected RPC ${method}`);
      },
    });

    const snap = await host.listSpaces();
    expect(snap.spaces.map((s) => [s.machine, s.name, s.detached ?? false])).toEqual([
      ["win32", "~", false],
      ["wsl", "storagent 子代理", true],
      ["wsl", "StoraGent", true],
    ]);

    // Verify 2-pane split ratio & qualified IDs on sp62a ("StoraGent")
    const splitSpace = snap.spaces[2]!;
    expect(splitSpace.tabs[0]?.root.kind).toBe("split");
    if (splitSpace.tabs[0]?.root.kind === "split") {
      expect(splitSpace.tabs[0].root.ratio).toBeCloseTo(0.44, 2);
      expect(collectHerdrLeafPanes(splitSpace.tabs[0].root).map((p) => p.agentId)).toEqual([
        "herdr:wsl:t36",
        "herdr:wsl:t3f",
      ]);
    }

    // Update space preserves unknown extraFutureField and strips wsl/ prefixes in doc.set
    await host.updateSpace("wsl/sp210", { name: "StoraGent Core" });
    const savedWsl = docs.get("wsl")!.value as { spaces: Array<Record<string, unknown>> };
    expect(savedWsl.spaces[0]).toMatchObject({
      id: "sp210",
      name: "StoraGent Core",
      extraFutureField: { pinned: true },
    });

    // Create worktree space runs git worktree add -b and appends Space
    const wt = await host.createWorktreeSpace({
      machine: "wsl",
      cwd: "/home/yangshuo/project/StoraGent",
      branch: "feat/ui-unify",
    });
    expect(wt.ok).toBe(true);
    expect(wt.worktreePath).toBe("/home/yangshuo/.herdr/worktrees/StoraGent/feat-ui-unify");
  });

  it("lists directories with git badges, reads files capped at maxBytes, and computes git changes & diffs", async () => {
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl",
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [],
        listMachines: async () => [],
        spawn: vi.fn(),
        labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (method === "file.read") {
          return { text: "export const x = 1;\nexport const y = 2;\n", first: 1, last: 2, lines: 2 } as T;
        }
        if (method === "machine.exec") {
          const argv = params.argv as string[];
          if (argv[0] === "sh") {
            return {
              code: 0,
              stdout: b64(["d", "0", "src", "f", "42", "README.md", "f", "12", ".env", ""].join("\0")),
              stderr: "",
            } as T;
          }
          if (argv[0] === "git") {
            if (argv.includes("--show-toplevel")) return { code: 0, stdout: b64("/repo\n"), stderr: "" } as T;
            if (argv.includes("--git-common-dir")) return { code: 0, stdout: b64("/repo/.git\n"), stderr: "" } as T;
            if (argv.includes("symbolic-ref")) return { code: 0, stdout: b64("refs/heads/main\n"), stderr: "" } as T;
            if (argv.includes("rev-list")) return { code: 0, stdout: b64("1\t0\n"), stderr: "" } as T;
            if (argv.includes("--verify")) return { code: 0, stdout: b64("abc123\n"), stderr: "" } as T;
            if (argv.includes("status")) return { code: 0, stdout: b64(" M README.md\0?? notes.txt\0?? src/new.ts\0"), stderr: "" } as T;
            if (argv.includes("check-ignore")) return { code: 0, stdout: b64(".env\n"), stderr: "" } as T;
            if (argv.includes("--numstat")) return { code: 0, stdout: b64("5\t2\tREADME.md\0"), stderr: "" } as T;
            if (argv.includes("ls-files")) {
              const target = argv.at(-1);
              return { code: target === "README.md" ? 0 : 1, stdout: "", stderr: "" } as T;
            }
            if (argv.includes("diff")) {
              if (argv.includes("--cached") && argv.at(-1) === "gone.txt") return { code: 0, stdout: b64("--- a/gone.txt\n+++ /dev/null\n-old\n") } as T;
              return { code: 0, stdout: b64("--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n-old\n+new1\n+new2\n"), stderr: "" } as T;
            }
          }
        }
        throw new Error(`Unexpected RPC ${method}`);
      },
    });

    const dirHiddenExcluded = await host.listDirectory({ machine: "wsl", cwd: "/repo", includeHidden: false });
    expect(dirHiddenExcluded.entries).toEqual([
      { name: "src", path: "src", isDir: true, hidden: false, gitStatus: "U" },
      { name: "README.md", path: "README.md", isDir: false, hidden: false, size: 42, gitStatus: "M" },
    ]);
    const dirWithHidden = await host.listDirectory({ machine: "wsl", cwd: "/repo", includeHidden: true });
    expect(dirWithHidden.entries.find((e) => e.name === ".env")).toEqual({ name: ".env", path: ".env", isDir: false, hidden: true, size: 12, ignored: true });

    const fileRes = await host.readFileContent({ machine: "wsl", cwd: "/repo", path: "src/index.ts" });
    expect(fileRes.binary).toBe(false);
    expect(fileRes.content).toContain("export const x = 1;");

    const status = await host.getGitChanges({ machine: "wsl", cwd: "/repo" });
    expect(status).toMatchObject({
      isRepo: true,
      branch: "main",
      detached: false,
      ahead: 1,
      behind: 0,
    });
    expect(status.changes).toEqual([
      { path: "README.md", group: "workingTree", status: "M" },
      { path: "notes.txt", group: "workingTree", status: "U" },
      { path: "src/new.ts", group: "workingTree", status: "U" },
    ]);

    const deleted = await host.getGitDiff({ machine: "wsl", cwd: "/repo", path: "gone.txt", group: "index" });
    expect(deleted).toMatchObject({ additions: 0, deletions: 1 });

    const trackedDiff = await host.getGitDiff({ machine: "wsl", cwd: "/repo", path: "README.md" });
    expect(trackedDiff).toMatchObject({ additions: 2, deletions: 1, binary: false });

    const untrackedDiff = await host.getGitDiff({ machine: "wsl", cwd: "/repo", path: "notes.txt" });
    expect(untrackedDiff.diff).toContain("+++ b/notes.txt");
    expect(untrackedDiff.additions).toBe(2);
  });

  it("strips duplicate cwd prefixes on path and expands ~ / ~/... across win32 and wsl", async () => {
    const seenExecs: Array<{ argv: string[]; cwd?: string }> = [];
    const seenFileReads: Array<{ path: string; cwd?: string }> = [];

    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "wsl",
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [],
        listMachines: async () => [],
        spawn: vi.fn(),
        labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (method === "file.read") {
          seenFileReads.push({ path: String(params.path), cwd: params.cwd as string | undefined });
          return { text: "hello world\n", first: 1, last: 1, lines: 1 } as T;
        }
        if (method === "machine.exec") {
          const argv = params.argv as string[];
          seenExecs.push({ argv, cwd: params.cwd as string | undefined });
          if (argv[0] === "sh" && String(argv[2]).includes('printf %s "$HOME"')) {
            return { code: 0, stdout: b64("/home/yangshuo"), stderr: "" } as T;
          }
          if (argv[0] === "sh") {
            return { code: 0, stdout: b64(["d", "0", "src", "f", "18", "main.ts", ""].join("\0")), stderr: "" } as T;
          }
          if (argv[0] === "powershell.exe") {
            return { code: 0, stdout: b64(JSON.stringify([{ name: "Desktop", isDir: true, size: 0 }])), stderr: "" } as T;
          }
          return { code: 128, stdout: "", stderr: b64("fatal: not a git repository") } as T;
        }
        throw new Error(`Unexpected RPC ${method}`);
      },
    });

    // 1. Passing path === cwd or path starting with cwd + "/" must NOT double-join cwd + path
    const sameRoot = await host.listDirectory({
      machine: "wsl",
      cwd: "/home/yangshuo/project/StoraGent",
      path: "/home/yangshuo/project/StoraGent",
    });
    expect(sameRoot.path).toBe("");
    const shRootCall = seenExecs.find((c) => c.argv[0] === "sh" && c.argv[3] === "files");
    expect(shRootCall?.argv[4]).toBe("/home/yangshuo/project/StoraGent");

    seenExecs.length = 0;
    const subDir = await host.listDirectory({
      machine: "wsl",
      cwd: "/home/yangshuo/project/StoraGent",
      path: "/home/yangshuo/project/StoraGent/packages/core",
    });
    expect(subDir.path).toBe("packages/core");
    expect(subDir.entries[1]?.path).toBe("packages/core/main.ts");
    const shSubCall = seenExecs.find((c) => c.argv[0] === "sh" && c.argv[3] === "files");
    expect(shSubCall?.argv[4]).toBe("/home/yangshuo/project/StoraGent/packages/core");

    // 2. readFileContent also strips duplicate cwd prefix
    await host.readFileContent({
      machine: "wsl",
      cwd: "/home/yangshuo/project/StoraGent",
      path: "/home/yangshuo/project/StoraGent/src/app.ts",
    });
    expect(seenFileReads.at(-1)).toEqual({
      cwd: "/home/yangshuo/project/StoraGent",
      path: "src/app.ts",
    });

    // 3. Tilde ("~" and "~/...") expansion on wsl and win32
    seenExecs.length = 0;
    const wslHomeDir = await host.listDirectory({ machine: "wsl", cwd: "~/project", path: "~/project" });
    expect(wslHomeDir.cwd).toBe("/home/yangshuo/project");
    expect(wslHomeDir.path).toBe("");

    const winHomeDir = await host.listDirectory({ machine: "win32", cwd: "~" });
    expect(winHomeDir.cwd).not.toBe("~");
    expect(winHomeDir.entries[0]?.name).toBe("Desktop");
    const psCall = seenExecs.find((c) => c.argv[0] === "powershell.exe");
    expect(psCall?.argv[3]).not.toContain("LiteralPath '~'");

    const homeGit = await host.getGitChanges({ machine: "wsl", cwd: "~" });
    expect(homeGit.isRepo).toBe(false);
    const gitHomeCall = seenExecs.find((c) => c.argv[0] === "git" && c.cwd === "/home/yangshuo");
    expect(gitHomeCall).toBeDefined();
  });
});

describe("a Git read that failed or was clipped", () => {
  const gitHost = (git: (argv: string[]) => { code: number; stdout?: string; stderr?: string }) => createHerdrWorkspaceHost({
    herdrClient: { wslMachineName: "wsl",
      endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
      getAgents: () => [], listAgents: async () => [], listMachines: async () => [], spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
    },
    rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      const argv = params.argv as string[];
      if (method !== "machine.exec" || argv[0] !== "git") throw new Error(`Unexpected RPC ${method}`);
      const { code, stdout = "", stderr = "" } = argv.includes("--show-toplevel") ? { code: 0, stdout: "/repo\n" }
        : argv.includes("--git-common-dir") ? { code: 0, stdout: "/repo/.git\n" }
        : argv.includes("symbolic-ref") ? { code: 0, stdout: "refs/heads/main\n" }
        : argv.includes("--verify") ? { code: 0, stdout: "abc123\n" }
        : argv.includes("ls-files") ? { code: 0 }
        : git(argv);
      return { code, stdout: b64(stdout), stderr: b64(stderr) } as T;
    },
  });

  it("is an error, not an empty change list", async () => {
    const host = gitHost((argv) => argv.includes("status") ? { code: 128, stderr: "fatal: index file corrupt" } : { code: 0 });
    await expect(host.getGitChanges({ machine: "wsl", cwd: "/repo" })).rejects.toThrow("fatal: index file corrupt");
  });

  it("is an error, not an empty diff", async () => {
    const host = gitHost(() => ({ code: 128, stderr: "fatal: bad object" }));
    await expect(host.getGitDiff({ machine: "wsl", cwd: "/repo", path: "a.txt" })).rejects.toThrow("fatal: bad object");
  });

  it("counts a clipped diff's additions over the whole diff", async () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `+line ${i} of the new text`);
    const host = gitHost(() => ({ code: 0, stdout: ["--- a/a.txt", "+++ b/a.txt", "@@ -0,0 +1,20000 @@", ...lines, ""].join("\n") }));
    const diff = await host.getGitDiff({ machine: "wsl", cwd: "/repo", path: "a.txt" });
    expect(diff).toMatchObject({ truncated: true, additions: 20_000, deletions: 0 });
  });
});

describe("a coordinator's list", () => {
  type Ran = { code: number; stdout?: string; stderr?: string };
  const listHost = (answer: Ran | ((params: { argv: string[] }) => Ran)) => {
    const calls: Record<string, unknown>[] = [];
    const host = createHerdrWorkspaceHost({
      herdrClient: { wslMachineName: "Ubuntu",
        endpoint: () => ({ kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }),
        getAgents: () => [], listAgents: async () => [], listMachines: async () => [], spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(),
      },
      rpcCall: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
        if (method !== "machine.exec") throw new Error(`Unexpected RPC ${method}`);
        calls.push(params);
        const read = typeof answer === "function" ? answer(params as { argv: string[] }) : answer;
        return { code: read.code, stdout: b64(read.stdout ?? ""), stderr: b64(read.stderr ?? "") } as T;
      },
    });
    return { host, calls };
  };

  it("is read on the coordinator's own machine with the moment it was written, to the millisecond", async () => {
    const { host, calls } = listHost({ code: 0, stdout: "1798370040.132\n37\n# 目标\n- [排队] 换图\n" });
    expect(await host.readCoordinatorList({ machine: "Ubuntu", space: "sp1" })).toEqual({ text: "# 目标\n- [排队] 换图\n", writtenAt: 1798370040132, archived: 37 });
    expect(calls[0]).toMatchObject({ on: "Ubuntu" });
    expect((calls[0]!.argv as string[]).slice(-2)).toEqual(["sh", "sp1"]);
    expect(await listHost({ code: 0, stdout: "1798370040.132\n\n- [排队] 换图\n" }).host.readCoordinatorList({ machine: "wsl", space: "sp1" }), "with nothing moved out of it").toMatchObject({ text: "- [排队] 换图\n", archived: 0 });
  });

  it("has the jobs of a registered space beside it, without what is only between the program and its workers", async () => {
    const home = mkdtempSync(join(tmpdir(), "omb-items-")), folder = join(home, ".local/share/herdr-coordinator"), at = { machine: "wsl", space: "sp1" };
    mkdirSync(folder, { recursive: true });
    const { host } = listHost(({ argv }) => {
      const { status, stdout, stderr } = spawnSync(argv[0]!, argv.slice(1), { env: { ...process.env, HOME: home }, encoding: "utf8" });
      return { code: status!, stdout, stderr };
    });
    expect(await host.readFlowItems(at), "a space that is not registered").toBeUndefined();
    const item = {
      id: "W1", title: "换图标", topic: "页面", kind: "ui", state: "reviewing", goal: "把图标换成新的", dirs: ["src/"], keep: "别的页面不变", accept: "图标是新的",
      asked: { answers: [{ question: "哪个颜色？", answer: "蓝色" }] }, approved: "就照第二张图", textOnly: false, skills: ["impeccable"], docs: ["DESIGN.md"],
      writer: "claude", reviewer: "claude", sameEngine: true, round: 1, cap: 2, branch: "flow/w1", worktree: "/repo/.worktrees/w1", commit: "abc",
      runs: [{ n: 1, role: "write", engine: "claude", terminal: "t1", state: "reported", at: 1, endedAt: 2 }], report: { summary: "换好了", checks: ["看了 → 是新的"], decided: ["用了圆角"], shots: ["/shots/W1.1-1.png"], at: 2 },
      reviews: [{ verdict: "fail", findings: "太小", round: 0, engine: "claude", sameEngine: true, at: 3 }], notes: ["只改图标"], outside: ["登录页的图标也旧了"], history: [{ at: 1, state: "writing" }], createdAt: 1, updatedAt: 3,
    };
    writeFileSync(join(folder, "sp1.items.json"), JSON.stringify({ repo: "/repo", base: "main", items: [{ ...item, cause: "cap", out: [], runs: [{ ...item.runs[0], sent: true, name: "w1-write-1" }] }] }));
    expect(await host.readFlowItems(at)).toEqual([item]);
    writeFileSync(join(folder, "sp1.items.json"), "{");
    await expect(host.readFlowItems(at)).rejects.toThrow();
    rmSync(home, { recursive: true, force: true });
  });

  it("is set aside and taken back by the shell that really runs, and never over a list written since", async () => {
    const home = mkdtempSync(join(tmpdir(), "omb-list-")), folder = join(home, ".local/share/herdr-coordinator");
    mkdirSync(folder, { recursive: true });
    const { host } = listHost(({ argv }) => {
      const { status, stdout, stderr } = spawnSync(argv[0]!, argv.slice(1), { env: { ...process.env, HOME: home }, encoding: "utf8" });
      return { code: status!, stdout, stderr };
    });
    const at = { machine: "wsl", space: "sp1" };
    writeFileSync(join(folder, "sp1.md"), "- [排队] 换图\n");
    writeFileSync(join(folder, "sp1.done.md"), "- [已完成 12-20] 选域名\n## 决定\n- 先不推送\n");
    expect(await host.readCoordinatorList(at)).toMatchObject({ text: "- [排队] 换图\n", archived: 2 });
    expect(await host.readCoordinatorArchive(at)).toContain("选域名");
    await host.moveCoordinatorList({ ...at, stamp: 5 });
    expect(await host.readCoordinatorList(at)).toBeNull();
    expect(readdirSync(folder).toSorted()).toEqual(["sp1.5.md", "sp1.done.md"]);
    await host.moveCoordinatorList({ ...at, stamp: 5, back: true });
    expect(await host.readCoordinatorList(at)).toMatchObject({ text: "- [排队] 换图\n" });
    await host.moveCoordinatorList({ ...at, stamp: 6 });
    writeFileSync(join(folder, "sp1.md"), "- [排队] 新的\n");
    await expect(host.moveCoordinatorList({ ...at, stamp: 6, back: true })).rejects.toThrow();
    expect(await host.readCoordinatorList(at)).toMatchObject({ text: "- [排队] 新的\n" });
    rmSync(home, { recursive: true, force: true });
  });

  it("is none where the coordinator keeps none, and an error when it cannot be read", async () => {
    expect(await listHost({ code: 44 }).host.readCoordinatorList({ machine: "wsl", space: "sp1" })).toBeNull();
    await expect(listHost({ code: 1, stderr: "Permission denied" }).host.readCoordinatorList({ machine: "wsl", space: "sp1" })).rejects.toThrow("Permission denied");
    await expect(listHost({ code: 0, stdout: "not a time" }).host.readCoordinatorList({ machine: "wsl", space: "sp1" })).rejects.toThrow("could not be read");
  });
});
