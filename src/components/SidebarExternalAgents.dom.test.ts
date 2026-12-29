// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { setLocale } from "@/lib/i18n";
import * as external from "@/lib/external-agents-store";
import { publishExternalAgentEvent } from "@/lib/live-events";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import * as threadRow from "./SidebarThreadRow";
import { clearWorkspaceSelection, getSelectedWorkspaceSpaceId, getSidebarWorkspaceMode, setSidebarWorkspaceMode, upsertExternalAgentSnapshot } from "@/lib/external-agents-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/api")>(), api: fixture.api,
}));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => fixture.dispatch,
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat", bots: [], groups: [] }),
}));
import { SpawnExternalAgentDialog } from "./herdr/SpawnExternalAgentDialog";
import { createSidebarSpaceResolver, SidebarExternalAgents, SidebarExternalSessions, SidebarWorkspaceModeBar } from "./SidebarExternalAgents";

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
let spaceForAgent: typeof external.resolveSpaceForAgent;
beforeEach(() => {
  setLocale("zh");
  localStorage.clear();
  spaceForAgent = createSidebarSpaceResolver();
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
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const projectAgent = { ...agent, space: undefined, id: "herdr:wsl:p", terminalId: "wsl/p", title: "Project review", attention: "idle" as const };

function lists(mode: external.SidebarWorkspaceMode, query = "", density: "comfortable" | "icons" = "comfortable") {
  const options = { mode, query, density, spaceForAgent };
  return act(async () => root.render(createElement(Fragment, null,
    createElement(SidebarExternalSessions, options), createElement(SidebarExternalAgents, options))));
}

it("subscribes only the visible list, searches both and restores the folded project", async () => {
  const read = vi.spyOn(external, "useExternalAgentsStore");
  const workspace = vi.spyOn(external, "formatAgentDisplay");
  await lists("bots");
  expect(read).not.toHaveBeenCalled();
  await lists("sessions");
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents: [agent, projectAgent], at: "" }));
  expect(workspace).not.toHaveBeenCalled();
  const folder = () => host.querySelector<HTMLButtonElement>("[data-sidebar-external-sessions] section button[aria-expanded]")!;
  act(() => folder().click());
  expect(folder().getAttribute("aria-expanded")).toBe("false");
  await lists("workspace");
  read.mockClear();
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...projectAgent, title: "New review" }, at: "" }));
  expect(read).toHaveBeenCalledOnce();
  expect(host.querySelector("[data-sidebar-external-sessions]")).toBeNull();
  await lists("bots", "claude");
  expect(host.textContent).toContain("New review");
  expect(host.querySelector("[data-sidebar-external-agent]")?.textContent).toContain(agent.title);
  await lists("sessions");
  expect(folder().getAttribute("aria-expanded")).toBe("false");
  read.mockClear();
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...agent, title: "Space only" }, at: "" }));
  expect(read).toHaveBeenCalledOnce();
});

it("resolves each session once across both search lists and rechecks membership on a layout change", async () => {
  await lists("bots", "claude");
  const resolve = vi.spyOn(external, "resolveSpaceForAgent");
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents: [agent, projectAgent], at: "" }));
  expect(resolve.mock.calls.map(([item]) => item.id)).toEqual([projectAgent.id]);
  expect(host.querySelector("[data-sidebar-external-sessions]")?.textContent).toContain(projectAgent.title);
  resolve.mockClear();
  const renamed = { ...agent, title: "Renamed" };
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: renamed, at: "" }));
  expect(resolve.mock.calls.map(([item]) => item.id)).toEqual([agent.id]);
  expect(host.querySelector("[data-sidebar-external-agent]")?.textContent).toContain(renamed.title);
  resolve.mockClear();
  act(() => external.upsertWorkspaceSpace({ ...space, tabs: [
    ...space.tabs, { id: "tab2", title: "p", root: { kind: "leaf", id: "p2", terminalId: projectAgent.terminalId } },
  ] }));
  expect(resolve.mock.calls.map(([item]) => item.id)).toEqual([agent.id, projectAgent.id]);
  expect(host.querySelector("[data-sidebar-external-sessions]")).toBeNull();
  expect(host.querySelectorAll("[data-sidebar-external-agent]")).toHaveLength(2);
});

