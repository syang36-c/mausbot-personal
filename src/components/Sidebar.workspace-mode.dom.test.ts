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
