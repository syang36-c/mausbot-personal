// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { setLocale } from "@/lib/i18n";
import { clearWorkspaceSelection, getSelectedWorkspaceSpaceId, getSidebarWorkspaceMode, setSidebarWorkspaceMode, upsertExternalAgentSnapshot } from "@/lib/external-agents-store";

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
import { SpawnExternalAgentDialog } from "./herdr/SpawnExternalAgentDialog";
import { SidebarExternalAgents, SidebarWorkspaceModeBar } from "./SidebarExternalAgents";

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
  localStorage.clear();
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

  it("nests a session under its space, with no Agents section and no machine · project subtitle", async () => {
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    const group = host.querySelector(`[data-sidebar-space-group="${space.id}"]`)!;
    expect(group.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull();
    expect(host.textContent).not.toContain("智能体");
    expect(host.textContent).not.toContain("WSL · StoraGent");
    expect(group.querySelector('[role="img"][aria-label="运行中"]')).not.toBeNull();
  });

  it("clicking a space row with sessions folds it, shows their status on the row, and is remembered", async () => {
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    const spaceRow = () => host.querySelector(`[data-sidebar-space-id="${space.id}"]`)!;
    expect(spaceRow().querySelector('[role="img"]')).toBeNull();
    const toggle = host.querySelector<HTMLButtonElement>(`[data-sidebar-space-id="${space.id}"]`)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await act(async () => toggle.click());
    expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).toBeNull();
    expect(spaceRow().querySelector('[role="img"][aria-label="运行中"]')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("omb.sidebar.collapsedSpaces") ?? "[]")).toEqual([space.id]);
  });

  it("shows quiet sessions up to five and the rest behind 显示其余 N 项", async () => {
    const quiet = Array.from({ length: 7 }, (_, i) => ({
      ...agent, id: `herdr:wsl:q${i}`, terminalId: `wsl/q${i}`, title: `quiet ${i}`, attention: "idle" as const,
      updatedAt: `2026-12-11T09:0${i}:00Z`,
    }));
    const crowded: HerdrSpace = {
      ...space,
      tabs: [agent, ...quiet].map((a, i) => ({ id: `tab${i}`, title: "t", root: { kind: "leaf" as const, id: `p${i}`, terminalId: a.terminalId, agentId: a.id } })),
    };
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [agent, ...quiet], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [crowded], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    const rows = () => host.querySelectorAll("[data-sidebar-external-agent]").length;
    await vi.waitFor(() => expect(rows()).toBe(5));
    const more = [...host.querySelectorAll("button")].find((b) => b.textContent === "显示其余 3 项")!;
    expect(more).toBeDefined();
    await act(async () => more.click());
    expect(rows()).toBe(8);
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "显示更少")).toBe(true);
  });

  it("lists a quiet session minimized out of every tab under its space", async () => {
    const minimized = { ...agent, id: "herdr:wsl:t9", terminalId: "wsl/t9", title: "最小化的会话", attention: "idle" as const };
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [agent, minimized], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-space-group="${space.id}"] [data-sidebar-external-agent="${minimized.id}"]`)).not.toBeNull());
  });

  it("asks before closing a session that started working after its menu opened", async () => {
    const quiet = { ...agent, attention: "idle" as const };
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [quiet], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    const trigger = host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`)!;
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await act(async () => upsertExternalAgentSnapshot({ ...agent, attention: "working", updatedAt: "2026-12-11T10:05:00Z" }));
    const close = document.body.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]')!;
    expect(document.activeElement).toBe(close);
    await act(async () => close.click());
    expect(document.body.textContent).toContain("关闭正在工作的智能体？");
    expect(fixture.api.mock.calls.some(([path]) => String(path).endsWith("/close"))).toBe(false);
  });
});