it("regroups a moved session with one layout read when detail arrives before the matching event", async () => {
  vi.useFakeTimers();
  await lists("workspace");
  const target = { ...space, id: "wsl/sp2", name: "Second", tabs: [] };
  act(() => external.upsertWorkspaceSpace(target));
  const owner = () => host.querySelector("[data-sidebar-external-agent]")?.closest("[data-sidebar-space-group]")?.getAttribute("data-sidebar-space-group");
  expect(owner()).toBe(space.id);
  fixture.api.mockClear();
  fixture.api.mockResolvedValueOnce({ spaces: [{ ...space, tabs: [] }, { ...target, tabs: space.tabs }] });
  const moved = { ...agent, space: target.id };
  act(() => upsertExternalAgentSnapshot(moved));
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...moved }, at: "" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(fixture.api.mock.calls.filter(([path]) => path === "/api/external-agents/spaces")).toHaveLength(1);
  expect(owner()).toBe(target.id);
});

it("redraws only the changed space session and uses its new turn when opened", async () => {
  const display = vi.spyOn(external, "formatAgentDisplay");
  const agents = Array.from({ length: 5 }, (_, i) => ({ ...agent, id: "session" + i, terminalId: "wsl/t" + (i + 1) }));
  await lists("workspace");
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents, at: "" }));
  expect(host.querySelectorAll("[data-sidebar-external-agent]")).toHaveLength(5);
  display.mockClear();
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...agents[1] }, at: "" }));
  expect(display).not.toHaveBeenCalled();
  const changed = { ...agents[1], title: "Updated", turn: 3, unreadDone: true };
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: changed, at: "" }));
  expect(display.mock.calls.map(([record]) => record.id)).toEqual([changed.id]);
  const button = host.querySelector<HTMLButtonElement>('[data-sidebar-external-agent="session1"]')!;
  expect(button.textContent).toContain("Updated");
  act(() => button.click());
  expect(fixture.api).toHaveBeenCalledWith("/api/external-agents/session1/seen", expect.objectContaining({ body: JSON.stringify({ seenTurn: 3 }) }));
  act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
});

it("ticks only visible ages including search results and stops with folded rows or icons", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(Date.parse(agent.updatedAt) + 100_000);
  const display = vi.spyOn(external, "formatAgentDisplay");
  const title = vi.spyOn(external, "compactSidebarRowTitle");
  const store = vi.spyOn(external, "useExternalAgentsStore");
  const age = vi.spyOn(threadRow, "threadShortAge");
  await lists("workspace");
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents: [{ ...agent, attention: "idle" }, projectAgent], at: "" }));
  const tick = () => {
    display.mockClear();
    title.mockClear();
    store.mockClear();
    age.mockClear();
    act(() => vi.advanceTimersByTime(30_000));
    expect(store).not.toHaveBeenCalled();
    expect(title).not.toHaveBeenCalled();
    expect(display).not.toHaveBeenCalled();
    return age.mock.calls.length;
  };
  expect(tick()).toBe(1);
  expect(host.querySelector("[data-sidebar-external-agent]")?.textContent).toContain("2 分钟");
  act(() => host.querySelector<HTMLButtonElement>("[data-sidebar-space-fold]")!.click());
  expect(host.querySelector("[data-sidebar-external-agent]")).toBeNull();
  expect(tick()).toBe(0);
  await lists("workspace", "", "icons");
  expect(tick()).toBe(0);
  await lists("bots", "claude");
  expect(tick()).toBe(2);
  expect(host.querySelector("[data-sidebar-external-sessions]")?.textContent).toContain("4 分钟");
  await lists("bots");
  expect(tick()).toBe(0);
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
    expect([...host.querySelectorAll("button")].filter((button) => !button.closest(".touch-room"))).toEqual([]);
  });

  it("opens a space by its name, and folds it only by its arrow, which is remembered and leaves the sessions' status on the row", async () => {
    await act(async () => {
      root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" }));
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    const spaceRow = () => host.querySelector(`[data-sidebar-space-id="${space.id}"]`)!;
    expect(spaceRow().querySelector('[role="img"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-sidebar-space-id="${space.id}"]`)!.click());
    expect(external.getSelectedWorkspaceSpaceId()).toBe(space.id);
    expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull();
    const toggle = host.querySelector<HTMLButtonElement>(`[data-sidebar-space-fold="${space.id}"]`)!;
    expect([toggle.getAttribute("aria-expanded"), toggle.getAttribute("aria-label")]).toEqual(["true", `收起 ${space.name}`]);
    await act(async () => toggle.click());
    act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
    expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).toBeNull();
    expect(spaceRow().querySelector('[data-status-mark="working"][role="img"][aria-label="工作中"]')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("omb.sidebar.collapsedSpaces") ?? "[]")).toEqual([space.id]);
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
    const items = document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]');
    expect(document.activeElement).toBe(items[0]);
    const close = [...items].at(-1)!;
    await act(async () => close.click());
    expect(document.body.textContent).toContain("关闭正在工作的智能体？");
    expect(fixture.api.mock.calls.some(([path]) => String(path).endsWith("/close"))).toBe(false);
  });
});

