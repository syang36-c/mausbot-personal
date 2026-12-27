// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearExternalAgentTombstonesForTests, clearWorkspaceSelection, refreshWorkspaceSpaces, revealWorkspaceAgent, selectWorkspaceSpace, setTerminalsListed, upsertWorkspaceSpace, useExternalAgentsStore, useSelectedExternalAgentId, useSelectedWorkspaceSpaceId } from "@/lib/external-agents-store";
import { ApiError } from "@/state/api";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrPaneNode, HerdrSpace, HerdrTab } from "../../shared/herdr-workspace-types";
import type { HerdrSplitStageProps } from "./herdr/HerdrSplitStage";
import type { HerdrTerminalPaneProps } from "./herdr/HerdrTerminalPane";
import { ExternalAgentCenterView } from "./ExternalAgentCenterView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api }));
vi.mock("@/state/store-select", async (load) => ({
  ...await load<typeof import("@/state/store-select")>(), useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (state: unknown) => unknown) => select({ bots: [], error: null, connected: true }),
}));
vi.mock("./herdr/HerdrSplitStage", async (load) => {
  const original = await load<typeof import("./herdr/HerdrSplitStage")>();
  return { ...original, HerdrSplitStage: (props: HerdrSplitStageProps) => { stage = props; return createElement(original.HerdrSplitStage, props); } };
});
vi.mock("./herdr/HerdrTerminalPane", () => ({
  HerdrTerminalPane: (props: HerdrTerminalPaneProps) => {
    useLayoutEffect(() => props.onMinimumSize?.({ width: 100, height: 100 }), []);
    return createElement("div", { "data-terminal": props.agent.id, draggable: true, onDragStart: (e: unknown) => startHerdrPaneDrag(e as never, props.agent) });
  },
}));
import { startHerdrPaneDrag } from "@/lib/herdr-pane-drag";

const leaf = (id: string) => ({ kind: "leaf" as const, id: `wsl/${id}`, terminalId: `wsl/${id}`, agentId: `herdr:wsl:${id}`, viewMode: "terminal" as const });
const three = (): HerdrTab[] => [{ id: "wsl/tab", title: "Terminal", named: false, root: {
  kind: "split", id: "wsl/outer", direction: "row", ratio: 0.3, first: leaf("a"),
  second: { kind: "split", id: "wsl/inner", direction: "col", ratio: 0.7, first: leaf("b"), second: leaf("c") },
} }];
/** The layout by its terminals and sizes: what the person sees of it. */
const sketch = (node: HerdrPaneNode): unknown => node.kind === "leaf" ? node.terminalId!.slice(4)
  : { [node.direction]: [sketch(node.first), sketch(node.second)], at: Number(node.ratio.toFixed(3)) };
const whole = { row: ["a", { col: ["b", "c"], at: 0.7 }], at: 0.3 };

let root: Root, host: HTMLElement, stage: HerdrSplitStageProps | undefined;
let space: HerdrSpace, server: { version: number; tabs: HerdrTab[] }, agents: ExternalAgentRecord[];
/** While set, the server answers a save, or a read of the spaces, only once it resolves, as a slow machine does. */
let saving: PromiseWithResolvers<void> | undefined, listing: PromiseWithResolvers<void> | undefined;

const Workspace = () => {
  useExternalAgentsStore();
  return createElement(ExternalAgentCenterView, { spaceId: useSelectedWorkspaceSpaceId(), agentId: useSelectedExternalAgentId() });
};
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const mount = async () => { stage = undefined; root = createRoot(host); await act(async () => root.render(createElement(Workspace))); await settle(); };
const dock = () => [...host.querySelectorAll<HTMLButtonElement>('[role="toolbar"][aria-label="Minimized"] button')];
const shown = () => [...host.querySelectorAll<HTMLElement>("[data-terminal]")].map((el) => el.dataset.terminal!.slice(-1));
const minimize = async (id: string) => { act(() => stage!.onMinimizePane!(`wsl/${id}`)); await settle(); };
const putBack = async (id: string) => { act(() => dock().find((b) => b.textContent === `terminal ${id}`)!.click()); await settle(); };

