// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { ExternalAgentCenterView } from "./ExternalAgentCenterView";
import { getSelectedWorkspaceSpaceId, selectWorkspaceSpace } from "@/lib/external-agents-store";
import type { Action } from "@/state/actions";
import { initialState, reducer, type AppState, type Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
let state: AppState;
vi.mock("@/state/api", async load => ({ ...await load<typeof import("@/state/api")>(), api }));
vi.mock("@/state/store-select", async load => ({
  ...await load<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => (action: Action) => { state = reducer(state, action); },
  useStoreSelector: (select: (state: AppState) => unknown) => select(state),
}));
vi.mock("@/lib/external-agents-store", async load => ({
  ...await load<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents: [terminal, desktop], spaces: [space], refresh: vi.fn() }),
}));
vi.mock("./herdr/HerdrSplitStage", async load => ({ ...await load<typeof import("./herdr/HerdrSplitStage")>(), HerdrSplitStage: () => null }));

const agent = (id: string, source: ExternalAgentRecord["source"]): ExternalAgentRecord => ({
  id, source, title: id, machine: "wsl", cwd: "/work", program: "codex", attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
});
const terminal = { ...agent("herdr:wsl:t1", "herdr"), terminalId: "wsl/t1" }, desktop = agent("codex-standalone:s1", "codex-standalone");
const space = { id: "wsl/sp1", machine: "wsl", name: "A", cwd: "/work", color: "ansi1", tabs: [
  { id: "tab", title: "t1", root: { kind: "leaf" as const, id: "p1", terminalId: "wsl/t1", agentId: terminal.id } },
] };
const bot = (id: string, extra: Partial<Bot> = {}) => ({ id, name: id, threadId: `${id}-main`, messages: [], tasks: [], ...extra }) as unknown as Bot;

let root: Root, host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  state = { ...initialState, bots: [bot("chief", { chiefOfStaff: true }), bot("other")], selectedId: "chief" };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
const answer = (adopt: () => Promise<unknown>) => api.mockImplementation(async (path: string) => path.endsWith("/adopt") ? adopt() : null);
const draw = (agentId: string, spaceId: string | null) => act(async () => root.render(createElement(ExternalAgentCenterView, { agentId, spaceId })));
const pin = () => act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Pin to chat")!.click());

it("goes to the conversation the terminal was pinned to, one this page has not heard of yet", async () => {
  answer(async () => ({ ok: true, botId: "chief", threadId: "pinned" }));
  selectWorkspaceSpace(space.id, terminal.id);
  await draw(terminal.id, space.id);
  await pin();
  expect(state).toMatchObject({ selectedId: "chief", activeView: "chat", notice: null });
  expect(state.bots[0]!.switchingTo).toBe("pinned");
  expect(getSelectedWorkspaceSpaceId()).toBeNull();
});

it("leaves the choice of bot to the server, and goes to the conversation another bot already has", async () => {
  answer(async () => ({ ok: true, botId: "other", threadId: "older" }));
  await draw(terminal.id, space.id);
  await pin();
  expect(JSON.parse(api.mock.calls.find(([path]) => path.endsWith("/adopt"))![1].body)).toEqual({});
  expect(state.selectedId).toBe("other");
  expect(state.bots[1]!.switchingTo).toBe("older");
});

it.each([[terminal.id, space.id], [desktop.id, null]])("says on the page that %s could not be pinned, and stays there", async (agentId, spaceId) => {
  answer(async () => { throw new Error("External agent not found."); });
  await draw(agentId, spaceId);
  await pin();
  await draw(agentId, spaceId);
  expect(host.textContent).toContain("Pin to chat: External agent not found.");
  expect(state.bots.some(({ switchingTo }) => switchingTo)).toBe(false);
});
