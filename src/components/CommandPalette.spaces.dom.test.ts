// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api, dispatch } = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api, useStore: () => ({ state: { ...original.initialState, bots: [], groups: [] }, dispatch }) };
});
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api }));

import { clearWorkspaceSelection, getSelectedExternalAgentId, getSelectedWorkspaceSpaceId } from "@/lib/external-agents-store";
import { CommandPalette, openCommandPalette } from "./CommandPalette";

const terminal = (id: string, title: string, extra: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id: `herdr:wsl:${id}`, terminalId: `wsl/${id}`, source: "herdr", title, machine: "wsl", cwd: "/work/shop", program: "claude", space: "wsl/shop",
  attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true, ...extra,
});
const space = (id: string, name: string, cwd: string): HerdrSpace => ({ id: `wsl/${id}`, machine: "wsl", name, cwd, color: "ansi1", tabs: [] });
const lead = terminal("t1", "Herdr-core setup", { coordinator: true }), login = terminal("t2", "Login page");

let root: Root, host: HTMLDivElement;
beforeEach(async () => {
  api.mockImplementation(async (path: string) => {
    if (path === "/api/external-agents") return { agents: [lead, login, terminal("t3", "Login elsewhere", { space: undefined })], herdrConnected: true };
    if (path === "/api/external-agents/spaces") return { spaces: [space("shop", "Little shop", "/work/shop"), space("diary", "Diary", "/work/diary")], versions: {} };
    return { hits: [] };
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(CommandPalette)));
  await act(async () => openCommandPalette());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearWorkspaceSelection();
  vi.clearAllMocks();
});

const input = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
const type = (words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), words);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const rows = () => [...document.querySelectorAll('[role="dialog"] [data-palette-space]')].map((mark) => mark.closest("button")!.textContent);

it("finds a space by its name or folder, and opens it on Enter", async () => {
  await type("diary");
  expect(rows()).toHaveLength(1);
  await enter();
  expect(getSelectedWorkspaceSpaceId()).toBe("wsl/diary");
  expect(getSelectedExternalAgentId()).toBeNull();
  expect(dispatch).toHaveBeenCalledWith({ type: "showChat" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("finds a coordinator by what the sidebar calls it, or by its space", async () => {
  await type("coordinator");
  expect(rows()).toEqual([expect.stringContaining("Little shop")]);
  await enter();
  expect([getSelectedWorkspaceSpaceId(), getSelectedExternalAgentId()]).toEqual(["wsl/shop", lead.id]);
  await act(async () => openCommandPalette());
  await type("little");
  expect(rows()).toHaveLength(2);
});

it("finds a terminal by its title, one in a space only", async () => {
  await type("login");
  expect(rows()).toEqual([expect.stringContaining("Login page")]);
  await enter();
  expect([getSelectedWorkspaceSpaceId(), getSelectedExternalAgentId()]).toEqual(["wsl/shop", login.id]);
});