beforeEach(async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1200, 800));
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  saving = listing = undefined;
  server = { version: 1, tabs: three() };
  space = { id: `wsl/${expect.getState().currentTestName}`, machine: "wsl", name: "A", cwd: "/a", color: "ansi1", tabs: server.tabs, version: 1 };
  agents = ["a", "b", "c", "new"].map((id) => ({
    id: `herdr:wsl:${id}`, source: "herdr", title: `terminal ${id}`, machine: "wsl", cwd: "/a", program: "codex", terminalId: `wsl/${id}`, space: space.id,
    attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
  }));
  const spare = agents.pop()!;
  const now = (): HerdrSpace => structuredClone({ ...space, ...server, activeTabId: server.tabs[0]?.id });
  const qualified = (node: HerdrPaneNode): HerdrPaneNode => ({ ...node, id: node.id.startsWith("wsl/") ? node.id : `wsl/${node.id}`,
    ...(node.kind === "split" ? { first: qualified(node.first), second: qualified(node.second) } : {}) } as HerdrPaneNode);
  api.mockReset();
  api.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === "/api/external-agents") return { agents, herdrConnected: true };
    if (path === "/api/external-agents/spaces") { const read = now(); await listing?.promise; return { spaces: [read], versions: {} }; }
    if (path === "/api/external-agents/machines") return { machines: [] };
    if (path === "/api/external-agents/spawn") { agents = [...agents, spare]; return { agent: spare }; }
    if (init?.method === "PUT") {
      const body = JSON.parse(init.body!) as { version: number; tabs: HerdrTab[] };
      if (body.version !== server.version) { await saving?.promise; throw new ApiError("Space layout changed", 409); }
      server = { version: server.version + 1, tabs: body.tabs.map((tab) => ({ ...tab, id: tab.id.startsWith("wsl/") ? tab.id : `wsl/${tab.id}`, root: qualified(tab.root) })) };
      const saved = now();
      await saving?.promise;
      return { space: saved };
    }
    return null;
  });
  upsertWorkspaceSpace(space);
  selectWorkspaceSpace(space.id, "herdr:wsl:b");
  await mount();
});
afterEach(async () => {
  saving?.resolve(); listing?.resolve();
  await act(async () => root.unmount());
  act(() => { clearWorkspaceSelection(); setTerminalsListed(false); clearExternalAgentTombstonesForTests(); });
  host.remove();
  vi.restoreAllMocks();
});

it("keeps a minimized pane's place and size in the split, and shows it in the bar with the sidebar open", async () => {
  act(() => setTerminalsListed(true));
  expect(shown()).toEqual(["a", "b", "c"]);
  await minimize("b");
  expect(shown()).toEqual(["a", "c"]);
  expect(stage!.tab.root).toMatchObject({ kind: "split", ratio: 0.3 });
  expect(dock().map((b) => b.textContent)).toEqual(["terminal b"]);
  expect(sketch(server.tabs[0]!.root)).toEqual(whole);

  await putBack("b");
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(sketch(stage!.tab.root)).toEqual(whole);
  expect(dock()).toEqual([]);
  expect(stage!.focusedPaneId).toBe("wsl/b");
});

it("keeps the split when every pane of it is minimized, also when the app is opened again", async () => {
  for (const id of ["b", "a", "c"]) await minimize(id);
  expect(shown()).toEqual([]);
  await act(async () => root.unmount());
  await mount();
  expect(dock().map((b) => b.textContent)).toEqual(["terminal a", "terminal b", "terminal c"]);
  for (const id of ["c", "a", "b"]) await putBack(id);
  expect(sketch(stage!.tab.root)).toEqual(whole);
});

it("puts a minimized pane back beside what is left when its neighbour is gone", async () => {
  await minimize("b");
  act(() => stage!.onClosePane("wsl/c", "herdr:wsl:c"));
  await settle();
  expect(shown()).toEqual(["a"]);
  await putBack("b");
  expect(sketch(stage!.tab.root)).toEqual({ row: ["a", "b"], at: 0.3 });
});

it("puts a minimized terminal back when it is opened from the sidebar or a search", async () => {
  await minimize("b");
  act(() => revealWorkspaceAgent(space.id, "herdr:wsl:b"));
  await settle();
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(sketch(server.tabs[0]!.root)).toEqual(whole);
  expect(stage!.focusedPaneId).toBe("wsl/b");
});

