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
  return { SidebarInboxRow: () => h("div", { "data-test-inbox-row": "" }), SidebarInboxButton: () => h("button", { "data-test-inbox-button": "" }) };
});
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: vi.fn(async () => ({})) }));
vi.mock("@/state/inbox", async (original) => ({ ...await original<typeof import("@/state/inbox")>(), useInboxSupport: () => "yes" as const }));
vi.mock("@/lib/external-agents-store", async (original) => ({
  ...await original<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents: [], spaces: [], machines: [], herdrConnected: true, available: true, refresh: vi.fn() }),
}));

const { Sidebar } = await import("./Sidebar");
const { setAdvancedMode } = await import("@/lib/interface-mode");
const { setSidebarWorkspaceMode } = await import("@/lib/external-agents-store");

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

it("gives the spaces tab the whole column: the bots' top chrome folds into the top row's inbox and search buttons", async () => {
  setSidebarWorkspaceMode("workspace");
  await act(async () => root.render(createElement(StoreProvider, null, createElement(Sidebar, { open: true, onClose: vi.fn() }))));
  expect(host.querySelector("[data-sidebar-atelier-pill]")).toBeNull();
  expect(host.querySelector("[data-test-inbox-row]")).toBeNull();
  expect(host.querySelector('input[aria-label="Search bots and messages"]')).toBeNull();
  expect(host.querySelector("[data-sidebar-top-buttons] [data-test-inbox-button]")).not.toBeNull();

  await act(async () => setSidebarWorkspaceMode("bots"));
  expect(host.querySelector('[data-sidebar-atelier-pill="inline"]')).not.toBeNull();
  expect(host.querySelector("[data-test-inbox-row]")).not.toBeNull();
  expect(host.querySelector('input[aria-label="Search bots and messages"]')).not.toBeNull();
  expect(host.querySelector("[data-sidebar-top-buttons] [data-test-inbox-button]")).toBeNull();
});