it.each([
  ["a space's menu", `[data-sidebar-space-id="${space.id}"] ~ * [aria-haspopup="menu"]`],
  ["a terminal's menu", `[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`],
])("moves through %s with the arrow keys, and gives the focus back to its button on Escape", async (_, opener) => {
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
  await vi.waitFor(() => expect(host.querySelector(opener)).not.toBeNull());
  const trigger = host.querySelector<HTMLButtonElement>(opener)!;
  await act(async () => { trigger.focus(); trigger.click(); });
  const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  expect(items.length).toBeGreaterThan(1);
  expect(document.activeElement).toBe(items[0]);
  await press("ArrowDown");
  expect(document.activeElement).toBe(items[1]);
  await press("ArrowUp");
  await press("ArrowUp");
  expect(document.activeElement).toBe(items.at(-1));
  await press("Home");
  expect(document.activeElement).toBe(items[0]);
  await press("Escape");
  expect(document.body.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("finds a coordinator by the name its row shows", async () => {
  const lead = { ...agent, title: "Herdr-core setup", attention: "idle" as const, coordinator: true };
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [lead], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    return null;
  });
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "总协调", mode: "bots" })));
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${lead.id}"]`)).not.toBeNull());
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
  await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].at(-1)!.click());
  await vi.waitFor(() => expect(fixture.api.mock.calls.some(([path]) => String(path).endsWith("/close"))).toBe(true));
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
  expect(fixture.api.mock.calls.some(([path, init]) => String(path).startsWith("/api/external-agents/spaces/") && init?.method === "PUT")).toBe(false);
});

it("makes a terminal the coordinator, or leaves it as it was when it cannot be told, and hands it the place of one that has ended", async () => {
  const former = { ...agent, id: "herdr:wsl:t8", terminalId: "wsl/t8", program: "shell", attention: "idle" as const, coordinator: true };
  const quiet = { ...agent, attention: "idle" as const };
  let refuse = true, agents: ExternalAgentRecord[] = [quiet];
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents, herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    if (path.endsWith("/send") && refuse) throw new Error("waiting for an answer");
    return null;
  });
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
  const roles = () => fixture.api.mock.calls.filter(([path]) => String(path).endsWith("/label"))
    .map(([path, init]) => [decodeURIComponent(String(path).split("/")[3]!), JSON.parse(String(init?.body)).labels["herdr.role"]]);
  const make = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`)!.click());
    await act(async () => document.body.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]')!.click());
  };
  await make();
  await vi.waitFor(() => expect(roles()).toEqual([[agent.id, "coordinator"], [agent.id, ""]]));
  refuse = false;
  fixture.api.mockClear();
  agents = [quiet, former];
  await make();
  await vi.waitFor(() => expect(roles()).toEqual([[agent.id, "coordinator"]]));
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${former.id}"]`)).not.toBeNull());
  fixture.api.mockClear();
  await make();
  await vi.waitFor(() => expect(fixture.api).toHaveBeenCalledWith("/api/external-agents/herdr%3Awsl%3At8/handover", { method: "POST", body: JSON.stringify({ agentId: agent.id }) }));
  expect(roles()).toEqual([]);
  clearWorkspaceSelection();
});