it("keeps the row and the pane when closing a terminal fails", async () => {
  const quiet = { ...agent, attention: "idle" as const };
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [quiet], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    if (path.endsWith("/close")) throw new Error("herdr is not responding");
    return null;
  });
  await act(async () => {
    root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
  });
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`)!.click());
  await act(async () => document.body.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]')!.click());
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
  expect(fixture.api.mock.calls.some(([path, init]) => String(path).startsWith("/api/external-agents/spaces/") && init?.method === "PUT")).toBe(false);
});

it("starts Windows Antigravity in the selected Herdr space", async () => {
  const target = { ...space, id: "a", machine: "win32", cwd: "C:/repo" };
  await act(async () => root.render(createElement(SpawnExternalAgentDialog, {
    machines: [], spaces: [target], presets: { machine: target.machine, space: target.name, cwd: target.cwd, program: "agy" },
    onClose: vi.fn(), onCompleted: vi.fn(),
  })));
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const [, init] = fixture.api.mock.calls.find(([path]) => path.endsWith("/spawn"))!;
  expect(JSON.parse(init.body)).toMatchObject({ source: "herdr", program: "agy", space: target.id, cwd: target.cwd });
});

it("keeps both spaces available on the phone until a space is picked", async () => {
  const second = { ...space, id: "wsl/sp2", name: "Second", tabs: [] };
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [agent], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space, second], versions: {} };
    return null;
  });
  clearWorkspaceSelection();
  setSidebarWorkspaceMode("bots");
  try {
    const options = { density: "comfortable", query: "", listOnly: true } as const;
    await act(async () => root.render(createElement(SidebarWorkspaceModeBar, options)));
    await act(async () => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
    expect(getSidebarWorkspaceMode()).toBe("workspace");
    expect(getSelectedWorkspaceSpaceId()).toBeNull();
    await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-sidebar-space-id="wsl/sp2"]')!.click());
    expect(getSelectedWorkspaceSpaceId()).toBe(second.id);
  } finally {
    act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
  }
});

it("lists all folded spaces, reveals the seventh and opens Add machine", async () => {
  const { selectWorkspaceSpace } = await import("@/lib/external-agents-store");
  const spaces = [space, ...Array.from({ length: 6 }, (_, index) => ({ ...space, id: "s" + index, name: "Space " + index, tabs: [] }))];
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [agent], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces, versions: {} };
    return { machines: [] };
  });
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    await act(async () => root.render(createElement(SidebarExternalAgents, { density: "icons", query: "", mode: "workspace" })));
    await vi.waitFor(() => expect(host.querySelectorAll("[data-sidebar-space-id]")).toHaveLength(7));
    act(() => selectWorkspaceSpace("s5", null));
    const current = host.querySelector('[aria-current="page"]')!;
    expect(current.textContent).toContain("Space 5");
    expect(scroll.mock.contexts).toContain(current);
    const first = host.querySelector<HTMLButtonElement>('[data-sidebar-space-id="wsl/sp1"]')!;
    expect(first.querySelector(".text-success")).not.toBeNull();
    act(() => first.click());
    expect(getSelectedWorkspaceSpaceId()).toBe(space.id);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="添加机器"]')!.click());
    expect(document.querySelector('[role="dialog"] input.font-mono')).not.toBeNull();
  } finally {
    scroll.mockRestore();
    act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
  }
});

it("tracks the visible selection on widening and resize, falling back to a closed space", async () => {
  const { selectWorkspaceSpace } = await import("@/lib/external-agents-store");
  host.dataset.sidebarList = "";
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  const callbacks = new Set<() => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private update: () => void) {}
    observe(node: Element) { if (node === host) callbacks.add(this.update); }
    disconnect() { callbacks.delete(this.update); }
  });
  try {
    selectWorkspaceSpace(space.id, agent.id);
    const draw = (density: "icons" | "comfortable") => act(async () => root.render(createElement(SidebarExternalAgents, { density, query: "", mode: "workspace" })));
    await draw("icons");
    scroll.mockClear();
    await draw("comfortable");
    const session = host.querySelector("[data-sidebar-external-agent]")!;
    const parent = host.querySelector<HTMLButtonElement>("[data-sidebar-space-id]")!;
    expect(scroll.mock.contexts).toEqual([session]);
    for (const row of [session, parent]) {
      expect(row.classList.contains("scroll-mt-12")).toBe(true);
      scroll.mockClear();
      callbacks.forEach(update => update());
      expect(scroll.mock.contexts).toEqual([row]);
      if (row === session) act(() => parent.click());
    }
  } finally {
    scroll.mockRestore();
    vi.unstubAllGlobals();
    act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
  }
});