it("closes only the panes on screen with their tab, and keeps the minimized one", async () => {
  await minimize("b");
  act(() => host.querySelector<HTMLButtonElement>('[role="tablist"] [aria-haspopup="menu"]')!.click());
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === "End all 2 terminals")!.click());
  await settle();
  expect(server.tabs.map((tab) => sketch(tab.root))).toEqual(["b"]);
});

it("keeps every change made while the one before is still being saved", async () => {
  const slow = saving = Promise.withResolvers<void>();
  act(() => stage!.onMinimizePane!("wsl/b"));
  act(() => stage!.onMinimizePane!("wsl/a"));
  slow.resolve(); saving = undefined;
  await settle();
  expect(dock().map((b) => b.textContent)).toEqual(["terminal a", "terminal b"]);
  expect(sketch(server.tabs[0]!.root)).toEqual(whole);
  await putBack("a");
  expect(shown()).toEqual(["a", "c"]);
});

it("keeps the size given to a split that is still being saved", async () => {
  const slow = saving = Promise.withResolvers<void>();
  act(() => stage!.onSplitPane!("wsl/a", "col"));
  await settle();
  const split = stage!.tab.root.kind === "split" && stage!.tab.root.first;
  expect(split).toMatchObject({ kind: "split", ratio: 0.5 });
  act(() => stage!.onCommitSplitRatio((split as { id: string }).id, 0.8));
  slow.resolve(); saving = undefined;
  await settle();
  expect(sketch(server.tabs[0]!.root)).toEqual({ ...whole, row: [{ col: ["a", "new"], at: 0.8 }, whole.row[1]] });
});

it("does not bring an old layout back from a list read before the change", async () => {
  const slow = listing = Promise.withResolvers<void>();
  const reading = refreshWorkspaceSpaces();
  listing = undefined;
  await minimize("b");
  await act(async () => { slow.resolve(); await reading; });
  expect(shown()).toEqual(["a", "c"]);
});

it("does not bring an old layout back from a list read while the change is being saved", async () => {
  const slow = saving = Promise.withResolvers<void>();
  const old = server.tabs;
  act(() => stage!.onMinimizePane!("wsl/b"));
  const now = server.tabs;
  server.tabs = old;
  await act(async () => refreshWorkspaceSpaces());
  expect(shown()).toEqual(["a", "c"]);
  server.tabs = now;
  slow.resolve(); saving = undefined;
  await settle();
  expect(shown()).toEqual(["a", "c"]);
});

it("keeps a pane maximized when the app is opened again, and gives the split back", async () => {
  act(() => stage!.onToggleZoom("wsl/c"));
  expect(shown()).toEqual(["c"]);
  await act(async () => root.unmount());
  await mount();
  expect(shown()).toEqual(["c"]);
  act(() => stage!.onToggleZoom("wsl/c"));
  expect(sketch(stage!.tab.root)).toEqual(whole);
  expect(shown()).toEqual(["a", "b", "c"]);
});

it("trades the places of two panes when one is dropped on the middle of the other", async () => {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), get types() { return [...data.keys()]; } };
  const pane = (id: string) => host.querySelector(`[data-terminal="herdr:wsl:${id}"]`)!;
  const fire = (target: Element, type: string) => act(() => { target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 600, clientY: 400 }), { dataTransfer })); });
  fire(pane("a"), "dragstart");
  fire(pane("c"), "dragover");
  expect(host.querySelector<HTMLElement>("[data-pane-drop]")!.dataset.paneDrop).toBe("swap");
  fire(pane("c"), "drop");
  await settle();
  expect(sketch(server.tabs[0]!.root)).toEqual({ row: ["c", { col: ["b", "a"], at: 0.7 }], at: 0.3 });
});

it("gives every button around the panes room for a finger", async () => {
  await minimize("b");
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.length).toBeGreaterThan(5);
  expect(buttons.filter((button) => !button.closest(".touch-room")).map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([]);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Space options"]')!.click());
  expect(document.querySelector('[role="menu"]')!.classList).toContain("touch-room");
});
