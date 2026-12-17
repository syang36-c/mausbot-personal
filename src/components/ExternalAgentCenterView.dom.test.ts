// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSplitStageProps } from "./herdr/HerdrSplitStage";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { ExternalAgentCenterView } from "./ExternalAgentCenterView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api, select, save } = vi.hoisted(() => ({ api: vi.fn(), select: vi.fn(), save: vi.fn(async () => {}) }));
vi.mock("@/state/api", async load => ({ ...await load<typeof import("@/state/api")>(), api }));
vi.mock("@/state/store-select", async load => ({
  ...await load<typeof import("@/state/store-select")>(), useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (state: unknown) => unknown) => select({ bots: [] }),
}));
vi.mock("@/lib/external-agents-store", async load => ({
  ...await load<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents, spaces: [space], refresh: vi.fn() }),
  selectWorkspaceSpace: select, saveWorkspaceSpaceTabs: save,
}));
vi.mock("./herdr/HerdrSplitStage", () => ({
  HerdrSplitStage: (props: HerdrSplitStageProps) => {
    stage = props;
    return createElement("div", { id: "term" });
  },
}));

let root: Root, host: HTMLElement, stage: HerdrSplitStageProps;
let agents: ExternalAgentRecord[], space: HerdrSpace;
const leaf = (id: string) => ({ kind: "leaf" as const, id, terminalId: "wsl/" + id, agentId: id });
const render = async (agentId = "right", spaceId: string | null = space.id) => {
  await act(async () => root.render(createElement(ExternalAgentCenterView, { agentId, spaceId })));
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.clearAllMocks();
  agents = ["left", "right", "other"].map(id => ({
    id, source: "herdr", title: id, machine: "wsl", cwd: "/" + id, program: "codex", terminalId: "wsl/" + id,
    attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
  }));
  space = { id: "wsl/a", machine: "wsl", name: "A", cwd: "/left", color: "ansi1", tabs: [
    { id: "pair", title: "pair", root: { kind: "split", id: "s", direction: "row", ratio: 0.5, first: leaf("left"), second: leaf("right") } },
    { id: "single", title: "single", root: leaf("other") },
  ] };
  api.mockImplementation(async (path: string) => {
    if (path.includes("fs/tree")) return { entries: [{ name: "README.md", isDir: false }] };
    if (path.includes("fs/file")) return { content: "# Hello" };
    return null;
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("splits in the source pane folder even before it receives focus", async () => {
  await render("left");
  await act(async () => stage.onSplitPane!("right", "row"));
  const [, init] = api.mock.calls.find(([path]) => path.endsWith("/spawn"))!;
  expect(JSON.parse(init.body).cwd).toBe("/right");
});

it("selects the maximized pane on returning to the tab", async () => {
  await render();
  act(() => stage.onToggleZoom("right"));
  await render("other");
  const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  act(() => tabs[0]!.click());
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
});

it("remembers chat mode without saving the layout through a refresh", async () => {
  await render();
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  expect(save).not.toHaveBeenCalled();
  space = structuredClone(space);
  await render();
  expect(stage.tab.root).toMatchObject({ second: { viewMode: "chat" } });
});
