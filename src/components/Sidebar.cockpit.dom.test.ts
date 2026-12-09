// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreProvider } from "@/state/store";

vi.mock("./DesktopCapabilities", async () => {
  const { initialDesktopCapabilities } = await import("@/lib/desktop");
  return { useDesktopCapabilities: () => ({ capabilities: initialDesktopCapabilities() }), windowFramed: () => false };
});
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("./SidebarInboxRow", async () => {
  const { createElement: h } = await import("react");
  return { SidebarInboxRow: () => h("div", { "data-test-inbox-row": "" }), SidebarInboxButton: () => h("button", { "data-test-inbox-button": "", "data-sidebar-inbox": 0 }) };
});
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: vi.fn(async () => ({})) }));
vi.mock("@/state/inbox", async (original) => ({ ...await original<typeof import("@/state/inbox")>(), useInboxSupport: () => "yes" as const }));
vi.mock("@/lib/external-agents-store", async (original) => ({
  ...await original<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents: [], spaces: [], machines: [], herdrConnected: true, available: true, refresh: vi.fn() }),
}));

const { Sidebar } = await import("./Sidebar");
const { setAdvancedMode } = await import("@/lib/interface-mode");
const { clearWorkspaceSelection, hasWorkspaceSelection, selectWorkspaceSpace, setSidebarWorkspaceMode } = await import("@/lib/external-agents-store");

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setAdvancedMode(true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  setSidebarWorkspaceMode("bots"); setAdvancedMode(false); vi.unstubAllGlobals();
});

it("keeps one top row on both tabs: inbox, search and + as icons, the switch first in the list, the bots' rows under it", async () => {
  setSidebarWorkspaceMode("workspace");
  await act(async () => root.render(createElement(StoreProvider, null, createElement(Sidebar, { open: true, onClose: vi.fn() }))));
  const shape = () => ({
    atelierPill: host.querySelector("[data-sidebar-atelier-pill]") !== null,
    inboxRow: host.querySelector("[data-test-inbox-row]") !== null,
    searchField: host.querySelector('input[aria-label="Search bots and messages"]') !== null,
    inboxIcon: host.querySelector("[data-sidebar-top-buttons] [data-test-inbox-button]") !== null,
  });
  const quiet = { atelierPill: false, inboxRow: false, searchField: false, inboxIcon: true };
  expect(shape()).toEqual(quiet);
  const plus = () => host.querySelector<HTMLButtonElement>('[data-sidebar-top-buttons] button[title="New or share"]')!;
  const firstItem = () => host.querySelector('[role="menu"] [role="menuitem"]')?.textContent;
  await act(async () => plus().click());
  expect(firstItem(), "+ on the spaces tab leads with a session in a folder").toBe("New project / desktop session…");
  await act(async () => plus().click());

  await act(async () => setSidebarWorkspaceMode("bots"));
  expect(shape(), "the bots tab has the same top row").toEqual(quiet);
  const bar = host.querySelector('[role="tablist"]')!.closest("div.sticky")!;
  expect(bar.parentElement!.firstElementChild, "the switch leads the list").toBe(bar);
});

it("opening the inbox from a space leaves the space selected, so closing it brings the space back", async () => {
  setSidebarWorkspaceMode("workspace");
  selectWorkspaceSpace("wsl/sp-wiki", null);
  await act(async () => root.render(createElement(StoreProvider, null, createElement(Sidebar, { open: true, onClose: vi.fn() }))));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-sidebar-top-buttons] [data-test-inbox-button]")!.click());
  expect(hasWorkspaceSelection()).toBe(true);
  clearWorkspaceSelection();
});
