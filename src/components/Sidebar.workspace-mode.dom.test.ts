// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

vi.mock("@/lib/interface-mode", async (original) => ({
  ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true,
}));
vi.mock("@/lib/thread-preferences", async (original) => ({
  ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => true,
}));
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: false, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));

const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
const { Sidebar } = await import("./Sidebar");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { setInboxSupport } = await import("@/state/inbox");
const { setSidebarWorkspaceMode, getAgentAtelierOpen, closeAgentAtelier } = await import("@/lib/external-agents-store");

const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), threadId: `${id}-main`, mainThreadId: `${id}-main`, title: "", description: "", color: "green", unread: false,
  notifications: true, messages: [], modelSelection: { instanceId: "test", model: "test" },
  tasks: [{ threadId: `${id}-main`, title: "Main", createdAt: 3 }, { threadId: `${id}-a`, title: "Older A", createdAt: 2 }, { threadId: `${id}-b`, title: "Older B", createdAt: 1 }], ...extra,
});
const BOTS = [bot("mausbot", { chiefOfStaff: true }), bot("mail")];

let host: HTMLDivElement, root: Root;
async function render(collapseToIcons = false) {
  await act(async () => root.render(createElement(BotEditorStore, {
    value: { state: { ...initialState, connected: true, hydrated: true, bots: BOTS, selectedId: "mail" }, dispatch: vi.fn(),
      flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
    children: createElement(Sidebar, { open: true, collapseToIcons, onClose: () => {} }),
  })));
  await act(async () => { await Promise.resolve(); });
}
const botRows = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-bot-row]")].map((row) => row.dataset.sidebarBotRow);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  localStorage.clear();
  setSidebarDensity("comfortable");
  setLocale("en");
  setInboxSupport("yes");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  act(() => { closeAgentAtelier(); setSidebarWorkspaceMode("bots"); });
  setInboxSupport("unknown");
  host.remove();
});

describe("the sidebar's three modes", () => {
  it("shows no bot, chief or thread above the projects and spaces lists, and brings them back for bots", async () => {
    await render();
    expect(botRows()).toContain("mausbot");
    for (const mode of ["workspace", "sessions"] as const) {
      act(() => setSidebarWorkspaceMode(mode));
      expect(botRows(), mode).toEqual([]);
      expect(host.querySelector("[data-sidebar-thread-row]"), mode).toBeNull();
      expect(host.querySelector("[data-sidebar-other-threads]"), mode).toBeNull();
    }
    act(() => setSidebarWorkspaceMode("bots"));
    expect(botRows().filter((id) => id === "mausbot")).toHaveLength(1);
  });

  it("keeps the inbox and the workshop as icons in the top bar, once, in every mode", async () => {
    await render();
    for (const mode of ["bots", "workspace", "sessions"] as const) {
      act(() => setSidebarWorkspaceMode(mode));
      const inboxes = host.querySelectorAll("[data-sidebar-inbox]");
      expect(inboxes, mode).toHaveLength(1);
      expect(inboxes[0]!.closest("[data-sidebar-top-slot]"), mode).not.toBeNull();
      expect(inboxes[0]!.textContent, mode).toBe("");
      expect(inboxes[0]!.getAttribute("aria-label"), mode).toBe("Inbox");
      const workshop = host.querySelector("[data-sidebar-top-slot] [data-sidebar-atelier-pill]")!;
      expect(workshop.textContent, mode).toBe("");
      expect(workshop.getAttribute("aria-label"), mode).toBeTruthy();
    }
  });
});

it("opens the workshop from the only shortcut in the collapsed sidebar", async () => {
  await render(true);
  const buttons = host.querySelectorAll<HTMLButtonElement>('button[title="Agent Atelier"]');
  expect(buttons).toHaveLength(1);
  act(() => buttons[0]!.click());
  expect(getAgentAtelierOpen()).toBe(true);
});

it.each([false, true])("expands and focuses sidebar search from the icon column, forced %s", async forced => {
  const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
  if (!forced) setSidebarDensity("icons");
  await render(forced);
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Search bots and messages"]')!.click());
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Search bots and messages"]')!;
  expect(input.closest(".hidden")).toBeNull();
  expect(document.activeElement).toBe(input);
});

it("searches a chosen icon column without saving a wider sidebar, and keeps it open for the results", async () => {
  const { loadSidebarDensity, setSidebarDensity } = await import("@/lib/sidebar-preferences");
  setSidebarDensity("icons");
  await render();
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Search bots and messages"]')!.click());
  const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Search bots and messages"]');
  expect(loadSidebarDensity(localStorage)).toBe("icons");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "mail");
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => field()!.blur());
  expect(field()).not.toBeNull();
  act(() => field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(field()).toBeNull();
  expect(loadSidebarDensity(localStorage)).toBe("icons");
});

