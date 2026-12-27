// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";

const space = (id: string): HerdrSpace => ({ id, machine: "wsl", name: id, cwd: `/${id}`, color: "ansi1", tabs: [] });
/** The store as a page that was just loaded has it. */
const reload = async () => { vi.resetModules(); return import("./external-agents-store"); };
beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("opens again on the space and terminal that were open, until something else is opened over them", async () => {
  let store = await reload();
  expect(store.hasWorkspaceSelection()).toBe(false);
  store.selectWorkspaceSpace("wsl/a", "herdr:wsl:t1");
  store = await reload();
  expect([store.getSidebarWorkspaceMode(), store.getSelectedWorkspaceSpaceId(), store.getSelectedExternalAgentId()]).toEqual(["workspace", "wsl/a", "herdr:wsl:t1"]);
  store.clearWorkspaceSelection();
  store = await reload();
  expect(store.hasWorkspaceSelection()).toBe(false);
});

it("starts without a place when what was kept cannot be read", async () => {
  for (const kept of ["{", "null", "[]", '{"spaceId":3,"agentId":{}}']) {
    localStorage.setItem("omb.sidebar.workspacePlace", kept);
    const store = await reload();
    expect([store.getSelectedWorkspaceSpaceId(), store.getSelectedExternalAgentId()], kept).toEqual([null, null]);
  }
});

it("goes on to the next space when the open one is deleted, and stays with the spaces when none is left", async () => {
  const store = await reload();
  const { NO_SPACE } = await import("./workspace-place");
  for (const id of ["a", "b", "c"]) store.upsertWorkspaceSpace(space(id));
  store.selectWorkspaceSpace("b", "herdr:wsl:t1");
  store.removeWorkspaceSpace("a");
  expect(store.getSelectedWorkspaceSpaceId()).toBe("b");
  store.removeWorkspaceSpace("b");
  expect([store.getSelectedWorkspaceSpaceId(), store.getSelectedExternalAgentId()]).toEqual(["c", null]);
  store.upsertWorkspaceSpace(space("a"));
  store.upsertExternalAgentSnapshot({ id: "herdr:wsl:lead", source: "herdr", title: "", machine: "wsl", program: "claude", attention: "idle", coordinator: true, space: "a", updatedAt: "2026-12-11T10:00:00Z", canSend: true, canKeys: true, canInterrupt: true });
  store.removeWorkspaceSpace("c");
  expect([store.getSelectedWorkspaceSpaceId(), store.getSelectedExternalAgentId()]).toEqual(["a", "herdr:wsl:lead"]);
  store.removeWorkspaceSpace("a");
  expect(store.getSelectedWorkspaceSpaceId()).toBe(NO_SPACE);
  expect(store.hasWorkspaceSelection()).toBe(true);
});