describe("a space that has a coordinator", () => {
  const lead = { ...agent, id: "herdr:wsl:t8", terminalId: "wsl/t8", attention: "idle" as ExternalAgentRecord["attention"], coordinator: true };
  const handedOver = () => fixture.api.mock.calls.filter(([path]) => String(path).endsWith("/handover")).map(([path, init]) => [decodeURIComponent(String(path).split("/")[3]!), JSON.parse(String(init?.body))]);
  const press = (words: string) => act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="alertdialog"] button')].find((each) => each.textContent === words)!.click());
  const open = async (led: ExternalAgentRecord) => {
    fixture.api.mockClear();
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [{ ...agent, attention: "idle", parent: led.id }, led], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
      return null;
    });
    await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
    await vi.waitFor(() => expect(host.querySelector('button[aria-label="StoraGent · 空间选项"]')).not.toBeNull());
  };
  const openMenu = () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="StoraGent · 空间选项"]')!.click());
  const submit = () => act(async () => { document.querySelector('form[role="dialog"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  it("offers to replace it, not to add another", async () => {
    await open(lead);
    await openMenu();
    expect([...document.body.querySelectorAll('[role="menuitem"]')].map((each) => each.textContent)).toEqual(expect.arrayContaining(["换一个总协调者 · Claude Code", "换一个总协调者 · Codex", "换一个总协调者 · Antigravity"]));
    await press("换一个总协调者 · Codex");
    expect(document.querySelector('form[role="dialog"]')!.textContent).toContain("清单和工人都归它");
    await submit();
    await vi.waitFor(() => expect(handedOver()).toEqual([[lead.id, { coordinator: "codex", now: false }]]));
    await vi.waitFor(() => expect(external.getSelectedExternalAgentId()).toBe(lead.id));
    clearWorkspaceSelection();
  });

  it.each([["等它忙完再换", false], ["现在就换", true]] as const)("says first that it is busy, and leaves when to the person: %s", async (words, now) => {
    await open({ ...lead, attention: "working" });
    await openMenu();
    await press("换一个总协调者 · Codex");
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain("正在忙");
    expect(document.querySelector('form[role="dialog"]')).toBeNull();
    await press(words);
    await submit();
    await vi.waitFor(() => expect(handedOver()).toEqual([[lead.id, { coordinator: "codex", now }]]));
    clearWorkspaceSelection();
  });

  it("hides coordinator choices during handover and shows handover indicator on row and collapsed space", async () => {
    const next: ExternalAgentRecord = {
      ...agent, id: "herdr:wsl:t9", terminalId: "wsl/t9", program: "codex", attention: "working", successorOf: lead.id,
    };
    fixture.api.mockClear();
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents: [lead, next], herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
      return null;
    });
    await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
    await vi.waitFor(() => expect(host.querySelector("[data-handover-badge]")).not.toBeNull());

    await openMenu();
    const items = [...document.body.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);
    expect(items).toContain("查看新终端");
    expect(items.some((text) => text?.includes("换一个总协调者"))).toBe(false);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });

    const foldBtn = host.querySelector<HTMLButtonElement>(`[data-sidebar-space-fold="${space.id}"]`)!;
    await act(async () => foldBtn.click());
    expect(host.querySelector(`[data-sidebar-space-id="${space.id}"] [aria-label="交接中"]`)).not.toBeNull();
    await act(async () => foldBtn.click());
  });

  it("hands it to an open terminal only after asking", async () => {
    await open(lead);
    await act(async () => { external.selectWorkspaceSpace(space.id, agent.id); });
    await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`)!.click());
    await press("设为总协调者");
    expect(handedOver()).toEqual([]);
    await press("换");
    await vi.waitFor(() => expect(handedOver()).toEqual([[lead.id, { agentId: agent.id, now: false }]]));
    clearWorkspaceSelection();
  });
});

it("asks before a quiet coordinator is closed from its menu", async () => {
  const lead = { ...agent, attention: "idle" as const, coordinator: true };
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [lead], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    if (path.includes("/fs/file")) throw new Error("no list yet");
    return null;
  });
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
  await vi.waitFor(() => expect(host.querySelector(`[data-sidebar-external-agent="${agent.id}"]`)).not.toBeNull());
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="${agent.id}"] ~ [aria-haspopup="menu"]`)!.click());
  await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === "关闭终端")!.click());
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain("关闭总协调者？");
  expect(fixture.api.mock.calls.some(([path]) => String(path).endsWith("/close"))).toBe(false);
});

it("starts a remote machine's space in its home, asking for a folder only on this computer", async () => {
  const pickFolder = vi.fn(async () => "C:\\repo");
  vi.stubGlobal("ogb", { pickFolder });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [agent], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [{ name: "gpu-box", state: "connected" }] };
    return null;
  });
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
  const add = (machine: string) => host.querySelector<HTMLButtonElement>(`button[aria-label^="${machine} · "]`);
  const created = () => fixture.api.mock.calls.filter(([path, init]) => path === "/api/external-agents/spaces" && init?.method === "POST").map(([, init]) => JSON.parse(init.body));
  const start = async (machine: string, item: number) => {
    await vi.waitFor(() => expect(add(machine)).not.toBeNull());
    fixture.api.mockClear();
    await act(async () => add(machine)!.click());
    const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role^="menuitem"]')];
    expect(items.slice(0, 3).map((each) => each.textContent)).toEqual(expect.arrayContaining(["总协调者 · Claude Code", "总协调者 · Codex", "总协调者 · Antigravity"]));
    await act(async () => items[item]!.click());
    await act(async () => { document.querySelector('form[role="dialog"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(created()).toHaveLength(1));
    return created()[0];
  };
  expect(await start("gpu-box", 0)).toEqual({ machine: "gpu-box", coordinator: expect.any(String) });
  expect(pickFolder).not.toHaveBeenCalled();
  expect(await start("WSL", 0)).toEqual({ machine: "wsl", cwd: "/mnt/c/repo", coordinator: expect.any(String) });
});