it("switches folded lists and clears an external selection on returning to bots", async () => {
  const { selectWorkspaceSpace, hasWorkspaceSelection } = await import("@/lib/external-agents-store");
  selectWorkspaceSpace("space-7", "agent-7");
  try {
    await render(true);
    const mode = host.querySelector<HTMLSelectElement>("select[aria-label]")!;
    expect(mode?.value).toBe("workspace");
    expect([...mode.options].map(option => option.value)).toEqual(["bots", "sessions", "workspace"]);
    for (const next of ["sessions", "bots"]) {
      act(() => { mode.value = next; mode.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(hasWorkspaceSelection()).toBe(next !== "bots");
    }
    expect(botRows()).toEqual(["mausbot", "mail"]);
    expect(host.querySelectorAll("[data-sidebar-inbox]")).toHaveLength(1);
  } finally {
    act(() => selectWorkspaceSpace(null, null));
  }
});

it("floats search over a forced rail and restores the icon column on empty blur", async () => {
  await render(true);
  const sidebar = host.querySelector<HTMLElement>("[data-sidebar-root]")!;
  expect(sidebar.classList.contains("border-e-[0.5px]")).toBe(true);
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Search bots and messages"]')!.click());
  expect(sidebar.classList.contains("w-[80px]")).toBe(true);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Search bots and messages"]')!;
  expect(input.closest(".absolute")?.classList.contains("w-[280px]")).toBe(true);
  act(() => input.blur());
  expect(input.isConnected).toBe(false);
});

it("keeps the selected bot visible on density changes and list resize", async () => {
  const callbacks = new Map<Element, () => void>();
  const observer = globalThis.ResizeObserver;
  vi.stubGlobal("ResizeObserver", class {
    constructor(private update: () => void) {}
    observe(node: Element) { callbacks.set(node, this.update); }
    unobserve() {}
    disconnect() {}
  });
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    await render();
    scroll.mockClear();
    await render(true);
    const current = host.querySelector('[data-sidebar-bot-row="mail"]');
    expect(scroll.mock.contexts).toContain(current);
    scroll.mockClear();
    callbacks.get(host.querySelector("[data-scroll-fade-frame]")!.firstElementChild!)!();
    expect(scroll.mock.contexts).toContain(current);
  } finally {
    scroll.mockRestore();
    vi.stubGlobal("ResizeObserver", observer);
  }
});

it.each([false, true])("folds tools on short desktops without saving that fold, icons %s", async icons => {
  const media = vi.spyOn(window, "matchMedia").mockImplementation(query => Object.assign(new EventTarget(), {
    matches: query.includes("max-height") || query.includes("min-width: 768px"), media: query,
  }) as MediaQueryList);
  try {
    await render(icons);
    const tools = () => host.querySelector('nav[aria-label="Tools"]');
    expect(tools()).toBeNull();
    const toggle = host.querySelector<HTMLButtonElement>('[data-tour="tools"] button[aria-expanded], button[data-sidebar-tools-fold]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(tools()).not.toBeNull();
    act(() => toggle.click());
    expect(tools()).toBeNull();
    media.mockRestore();
    await render(!icons);
    expect(tools()).not.toBeNull();
  } finally {
    media.mockRestore();
  }
});

it("temporarily expands a forced workspace list for its nested sessions without changing density", async () => {
  const { loadSidebarDensity } = await import("@/lib/sidebar-preferences");
  setSidebarWorkspaceMode("workspace");
  await render(true);
  const sidebar = host.querySelector<HTMLElement>("[data-sidebar-root]")!;
  const toggle = () => sidebar.querySelector<HTMLButtonElement>("[data-sidebar-expand-list]");
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(toggle()?.getAttribute("aria-label")).toBeTruthy();
  act(() => toggle()!.click());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(sidebar.querySelector('[role="tablist"]')).not.toBeNull();
  expect(sidebar.classList.contains("w-[80px]")).toBe(true);
  expect(sidebar.querySelector('input[aria-label="Search bots and messages"]')).not.toBe(document.activeElement);
  act(() => toggle()!.click());
  expect(sidebar.querySelector("select")).not.toBeNull();
  expect(loadSidebarDensity(localStorage)).toBe("comfortable");
});

it("shows keyboard focus on the folded mode selector", async () => {
  setSidebarWorkspaceMode("workspace");
  await render(true);
  const select = host.querySelector<HTMLSelectElement>("select[aria-label]")!;
  select.focus();
  expect(document.activeElement).toBe(select);
  expect(select.closest("label")!.classList.contains("focus-within:ring-2")).toBe(true);
});

it("returns focus to the search icon only on Escape", async () => {
  await render(true);
  const button = () => host.querySelector<HTMLButtonElement>('button[aria-label="Search bots and messages"]')!;
  act(() => button().click());
  act(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.activeElement).toBe(button());
  act(() => button().click());
  const row = host.querySelector<HTMLElement>('[data-sidebar-bot-row="mail"]')!;
  act(() => row.focus());
  expect(document.activeElement).toBe(row);
});

it("preserves the rename draft and keyboard focus across both rail densities", async () => {
  await render(true);
  const row = host.querySelector<HTMLElement>('[data-sidebar-bot-row="mail"]')!;
  act(() => row.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })));
  const input = row.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const folded of [false, true]) {
    await render(folded);
    expect(document.activeElement === input).toBe(true);
    expect(input.value).toBe("Draft");
    expect(row.hasAttribute("role")).toBe(false);
  }
  act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(row.getAttribute("role")).toBe("button");
  expect(row.tabIndex).toBe(0);
});
