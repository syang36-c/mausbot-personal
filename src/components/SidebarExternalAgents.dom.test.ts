// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/api")>(), api: fixture.api,
}));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat" }),
}));
import { SidebarExternalAgents } from "./SidebarExternalAgents";

const agent: ExternalAgentRecord = {
  id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "claude", title: "HKU 连接器 faraday 代码版本",
  terminalId: "wsl/t1", space: "wsl/sp1", cwd: "/home/u/project/StoraGent", attention: "working",
  updatedAt: "2026-12-11T10:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
};
const space: HerdrSpace = {
  id: "wsl/sp1", machine: "wsl", name: "StoraGent", cwd: "/home/u/project/StoraGent", color: "ansi4",
  tabs: [{ id: "tab1", title: "t", root: { kind: "leaf", id: "p1", terminalId: "wsl/t1", agentId: agent.id } }],
};

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  setLocale("zh");
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [agent], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    return null;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a space's agent row", () => {
  it("shows the agent's own title, not its program's name", async () => {
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    const row = host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)!;
    expect(row.querySelector(".truncate")?.textContent).toBe("HKU 连接器 faraday 代码版本");
  });

  it("drops only the space's own name from a title, when the space is named apart from its folder", async () => {
    const named = { ...space, name: "研究台", tabs: [
      { id: "tab1", title: "t", root: { kind: "leaf" as const, id: "p1", terminalId: "wsl/t1", agentId: "herdr:wsl:t1" } },
      { id: "tab2", title: "t", root: { kind: "leaf" as const, id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" } },
    ] };
    const agents = [
      { ...agent, title: "研究台 · 修复侧栏" },
      { ...agent, id: "herdr:wsl:t2", terminalId: "wsl/t2", title: "StoraGent" },
    ];
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents, herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [named], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    const title = (id: string) => host.querySelector(`[data-sidebar-external-agent="${id}"] .truncate`)?.textContent;
    await vi.waitFor(() => expect(title("herdr:wsl:t2")).toBeDefined());
    expect(title("herdr:wsl:t1")).toBe("修复侧栏");
    expect(title("herdr:wsl:t2")).toBe("StoraGent");
  });

  it("lists an agent waiting for the person under 等待确认, not 工作中", async () => {
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [{ ...agent, attention: "blocked" }], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector('[data-agent-status-group="blocked"]')).not.toBeNull());
    const group = host.querySelector('[data-agent-status-group="blocked"]')!;
    expect(group.textContent).toContain("等待确认");
    expect(group.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull();
    expect(host.querySelector('[data-agent-status-group="working"]')).toBeNull();
  });
});
