// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { getSelectedExternalAgentId, clearWorkspaceSelection } from "@/lib/external-agents-store";
import { publishExternalAgentEvent } from "@/lib/live-events";
import * as icons from "./AgentBrandIcon";
import { setLocale } from "@/lib/i18n";
import { addSessionProject } from "@/lib/session-projects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/api")>(), api: fixture.api,
}));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => fixture.dispatch,
  useStoreSelector: (select: (state: unknown) => unknown) => select({ activeView: "chat" }),
}));
import { SidebarExternalSessions } from "./SidebarExternalSessions";

const terminal = (title: string): ExternalAgentRecord => ({
  id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "claude", title, terminalId: "wsl/t1",
  cwd: "/home/u/project/StoraGent", attention: "idle", updatedAt: "2026-12-11T10:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  setLocale("zh");
  fixture.api.mockReset();
  fixture.api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [], versions: {} };
    if (path === "/api/external-agents/machines") return { machines: [] };
    return null;
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  clearWorkspaceSelection();
  document.body.innerHTML = "";
});

it("redraws only the changed project session in the list and icon rail", async () => {
  const agents = Array.from({ length: 5 }, (_, i) => ({ ...terminal("Session " + i), id: "p" + i, terminalId: "t" + i }));
  const brand = vi.spyOn(icons, "AgentBrandIcon");
  for (const density of ["comfortable", "icons"] as const) {
    await act(async () => root.render(createElement(SidebarExternalSessions, { mode: "sessions", density, query: "" })));
    act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents, at: "" }));
    expect(host.textContent).toContain("Session 4");
    brand.mockClear();
    const changed = { ...agents[2], title: "Updated " + density };
    act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: changed, at: "" }));
    expect(host.textContent).toContain(changed.title);
    expect(brand).toHaveBeenCalledOnce();
  }
});

async function openIdleSessionMenu() {
  const agent = terminal("排查同步");
  await act(async () => root.render(createElement(SidebarExternalSessions, { mode: "sessions", density: "comfortable", query: "" })));
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent, at: "" }));
  act(() => host.querySelector<HTMLButtonElement>(`[aria-label="${agent.title} · 更多"]`)!.click());
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  return agent;
}

it("dismisses the project session menu when the session is removed", async () => {
  const agent = await openIdleSessionMenu();
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", removedId: agent.id, at: "" }));
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("asks before closing a project session that started working after its menu opened", async () => {
  const agent = await openIdleSessionMenu();
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...agent, attention: "working" }, at: "" }));
  const close = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent === "关闭终端")!;
  await act(async () => close.click());
  expect(fixture.api.mock.calls.some(([path]) => path.endsWith("/close"))).toBe(false);
  expect(document.body.textContent).toContain("关闭正在工作的智能体？");
});

it("preserves an in-progress rename while another sidebar mode is shown", async () => {
  const options = { density: "comfortable", query: "", agentsOverride: [terminal("原名")] } as const;
  const show = (mode: "sessions" | "workspace") => act(async () =>
    root.render(createElement(SidebarExternalSessions, { ...options, mode })));
  await show("sessions");
  const input = await openRename("原名");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "草稿");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await show("workspace");
  expect(host.querySelector("input")).toBeNull();
  await show("sessions");
  expect(host.querySelector("input")?.value).toBe("草稿");
  expect(labelCalls()).toEqual([]);
});

const labelCalls = () => fixture.api.mock.calls.filter(([path]) => String(path).endsWith("/label"));
async function openRename(shown: string) {
  await act(async () => { host.querySelector<HTMLElement>(`[aria-label="${shown} · 更多"]`)!.click(); });
  const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "重命名")!;
  await act(async () => { rename.click(); });
  return host.querySelector<HTMLInputElement>("input")!;
}

it("opens the chosen project session after folding and expanding its folder", async () => {
  const onOpened = vi.fn();
  const agent = terminal("排查同步");
  await act(async () => root.render(createElement(SidebarExternalSessions, {
    density: "comfortable", query: "", mode: "sessions", agentsOverride: [agent], onOpened,
  })));
  const folder = host.querySelector<HTMLButtonElement>("section button[aria-expanded]")!;
  expect(folder.textContent).toContain("StoraGent");
  await act(async () => folder.click());
  expect(host.textContent).not.toContain(agent.title);
  await act(async () => folder.click());
  const row = [...host.querySelectorAll("section button")].find((button) => button.textContent?.includes(agent.title)) as HTMLButtonElement;
  await act(async () => row.click());
  expect(getSelectedExternalAgentId()).toBe(agent.id);
  expect(onOpened).toHaveBeenCalledOnce();
});

describe("renaming a project's terminal", () => {
  it.each([
    ["排查同步 · StoraGent", "排查同步"],
    ["StoraGent", "Claude Code"],
  ])("starts from the full title %s and saves nothing when left unchanged", async (title, shown) => {
    await act(async () => {
      root.render(createElement(SidebarExternalSessions, { density: "comfortable", query: "", mode: "sessions", agentsOverride: [terminal(title)] }));
    });
    const input = await openRename(shown);
    expect(input.value).toBe(title);
    await act(async () => { input.blur(); });
    expect(labelCalls()).toEqual([]);
  });

  it("saves the name the person typed", async () => {
    await act(async () => {
      root.render(createElement(SidebarExternalSessions, { density: "comfortable", query: "", mode: "sessions", agentsOverride: [terminal("排查同步 · StoraGent")] }));
    });
    const input = await openRename("排查同步");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "新名字");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input.form!.requestSubmit(); });
    expect(labelCalls().map(([, init]) => JSON.parse((init as { body: string }).body))).toEqual([{ title: "新名字" }]);
  });
});

describe("an empty project folder", () => {
  const empty = async () => {
    addSessionProject({ name: "Empty", cwd: "/home/u/project/Empty", machine: "wsl" });
    await act(async () => {
      root.render(createElement(SidebarExternalSessions, { density: "comfortable", query: "", mode: "sessions" }));
    });
  };

  it("says the list could not be read, with a way to retry, when the read failed", async () => {
    setLocale("en");
    fixture.api.mockImplementation(async (path: string) => {
      if (path === "/api/external-agents") throw new Error("offline");
      return null;
    });
    await empty();
    await vi.waitFor(() => expect(host.textContent).toContain("Couldn't load conversations."));
    expect(host.textContent).not.toContain("No conversations");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(true);
  });

  it("says there are no conversations only once the list was read, and in the chosen language", async () => {
    setLocale("en");
    await empty();
    await vi.waitFor(() => expect(host.textContent).toContain("No conversations"));
    expect(host.textContent).not.toMatch(/[一-鿿]/);
  });
});

it("names every folded session and scrolls to the selected idle session alongside running work", async () => {
  const agents = Array.from({ length: 7 }, (_, index) => ({ ...terminal("文档 " + index), id: "a" + index, terminalId: "t" + index }));
  agents[0]!.attention = "working";
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    await act(async () => root.render(createElement(SidebarExternalSessions, {
      density: "icons", query: "", mode: "sessions", agentsOverride: agents,
    })));
    expect(host.querySelectorAll("button")).toHaveLength(7);
    for (const agent of agents) expect(host.textContent).toContain(agent.title);
    const last = host.querySelector<HTMLButtonElement>('[title="文档 6"]')!;
    act(() => last.click());
    expect(getSelectedExternalAgentId()).toBe("a6");
    expect(last.getAttribute("aria-current")).toBe("page");
    expect(scroll.mock.contexts).toContain(last);
  } finally {
    scroll.mockRestore();
  }
});
