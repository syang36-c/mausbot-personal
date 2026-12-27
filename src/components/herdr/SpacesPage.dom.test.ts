// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import { setLocale } from "@/lib/i18n";
import * as external from "@/lib/external-agents-store";
import { NEW_SPACE_MENU, NO_SPACE } from "@/lib/workspace-place";
import { SpacesPage } from "./SpacesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const store = vi.hoisted(() => ({ now: {} as Record<string, unknown>, error: null as string | null }));
vi.mock("@/state/store-select", async (load) => ({ ...await load<typeof import("@/state/store-select")>(), useStoreSelector: (select: (state: unknown) => unknown) => select({ error: store.error }) }));
vi.mock("@/lib/external-agents-store", async (load) => ({
  ...await load<typeof import("@/lib/external-agents-store")>(), useExternalAgentsStore: () => store.now,
}));
const space = (id: string): HerdrSpace => ({ id, machine: "wsl", name: id, cwd: `/${id}`, color: "ansi1", tabs: [] });
let root: Root, host: HTMLElement;
const draw = async (now: Record<string, unknown>) => {
  store.now = { spaces: [], machines: [], spacesRead: true, available: true, loading: false, loadFailed: false, ...now };
  await act(async () => root.render(createElement(SpacesPage)));
};
beforeEach(() => { vi.useFakeTimers(); setLocale("zh"); host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); external.clearWorkspaceSelection(); external.setSidebarWorkspaceMode("bots"); vi.useRealTimers(); });

it("says what a space is when there is none, and opens the menu that makes one", async () => {
  external.selectWorkspaceSpace(NO_SPACE, null);
  await draw({});
  expect(host.textContent).toContain("还没有空间");
  const asked = vi.fn();
  window.addEventListener(NEW_SPACE_MENU, asked);
  act(() => host.querySelector<HTMLButtonElement>("button")!.click());
  window.removeEventListener(NEW_SPACE_MENU, asked);
  expect(asked).toHaveBeenCalledTimes(1);
});

it("waits for the list before it says anything, then opens a space there is", async () => {
  external.selectWorkspaceSpace(NO_SPACE, null);
  await draw({ spacesRead: false, loading: true });
  expect(host.textContent).not.toContain("还没有空间");
  await draw({ spaces: [space("a")] });
  await act(async () => { vi.runAllTimers(); });
  expect(external.getSelectedWorkspaceSpaceId()).toBe("a");
});

it("leaves the last open space for another only once it stays away", async () => {
  external.selectWorkspaceSpace("gone", null);
  await draw({ spaces: [space("a")] });
  expect(external.getSelectedWorkspaceSpaceId()).toBe("gone");
  await act(async () => { vi.runAllTimers(); });
  expect(external.getSelectedWorkspaceSpaceId()).toBe("a");
});

it("keeps the place of a space whose machine is not connected, and says so", async () => {
  external.selectWorkspaceSpace("box/sp1", "herdr:box:t1");
  const machine = (state: string) => ({ name: "box", target: "", state });
  await draw({ spaces: [space("a")], machines: [machine("connecting")] });
  await act(async () => { vi.runAllTimers(); });
  expect([external.getSelectedWorkspaceSpaceId(), external.getSelectedExternalAgentId()]).toEqual(["box/sp1", "herdr:box:t1"]);
  expect(host.textContent).toContain("box 还没连上");
  await draw({ spaces: [space("a")], machines: [machine("connected")] });
  await act(async () => { vi.runAllTimers(); });
  expect(external.getSelectedWorkspaceSpaceId()).toBe("a");
});

it("says why a space could not be made", async () => {
  external.selectWorkspaceSpace(NO_SPACE, null);
  store.error = "磁盘满了";
  await draw({});
  store.error = null;
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("磁盘满了");
});

it("goes back to the bots when a project's conversation that was open is no more", async () => {
  external.selectExternalAgent("herdr:wsl:gone");
  external.setSidebarWorkspaceMode("sessions");
  await draw({ spaces: [space("a")] });
  await act(async () => { vi.runAllTimers(); });
  expect(external.hasWorkspaceSelection()).toBe(false);
});
