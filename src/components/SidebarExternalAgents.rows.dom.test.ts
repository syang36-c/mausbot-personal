// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { initialState, StoreContext, type AppState } from "@/state/store";
import { resolveSpaceColorVar } from "@/components/herdr/AgentBrandIcon";

const agent = (id: string, fields: Partial<ExternalAgentRecord>): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "working",
  updatedAt: new Date().toISOString(), canSend: true, canKeys: true, canInterrupt: true, ...fields,
});
const space: HerdrSpace = { id: "wsl/sp-wiki", machine: "wsl", name: "wiki", cwd: "/home/u/wiki", color: "ansi2", tabs: [] };
const agents = [
  agent("herdr:wsl:t1", {
    title: "无 Agent 时的暂停状态显示", terminalId: "wsl/t1", space: space.id, cwd: "/home/u/wiki",
    subtasks: [{ id: "wsl/t2", state: "working", title: "i2-codex" }, { id: "a1b2", state: "working", title: "Map scope" }],
  }),
  agent("herdr:wsl:t2", { program: "codex", title: "i2-codex", terminalId: "wsl/t2" }),
];
const selectWorkspaceSpace = vi.fn();
vi.mock("@/lib/external-agents-store", async (original) => ({
  ...await original<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents, spaces: [space], machines: [], herdrConnected: true, available: true, refresh: vi.fn() }),
  selectWorkspaceSpace: (...args: unknown[]) => selectWorkspaceSpace(...args),
}));
const { SidebarExternalAgents } = await import("./SidebarExternalAgents");

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it("titles a working agent by its conversation, names its folder first, and keeps its sub-agents folded until asked", async () => {
  const value = { state: { ...initialState, activeView: "chat" } as AppState, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => root.render(createElement(StoreContext.Provider, { value }, createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }))));
  const row = container.querySelector('[data-sidebar-external-agent="herdr:wsl:t1"]')!;
  expect(row.textContent).toContain("无 Agent 时的暂停状态显示");
  expect(row.textContent).not.toContain("Claude Code");
  const folder = row.querySelector<HTMLElement>("[data-agent-folder]")!;
  expect(folder.textContent).toBe("wiki");
  expect(folder.style.color).toBe(resolveSpaceColorVar(space.name, space.color)); // the space's own badge colour
  expect(folder.className).toContain("font-semibold");
  expect(folder.parentElement!.textContent).toMatch(/^wiki · WSL/);

  const toggle = [...container.querySelectorAll("button")].find((b) => b.textContent === "2 sub-agents")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(container.textContent).not.toContain("i2-codex");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(container.textContent).toContain("Map scope");
  const child = [...container.querySelectorAll("button")].find((b) => b.textContent === "i2-codex")!;
  await act(async () => child.click());
  expect(selectWorkspaceSpace).toHaveBeenCalledWith(null, "herdr:wsl:t2");
});
