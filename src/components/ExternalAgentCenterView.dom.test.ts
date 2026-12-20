// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSplitStageProps } from "./herdr/HerdrSplitStage";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { ExternalAgentCenterView } from "./ExternalAgentCenterView";
import { publishExternalAgentEvent } from "@/lib/live-events";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api, select, save, upsert } = vi.hoisted(() => ({ api: vi.fn(), select: vi.fn(), save: vi.fn(async () => {}), upsert: vi.fn() }));
vi.mock("@/state/api", async load => ({ ...await load<typeof import("@/state/api")>(), api }));
vi.mock("@/state/store-select", async load => ({
  ...await load<typeof import("@/state/store-select")>(), useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (state: unknown) => unknown) => select({ bots: [] }),
}));
vi.mock("@/lib/external-agents-store", async load => ({
  ...await load<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents, spaces: [space], refresh: vi.fn() }),
  selectWorkspaceSpace: select, saveWorkspaceSpaceTabs: save, upsertExternalAgentSnapshot: upsert,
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
const button = (name: string) => [...document.querySelectorAll("button")].find(b => b.textContent === name || b.title === name)!;
const click = async (name: string) => act(async () => button(name).click());
const openDoc = async () => { await click("Files"); await act(async () => host.querySelector<HTMLButtonElement>('aside button[title="README.md"]')!.click()); };
const viewer = () => host.querySelector('[data-testid="herdr-document-viewer"]');
const inspector = () => host.querySelector('[data-testid="herdr-side-inspector"]');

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

it("waits until the terminal is visible before marking completion seen", async () => {
  vi.useFakeTimers();
  await render();
  await openDoc();
  agents = agents.map(a => a.id === "right" ? { ...a, attention: "done", unreadDone: true } : a);
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(900).then(() => {}));
  const seen = () => api.mock.calls.filter(([path]) => path.endsWith("/seen"));
  expect(seen()).toHaveLength(0);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
  await act(async () => vi.advanceTimersByTimeAsync(900).then(() => {}));
  expect(seen()).toHaveLength(0);
  visibility.mockReturnValue("visible");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => vi.advanceTimersByTimeAsync(900).then(() => {}));
  expect(seen()).toHaveLength(1);
});

it("returns to a standalone terminal without closing the open file", async () => {
  await render("other", null);
  await openDoc();
  const terminal = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent === "other");
  expect(terminal).toBeDefined();
  act(() => terminal!.click());
  expect(viewer()).toBeNull();
  expect(button("README.md")).toBeTruthy();
});

it("offers only explicit group and file close actions in the tabs", async () => {
  await render();
  await openDoc();
  const list = host.querySelector('[role="tablist"]')!;
  expect(list.querySelector('[title="Close pane"]')).toBeNull();
  expect(list.querySelector('[title="Close file"]')).not.toBeNull();
  const actions = list.querySelectorAll<HTMLButtonElement>('[aria-haspopup="menu"]');
  expect(actions).toHaveLength(1);
  act(() => actions[0]!.click());
  expect(document.querySelector('[role="menuitem"]')?.textContent).toContain("End all 2 terminals");
});

it("gives the phone preview full width when choosing a file", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
  await render();
  await openDoc();
  expect(viewer()).not.toBeNull();
  expect(inspector()).toBeNull();
  expect(viewer()?.querySelector("button:has(.lucide-columns-2)")).toBeNull();
});

it("shares remaining space between the preview and terminal with the inspector open", async () => {
  await render();
  await openDoc();
  await act(async () => viewer()!.querySelector<HTMLButtonElement>("button:has(.lucide-columns-2)")!.click());
  expect(inspector()).not.toBeNull();
  expect(viewer()?.parentElement?.classList.contains("shrink-0")).toBe(false);
  expect(host.querySelector("#term")?.parentElement?.classList.contains("shrink-0")).toBe(false);
});

it("keeps standalone remote file trees and previews on the terminal machine", async () => {
  agents[2] = { ...agents[2]!, terminalId: "gpu-box/t9", machine: "win32" };
  await render("other", null);
  await openDoc();
  for (const path of ["fs/tree?", "fs/file?"]) {
    const [url] = api.mock.calls.find(([url]) => url.includes(path))!;
    expect.soft(new URL(url, "http://localhost").searchParams.get("machine")).toBe("gpu-box");
  }
});

it("discards a stale screen and reads once more for updates during the request", async () => {
  await render();
  const first = Promise.withResolvers<unknown>();
  const latest = Promise.withResolvers<unknown>();
  const screen = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
  api.mockImplementation((path: string) => path.endsWith("/screen") ? screen(path) : Promise.resolve(null));
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  const updated = { ...agents[1]!, attention: "blocked" as const };
  await act(async () => {
    for (const agent of [agents[2]!, updated, updated]) publishExternalAgentEvent({ type: "external_agent.updated", agent, at: "" });
  });
  expect(screen).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve({ agent: agents[1], screenText: "stale" }));
  expect(upsert).not.toHaveBeenCalled();
  expect(stage.detailsById.right).toBeUndefined();
  expect(screen.mock.calls).toEqual([["/api/external-agents/right/screen"], ["/api/external-agents/right/screen"]]);
  await act(async () => latest.resolve({ agent: updated, screenText: "reply" }));
  expect(upsert).toHaveBeenCalledExactlyOnceWith(updated);
  expect(stage.detailsById.right?.screenText).toBe("reply");
});

it("reads an open chat pane once, not again when an unrelated terminal changes", async () => {
  await render();
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  const screens = () => api.mock.calls.filter(([path]) => String(path).endsWith("/screen")).map(([path]) => String(path));
  expect(screens()).toEqual(["/api/external-agents/right/screen"]);
  agents = agents.map(a => a.id === "other" ? { ...a, attention: "working" } : { ...a });
  await render();
  expect(screens()).toEqual(["/api/external-agents/right/screen"]);
});

it("keeps a finished conversation's unread marker until its steps have been read", async () => {
  vi.useFakeTimers();
  const finished: ExternalAgentRecord = { id: "agy:1", source: "agy-desktop", title: "agy", machine: "win32", program: "agy", attention: "done", unreadDone: true, turn: 2, updatedAt: "", canSend: true, canKeys: false, canInterrupt: false };
  agents = [finished];
  let reads = 0;
  api.mockImplementation(async (path: string) => {
    if (!path.endsWith("/screen")) return null;
    if (reads++ === 0) throw new Error("slow read failed");
    return { agent: finished, steps: [{ index: 0, role: "assistant", summary: "done" }] };
  });
  await render("agy:1", null);
  await act(async () => vi.advanceTimersByTimeAsync(900).then(() => {}));
  const seen = () => api.mock.calls.filter(([path]) => String(path).endsWith("/seen"));
  expect(seen()).toHaveLength(0);
  await act(async () => vi.advanceTimersByTimeAsync(25_000).then(() => {}));
  expect(seen()).toHaveLength(0);
  await act(async () => vi.advanceTimersByTimeAsync(900).then(() => {}));
  expect(seen()).toHaveLength(1);
});