it("opens the coordinator just started in a space, not the terminal that was there", async () => {
  const led = { ...space, activeTabId: "tab2", tabs: [...space.tabs, { id: "tab2", title: "", root: { kind: "leaf", id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" } }] };
  fixture.api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/external-agents") return { agents: [{ ...agent, coordinator: undefined }], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return init?.method === "POST" ? { space: led } : { spaces: [space], versions: {} };
    return null;
  });
  await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace" })));
  await vi.waitFor(() => expect(host.querySelector('button[aria-label="StoraGent · 空间选项"]')).not.toBeNull());
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="StoraGent · 空间选项"]')!.click());
  await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === "总协调者 · Codex")!.click());
  await act(async () => { document.querySelector('form[role="dialog"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(external.getSelectedExternalAgentId()).toBe("herdr:wsl:t2"));
  clearWorkspaceSelection();
});

it("starts Windows Antigravity in the selected Herdr space", async () => {
  const target = { ...space, id: "a", machine: "win32", cwd: "C:/repo" };
  fixture.api.mockImplementation(async (path: string) => path.endsWith("/spawn") ? { agent: { ...agent, id: "herdr:win32:t9", terminalId: "t9" } } : null);
  await act(async () => root.render(createElement(SpawnExternalAgentDialog, {
    machines: [], spaces: [target], presets: { machine: target.machine, space: target.name, cwd: target.cwd, program: "agy" },
    onClose: vi.fn(), onCompleted: vi.fn(),
  })));
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const [, init] = fixture.api.mock.calls.find(([path]) => path.endsWith("/spawn"))!;
  expect(JSON.parse(init.body)).toMatchObject({ source: "herdr", program: "agy", space: target.id, cwd: target.cwd });
  const [, put] = fixture.api.mock.calls.find(([path, init]) => path.endsWith("/spaces/a") && init?.method === "PUT")!;
  expect(JSON.parse(put.body).tabs.at(-1)).toMatchObject({ named: false, root: { agentId: "herdr:win32:t9" } });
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
      if (row === session) act(() => host.querySelector<HTMLButtonElement>("[data-sidebar-space-fold]")!.click());
    }
  } finally {
    scroll.mockRestore();
    vi.unstubAllGlobals();
    act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
  }
});

describe("the space's one list of terminals", () => {
  const leafOf = (n: number) => ({ kind: "leaf" as const, id: `p${n}`, terminalId: `wsl/t${n}`, agentId: `herdr:wsl:t${n}` });
  const of = (n: number, extra: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({ ...agent, id: `herdr:wsl:t${n}`, terminalId: `wsl/t${n}`, title: `终端 ${n}`, attention: "idle", ...extra });
  const pair = (id: string, a: number, b: number) => ({ id, title: "", root: { kind: "split" as const, id: `s-${id}`, direction: "row" as const, ratio: 0.5, first: leafOf(a), second: leafOf(b) } });
  const full: HerdrSpace = { ...space, tabs: [pair("A", 1, 2), pair("B", 3, 4)] };
  const minimized = of(6, { title: "shell (wsl/t6)", program: "shell" });
  const saved = () => fixture.api.mock.calls.filter(([path, init]) => String(path).startsWith("/api/external-agents/spaces/") && init?.method === "PUT").map(([, init]) => JSON.parse(init.body).tabs);
  const row = (n: number) => host.querySelector<HTMLButtonElement>(`[data-sidebar-external-agent="herdr:wsl:t${n}"]`)!;
  const menuOf = async (n: number) => {
    await act(async () => row(n).parentElement!.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click());
    return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  };
  const pick = async (n: number, name: string) => {
    const item = (await menuOf(n)).find((button) => button.textContent === name)!;
    await act(async () => item.click());
  };
  let agents: ExternalAgentRecord[];
  const draw = async (props: Partial<Parameters<typeof SidebarExternalAgents>[0]> = {}) => {
    await act(async () => root.render(createElement(SidebarExternalAgents, { density: "comfortable", query: "", mode: "workspace", beside: true, ...props })));
    await act(async () => { external.upsertWorkspaceSpace(full); publishExternalAgentEvent({ type: "external_agent.updated", agents, at: "" }); });
  };
  beforeEach(() => {
    agents = [minimized, of(4), of(3, { attention: "working" }), of(2), of(1)];
    fixture.api.mockReset();
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") return { agents, herdrConnected: true };
      if (path === "/api/external-agents/spaces") return { spaces: [full], versions: {} };
      if (path === "/api/external-agents/machines") return { machines: [] };
      return null;
    });
  });
  afterEach(() => act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); external.setStagePanes(null); external.clearExternalAgentTombstonesForTests(); }));

  it("joins the terminals side by side, marks every pane on screen and names a nameless shell", async () => {
    await draw();
    expect([...host.querySelectorAll("[data-sidebar-external-agent]")].map((el) => el.querySelector(".truncate")!.textContent))
      .toEqual(["终端 1", "终端 2", "终端 3", "终端 4", "终端"]);
    expect(host.querySelectorAll("[data-sidebar-split]")).toHaveLength(2);
    expect(row(1).closest('[role="group"]')).toBe(row(2).closest('[role="group"]'));
    expect(row(6).closest('[role="group"]')).toBeNull();
    expect(row(6).title).toContain("已最小化");
    expect([row(6), row(1)].map((el) => Boolean(el.querySelector('[aria-label="已最小化"]')))).toEqual([true, false]);
    act(() => { external.selectWorkspaceSpace(full.id, "herdr:wsl:t6"); external.setStagePanes({ shown: ["herdr:wsl:t6"], focused: "herdr:wsl:t6" }); });
    expect([row(6).title.includes("已最小化"), row(6).querySelector('[aria-label="已最小化"]')]).toEqual([false, null]);
    act(() => { external.selectWorkspaceSpace(full.id, null); external.setStagePanes({ shown: ["herdr:wsl:t3", "herdr:wsl:t4"], focused: "herdr:wsl:t4" }); });
    expect([...host.querySelectorAll("[data-pane-shown]")]).toEqual([row(3), row(4)]);
    expect([...host.querySelectorAll('[data-sidebar-external-agent][aria-current="page"]')]).toEqual([row(4)]);
  });

  it("says the terminals are listed only while their rows stand beside the open space", async () => {
    let listed: boolean | undefined;
    const Probe = () => { listed = external.useTerminalsListed(); return null; };
    const probe = createRoot(document.createElement("div"));
    act(() => probe.render(createElement(Probe)));
    await draw();
    expect(listed).toBe(false);
    act(() => external.selectWorkspaceSpace(full.id, null));
    expect(listed).toBe(true);
    for (const hidden of [{ density: "icons" }, { beside: false }, { mode: "bots" }, { query: "终端" }] as const) {
      await draw(hidden);
      expect(listed).toBe(false);
      await draw();
      expect(listed).toBe(true);
    }
    act(() => host.querySelector<HTMLButtonElement>("[data-sidebar-space-fold]")!.click());
    expect(listed).toBe(false);
    act(() => probe.unmount());
  });

  it("marks what the stage reports over the terminal last picked, and no terminal while a document has the focus", async () => {
    await draw();
    const current = () => [...host.querySelectorAll('[aria-current="page"]')].filter((el) => el.matches("[data-sidebar-external-agent]"));
    act(() => external.selectWorkspaceSpace(full.id, "herdr:wsl:t1"));
    expect(current()).toEqual([row(1)]);
    act(() => external.setStagePanes({ shown: ["herdr:wsl:t2"], focused: "herdr:wsl:t2" }));
    expect(current()).toEqual([row(2)]);
    expect([...host.querySelectorAll("[data-pane-shown]")]).toEqual([row(2)]);
    act(() => external.setStagePanes({ shown: ["herdr:wsl:t1", "herdr:wsl:t2"], focused: null }));
    expect(current()).toEqual([]);
    expect([...host.querySelectorAll("[data-pane-shown]")]).toEqual([row(1), row(2)]);
    act(() => external.setStagePanes({ shown: [], focused: null }));
    expect(current()).toEqual([]);
    expect(host.querySelector("[data-pane-shown]")).toBeNull();
  });

  it("offers a plain shell no coordinator's part, only a way out of one its agent left behind", async () => {
    agents = [minimized, of(4), of(3, { program: "shell", coordinator: true }), of(2), of(1)];
    await draw();
    const items = await menuOf(6);
    expect(items.map((item) => item.textContent)).toEqual(["还原", "重命名", "关闭终端"]);
    expect(document.activeElement).toBe(items[0]);
    expect((await menuOf(1))[0]!.textContent).toBe("设为总协调者");
    expect((await menuOf(3))[0]!.textContent).toBe("不再当总协调者");
  });

  describe("with a coordinator", () => {
    const lead = of(1, { coordinator: true, attention: "working" });
    const worker = of(3, { parent: lead.id, attention: "working", title: "独立审查" });
    const helper = of(6, { parent: worker.id, title: "帮手" });
    const ids = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-external-agent]")].map((el) => Number(el.dataset.sidebarExternalAgent!.split(":t")[1]));
    const mark = (el: Element | null) => el?.querySelector("[data-status-mark]")?.getAttribute("data-status-mark") ?? null;
    const spaceRow = () => host.querySelector<HTMLButtonElement>("[data-sidebar-space-id]")!;
    beforeEach(() => { agents = [helper, of(4), worker, of(2), lead]; });

    it("lists it and the terminals the person opened, and what it started again once it no longer coordinates", async () => {
      await draw();
      expect(ids()).toEqual([1, 2, 4]);
      expect(host.querySelectorAll("[data-sidebar-split]")).toHaveLength(1);
      for (const gone of [[], [{ ...lead, coordinator: undefined }], [{ ...lead, program: "shell" }]]) {
        agents = [helper, of(4), worker, of(2), ...gone];
        await draw();
        expect(ids()).toEqual(expect.arrayContaining([3, 6]));
      }
    });

    it("wears the mark of a hidden terminal that waits for the person, on its row and on the folded space", async () => {
      await draw();
      expect(mark(row(1))).toBe("working");
      agents = [{ ...helper, attention: "blocked" }, of(4), worker, of(2), lead];
      await draw();
      expect(mark(row(1))).toBe("needs");
      expect(mark(row(2))).toBeNull();
      act(() => host.querySelector<HTMLButtonElement>("[data-sidebar-space-fold]")!.click());
      expect(mark(spaceRow())).toBe("needs");
      await draw({ density: "icons" });
      expect(mark(spaceRow())).toBe("needs");
    });

    it("lists a terminal the coordinator started under it while that is on the stage, and goes back to the coordinator from its row", async () => {
      await draw();
      act(() => { external.revealWorkspaceAgent(full.id, helper.id); external.setStagePanes({ shown: [helper.id], focused: helper.id }); });
      const current = () => [...host.querySelectorAll('[aria-current="page"]')];
      expect(ids()).toEqual([1, 2, 6, 4]);
      expect(current()).toEqual([spaceRow(), row(6)]);
      expect([spaceRow(), row(6)].map((el) => el.classList.contains(rowSelectedSurface))).toEqual([false, true]);
      expect(row(6).title).not.toContain("已最小化");
      act(() => { row(1).click(); external.setStagePanes(null); });
      expect(ids()).toEqual([1, 2, 4]);
      expect([external.getSelectedWorkspaceSpaceId(), external.getSelectedExternalAgentId()]).toEqual([full.id, lead.id]);
    });

    it("opens the coordinator from the space's name, and the one just started from the menu", async () => {
      await draw();
      act(() => spaceRow().click());
      expect([external.getSelectedExternalAgentId(), external.getAgentToReveal()]).toEqual([lead.id, lead.id]);
      act(() => { external.agentRevealed(); clearWorkspaceSelection(); });
      agents = [of(1), of(2), of(3), of(4)];
      await draw();
      const known = fixture.api.getMockImplementation()!;
      const started = { ...full, tabs: [...full.tabs, { id: "N", title: "", root: leafOf(9) }], activeTabId: "N" };
      fixture.api.mockImplementation(async (path: string, init?: RequestInit) => path === "/api/external-agents/spaces" && init?.method === "POST" ? { space: started } : known(path));
      await act(async () => host.querySelector<HTMLButtonElement>('[data-sidebar-space-group] [aria-haspopup="menu"]')!.click());
      await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent!.includes("总协调者"))!.click());
      await act(async () => { document.querySelector('form[role="dialog"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await vi.waitFor(() => expect(external.getSelectedExternalAgentId()).toBe("herdr:wsl:t9"));
      act(() => { external.agentRevealed(); clearWorkspaceSelection(); });
      agents = [of(2), of(4), lead];
      await draw();
      act(() => { window.dispatchEvent(new CustomEvent("omb:new-space-menu", { detail: { x: 0, y: 0 } })); });
      await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent!.includes("总协调者"))!.click());
      await act(async () => { document.querySelector('form[role="dialog"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await vi.waitFor(() => expect(external.getSelectedExternalAgentId()).toBe(lead.id));
      act(() => external.agentRevealed());
    });

    it("shows the menu of new spaces while a search finds nothing", async () => {
      await draw({ query: "没有这样的" });
      act(() => { window.dispatchEvent(new CustomEvent("omb:new-space-menu", { detail: { x: 0, y: 0 } })); });
      expect(document.body.querySelector('[role="menu"]')!.textContent).toContain("只开终端");
      await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent!.includes("总协调者"))!.click());
      expect(document.querySelector('form[role="dialog"]')).not.toBeNull();
    });

    it("shows the coordinator's own name once it has one, and offers no program's title as a start for it", async () => {
      agents = [of(2), { ...lead, title: "node" }];
      await draw();
      expect(row(1).textContent).toContain("总协调者");
      await pick(1, "重命名");
      expect(host.querySelector<HTMLInputElement>('input[aria-label="会话名称"]')!.value).toBe("");
      act(() => { host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      agents = [of(2), { ...lead, title: "小店总管", named: true, updatedAt: "2026-12-11T10:09:00Z" }];
      await draw();
      expect(row(1).textContent).toContain("小店总管");
    });

    it("finds a hidden terminal by its own title, not by the space's name or folder", async () => {
      await draw({ query: "独立审查" });
      expect(ids()).toEqual([3]);
      await draw({ query: "storagent" });
      expect(ids()).toEqual([1, 2, 4]);
    });

    it("opens the spaces tab on the hidden terminal that waits, else on one the sidebar lists", async () => {
      const open = async () => {
        await draw();
        act(() => { clearWorkspaceSelection(); setSidebarWorkspaceMode("bots"); });
        await act(async () => root.render(createElement(SidebarWorkspaceModeBar, { density: "comfortable", query: "" })));
        await act(async () => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!.click());
        return external.getSelectedExternalAgentId();
      };
      expect(await open()).toBe(lead.id);
      agents = [{ ...helper, attention: "blocked" }, of(4), worker, of(2), lead];
      expect(await open()).toBe(helper.id);
      agents = [worker, of(2), { ...lead, attention: "idle" }];
      expect(await open()).not.toBe(worker.id);
    });
  });

  it("saves a terminal opened from the space menu in an unnamed tab, so its title can follow it", async () => {
    await draw();
    const known = fixture.api.getMockImplementation()!;
    fixture.api.mockImplementation(async (path: string) => path.endsWith("/spawn") ? { agent: of(9, { title: "shell (wsl/t9)", program: "shell" }) } : known(path));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-sidebar-space-group] [aria-haspopup="menu"]')!.click());
    await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === "新建终端")!.click());
    await vi.waitFor(() => expect(saved().at(-1)?.at(-1)).toMatchObject({ named: false, root: { agentId: "herdr:wsl:t9" } }));
  });

  it("renames a terminal in its row", async () => {
    await draw();
    await pick(2, "重命名");
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.value).toBe("终端 2");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "接口核对");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.requestSubmit());
    expect(fixture.api.mock.calls.filter(([path]) => String(path).endsWith("/label")).map(([, init]) => JSON.parse(init.body))).toEqual([{ title: "接口核对" }]);
    expect(host.querySelector("input")).toBeNull();
  });

  it("offers a split's own close on its rows, asking first when one of its terminals is working", async () => {
    await draw();
    await pick(4, "关闭并排的 2 个终端");
    expect(document.body.textContent).toContain("「终端 3」仍在工作");
    const closes = () => fixture.api.mock.calls.map(([path]) => decodeURIComponent(String(path))).filter((path) => path.endsWith("/close"));
    expect(closes()).toEqual([]);
    await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent === "关闭终端")!.click());
    expect(closes()).toEqual(["/api/external-agents/herdr:wsl:t3/close", "/api/external-agents/herdr:wsl:t4/close"]);
    expect(saved()).toEqual([[full.tabs[0]]]);
  });
});

it("writes an age in the app's language, short enough for a row", () => {
  const now = Date.parse("2026-12-26T12:00:00Z"), ages = [44, 180, 2880].map((minutes) => now - minutes * 60_000);
  expect(ages.map((at) => threadRow.threadShortAge(at, now))).toEqual(["44 分钟", "3 小时", "2 天"]);
  setLocale("en");
  expect(ages.map((at) => threadRow.threadShortAge(at, now))).toEqual(["44m", "3h", "2d"]);
});
