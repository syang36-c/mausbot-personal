// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HerdrSplitStageProps } from "./herdr/HerdrSplitStage";
import type { HerdrTerminalPaneProps } from "./herdr/HerdrTerminalPane";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { coordinatorOverview, type CoordinatorOverview, type EndedWorker, type FlowItem, type GivenAnswer, type OverviewFacts } from "../../shared/coordinator-overview";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { ExternalAgentCenterView } from "./ExternalAgentCenterView";
import { agentRevealed, clearWorkspaceSelection, removeExternalAgentOptimistically, getAgentToReveal, getSelectedWorkspaceSpaceId, restoreWorkspaceAgent, revealWorkspaceAgent, setTerminalsListed, useStagePanes, type StagePanes } from "@/lib/external-agents-store";
import { publishExternalAgentEvent } from "@/lib/live-events";
import { updateTerminalComposer } from "@/lib/terminal-composer";
import { ApiError } from "@/state/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api, select, save, upsert } = vi.hoisted(() => ({ api: vi.fn(), select: vi.fn(), save: vi.fn<(_space: HerdrSpace, tabs: HerdrSpace["tabs"], id: string) => Promise<void>>(async () => {}), upsert: vi.fn() }));
vi.mock("@/state/api", async load => ({ ...await load<typeof import("@/state/api")>(), api }));
vi.mock("@/state/store-select", async load => ({
  ...await load<typeof import("@/state/store-select")>(), useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (state: unknown) => unknown) => select({ bots: [], error: storeError, connected }),
}));
vi.mock("@/lib/external-agents-store", async load => ({
  ...await load<typeof import("@/lib/external-agents-store")>(),
  useExternalAgentsStore: () => ({ agents, spaces: [space], refresh: vi.fn(), herdrConnected, loading: false, loadFailed: false }),
  selectWorkspaceSpace: select, saveWorkspaceSpaceTabs: save, upsertExternalAgentSnapshot: upsert,
}));
vi.mock("./herdr/HerdrSplitStage", async load => {
  const original = await load<typeof import("./herdr/HerdrSplitStage")>();
  return { ...original, HerdrSplitStage: (props: HerdrSplitStageProps) => {
    stage = props;
    return createElement("div", { id: "term" }, createElement(original.HerdrSplitStage, props));
  } };
});
vi.mock("./herdr/HerdrTerminalPane", () => ({
  HerdrTerminalPane: (props: HerdrTerminalPaneProps) => {
    terminals.set(props.agent.id, props);
    useLayoutEffect(() => { if (measureOnMount) props.onMinimumSize?.({ width: 192, height: 206 }); }, []);
    return createElement("div", { "data-terminal": props.agent.id });
  },
}));

const terminals = new Map<string, HerdrTerminalPaneProps>();
let root: Root, host: HTMLElement, stage: HerdrSplitStageProps;
let storeError: string | null;
const MODELS: Record<string, object[]> = {
  codex: [{ id: "gpt-a", label: "GPT-A", efforts: ["low", "high"] }, { id: "gpt-b", label: "GPT-B", efforts: ["low"] }],
  claude: [{ id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["low"] }, { id: "claude-fable-5-2", label: "Fable 5.2", efforts: ["low"] }],
};
const modelsAt = (path: string) => { const at = path.split("/models?")[1]; return at ? { models: MODELS[new URLSearchParams(at).get("program")!] } : undefined; };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const pick = async (label: string, value: string) => {
  const select = dialog().querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
const submit = () => act(async () => { dialog().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
let connected = true, herdrConnected = true;
let measureOnMount = true;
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
  terminals.clear();
  for (const id of ["left", "right", "other"]) removeExternalAgentOptimistically(id);
  storeError = null;
  connected = herdrConnected = true;
  measureOnMount = true;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1200, 600));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.clearAllMocks();
  agents = ["left", "right", "other"].map(id => ({
    id, source: "herdr", title: id, machine: "wsl", cwd: "/" + id, program: "codex", terminalId: "wsl/" + id,
    attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
  }));
  space = { id: "wsl/" + expect.getState().currentTestName, machine: "wsl", name: "A", cwd: "/left", color: "ansi1", tabs: [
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

it("shows the steps but not the stale screen of a read an update overtook, and reads once more", async () => {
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
  const steps = [{ index: 0, role: "assistant", summary: "said", content: "said" }];
  await act(async () => first.resolve({ agent: agents[1], screenText: "stale", steps }));
  expect(upsert).not.toHaveBeenCalled();
  expect(stage.detailsById.right).toMatchObject({ steps });
  expect(stage.detailsById.right?.screenText).toBeUndefined();
  expect(screen.mock.calls).toEqual([["/api/external-agents/right/screen"], ["/api/external-agents/right/screen"]]);
  await act(async () => latest.resolve({ agent: updated, screenText: "reply" }));
  expect(upsert).toHaveBeenCalledExactlyOnceWith(updated);
  expect(stage.detailsById.right?.screenText).toBe("reply");
});

const step = (index: number, content: string) => ({ index, role: "assistant" as const, summary: content, content });
const screenReads = () => api.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/screen"));
const reopen = async (agentId: string) => {
  act(() => root.unmount());
  root = createRoot(host);
  await render(agentId);
};
/** Coordinators open on their conversation; each has a tab of its own. */
const coordinators = () => {
  agents = agents.map((a) => ({ ...a, id: `${space.id}:${a.id}`, coordinator: true }));
  space = { ...space, tabs: agents.map((a) => ({ id: `tab-${a.id}`, title: a.title, root: { kind: "leaf", id: `pane-${a.id}`, terminalId: a.terminalId, agentId: a.id } })) };
  return agents.map((a) => a.id) as [string, string, string];
};

it("opens a conversation from its newest steps, then reads the whole of it", async () => {
  const [first] = coordinators();
  const quick = Promise.withResolvers<unknown>(), whole = Promise.withResolvers<unknown>();
  api.mockImplementation((path: string) => path.endsWith("?quick=1") ? quick.promise : path.endsWith("/screen") ? whole.promise : Promise.resolve(null));
  await render(first);
  expect(host.textContent).toContain("Loading the conversation");
  expect(host.textContent).not.toContain("Say what you want done");
  await act(async () => quick.resolve({ agent: agents[0], recentOnly: true, steps: [step(900, "newest reply")] }));
  expect(host.textContent).toContain("newest reply");
  expect(host.textContent).not.toContain("Loading the conversation");
  expect(upsert).not.toHaveBeenCalled();
  const newest = [...host.querySelectorAll('[data-look="message-bot"]')].at(-1);
  await act(async () => whole.resolve({ agent: agents[0], steps: [step(10, "older reply"), step(900, "newest reply")] }));
  expect(host.textContent).toContain("older reply");
  expect([...host.querySelectorAll('[data-look="message-bot"]')].at(-1)).toBe(newest);
  expect(screenReads()).toEqual([`/api/external-agents/${encodeURIComponent(first)}/screen?quick=1`, `/api/external-agents/${encodeURIComponent(first)}/screen`]);
});

it("shows a conversation opened before at once, never in another terminal, and without its old screen", async () => {
  const [first, second] = coordinators();
  api.mockImplementation(async (path: string) => path.includes(encodeURIComponent(first)) ? { agent: agents[0], screenText: "old prompt", steps: [step(5, "said in the first")] } : null);
  await render(first);
  expect(host.textContent).toContain("said in the first");
  api.mockImplementation((_path: string, init?: RequestInit) => new Promise((_resolve, reject) => { init?.signal?.addEventListener("abort", () => reject(new Error("left"))); }));
  await reopen(second);
  expect(host.textContent).not.toContain("said in the first");
  expect(host.textContent).toContain("Loading the conversation");
  await reopen(first);
  expect(host.textContent).toContain("said in the first");
  expect(stage.detailsById[first]?.screenText).toBeUndefined();
});

it("tells an empty conversation from one that could not be read, and keeps what it had", async () => {
  const [first, second, third] = coordinators();
  const failed = "Couldn't read the latest messages", guide = "Say what you want done";
  api.mockImplementation(async (path: string) => {
    if (!path.includes("/screen")) return null;
    if (path.includes(encodeURIComponent(first))) return { agent: agents[0], steps: [] };
    if (path.includes(encodeURIComponent(second))) throw new Error("down");
    return { agent: agents[2], steps: [step(1, "kept reply")] };
  });
  await render(first);
  expect(host.textContent).toContain(guide);
  await reopen(second);
  expect(host.textContent).toContain(failed);
  expect(host.textContent).not.toContain(guide);
  await reopen(third);
  expect(host.textContent).not.toContain(failed);
  api.mockImplementation(async (path: string) => path.includes("/screen") ? { agent: agents[2], stepsUnread: true } : null);
  await reopen(third);
  expect(host.textContent).toContain("kept reply");
  expect(host.textContent).toContain(failed);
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

it.each([["throws", () => Promise.reject(new Error("slow read failed"))], ["finds the steps unreadable", () => ({ agent: agents[0], stepsUnread: true })]])("keeps a finished conversation's unread marker while a read %s, until its steps have been read", async (_how, fail) => {
  vi.useFakeTimers();
  const finished: ExternalAgentRecord = { id: "agy:1", source: "agy-desktop", title: "agy", machine: "win32", program: "agy", attention: "done", unreadDone: true, turn: 2, updatedAt: "", canSend: true, canKeys: false, canInterrupt: false };
  agents = [finished];
  let reads = 0;
  api.mockImplementation(async (path: string) => {
    if (!path.endsWith("/screen")) return null;
    if (reads++ === 0) return fail();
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

it("gives a minimized terminal opened from the sidebar the layout actions of a tab, saving it only when one is used", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render("other");
  const pane = stage.tab.root.id;
  expect(stage.focusedPaneId).toBe(pane);
  expect(button("Restore terminal: other")).toBeUndefined();
  expect(terminals.get("other")!.onSplitRight).toBeDefined();
  await act(async () => stage.onToggleViewMode!(pane, "chat"));
  expect(stage.tab.root).toMatchObject({ viewMode: "chat" });
  await act(async () => stage.onToggleViewMode!(pane, "terminal"));
  await openDoc();
  expect(stage.focusedPaneId).toBeNull();
  const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent === "other")!;
  act(() => tab.click());
  expect(viewer()).toBeNull();
  expect(stage.focusedPaneId).toBe(pane);
  expect(save).not.toHaveBeenCalled();

  api.mockResolvedValueOnce({ agent: { ...agents[0], id: "new", terminalId: "wsl/new" } });
  await act(async () => stage.onSplitPane!(pane, "row"));
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [space.tabs[0], expect.objectContaining({ id: stage.tab.id, named: false,
    root: expect.objectContaining({ kind: "split", direction: "row", first: expect.objectContaining({ agentId: "other" }), second: expect.objectContaining({ agentId: "new" }) }),
  })], stage.tab.id);
});

it("puts a minimized terminal opened from the sidebar back in the bar without saving the layout", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render("other");
  act(() => stage.onMinimizePane!(stage.tab.root.id));
  expect(select).toHaveBeenLastCalledWith(space.id, null);
  await render("");
  expect(button("Restore terminal: other")).toBeDefined();
  expect(save).not.toHaveBeenCalled();
});

it("stays in the space when a minimized terminal opened from the sidebar is closed, unless another was picked meanwhile", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  revealWorkspaceAgent(space.id, "other");
  await render("other");
  await act(async () => stage.onClosePane(stage.tab.root.id, "other"));
  expect(api.mock.calls.some(([path]) => path === "/api/external-agents/other/close")).toBe(true);
  expect(getSelectedWorkspaceSpaceId()).toBe(space.id);
  expect(select).toHaveBeenLastCalledWith(space.id, null);

  select.mockClear();
  const closing = Promise.withResolvers<null>();
  api.mockImplementation((path: string) => path.endsWith("/close") ? closing.promise : Promise.resolve(null));
  act(() => stage.onClosePane(stage.tab.root.id, "other"));
  await render("left");
  await act(async () => closing.resolve(null));
  expect(select).not.toHaveBeenCalled();
  act(() => clearWorkspaceSelection());
});

it("offers a conversation that was never shown as a terminal the splits it has room for", async () => {
  agents[2]!.coordinator = true;
  await render("other");
  expect(terminals.has("other")).toBe(false);
  expect(button("Split right")).toBeDefined();
  expect(button("Split down")).toBeDefined();
  api.mockResolvedValueOnce({ agent: { ...agents[0], id: "new", terminalId: "wsl/new" } });
  await click("Split right");
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [space.tabs[0], expect.objectContaining({
    root: expect.objectContaining({ kind: "split", direction: "row", first: expect.objectContaining({ agentId: "other" }) }),
  })], "single");
});

it("offers a conversation no split without room for two panes", async () => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 400, 400));
  agents[2]!.coordinator = true;
  await render("other");
  expect(button("Split right")).toBeUndefined();
  expect(button("Split down")).toBeUndefined();
  expect(button("Close terminal")).toBeDefined();
});

/** The coordinator's page over what the server makes of `list`, the list it keeps, and of the terminals it started. */
async function openOverview(list: string, started: Partial<ExternalAgentRecord>[] = [], facts: Partial<OverviewFacts> = {}) {
  const [lead, worker, own] = agents;
  Object.assign(lead!, { coordinator: true, space: space.id });
  agents = [lead!, own!, ...started.map((extra) => ({ ...worker!, title: extra.id!, named: true, terminalId: "wsl/" + extra.id, space: space.id, parent: "left", ...extra }))];
  space.tabs[0]!.root = leaf("left");
  let writtenAt = Date.parse("2026-12-27T03:14:00Z"), given: GivenAnswer[] = [];
  api.mockImplementation(async (path: string, init?: { body?: string; method?: string }) => {
    const { text, about } = path.endsWith("/send") && init?.body ? JSON.parse(init.body) as { text: string; about?: { question?: string } } : {};
    if (text && about?.question) given.push({ question: about.question, text, at: writtenAt + 1, to: "left" });
    if (!path.endsWith("/overview")) return null;
    const overview = coordinatorOverview({
      coordinator: agents.find(({ id }) => id === "left")!, terminals: agents.filter(({ id }) => id !== "left"), list: { text: list, writtenAt }, lost: [], now: Date.now(), answers: given, ...facts,
    });
    return init?.method === "POST" ? { overview } : overview;
  });
  await render("left");
  const panel = host.querySelector("[data-coordinator-page] aside")!;
  const strip = host.querySelector<HTMLButtonElement>('[data-coordinator-page] button[aria-expanded][aria-controls]')!;
  const controlled = (button: Element) => document.getElementById(button.getAttribute("aria-controls")!)!;
  const row = (name: string) => [...panel.querySelectorAll("li:not([data-group])")].find((li) => li.textContent!.includes(name))!;
  /** What is opened beside the list. */
  const detail = () => panel.querySelector<HTMLElement>("[data-overview-detail]");
  /** Opens a line or a thing from the list, or closes it again; a question comes to the front. */
  const look = (name: string) => act(async () => [...panel.querySelectorAll<HTMLButtonElement>("button[data-opener], li[data-row] > button")].find((each) => each.textContent!.includes(name))!.click());
  /** Reads again what the coordinator has in hand. */
  const reread = async () => {
    agents = agents.map((agent) => agent.id === "left" ? { ...agent, updatedAt: `${agent.updatedAt}+` } : agent);
    await render("left");
  };
  /** The coordinator reads what it was sent. */
  const hear = () => { given = given.map((answer) => ({ readAt: writtenAt, ...answer })); };
  /** The coordinator writes its list anew. */
  const rewrite = async (next: string) => {
    list = next;
    writtenAt += 60_000;
    await reread();
  };
  return { panel, strip, controlled, row, detail, look, hear, rewrite, reread };
}
const words = (row: Element) => row.querySelector('[dir="auto"]')?.textContent;
/** The things not done yet that stand open, each with what its marks say. */
const undone = (panel: Element) => [...panel.querySelectorAll("[data-undone] li[data-row]")].map((row) => `${words(row)}: ${row.querySelector(".sr-only")!.textContent}`);
/** The one thing in front that waits for the person. */
const front = (panel: Element) => panel.querySelector<HTMLElement>("[data-ask-now]");
const verdict = (panel: Element) => panel.querySelector("h2")?.textContent;
const lines = (panel: Element) => ["done", "decisions", "other", "formers"].flatMap((kind) => [...panel.querySelectorAll(`button[data-opener="${kind}"]`)].map((line) => line.textContent));

it("opens a coordinator's worker on its conversation, under a way back to the coordinator", async () => {
  await openOverview("", [{ id: "t1", title: "Build" }]);
  expect(host.querySelector("nav")).toBeNull();
  await render("t1");
  expect(stage.tab.root).toMatchObject({ agentId: "t1", viewMode: "chat" });
  expect(host.querySelector("nav")!.textContent).toBe("Back to Coordinator");
  await act(async () => stage.onToggleViewMode!(stage.tab.root.id, "terminal"));
  expect(terminals.get("t1")).toBeDefined();
  await click("Back to Coordinator");
  expect(getAgentToReveal()).toBe("left");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
  await render("other");
  expect(host.querySelector("nav")).toBeNull();
  expect(stage.tab.root).not.toMatchObject({ viewMode: "chat" });
});

it("goes back to the coordinator when a worker opened from it is closed or minimized", async () => {
  await openOverview("", [{ id: "t1", title: "Build" }]);
  space.tabs[0]!.root = leaf("other");
  await render("left");
  await render("t1");
  act(() => stage.onMinimizePane!(stage.tab.root.id));
  expect(select).toHaveBeenLastCalledWith(space.id, "left");
  select.mockClear();
  revealWorkspaceAgent(space.id, "t1");
  api.mockImplementation(async (path: string) => { if (path.endsWith("/close")) await act(async () => root.render(createElement(ExternalAgentCenterView, { agentId: null, spaceId: space.id }))); return null; });
  await act(async () => stage.onClosePane(stage.tab.root.id, "t1"));
  await vi.waitFor(() => expect(select).toHaveBeenCalledWith(space.id, "left"));
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
});

it("keeps the way back over a worker that covers the coordinator beside it", async () => {
  await openOverview("", [{ id: "t1", title: "Build" }]);
  space.tabs[0]!.root = { kind: "split", id: "s", direction: "row", ratio: 0.5, first: leaf("left"), second: leaf("t1") };
  await render("t1");
  expect(button("Back to Coordinator")).toBeUndefined();
  act(() => stage.onToggleZoom("t1"));
  expect(button("Back to Coordinator")).toBeDefined();
});

it("calls the coordinator by the name it was given, everywhere on its page", async () => {
  await openOverview("", [{ id: "t1", title: "Build" }]);
  const title = () => host.querySelector("[data-coordinator-page] h1")!.textContent;
  expect(title()).toBe("Coordinator");
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, title: "Shop lead", named: true } : agent);
  await render("left");
  expect(title()).toBe("Shop lead");
  await render("t1");
  expect(button("Back to Shop lead")).toBeDefined();
});

it("renames a terminal from its conversation too, and a coordinator without a name from an empty box", async () => {
  await openOverview("", [{ id: "t1", title: "Build" }]);
  const box = () => host.querySelector<HTMLInputElement>('input[aria-label="Session title"]');
  const write = async (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box()!, text);
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const labels = () => api.mock.calls.filter(([path]) => path.endsWith("/label")).map(([path, init]) => [path, JSON.parse(init.body).title]);
  await click("Rename");
  expect([box()!.value, box()!.placeholder]).toEqual(["", "Coordinator"]);
  await act(async () => box()!.form!.requestSubmit());
  expect([box(), labels()]).toEqual([null, []]);
  await click("Rename");
  await write("Shop lead");
  await act(async () => box()!.form!.requestSubmit());
  expect(labels()).toEqual([["/api/external-agents/left/label", "Shop lead"]]);
  await render("t1");
  await click("Rename");
  expect(box()!.value).toBe("Build");
  await act(async () => box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(box()).toBeNull();
});

it("says in words that a message did not go while the app was cut off, until it is connected again", async () => {
  await openOverview("", [{ id: "t1" }]);
  api.mockImplementation(async (path: string) => { if (path.endsWith("/send")) throw new TypeError("Failed to fetch"); return null; });
  await act(async () => { await Promise.resolve(stage.onSendMessage!("left", "hello")).catch(() => {}); });
  const alert = () => host.querySelector('[role="alert"]')?.textContent ?? null;
  expect(alert()).toBe("Couldn't connect. This message hasn't been sent and is still in the box.");
  api.mockImplementation(async (path: string) => { if (path.endsWith("/send")) throw new ApiError("502 Bad Gateway", 502, {}); return null; });
  await act(async () => { await Promise.resolve(stage.onSendMessage!("left", "hello")).catch(() => {}); });
  expect(alert()).toBe("Couldn't connect. This message hasn't been sent and is still in the box.");
  connected = false;
  await render("left");
  expect(alert()).toContain("Couldn't connect");
  connected = true;
  await render("left");
  expect(alert()).toBeNull();
});

it("folds the coordinator's overview when one of its terminals is opened from it", async () => {
  const { strip, controlled } = await openOverview("", [{ id: "t1", title: "Build", attention: "working" }]);
  const panel = controlled(strip);
  act(() => strip.click());
  expect(panel.hidden).toBe(false);
  await act(async () => panel.querySelector<HTMLButtonElement>('li[data-row] > button')!.click());
  await act(async () => panel.querySelector<HTMLButtonElement>('button[title="Open the terminal for Build"]')!.click());
  expect(panel.hidden).toBe(true);
  expect(getAgentToReveal()).toBe("t1");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
});

it("puts one thing that needs the person in front, and everything not done yet in one table at the step it is at", async () => {
  const { panel, strip, detail, look } = await openOverview([
    "# Goal", "- [已完成] Check · on your desktop", "- [排队] Later · after Build", "- No state", "- [待安装] Fold rows · desktop", "- [等你定 不急] Which blue?", "- [等你定] Restart now? · installs two", "## 决定", "- Keep it",
  ].join("\n"), [
    { id: "t1", title: "Build", program: "claude", attention: "working", statusMessage: "Running cd /home/me" }, { id: "t2", title: "Review", program: "claude", attention: "done", turn: 1 },
    { id: "t3", title: "Fold rows", attention: "done", turn: 1 }, { id: "t5", title: "Check", turn: 2 },
  ]);
  expect([verdict(panel), front(panel)!.querySelector("h3")!.textContent, front(panel)!.querySelector("h2")!.title]).toEqual(["2 for you to decide", "Restart now?", "Goal"]);
  expect(front(panel)!.textContent).toContain("installs two");
  expect(undone(panel)).toEqual(["Restart now?: Needs you · Ask", "Which blue?: Needs you · Ask", "Build: Claude Code · Do", "Review: Claude Code · Check", "Fold rows: Queued · Ship", "No state: Unclear", "Later: Queued · Do"]);
  expect([...panel.querySelectorAll("[data-undone] li[data-row]")].map((row) => row.querySelector("[data-at]")?.getAttribute("data-step"))).toEqual(["ask", "ask", "do", "review", "install", undefined, "do"]);
  expect([...panel.querySelectorAll("[data-undone] li[data-row]")].map((row) => row.querySelectorAll("[data-step]").length), "drawn from the step it is at to the last").toEqual([5, 5, 4, 3, 2, 0, 4]);
  expect(lines(panel)).toEqual(["Done1", "Decided1"]);
  expect(strip.textContent).toBe("2 needs you · 1 in progress · 1 to install · 1 unclear");
  expect(panel.textContent).not.toMatch(/Running cd|after Build|noted/);
  expect(detail()).toBeNull();
  await look("Fold rows");
  expect([detail()!.querySelector("[data-job] h3 + p")!.textContent, detail()!.textContent]).toEqual(["To install", expect.stringContaining("desktop")]);
  await look("Decided");
  expect(detail()!.querySelector("ul")!.textContent).toBe("Keep it");
  await look("Decided");
  expect(detail()).toBeNull();
});

it("opens a thing beside the list, with what its worker last said and a way to its terminal", async () => {
  const { row, detail, look } = await openOverview("- [排队] Later", [
    { id: "t1", title: "Build", program: "claude", attention: "working", said: "Done, see /tmp/claude-1000/s/7/about.html and https://a.example/x/y; run `hc send t2 \"ok\"`" }, { id: "t4", title: "Deploy", program: "codex", attention: "working" },
  ]);
  expect(["Build", "Deploy"].map((name) => row(name).querySelector(".sr-only")!.textContent)).toEqual(["Claude Code · Do", "Codex · Do"]);
  await look("Deploy");
  expect(detail()!.querySelector("[data-worker-said]")).toBeNull();
  await look("Build");
  expect(detail()!.querySelector("[data-worker-said]")!.textContent).toBe("Done, see about.html and https://a.example/x/y; run");
  await pressIn(detail()!, "Open its terminal");
  expect(getAgentToReveal()).toBe("t1");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
});

it("folds many things under what they are part of with how many are at each step, and keeps what was unfolded when the page is opened again", async () => {
  const started = Array.from({ length: 42 }, (_, index) => ({ id: `t${index}`, title: `Thing ${index}`, attention: "working" as const, ...(index < 39 ? { topic: `Topic ${index % 6}` } : {}) }));
  await openOverview("- [已完成 12-27] Old · #Topic 1\n- [等你定] Which one? · #Topic 5", [...started, { id: "bad", title: "Broken", attention: "error", topic: "Topic 4" }]);
  const panel = () => host.querySelector("[data-coordinator-page] aside")!, head = () => panel().querySelector("[data-undone] > div")!;
  const topics = () => [...panel().querySelectorAll<HTMLButtonElement>("button[data-topic]")].map((topic) => topic.textContent);
  expect(topics()).toEqual(["Topic 07 Do", "Topic 17 Do", "Topic 27 Do", "Topic 4Stopped 7 Do", "Topic 51 Ask6 Do", "Topic 36 Do", "Not sorted3 Do"]);
  expect([head().querySelector("h3")!.textContent, undone(panel())]).toEqual(["To do 44", []]);
  await act(async () => panel().querySelector<HTMLButtonElement>('button[data-topic="Topic 4"]')!.click());
  expect(undone(panel())).toHaveLength(7);
  await reopen("left");
  expect(undone(panel())).toHaveLength(7);
  await pressIn(head(), "Open all");
  expect(undone(panel())).toHaveLength(44);
  await pressIn(head(), "Fold all");
  expect(undone(panel())).toEqual([]);
});

const gone = (id: string, name: string, more: Partial<EndedWorker> = {}): EndedWorker => ({ id, name, cause: "restart", at: Date.parse("2026-12-27T03:20:00Z"), resumable: true, ...more });
const acts = () => api.mock.calls.filter(([path, init]) => String(path).endsWith("/overview") && init?.method === "POST").map(([, init]) => JSON.parse(init.body));
const pressIn = (where: Element, name: string) => act(async () => [...where.querySelectorAll("button")].find((each) => each.textContent === name)!.click());

it("says once why many things stopped, takes them all up again or one by one, and counts none of them as being done", async () => {
  const lost = Array.from({ length: 42 }, (_, index) => gone(`w${index}`, `Thing ${index}`, { topic: index % 2 ? "Site" : "Shop" }));
  const { panel, strip, detail } = await openOverview("- [排队] Later", [{ id: "t1", title: "Fine", attention: "working" }, { id: "t2", title: "Failed", attention: "error", statusMessage: "Usage limit reached" }], { lost });
  expect([strip.textContent, verdict(panel)]).toEqual(["43 stopped · 1 in progress", "Nothing to answer, 43 stuck"]);
  const card = panel.querySelector('[data-stopped="restart"]')!;
  expect([panel.querySelectorAll("[data-stopped]").length, card.querySelector("p")!.textContent]).toEqual([2, "42 things: Stopped by a restart · conversation kept"]);
  expect(panel.querySelector('[data-stopped="error"]')!.textContent).toContain("FailedStopped with an errorUsage limit reached");
  await pressIn(card, "One by one");
  expect(detail()!.querySelectorAll("[data-stopped]")).toHaveLength(42);
  const reads = api.getMockImplementation()!;
  api.mockImplementation(async (path: string, init?: { method?: string }) => init?.method === "POST" && path.endsWith("/overview") ? { overview: await reads(path), failed: [{ id: "w1", reason: "It is open elsewhere." }] } : reads(path));
  const one = [...detail()!.querySelectorAll("li")].find((each) => words(each) === "Thing 1")!;
  await pressIn(one, "Resume");
  expect(panel.querySelector('[role="alert"]')!.textContent, "said where it stays once the thing itself is gone").toBe("1 did not resume. It is open elsewhere.");
  await pressIn(card, "Resume all 42");
  await pressIn(card, "Not needed");
  const all = lost.map(({ id }) => id);
  expect(acts().map(({ action, gone: ids }) => [action, ids.toSorted()])).toEqual([["resume", ["w1"]], ["resume", all.toSorted()], ["putAway", all.toSorted()]]);
});

/** A job of the flow, at its first step unless told otherwise. */
const flowJob = (more: Partial<FlowItem> = {}): FlowItem => ({
  id: "W1", title: "Price table", topic: "Site", kind: "ui", state: "writing", goal: "", dirs: ["src/"], keep: "", accept: "", textOnly: false, skills: [], docs: [], writer: "claude", round: 0, cap: 2,
  asked: { answers: [{ question: "All columns on a phone?", answer: "Yes" }] }, runs: [{ n: 1, role: "write", engine: "claude", terminal: "t1", state: "running", at: 1 }], reviews: [], history: [{ at: 1, state: "writing" }], createdAt: 1, updatedAt: 1, ...more,
});

it("follows a job of the flow from step to step, and tells all that is on record of it", async () => {
  const at = Date.parse("2026-12-27T03:14:00Z"), history = [{ at, state: "writing" }, { at: at + 60_000, state: "to_review" }, { at: at + 61_000, state: "reviewing" }, { at: at + 120_000, state: "writing" }, { at: at + 180_000, state: "to_review" }, { at: at + 181_000, state: "reviewing" }];
  const runs: FlowItem["runs"] = [{ n: 1, role: "write", engine: "claude", state: "reported", at }, { n: 2, role: "review", engine: "agy", terminal: "t2", state: "running", at }];
  const reviews: FlowItem["reviews"] = [{ verdict: "fail", findings: "Cut off on a phone", round: 0, engine: "agy", at: at + 119_000 }];
  const report = { summary: "The table scrolls sideways.", checks: [], decided: ["Scrolls instead of shrinking"], shots: ["/shots/W1.1-1.png", "/shots/W1.1-2.png"], at };
  const facts: Partial<OverviewFacts> = { items: [flowJob()] };
  const { panel, detail, look, reread, row } = await openOverview("- [正在做] Price table · #Site", [{ id: "t2", title: "Review: Price table", program: "antigravity", attention: "working", tickets: ["W1.2"] }], facts);
  const now = async (more: Partial<FlowItem>) => { facts.items = [flowJob(more)]; await reread(); return undone(panel); };
  expect(undone(panel)).toEqual(["Price table: Claude Code · Do"]);
  expect([...row("Price table").querySelectorAll("[data-step]")].map((step) => step.getAttribute("data-step"))).toEqual(["ask", "do", "review", "install", "done"]);
  expect(await now({ state: "to_review", history: history.slice(0, 2), runs: runs.slice(0, 1) })).toEqual(["Price table: Queued · Check"]);
  expect(await now({ state: "reviewing", history, runs, reviews, report, round: 1 })).toEqual(["Price table: Antigravity · Check · sent back 1 times"]);
  await look("Price table");
  const text = detail()!.textContent!;
  for (const words of ["Price table", "The table scrolls sideways.", "Scrolls instead of shrinking", "All columns on a phone?Yes", "Finished and handed in", "Sent back: Cut off on a phone", "Fixed", "Being checked again"]) expect(text).toContain(words);
  expect(detail()!.querySelector('[aria-current="step"]')!.textContent).toContain("Check");
  const pictures = () => [...detail()!.querySelectorAll("img")].map((picture) => new URL(picture.src, "http://x").searchParams.get("shot"));
  expect(pictures()).toEqual(report.shots);
  act(() => { detail()!.querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(pictures(), "one that cannot be read is not shown").toEqual([report.shots[1]]);
  await pressIn(detail()!, "Open its terminal");
  expect(getAgentToReveal()).toBe("t2");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
  expect(await now({ state: "stopped", why: "It needs docs/", history: [...history, { at: at + 200_000, state: "stopped", note: "It needs docs/" }], runs: runs.map((run) => ({ ...run, state: "reported" })) })).toEqual(["Price table: Stopped · Check"]);
  expect([verdict(panel), panel.querySelector('[data-stopped="held"]')!.textContent]).toEqual(["Nothing to answer, 1 stuck", "Price tableIt needs docs/Open its terminal"]);
  expect(await now({ state: "installing", history: [...history, { at: at + 300_000, state: "installing" }], runs: [...runs.map((run) => ({ ...run, state: "reported" as const })), { n: 3, role: "install", engine: "claude", state: "running", at }] })).toEqual(["Price table: Claude Code · Ship"]);
  expect(await now({ state: "done", report, history: [...history, { at: at + 300_000, state: "installing" }, { at: at + 400_000, state: "done" }] })).toEqual([]);
  expect([verdict(panel), lines(panel)]).toEqual(["Nothing needs you now", [expect.stringMatching(/^Done.*1$/)]]);
  await look("Done");
  expect(detail()!.querySelector("li")!.textContent).toContain("Decided for you: 1");
});

it("says that the jobs could not be read, and still shows the list and the terminals", async () => {
  const { panel } = await openOverview("- [排队] Later"), reads = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => path.endsWith("/overview") ? { ...(await reads(path) as object), itemsUnread: true } : reads(path));
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, turn: 9 } : agent);
  await render("left");
  expect([verdict(panel), panel.querySelector("[data-list-unread]")!.textContent, undone(panel)]).toEqual([undefined, "The record of the jobs could not be read. Only the list and the terminals are shown.", ["Later: Queued · Do"]]);
});

it("points out what is newly done until it was looked at, and finds the rest by topic and among what was put away earlier", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-27T12:00:00Z") });
  try {
    const list = ["- [已完成 12-10] Old one · #Site", "- [已完成 12-27] New · #Site · as asked", "- [已完成 12-11] Old two · #Shop", "- [已完成] Undated"].join("\n");
    const { panel, detail, look } = await openOverview(list);
    const reads = api.getMockImplementation()!;
    expect(lines(panel)).toEqual(["Done1 new to you4"]);
    api.mockImplementation(async (path: string, init?: { method?: string }) => path.endsWith("?archived=1") ? { rows: [{ key: "archived:0", name: "Ancient", state: "done", at: "2026-11-02", topic: "Site" }], decisions: ["No push"] }
      : init?.method === "POST" && path.endsWith("/overview") ? { overview: { ...(await reads(path) as CoordinatorOverview), rows: (await reads(path) as CoordinatorOverview).rows.map(({ fresh: _fresh, ...row }) => row), archived: 7 } } : reads(path));
    await look("Done");
    const parts = () => [...detail()!.querySelectorAll("section")].map((part) => [part.querySelector("h4")!.textContent, ...[...part.querySelectorAll("li")].map(words)]);
    const seen = () => [...detail()!.querySelectorAll("li")].filter((each) => each.querySelector('[data-status-mark="needs"]')).map(words);
    expect([acts(), parts()]).toEqual([[{ action: "seen", keys: ['done:["New","Site","2026-12-27"]'] }], [["Site", "New", "Old one"], ["Shop", "Old two"], ["Not sorted", "Undated"]]]);
    expect([lines(panel), seen()]).toEqual([["Done4"], ["New"]]);
    await act(async () => detail()!.querySelector<HTMLButtonElement>("li button")!.click());
    expect(detail()!.textContent).toContain("as asked");
    await pressIn(detail()!, "Done");
    expect(seen(), "one can go on where one was").toEqual(["New"]);
    await pressIn(detail()!, "7 put away earlier");
    expect(detail()!.textContent).toContain("Ancient");
    expect(detail()!.textContent).toContain("No push");
  } finally { vi.useRealTimers(); }
});

it("asks nothing of the person for what an earlier coordinator left: one line, to look at, to carry on with or to put away", async () => {
  const { panel, strip, detail, look, row } = await openOverview("- [等你定] Restart now?\n  - Yes\n- [排队] Later\n- [已完成] Check", [], { lost: [gone("w1", "Build", { at: Date.parse("2026-12-27T03:00:00Z") })], coordinator: { ...agents[0]!, coordinator: true, space: space.id, leadsSince: "2026-12-27T04:00:00Z" } });
  expect(strip.textContent).toBe("3 left from last time");
  expect([verdict(panel), front(panel), undone(panel)]).toEqual(["Nothing needs you now", null, []]);
  await look("left from last time");
  expect([row("Restart now?") === undefined, detail()!.querySelector("[data-ask-choice], textarea")]).toEqual([false, null]);
  expect([...detail()!.querySelectorAll("li")].map(words)).toEqual(["Restart now?", "Build", "Later", "Check"]);
  const before = api.mock.calls.filter(([path]) => String(path).endsWith("/overview")).length;
  await pressIn(panel.querySelector("[data-leftover]")!, "Carry on with it");
  expect(api.mock.calls.filter(([path]) => String(path).endsWith("/overview")).length, "what the computer makes of it is read at once").toBe(before + 1);
  expect(sends().at(-1)![1]).toEqual({ text: expect.stringMatching(/^Carry on with what the last coordinator left/), about: { leftover: true } });
  const reads = api.getMockImplementation()!;
  api.mockImplementation(async (path: string, init?: { method?: string }) => init?.method === "POST" && path.endsWith("/overview") ? { overview: { goal: "", rows: [], decisions: [], putAway: "2026-12-27T04:10:00Z" } } : reads(path));
  await pressIn(panel.querySelector("[data-leftover]")!, "Not needed");
  expect(acts()).toEqual([{ action: "putAway" }]);
  expect([panel.querySelector("[data-leftover]"), detail()]).toEqual([null, null]);
  await pressIn(panel, "Bring back");
  expect(acts().at(-1)).toEqual({ action: "putBack" });
});

it("draws no focus ring in the overview after a click, until a key moves the focus", async () => {
  const { panel } = await openOverview("# Goal\n- [已完成] Check");
  const press = (key: string) => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  act(() => { panel.querySelector("button")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  press("Shift");
  expect(panel.hasAttribute("data-pointer-used")).toBe(true);
  press("Tab");
  expect(panel.hasAttribute("data-pointer-used")).toBe(false);
});

const ASKED = "- [等你定] Fix all three? · I would\n  The review found three.\n  - All of them\n  - Only the button\n- [等你定] Which name?";
const sends = () => api.mock.calls.filter(([path]) => String(path).endsWith("/send")).map(([path, init]) => [path, JSON.parse(init.body)]);
const choice = (row: Element, label: string) => [...row.querySelectorAll<HTMLButtonElement>("[data-ask-choice]")].find((each) => each.textContent === label);
const type = (field: HTMLTextAreaElement, text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = (field: HTMLTextAreaElement) => act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

it("brings the next question as each is answered, by keyboard too, and takes a second click for no answer to the next", async () => {
  const { panel, detail, row } = await openOverview(`${ASKED.replace("- [等你定] Which name?", "- [等你定] And a logo?\n  - Yes (recommended)\n  - No\n- [等你定] Which name?")}`);
  const focused = () => document.activeElement!, counted = () => [front(panel)?.querySelector("h2 ~ span")?.textContent, front(panel)?.querySelector("h3")!.textContent];
  expect(counted()).toEqual(["1/3", "Fix all three?"]);
  expect(front(panel)!.textContent).toContain("The review found three.");
  await act(async () => { choice(front(panel)!, "All of them")!.click(); });
  expect(row("Fix all three?")).toBeUndefined();
  expect([...counted(), focused().textContent]).toEqual(["1/2", "And a logo?", "YesRecommended"]);
  await act(async () => { (focused() as HTMLElement).click(); });
  expect([sends().length, counted()]).toEqual([1, ["1/2", "And a logo?"]]);
  await act(async () => new Promise((done) => setTimeout(done, 520)));
  await act(async () => { (focused() as HTMLElement).click(); });
  expect(focused().tagName).toBe("TEXTAREA");
  type(focused() as HTMLTextAreaElement, "Atlas");
  await enter(focused() as HTMLTextAreaElement);
  const writtenAt = "2026-12-27T03:14:00.000Z";
  expect(sends().map(([, body]) => body)).toEqual([
    { text: "On “Fix all three?”: All of them", about: { question: "Fix all three?", writtenAt } }, { text: "On “And a logo?”: Yes (recommended)", about: { question: "And a logo?", writtenAt } }, { text: "On “Which name?”: Atlas", about: { question: "Which name?", writtenAt } },
  ]);
  expect([front(panel), verdict(panel)]).toEqual([null, "Nothing needs you now"]);
  expect(detail()).toBeNull();
});

it("keeps the question in front that the person is about to answer while others come and go around it", async () => {
  const { panel, look, rewrite } = await openOverview(ASKED), asked = () => front(panel)!.querySelector("h3")!.textContent;
  expect(asked()).toBe("Fix all three?");
  await rewrite(`- [等你定] First now?\n  - Yes\n${ASKED}`);
  expect([asked(), front(panel)!.querySelector("h2 ~ span")!.textContent]).toEqual(["Fix all three?", "2/3"]);
  await look("Which name?");
  expect([asked(), document.activeElement!.tagName]).toEqual(["Which name?", "TEXTAREA"]);
  await rewrite("- [等你定] First now?\n  - Yes");
  expect(asked()).toBe("First now?");
});

it("takes a question out of sight as soon as it is answered, leaves no trace of it in the list, and asks again what a list written after that still holds", async () => {
  const { panel, strip, look, hear, rewrite, reread } = await openOverview(`- [正在做] Build\n${ASKED}`);
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, attention: "working" } : agent);
  await render("left");
  const reads = api.getMockImplementation()!, receipt = Promise.withResolvers<null>();
  api.mockImplementation(async (path: string, init?: object) => { if (path.endsWith("/send")) await receipt.promise; return reads(path, init); });
  await act(async () => choice(front(panel)!, "All of them")!.click());
  const asked = () => undone(panel).flatMap((row) => row.endsWith("Ask") ? [row.split(":")[0]] : []);
  expect(asked()).toEqual(["Which name?"]);
  await rewrite(`- [正在做] Build\n${ASKED}`);
  expect(asked(), "the list was written while the answer was on its way").toEqual(["Which name?"]);
  await act(async () => receipt.resolve(null));
  expect(asked()).toEqual(["Which name?"]);
  expect(panel.textContent).not.toContain("Fix all three?");
  expect(host.querySelector("[data-unread]")!.closest("[data-coordinator-page]")!.textContent).toContain("On “Fix all three?”: All of them");
  expect(host.querySelector("[data-unread]")!.textContent).toContain("Not read yet");
  expect(strip.textContent).toBe("1 needs you · 1 stopped");
  await reread();
  expect(asked(), "the coordinator has not come to it yet").toEqual(["Which name?"]);
  await rewrite(`- [正在做] Build\n${ASKED}`);
  expect(asked(), "it wrote its list without having read the answer").toEqual(["Which name?"]);
  hear();
  await reread();
  expect(asked()).toEqual(["Which name?"]);
  expect(panel.textContent).not.toContain("Fix all three?");
  await rewrite(`- [正在做] Build\n${ASKED.replace("Only the button", "Only the list")}`);
  expect(asked()).toEqual(["Fix all three?", "Which name?"]);
  await look("Fix all three?");
  expect(choice(front(panel)!, "Only the list")).toBeDefined();
});

it("no longer says of an answer that it waits to be read once it is known to be lost", async () => {
  const facts: Partial<OverviewFacts> = {}, { panel, look, reread } = await openOverview(ASKED, [], facts);
  const waits = () => ["Fix all three?", "Which name?"].filter((name) => [...host.querySelectorAll("[data-unread]")].some((mark) => mark.parentElement!.textContent!.includes(name)));
  await look("Which name?");
  type(front(panel)!.querySelector("textarea")!, "Atlas");
  await act(async () => { front(panel)!.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => new Promise((done) => setTimeout(done, 520)));
  await act(async () => choice(front(panel)!, "All of them")!.click());
  expect(waits()).toEqual(["Fix all three?", "Which name?"]);
  facts.answers = [{ question: "Fix all three?", text: "On “Fix all three?”: All of them", at: 1, to: "left", lost: true }];
  await reread();
  expect(waits()).toEqual(["Which name?"]);
});

it("says on a question that comes back that its answer did not arrive", async () => {
  const { panel, row } = await openOverview(ASKED, [], { answers: [{ question: "Fix all three?", text: "On “Fix all three?”: Yes", at: 1, to: "left", lost: true }] });
  expect(row("Fix all three?").textContent).toContain("Last answer didn't arrive");
  expect(front(panel)!.querySelector('[role="alert"]')!.textContent).toBe("Last answer didn't arrive");
});

it("keeps a worker that waits for the person in sight, with its terminal to open and nothing to answer", async () => {
  const { panel, row, look } = await openOverview("- [等你定] Trust it?\n  - Yes", [{ id: "t1", title: "Build", attention: "blocked" }]);
  await look("Trust it?");
  await act(async () => choice(front(panel)!, "Yes")!.click());
  expect(row("Trust it?")).toBeUndefined();
  expect(front(panel)!.textContent).toContain("BuildA worker is waiting for you");
  expect(front(panel)!.querySelector("textarea")).toBeNull();
  await pressIn(front(panel)!, "Open its terminal");
  expect(getAgentToReveal()).toBe("t1");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
});

it("keeps the person's words when an answer does not go, says so on its row, and sends them again", async () => {
  const { panel, row, look } = await openOverview(ASKED);
  const reads = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => { if (path.endsWith("/send")) throw new ApiError("It is asking you something first.", 409, {}); return reads(path); });
  await look("Which name?");
  type(front(panel)!.querySelector("textarea")!, "Atlas");
  await enter(front(panel)!.querySelector("textarea")!);
  expect(row("Which name?").querySelector('[role="alert"]')!.textContent).toBe("Not sent");
  await pressIn(front(panel)!, "Not sent");
  expect([front(panel)!.querySelector("textarea")!.value, front(panel)!.querySelector('[role="alert"]')!.textContent]).toEqual(["Atlas", "It is asking you something first."]);
  api.mockImplementation(reads);
  await enter(front(panel)!.querySelector("textarea")!);
  expect(sends()).toHaveLength(2);
  expect(row("Which name?")).toBeUndefined();
});

it("holds an answer back while the coordinator itself waits on a prompt, and says so", async () => {
  const { panel, look } = await openOverview(ASKED);
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, attention: "blocked" } : agent);
  await render("left");
  await look("Fix all three?");
  await act(async () => choice(front(panel)!, "All of them")!.click());
  expect(sends()).toEqual([]);
  expect(front(panel)!.querySelector('[role="alert"]')!.textContent).toContain("waiting on a prompt");
  expect(choice(front(panel)!, "All of them")!.disabled).toBe(false);
});

it("keeps the words and the cursor of an answer while the list is written again, and asks a changed question anew", async () => {
  const { panel, look, hear, rewrite } = await openOverview(ASKED);
  await look("Which name?");
  const field = front(panel)!.querySelector("textarea")!;
  field.focus();
  type(field, "Atl");
  await rewrite("- [等你定] New one?\n- [正在做] Build\n- [等你定] Which name? · by noon");
  expect([front(panel)!.querySelector("textarea"), field.value, document.activeElement]).toEqual([field, "Atl", field]);
  await rewrite("- [正在做] Build");
  expect([front(panel)!.querySelector("textarea"), field.value, document.activeElement]).toEqual([field, "Atl", field]);
  expect(front(panel)!.textContent).toContain("The coordinator no longer asks this");
  await enter(field);
  expect(sends()).toHaveLength(1);
  hear();
  await rewrite("- [等你定] Which name? · Atlas is taken");
  await look("Which name?");
  expect(front(panel)!.querySelector("textarea")!.value).toBe("");
});

it("asks before a quiet coordinator is closed, telling who stops with it, who goes on and what is left to do", async () => {
  await openOverview("# Goal\n- [等你定] Restart now?\n- [排队] Later\n- [已完成] Check", [
    { id: "t1", title: "Build", attention: "working", endsWithParent: true }, { id: "t2", title: "Review", attention: "blocked" }, { id: "t3", title: "Quiet", attention: "idle" },
  ]);
  const ask = () => document.querySelector('[role="alertdialog"]');
  const answer = (name: string) => act(async () => [...ask()!.querySelectorAll("button")].find((each) => each.textContent === name)!.click());
  const closed = () => api.mock.calls.map(([path]) => String(path)).filter((path) => path.endsWith("/close"));
  await click("Close terminal");
  await vi.waitFor(() => expect(ask()!.textContent).toContain("Restart now? and Later"));
  expect(ask()!.textContent).toContain("Stops with it (1): Build.");
  expect(ask()!.textContent).toContain("Keeps running (1): Review.");
  expect(ask()!.textContent).not.toContain("Quiet");
  expect(ask()!.textContent).not.toContain("Check");
  await answer("Cancel");
  expect([ask(), closed()]).toEqual([null, []]);
  await click("Close terminal");
  await answer("Close coordinator");
  expect(closed()).toEqual(["/api/external-agents/left/close"]);
});

describe("the coordinator's rules", () => {
  const RULES = "~/.config/herdr-core/coordinator.md";
  const dialog = () => document.querySelector('[role="dialog"]');
  const press = (name: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')]
    .find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name)!.click());
  const editor = () => dialog()!.querySelector("textarea");
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), text);
    editor()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const openRules = async () => {
    const files: Record<string, string | undefined> = { [RULES]: "# House rules\n\nOnly coordinate." };
    const saves: unknown[] = [];
    let refuse: Error | null = null;
    await openOverview("# Goal");
    const reads = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { body: string }) => {
      if (path.endsWith("/coordinator-rules")) {
        if (refuse) throw refuse;
        const body = JSON.parse(init!.body);
        saves.push(body);
        files[`${RULES}.previous`] = files[RULES];
        files[RULES] = body.content;
        return { ok: true, size: 1 };
      }
      const file = path.includes("/fs/file") ? new URL(path, "http://localhost").searchParams.get("path")! : "";
      if (!file.startsWith(RULES)) return reads(path);
      if (files[file] === undefined) throw new Error("gone");
      return { content: files[file] };
    });
    await click("Rules");
    return { files, saves, refuse: (error: Error | null) => { refuse = error; } };
  };

  it("opens them to read, says they are shared, and says when they cannot be read", async () => {
    const { files } = await openRules();
    expect(dialog()!.textContent).toContain("Only coordinate.");
    expect(dialog()!.textContent).toContain("Every space");
    expect(editor()).toBeNull();
    await press("Close");
    expect(dialog()).toBeNull();
    files[RULES] = undefined;
    await click("Rules");
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain("Couldn't read");
    await press("Close");
  });

  it("saves what was changed, asks before unsaved words are dropped, and can bring back what stood before", async () => {
    const { saves } = await openRules();
    await press("Edit");
    await press("Cancel");
    expect(editor()).toBeNull();
    await press("Edit");
    await type("New rules");
    await press("Close");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await press("Keep editing");
    expect(editor()!.value).toBe("New rules");
    await press("Save");
    expect(saves).toEqual([{ machine: "wsl", content: "New rules", base: "# House rules\n\nOnly coordinate." }]);
    expect(editor()).toBeNull();
    await press("Restore the last version");
    expect(editor()!.value).toBe("# House rules\n\nOnly coordinate.");
    expect(saves).toHaveLength(1);
    await press("Save");
    expect(saves.at(-1)).toEqual({ machine: "wsl", content: "# House rules\n\nOnly coordinate.", base: "New rules" });
    await press("Close");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("keeps the words of a save that failed, and never writes over a change made meanwhile", async () => {
    const { files, saves, refuse } = await openRules();
    await press("Edit");
    await type("Mine");
    refuse(new Error("disk full"));
    await press("Save");
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain("disk full");
    expect(editor()!.value).toBe("Mine");
    refuse(new ApiError("changed", 409));
    files[RULES] = "Theirs";
    await press("Save");
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain("changed");
    expect(editor()!.value).toBe("Mine");
    refuse(null);
    await press("Reload from disk");
    expect(dialog()!.textContent).toContain("Theirs");
    expect(editor()).toBeNull();
    expect(saves).toEqual([]);
    await press("Close");
  });

  it("has only this coordinator read them again, when asked to", async () => {
    await openRules();
    const sent = () => api.mock.calls.filter(([path]) => /\/(send|answer|input)$/.test(String(path)));
    await press("Edit");
    await type("New rules");
    await press("Save");
    expect(sent()).toEqual([]);
    await press("Have it read them now");
    expect(sent().map(([path]) => path)).toEqual(["/api/external-agents/left/send"]);
    expect(JSON.parse(sent()[0]![1].body).text).toContain(RULES);
    expect(dialog()!.querySelector('[role="status"]')!.textContent).toContain("Asked");
    await press("Close");
  });
});

it("starts a coordinator where a terminal is started, and replaces the one the space has", async () => {
  const plus = () => host.querySelector<HTMLButtonElement>('button[aria-label="New terminal"]')!;
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((item) => item.textContent);
  await render();
  await act(async () => plus().click());
  expect(items()).toEqual(["New terminal", "Coordinator · Claude Code", "Coordinator · Codex", "Coordinator · Antigravity"]);
  const created = { ...space, activeTabId: "lead", tabs: [...space.tabs, { id: "lead", title: "", root: leaf("lead") }] };
  api.mockImplementation(async (path: string) => modelsAt(path) ?? (path === "/api/external-agents/spaces" ? { space: created } : { content: "" }));
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Coordinator · Codex")!.click());
  expect(api.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  await pick("Model", "gpt-a");
  await pick("Reasoning effort", "high");
  await submit();
  const posts = api.mock.calls.filter(([path, init]) => path === "/api/external-agents/spaces" && init?.method === "POST").map(([, init]) => JSON.parse(init.body));
  expect(posts).toEqual([{ machine: "wsl", spaceId: space.id, cwd: "/left", coordinator: "codex", model: "gpt-a", effort: "high" }]);
  expect(select).toHaveBeenLastCalledWith(space.id, "lead");
  api.mockClear();
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, coordinator: true, space: space.id } : agent);
  await render();
  await act(async () => plus().click());
  expect(items()).toEqual(["New terminal", "Replace the coordinator · Codex", "Replace the coordinator · Claude Code", "Replace the coordinator · Antigravity"]);
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Replace the coordinator · Claude Code")!.click());
  await submit();
  expect(api.mock.calls.filter(([, init]) => init?.method === "POST").map(([path, init]) => [path, JSON.parse(init.body)])).toEqual([["/api/external-agents/left/handover", { coordinator: "claude", now: false }]]);
});

it("tells on the coordinator's page how far its replacement is, or why there is none, and lets it be called off", async () => {
  const next = (more: Partial<ExternalAgentRecord>) => [{ id: "next", program: "codex", successorOf: "left", parent: undefined, attention: "idle" as const, ...more }];
  await openOverview("# Goal\n- [排队] A", next({}));
  const bar = () => host.querySelector("[data-handover]");
  expect(bar()!.textContent).toContain("Changing to Codex");
  const lead = (more: Partial<ExternalAgentRecord>) => { agents = agents.map((agent) => agent.id === "left" ? { ...agent, ...more } : agent); return render("left"); };
  await lead({ attention: "blocked" });
  expect(bar()!.textContent).toContain("as soon as this one is done");
  await lead({ attention: "finished" });
  expect(host.querySelector("[data-coordinator-page]")!.textContent).not.toContain("Start the coordinator again");
  expect(bar()!.textContent).toContain("Changing to Codex");
  expect(bar()!.textContent).not.toContain("still in charge");
  await lead({ attention: "working" });
  agents = agents.map((agent) => agent.id === "next" ? { ...agent, takesOverAtOnce: true } : agent);
  await render("left");
  expect(bar()!.textContent).toContain("takes over when it is ready");
  agents = agents.map((agent) => agent.id === "next" ? { ...agent, attention: "blocked" } : agent);
  await render("left");
  expect(bar()!.textContent).toContain("stopped at a question");
  await act(async () => [...bar()!.querySelectorAll("button")].find((each) => each.textContent === "Answer it")!.click());
  expect(getAgentToReveal()).toBe("next");
  act(() => agentRevealed());
  await act(async () => [...bar()!.querySelectorAll("button")].find((each) => each.textContent === "Keep this one")!.click());
  expect(api).toHaveBeenCalledWith("/api/external-agents/left/handover", { method: "DELETE" });
  agents = agents.filter((agent) => agent.id !== "next");
  await lead({ attention: "idle", handoverFailed: "codex: command not found" });
  expect(bar()!.textContent).toContain("codex: command not found");
  await lead({ handoverFailed: undefined });
  expect(bar()).toBeNull();
});

it("keeps what the former coordinator said within reach, and the words still in its box", async () => {
  Object.assign(agents[0]!, { formers: [{ id: "herdr:wsl:t0", program: "claude", endedAt: "2026-12-20T08:00:00.000Z" }] });
  act(() => updateTerminalComposer("herdr:wsl:t0", () => ({ text: "half a sentence" })));
  const { look } = await openOverview("");
  expect(host.querySelector<HTMLTextAreaElement>("[data-coordinator-page] textarea")!.value).toBe("half a sentence");
  api.mockImplementation(async (path: string) => path === "/api/external-agents/herdr%3Awsl%3At0/screen"
    ? { agent: { ...agents[0]!, id: "herdr:wsl:t0", coordinator: undefined, attention: "finished" }, steps: [{ index: 0, role: "assistant", summary: "We chose blue", content: "We chose blue" }] } : null);
  await look("Former coordinators");
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>("aside li button")].find((each) => each.textContent!.includes("Claude Code"))!.click());
  const dialog = document.querySelector('[role="dialog"][aria-modal="true"]')!;
  await vi.waitFor(() => expect(dialog.textContent).toContain("We chose blue"));
  expect(dialog.querySelector("textarea")).toBeNull();
  act(() => updateTerminalComposer("left", () => ({ text: "" })));
});

it("drops a thinking level the next model does not have, and starts on the engine's defaults when nothing is picked", async () => {
  api.mockImplementation(async (path: string) => modelsAt(path) ?? (path === "/api/external-agents/spaces" ? { space } : { content: "" }));
  const start = async (choose: () => Promise<void>) => {
    api.mockClear();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="New terminal"]')!.click());
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Coordinator · Codex")!.click());
    await choose();
    await submit();
    return JSON.parse(api.mock.calls.find(([, init]) => init?.method === "POST")![1].body);
  };
  await render();
  expect(await start(async () => { await pick("Model", "gpt-a"); await pick("Reasoning effort", "high"); await pick("Model", "gpt-b"); })).toEqual({ machine: "wsl", cwd: "/left", coordinator: "codex", model: "gpt-b" });
  expect(await start(async () => {})).toEqual({ machine: "wsl", cwd: "/left", coordinator: "codex" });
});

it("opens a new coordinator on its page, getting ready and then asking what to do", async () => {
  const lead = (starting?: true) => { agents = agents.map((agent) => agent.id === "other" ? { ...agent, program: "claude", attention: "idle", turn: 0, coordinator: true, starting, space: space.id } : agent); };
  lead(true);
  api.mockImplementation(async (path: string) => path.includes("/screen") ? { agent: agents.find((agent) => agent.id === "other"), steps: [] } : { content: "" });
  await render("other");
  await vi.waitFor(() => expect(host.querySelector("[data-coordinator-page]")!.textContent).toContain("Getting ready"));
  lead();
  await render("other");
  expect(host.querySelector("[data-coordinator-page]")!.textContent).toContain("Say what you want done");
  expect(host.querySelector('[data-terminal="other"]')).toBeNull();
  const engine = [...host.querySelectorAll<HTMLElement>("[data-coordinator-page] span")].findLast((each) => each.textContent === "Claude Code")!;
  await act(async () => engine.click());
  expect(host.querySelector("[data-coordinator-page]")).not.toBeNull();
});

it("keeps the coordinator's name in a narrow header, with its rules and model in the menu beside the pane's own actions", async () => {
  await openOverview("- [正在做] Build");
  const header = host.querySelector("[data-coordinator-page] header")!;
  expect(header.querySelector("h1")!.closest('[class*="sr-only"]')).toBeNull();
  const [narrow, middle] = [...header.querySelectorAll<HTMLButtonElement>('button[aria-label="Pane actions"]')];
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  await act(async () => middle!.click());
  expect(items().map((item) => item.textContent)).not.toContain("Rules");
  await act(async () => middle!.click());
  await act(async () => narrow!.click());
  expect(items().slice(0, 2).map((item) => item.textContent)).toEqual(["Rules", "ModelReading…"]);
  expect(items().map((item) => item.textContent)).toContain("Close terminal");
  await act(async () => items()[1]!.click());
  expect(document.querySelector('[role="menu"][aria-label="Model"]')).not.toBeNull();
});

const openModels = async (lead: Partial<ExternalAgentRecord>, detail: object = {}, models: object[] = MODELS.claude!, standard?: object) => {
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, program: "claude", attention: "idle", turn: 2, coordinator: true, space: space.id, ...lead } : agent);
  let answer: () => unknown = () => ({ ok: true });
  api.mockImplementation(async (path: string) => path.includes("/models?") ? { models, default: standard } : path.endsWith("/model") ? answer() : path.includes("/screen") ? { agent: agents.find(({ id }) => id === "left"), steps: [], ...detail } : { content: "" });
  await render("left");
  const button = () => host.querySelector<HTMLButtonElement>('[data-coordinator-page] header button[aria-label^="Model"]')!;
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Model"]');
  const rows = () => [...menu()!.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')];
  const key = (name: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  return {
    button, menu, key, answers: (next: () => unknown) => { answer = next; },
    open: () => act(async () => { button().focus(); button().click(); }),
    rows: () => rows().map((row) => `${row.getAttribute("aria-checked") === "true" ? "✓ " : ""}${row.textContent}`),
    choose: (name: string) => act(async () => rows().find((row) => row.textContent === name)!.click()),
    sent: () => api.mock.calls.filter(([path]) => path === "/api/external-agents/left/model").map(([, init]) => JSON.parse(init.body)),
  };
};

it("lists the models under the coordinator's own, the one in use ticked, and changes it with one click", async () => {
  const page = await openModels({}, { model: "Opus 5.6", effort: "high" }, [
    { id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["low", "high"] }, { id: "claude-fable-5-2", label: "Fable 5.2", efforts: ["low"] }, { id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low"], older: true },
  ]);
  await page.open();
  expect(dialog()).toBeNull();
  expect(page.rows()).toEqual(["✓ Opus 5.6", "Fable 5.2", "Older models", "Low", "✓ High"]);
  expect(document.activeElement!.textContent).toBe("Opus 5.6");
  expect(page.menu()!.textContent).toContain("in this conversation only");
  await page.choose("Older models");
  expect(page.rows()).toContain("Opus 5.5");
  let done!: () => void;
  page.answers(() => new Promise<object>((resolve) => { done = () => resolve({ ok: true }); }));
  await page.choose("Fable 5.2");
  expect(page.menu()).toBeNull();
  expect([page.button().textContent, page.button().getAttribute("aria-busy")]).toEqual(["Fable 5.2", "true"]);
  await act(async () => done());
  expect([page.button().textContent, page.button().getAttribute("aria-busy")]).toEqual(["Fable 5.2", null]);
  await page.open();
  expect(page.rows()).toEqual(["Opus 5.6", "✓ Fable 5.2", "Older models", "Low"]);
  await page.choose("Low");
  expect(page.sent()).toEqual([{ model: "claude-fable-5-2" }, { effort: "low" }]);
});

it("goes back to the model it had when a change fails, and says why there", async () => {
  const page = await openModels({}, { model: "Opus 5.6" });
  await page.open();
  page.answers(() => { throw new ApiError("Not on this account", 409, {}); });
  await page.choose("Fable 5.2");
  expect(page.button().textContent).toBe("Opus 5.6");
  expect([...document.querySelectorAll('[role="alert"]')].map((each) => each.textContent)).toContain("Not on this account");
  await page.key("Escape");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it.each([[{ model: "Fable 5.2" }, "Fable 5.2"], [{ modelUnknown: true }, "Model unknown"], [{}, "Sonnet 5.6"]])("names the model the server tells, not one picked before: %j", async (detail, name) => {
  const page = await openModels({ chosenModel: { model: "claude-opus-5-6", name: "Opus 5.6", turn: 2 } }, detail, MODELS.claude, { label: "Sonnet 5.6" });
  expect(page.button().textContent).toBe(name);
});

it("names the model in use and the one it changes to until its turn is over, with the latter ticked", async () => {
  const page = await openModels({ attention: "working", nextModel: { model: "claude-fable-5-2", name: "Fable 5.2", effort: "low" } }, { model: "Opus 5.6" });
  expect(page.button().textContent).toBe("Opus 5.6 → Fable 5.2");
  await page.open();
  expect(page.rows()).toEqual(["Opus 5.6", "✓ Fable 5.2", "✓ Low"]);
  expect(page.menu()!.textContent).toContain("Changes to Fable 5.2 · Low once");
  await page.choose("Opus 5.6");
  expect(page.sent()).toEqual([{ model: "claude-opus-5-6", effort: "low" }]);
});

it("asks before words typed in the terminal are lost to a change, and makes it when told to", async () => {
  const page = await openModels({}, { model: "Opus 5.6" });
  await page.open();
  page.answers(() => ({ ok: false, holdsWords: true }));
  await page.choose("Fable 5.2");
  expect(page.button().textContent).toBe("Opus 5.6");
  page.answers(() => ({ ok: true }));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alert"] button')].find((button) => button.textContent === "Change it anyway")!.click());
  expect(page.sent()).toEqual([{ model: "claude-fable-5-2" }, { model: "claude-fable-5-2", force: true }]);
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("keeps the thinking level when another model takes it", async () => {
  const page = await openModels({}, { model: "Opus 5.6", effort: "low" });
  await page.open();
  await page.choose("Fable 5.2");
  expect(page.sent()).toEqual([{ model: "claude-fable-5-2", effort: "low" }]);
});

const refused = (limit: object) => ({ model: "Fable 5.2", steps: [{ index: 0, role: "user", summary: "hi", content: "hi" }, { index: 1, role: "assistant", summary: "refused", content: "refused", limit }] });
const bar = () => host.querySelector<HTMLElement>("[data-limit]");

it("offers no other model when the limit is the whole account's", async () => {
  await openModels({ attention: "error" }, refused({}));
  expect([bar()!.textContent, bar()!.querySelector("button")]).toEqual([expect.stringContaining("The usage limit is reached"), null]);
});

it("says whose limit a message was refused for and until when, and changes the model right there", async () => {
  const resetsAt = Date.UTC(2027, 0, 2, 9);
  const page = await openModels({ attention: "error" }, refused({ model: "Fable", resetsAt }));
  expect(bar()!.textContent).toContain("The Fable limit is used up");
  expect(bar()!.textContent).toContain(new Date(resetsAt).toLocaleString("en", { month: "short", day: "numeric" }));
  await act(async () => bar()!.querySelector("button")!.click());
  await page.choose("Opus 5.6");
  expect(page.sent()).toEqual([{ model: "claude-opus-5-6" }]);
});

it("walks the models by the keyboard, and gives the focus back", async () => {
  const page = await openModels({}, { model: "Opus 5.6" });
  await page.open();
  await page.key("ArrowDown");
  expect(document.activeElement!.textContent).toBe("Fable 5.2");
  await page.key("Escape");
  expect([page.menu(), document.activeElement]).toEqual([null, page.button()]);
  expect(page.sent()).toEqual([]);
});

it.each([[{ model: "Fable 5.2", effort: "low" }, ["Opus 5.6", "✓ Fable 5.2", "✓ Low"]], [{ modelUnknown: true }, ["Opus 5.6", "Fable 5.2", "Low"]]])("ticks what the conversation runs on, and nothing when that cannot be told: %j", async (detail, rows) => {
  const page = await openModels({}, detail);
  await page.open();
  expect(page.rows()).toEqual(rows);
});

it("shows the default a coordinator runs on before its first turn, when none was picked", async () => {
  const page = await openModels({ turn: 0 }, {}, MODELS.claude, { label: "Fable 5.2", effort: "low" });
  expect(page.button().textContent).toBe("Fable 5.2");
  await page.open();
  expect(page.rows()).toEqual(["Opus 5.6", "✓ Fable 5.2", "✓ Low"]);
});

it("changes the model of a coordinator that is at work, and not of one that waits for an answer", async () => {
  const page = await openModels({ attention: "working" }, { model: "Opus 5.6" });
  await page.open();
  await page.choose("Fable 5.2");
  expect(page.sent()).toEqual([{ model: "claude-fable-5-2" }]);
  api.mockClear();
  const waiting = await openModels({ attention: "blocked" }, { model: "Opus 5.6" });
  await waiting.open();
  expect(waiting.menu()!.textContent).toContain("It is waiting for your answer");
  await waiting.choose("Fable 5.2");
  expect(waiting.sent()).toEqual([]);
});

it("names the model a new coordinator starts on when none is picked", async () => {
  api.mockImplementation(async (path: string) => path.includes("/models?") ? { models: [...MODELS.codex!, { id: "gpt-old", label: "GPT Old", efforts: [], older: true }], default: { label: "GPT-B", effort: "high" } } : { content: "" });
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="New terminal"]')!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Coordinator · Codex")!.click());
  const first = (label: string) => dialog().querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!.options[0]!.textContent;
  expect([first("Model"), first("Reasoning effort")]).toEqual(["Default (GPT-B)", "Default (High)"]);
  expect(dialog().querySelector("optgroup")!.label).toBe("Older models");
  await pick("Model", "gpt-a");
  expect(first("Reasoning effort")).toBe("Default");
});

it("says outright when nobody is on a task, and offers what can be done about it", async () => {
  const { panel, strip } = await openOverview("- [正在做] Nameless · soon\n- [待安装] Ship · desktop", [
    { id: "t1", title: "Fine", attention: "working" }, { id: "t2", title: "Failed", attention: "error", turn: 1 }, { id: "t3", title: "Emptied", program: "shell" },
  ], { lost: [gone("w1", "Closed", { cause: "crash", resumable: false })] });
  const cards = [...panel.querySelectorAll("[data-stopped]")].map((card) => { const [name, ...buttons] = [...card.querySelectorAll("button")].map((each) => each.textContent); return [name, card.querySelector("p")!.textContent, buttons]; });
  expect(cards).toEqual([
    ["Failed", "Stopped with an error", ["Open its terminal"]], ["Closed", "Its AI quit with an error · no conversation on record", ["Have it handed out again", "Not needed"]],
    ["Nameless", "Nobody is on it yet", ["Have it handed out again"]], ["Emptied", "Nobody is on it: no AI runs in its terminal", ["Open its terminal"]],
  ]);
  expect(undone(panel).filter((row) => row.endsWith("Terminal · Do"))).toEqual([]);
  expect(strip.textContent).toBe("4 stopped · 1 in progress · 1 to install");
  await pressIn(panel.querySelector('[data-stopped="nobody"]')!, "Have it handed out again");
  expect(sends().at(-1)![1]).toEqual({ text: "Nobody is on these any more: Nameless. Please hand them out again." });
});

it("shows a thing that was handed out once, under its worker, whatever the list still says of it", async () => {
  const { panel, row, detail } = await openOverview("- [排队] About page · after the text\n- [正在做] Contact page\n- [排队] Later\n- [排队] Icons · after the pages", [
    { id: "t1", title: "About page", attention: "working" }, { id: "t2", title: "Contact", attention: "done", turn: 1 }, { id: "t3", title: "Contact page", attention: "done", turn: 1 }, { id: "t4", title: "Icons", attention: "error" },
  ]);
  expect(undone(panel).map((each) => each.split(":")[0])).toEqual(["Icons", "About page", "Contact", "Contact page", "Later"]);
  act(() => row("About page").querySelector("button")!.click());
  await pressIn(detail()!, "Open its terminal");
  expect(getAgentToReveal()).toBe("t1");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
});

it("shows what it read while the terminals kept changing, and reads once more for what changed meanwhile", async () => {
  const { panel, reread } = await openOverview("", [{ id: "t1", title: "Build", attention: "working" }]);
  const reads = api.getMockImplementation()!, held: PromiseWithResolvers<unknown>[] = [];
  api.mockImplementation(async (path: string) => {
    if (!path.endsWith("/overview")) return reads(path);
    held.push(Promise.withResolvers());
    return held.at(-1)!.promise;
  });
  agents = agents.map((agent) => agent.id === "t1" ? { ...agent, title: "Ship" } : agent);
  await reread();
  await reread();
  await reread();
  expect(held).toHaveLength(1);
  await act(async () => held[0]!.resolve(await reads("/overview")));
  expect(undone(panel).map((each) => each.split(":")[0])).toEqual(["Ship"]);
  expect(held, "what changed meanwhile is read once").toHaveLength(2);
});

it("goes back to the list in a narrow window when what was opened is there no more, and to what was put away earlier with nothing done", async () => {
  const { panel, strip, reread } = await openOverview("- [待安装] Ship"), reads = api.getMockImplementation()!;
  act(() => strip.click());
  const popover = () => host.querySelector("[data-coordinator-page] .popover-surface")!;
  await act(async () => popover().querySelector<HTMLButtonElement>("li[data-row] > button")!.click());
  expect(popover().querySelector("[data-overview-detail]")).not.toBeNull();
  api.mockImplementation(async (path: string) => path.endsWith("/overview") ? { goal: "Goal", rows: [], decisions: [], archived: 7 } : reads(path));
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, turn: 9 } : agent);
  await reread();
  expect([popover().querySelector("[data-overview-detail]"), popover().querySelector("h2")!.closest("[hidden]")]).toEqual([null, null]);
  await act(async () => panel.querySelector<HTMLButtonElement>('button[data-opener="done"]')!.click());
  expect(panel.querySelector("[data-overview-detail]")!.textContent).toContain("7 put away earlier");
});

it("tells the coordinator at work from its workers at work, and stops only what is its own", async () => {
  await openOverview("", [{ id: "t1", title: "Build", attention: "working" }]);
  const said = () => host.querySelector("[data-coordinator-busy]")?.textContent ?? null;
  const stop = () => host.querySelector('[data-look="composer"] button[title="Stop"]');
  const be = async (more: Partial<ExternalAgentRecord>) => { agents = agents.map((agent) => agent.id === "left" ? { ...agent, helping: undefined, ...more } : agent); await render("left"); };
  expect(said()).toBeNull();
  await be({ attention: "working" });
  expect([said(), stop() !== null]).toEqual(["Working", true]);
  await be({ attention: "working", helping: true });
  expect([said(), stop()]).toEqual(["Its workers are working", null]);
  await be({ attention: "error" });
  expect(said()).toBe("Stopped with an error");
});

it("takes a worker's own terminals for part of its task, a plain command of the coordinator's for none, and keeps whoever waits for the person in sight", async () => {
  const { panel, look, detail, row } = await openOverview("# Goal\n- [已完成] Look\n- [待安装] Ship", [
    { id: "t1", title: "Build", attention: "blocked" }, { id: "t2", title: "server", program: "shell", named: false }, { id: "t3", title: "review", attention: "done", turn: 1 },
    { id: "t4", title: "stuck", parent: "t3", attention: "blocked" }, { id: "t6", title: "again", turn: 2, attention: "working" }, { id: "t7", title: "crashed", attention: "error" },
  ]);
  expect(undone(panel).map((each) => each.split(":")[0])).toEqual(["Build", "review", "crashed", "again", "Ship"]);
  await look("review");
  await pressIn(front(panel)!, "Open its terminal");
  expect(getAgentToReveal(), "the one that asks").toBe("t4");
  act(() => { agentRevealed(); clearWorkspaceSelection(); });
  await look("Other terminals");
  expect([...detail()!.querySelectorAll("li")].map(words)).toEqual(["server"]);
  expect(row("stuck")).toBeUndefined();
});

it("says there are no tasks under a goal without any, and shows no overview before there is one", async () => {
  const { panel, strip } = await openOverview("# Goal\n");
  expect([panel.textContent, panel.querySelector<HTMLElement>("[data-verdict]")!.title]).toEqual(["No tasks yet", "Goal"]);
  expect(strip.textContent).toBe("Goal");
  await act(async () => root.unmount());
  root = createRoot(host);
  const nothing = { goal: "", rows: [], decisions: [] };
  api.mockImplementation(async (path: string) => path.endsWith("/overview") ? nothing : null);
  await render("left");
  expect(host.querySelector("[data-coordinator-page]")).not.toBeNull();
  expect(host.querySelector("[data-coordinator-page] aside")).toBeNull();
  api.mockImplementation(async (path: string) => path.endsWith("/overview") ? { ...nothing, unread: true } : null);
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, updatedAt: "later" } : agent);
  await render("left");
  expect(host.querySelector("[data-coordinator-page] aside")!.textContent).toBe("The coordinator's notes could not be read. Only what is in progress is shown.");
});

it("keeps what the coordinator started out of the minimized bar, and marks the coordinator's tab when it waits", async () => {
  agents[0]!.coordinator = true;
  space.tabs = [{ id: "lead", title: "", root: leaf("left") }, { id: "single", title: "single", root: leaf("other") }];
  agents[1] = { ...agents[1]!, space: space.id, parent: "left", attention: "blocked" };
  agents.push({ ...agents[2]!, id: "mine", title: "mine", terminalId: "wsl/mine", space: space.id });
  await render("other");
  const bar = host.querySelector('[role="toolbar"][aria-label="Minimized"]')!;
  expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["mine"]);
  const marks = [...host.querySelectorAll('[role="tab"][draggable="true"]')].map((tab) => tab.querySelector("[data-status-mark]")?.getAttribute("data-status-mark") ?? null);
  expect(marks).toEqual(["needs", null]);
});

it("opens what a coordinator started by itself and puts it in no split, wherever it is opened from and even with its coordinator gone", async () => {
  space.tabs = [space.tabs[0]!];
  Object.assign(agents[2]!, { space: space.id, parent: "gone", dispatched: true });
  agents.push({ ...agents[1]!, id: "mine", title: "mine", terminalId: "wsl/mine", space: space.id });
  const alone = () => expect(stage.tab.root).toMatchObject({ kind: "leaf", agentId: "other" });
  revealWorkspaceAgent(space.id, "other");
  await render("other");
  alone();
  expect(getAgentToReveal()).toBeNull();
  expect(button("Split right")).toBeUndefined();
  const pane = stage.tab.root.id;
  expect(stage.canPlacePane?.(agents[3]!, pane, "right") ?? false).toBe(false);
  act(() => stage.onMinimizePane!(pane));
  expect(select).toHaveBeenLastCalledWith(space.id, null);

  await render("right");
  expect(stage.tab).toMatchObject({ id: "pair", root: { first: leaf("left"), second: leaf("right") } });
  expect([stage.canPlacePane!(agents[2]!, "left", "bottom"), stage.canPlacePane!(agents[3]!, "left", "bottom")]).toEqual([false, true]);
  for (const open of [() => restoreWorkspaceAgent(space.id, "other"), () => button("Restore terminal: other").click()]) {
    select.mockClear();
    act(open);
    expect(select).toHaveBeenLastCalledWith(space.id, "other");
  }
  await render("other");
  alone();
  expect(save).not.toHaveBeenCalled();
  act(() => clearWorkspaceSelection());
});

it("returns to the last leaf of a named tab after a file and another tab", async () => {
  space.tabs[0]!.named = true;
  await render();
  await openDoc();
  expect(stage.focusedPaneId).toBeNull();
  await click("pair2");
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
  expect(stage.focusedPaneId).toBe("right");
  await render("other");
  await click("pair2");
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
});

it("remembers the focused leaf when another terminal tab is selected", async () => {
  await render();
  await render("other");
  act(() => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
});

const newTerminal = async () => {
  await click("New terminal");
  await act(async () => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
};

it("marks new terminal tabs as unnamed so their titles can follow the agent", async () => {
  await render();
  api.mockResolvedValueOnce({ agent: { ...agents[1], id: "new", terminalId: "wsl/new" } });
  await newTerminal();
  expect(save).toHaveBeenCalledWith(space, [...space.tabs, expect.objectContaining({ named: false })], expect.any(String));
});

it("keeps only the active tab list scrollable and labels compact actions", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  await render();
  await render("other");
  const list = host.querySelector('[role="tablist"]')!;
  expect(list.classList.contains("overflow-x-auto")).toBe(true);
  expect(list.parentElement!.classList.contains("overflow-x-auto")).toBe(false);
  expect(list.contains(button("New terminal"))).toBe(false);
  expect(scroll.mock.instances.at(-1)).toBe(list.querySelector('[aria-selected="true"]')!.parentElement);
  expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ inline: "nearest" }));
  for (const label of ["Atelier", "Files", "Changes", "Pin to chat"]) {
    const action = button(label);
    expect(action.getAttribute("aria-label")).toBeTruthy();
    expect(action.querySelector("span")!.className).toContain("@");
  }
});

function reportGrid(width: number, height: number) {
  act(() => {
    for (const pane of terminals.values()) pane.onMinimumSize!({ width, height });
  });
}

const divider = () => host.querySelector<HTMLElement>('[role="separator"][aria-orientation]')!;
function dragDivider(end: "pointerup" | "pointercancel", x?: number, y = 0) {
  const handle = divider();
  handle.setPointerCapture = vi.fn();
  handle.releasePointerCapture = vi.fn();
  const event = (type: string) => act(() => {
    handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y }));
  });
  event("pointerdown");
  if (x !== undefined) event("pointermove");
  event(end);
}

it("keeps the divider ratio on click after switching tabs and rolls back cancellation", async () => {
  await render();
  space.tabs[1]!.root = { kind: "split", id: "s2", direction: "row", ratio: 0.7, first: leaf("other"), second: leaf("fourth") };
  await render("other");
  const basis = () => (divider().previousElementSibling as HTMLElement).style.flexBasis;
  const original = basis();
  dragDivider("pointerup");
  expect(save).not.toHaveBeenCalled();
  dragDivider("pointercancel", 300);
  expect(basis()).toBe(original);
  expect(save).not.toHaveBeenCalled();
});

it("limits each split direction to the measured terminal grid and header", async () => {
  await render("other");
  const pane = () => terminals.get("other")!;
  act(() => pane().onMinimumSize!({ width: 591, height: 292 }));
  expect(pane().onSplitRight).toBeDefined();
  expect(pane().onSplitDown).toBeUndefined();
  act(() => pane().onMinimumSize!({ width: 592, height: 291 }));
  expect(pane().onSplitRight).toBeUndefined();
  expect(pane().onSplitDown).toBeDefined();
});

it("clamps a nested vertical drag to both subtree minima without persisting a resize", async () => {
  space.tabs[0]!.root = { kind: "split", id: "s", direction: "col", ratio: 0.15, first: leaf("left"),
    second: { kind: "split", id: "s2", direction: "col", ratio: 0.5, first: leaf("right"), second: leaf("more") } };
  await render();
  reportGrid(200, 175);
  expect(save).not.toHaveBeenCalled();
  dragDivider("pointerup", 0, 590);
  expect(save).toHaveBeenCalledTimes(1);
  const [, tabs] = save.mock.calls[0]!;
  const node = tabs[0]!.root;
  expect(node.kind === "split" && node.ratio).toBeCloseTo(1 - (175 * 2 + 6) / (600 - 6));
});

it("draws no status line, and only the minimized terminals while the sidebar lists them all", async () => {
  space.tabs = [space.tabs[0]!];
  agents[2]!.space = space.id;
  await render();
  expect(host.querySelector("footer")).toBeNull();
  const tabs = () => [...host.querySelectorAll('[role="tab"]')].filter((tab) => tab.textContent!.startsWith("right")).length;
  expect(tabs()).toBe(1);
  expect(button("Restore terminal: other")).toBeDefined();
  act(() => setTerminalsListed(true));
  expect(tabs()).toBe(0);
  expect(button("Restore terminal: other")).toBeDefined();
  expect(button("New terminal")).toBeDefined();
  act(() => setTerminalsListed(false));
  expect(tabs()).toBe(1);
});

it("restores a minimized terminal beside the pane on screen when its row asks", async () => {
  space.tabs = [space.tabs[0]!];
  agents[2]!.space = space.id;
  await render();
  act(() => restoreWorkspaceAgent(space.id, "other"));
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [expect.objectContaining({ id: "pair", root: expect.objectContaining({
    second: expect.objectContaining({ kind: "split", first: leaf("right"), second: expect.objectContaining({ agentId: "other" }) }),
  }) })], "pair");
});

it("tells which terminals are on screen and which has the focus", async () => {
  let panes: StagePanes | null | undefined;
  const Probe = () => { panes = useStagePanes(); return null; };
  const probe = createRoot(document.createElement("div"));
  act(() => probe.render(createElement(Probe)));
  await render();
  expect(panes).toEqual({ shown: ["left", "right"], focused: "right" });
  act(() => stage.onToggleZoom("right"));
  expect(panes).toEqual({ shown: ["right"], focused: "right" });
  act(() => stage.onToggleZoom("right"));
  await openDoc();
  expect(panes).toEqual({ shown: [], focused: null });
  await act(async () => viewer()!.querySelector<HTMLButtonElement>("button:has(.lucide-columns-2)")!.click());
  expect(panes).toEqual({ shown: ["left", "right"], focused: null });
  act(() => terminals.get("right")!.onFocus());
  expect(panes).toEqual({ shown: ["left", "right"], focused: "right" });
  await render("other");
  act(() => button("other").click());
  expect(panes).toEqual({ shown: ["other"], focused: "other" });
  act(() => root.render(null));
  expect(panes).toBeNull();
  act(() => probe.unmount());
});

it("moves the focus to a pane zoomed or entered by keyboard", async () => {
  await render("left");
  act(() => terminals.get("right")!.onToggleZoom!());
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
  expect(stage.zoomedPaneId).toBe("right");
  act(() => terminals.get("right")!.onToggleZoom!());
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  select.mockClear();
  act(() => host.querySelector("textarea")!.focus());
  expect(select).toHaveBeenLastCalledWith(space.id, "right");
});

it("closes the files covering a phone's stage when a terminal is restored or opened from its row", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
  space.tabs = [space.tabs[0]!];
  agents[2]!.space = space.id;
  await render();
  for (const show of [() => restoreWorkspaceAgent(space.id, "other"), () => revealWorkspaceAgent(space.id, "right")]) {
    await click("Files");
    expect(inspector()).not.toBeNull();
    act(show);
    expect(inspector()).toBeNull();
  }
});

it("offers chat minimize, terminal close and restore in a pane-width toolbar", async () => {
  await render();
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  expect(button("Close terminal")).toBeDefined();
  expect(button("Minimize")).toBeDefined();
  expect(button("Close terminal").closest('[class*="@container"]')).toBeTruthy();
  expect(button("Pane actions")).toBeDefined();
  await click("Zoom");
  expect(button("Restore")).toBeDefined();
  await click("Minimize");
  expect(save).toHaveBeenCalledTimes(1);
  expect(api.mock.calls.some(([path]) => path.endsWith("/close"))).toBe(false);
});

it("keeps the file alone if the terminal grid cannot fit and restores beside focus", async () => {
  await render();
  await openDoc();
  const pane = () => terminals.get("right")!;
  reportGrid(300, 220);
  const toggle = () => viewer()!.querySelector<HTMLButtonElement>("button:has(.lucide-columns-2)");
  expect(toggle()).toBeNull();
  reportGrid(250, 220);
  act(() => toggle()!.click());
  expect(pane().focused).toBe(false);
  act(() => pane().onFocus());
  expect(pane().focused).toBe(true);
  act(() => viewer()!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  expect(pane().focused).toBe(false);
  reportGrid(300, 220);
  expect(host.querySelector("#term")!.parentElement!.classList.contains("hidden")).toBe(true);
  reportGrid(250, 220);
  expect(host.querySelector("#term")!.parentElement!.classList.contains("hidden")).toBe(false);
  expect(save).not.toHaveBeenCalled();
});

it("remounts the terminal when a different agent takes the same leaf", async () => {
  await render("other");
  const initial = host.querySelector("[data-terminal]")!;
  space.tabs = [{ ...space.tabs[1]!, root: { ...leaf("right"), id: "other" } }];
  await render("right");
  expect(host.querySelector("[data-terminal]")).not.toBe(initial);
});

it("uses the measured minimum of every leaf even if a smaller pane reports last", async () => {
  await render();
  act(() => {
    terminals.get("left")!.onMinimumSize!({ width: 205, height: 300 });
    terminals.get("right")!.onMinimumSize!({ width: 192, height: 206 });
  });
  dragDivider("pointerup", 5);
  const [, tabs] = save.mock.calls[0]!;
  const node = tabs[0]!.root;
  expect(node.kind === "split" && node.ratio).toBeCloseTo(205 / (1200 - 6), 5);
});

it("restores a minimized terminal in an unnamed tab when no pane has room on its right or below", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render();
  reportGrid(350, 300);
  await click("Restore terminal: other");
  expect(save).toHaveBeenCalledWith(space, [...space.tabs, expect.objectContaining({
    named: false, root: expect.objectContaining({ agentId: "other" }),
  })], expect.any(String));
});

it("restores a minimized terminal below the focused pane when its right has no room", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render();
  reportGrid(350, 206);
  await click("Restore terminal: other");
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [expect.objectContaining({ id: "pair", root: expect.objectContaining({
    second: expect.objectContaining({ kind: "split", direction: "col", first: leaf("right"), second: expect.objectContaining({ agentId: "other" }) }),
  }) })], "pair");
});

it("restores a minimized terminal beside another pane when the focused one is too small", async () => {
  space.tabs = [{ ...space.tabs[0]!, root: { kind: "split", id: "s", direction: "row", ratio: 0.75, first: leaf("left"), second: leaf("right") } }];
  agents[2]!.space = space.id;
  await render();
  reportGrid(200, 300);
  await click("Restore terminal: other");
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [expect.objectContaining({ id: "pair", root: expect.objectContaining({
    first: expect.objectContaining({ kind: "split", direction: "row", first: leaf("left") }), second: leaf("right"),
  }) })], "pair");
});

function drag(from: Element, over: Element, x: number, y: number) {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), get types() { return [...data.keys()]; } };
  const fire = (target: Element, type: string) => {
    const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), { dataTransfer });
    act(() => { target.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  fire(from, "dragstart");
  return { accepted: fire(over, "dragover"), drop: () => fire(over, "drop"), end: () => fire(from, "dragend") };
}
const paneOf = (id: string) => host.querySelector(`[data-terminal="${id}"]`)!;
const snap = () => host.querySelector<HTMLElement>("[data-pane-drop]")?.dataset.paneDrop;

it.each([
  ["left", 20, 300, "row", true], ["right", 1180, 300, "row", false], ["top", 600, 20, "col", true], ["bottom", 600, 580, "col", false],
] as const)("snaps a dragged minimized terminal to the %s edge of the pane under it", async (side, x, y, direction, before) => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render();
  const dragging = drag(button("Restore terminal: other"), paneOf("left"), x, y);
  expect(dragging.accepted).toBe(true);
  expect(snap()).toBe(side);
  dragging.drop();
  expect(snap()).toBeUndefined();
  const moved = expect.objectContaining({ agentId: "other" });
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [expect.objectContaining({ id: "pair", root: expect.objectContaining({
    first: expect.objectContaining({ kind: "split", direction, first: before ? moved : leaf("left"), second: before ? leaf("left") : moved }),
    second: leaf("right"),
  }) })], "pair");
  expect(select).toHaveBeenLastCalledWith(space.id, "other");
});

it("moves a one-terminal tab into the split by dragging the tab", async () => {
  await render();
  const tab = [...host.querySelectorAll('[role="tab"]')].find(b => b.textContent === "other")!;
  drag(tab, paneOf("right"), 1180, 300).drop();
  const [, tabs] = save.mock.calls[0]!;
  expect(tabs).toHaveLength(1);
  expect(tabs[0]!.root).toMatchObject({ second: { kind: "split", direction: "row", first: leaf("right"), second: { agentId: "other" } } });
});

it("offers only an edge with room, none for a pane dragged onto itself, and clears the mark when the drag leaves", async () => {
  await render();
  reportGrid(350, 206);
  const tab = [...host.querySelectorAll('[role="tab"]')].find(b => b.textContent === "other")!;
  const dragging = drag(tab, paneOf("right"), 1180, 250);
  expect(snap()).toBe("right");
  act(() => { paneOf("right").dispatchEvent(new MouseEvent("dragleave", { bubbles: true })); });
  expect(snap()).toBeUndefined();
  dragging.end();
  reportGrid(420, 206);
  const narrow = drag(tab, paneOf("right"), 1180, 250);
  expect(snap()).toBe("top");
  narrow.end();
  reportGrid(420, 300);
  expect(drag(tab, paneOf("right"), 1180, 250).accepted).toBe(false);
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  const header = [...host.querySelectorAll("[draggable=true]")].find(el => el.textContent?.includes("right"))!;
  expect(drag(header, header, 1180, 250).accepted).toBe(false);
  expect(save).not.toHaveBeenCalled();
});

it("keeps a later tab selection while a new shell is spawning", async () => {
  await render();
  const spawn = Promise.withResolvers<unknown>();
  api.mockReturnValueOnce(spawn.promise);
  await newTerminal();
  await click("other");
  await render("other");
  await act(async () => spawn.resolve({ agent: { ...agents[0], id: "new", terminalId: "wsl/new" } }));
  expect(save.mock.calls[0]![1].at(-1)!.root).toMatchObject({ agentId: "new" });
  expect(select).toHaveBeenLastCalledWith(space.id, "other");
  expect(save.mock.calls[0]![2]).toBe("single");
});

it("keeps a later pane selection while a split is saving", async () => {
  await render();
  const pending = Promise.withResolvers<void>();
  save.mockReturnValueOnce(pending.promise);
  api.mockResolvedValueOnce({ agent: { ...agents[0], id: "new", terminalId: "wsl/new" } });
  await act(async () => stage.onSplitPane!("right", "row"));
  expect(save.mock.calls[0]![1][0]!.root).toMatchObject({ second: { kind: "split" } });
  act(() => stage.onFocusPane("left", "left"));
  await render("left");
  await act(async () => pending.resolve());
  expect(select).toHaveBeenLastCalledWith(space.id, "left");
});

it("looks no more at what a message led to once the page is gone", async () => {
  vi.useFakeTimers();
  await render("left");
  await act(async () => { await stage.onSendMessage!("left", "hello"); });
  act(() => root.render(null));
  api.mockClear();
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(api.mock.calls.filter(([path]) => String(path).includes("/screen"))).toEqual([]);
});

it("saves a spawned tab without reopening a workspace after unmount", async () => {
  await render();
  const pending = Promise.withResolvers<void>();
  save.mockReturnValueOnce(pending.promise);
  api.mockResolvedValueOnce({ agent: { ...agents[0], id: "new", terminalId: "wsl/new" } });
  await newTerminal();
  expect(save).toHaveBeenCalledOnce();
  act(() => root.render(null));
  await act(async () => pending.resolve());
  expect(select).not.toHaveBeenCalled();
});

it("requests focus again on explicit tab and sidebar selection but not refresh", async () => {
  const { revealWorkspaceAgent } = await import("@/lib/external-agents-store");
  await render();
  await openDoc();
  act(() => viewer()!.querySelector<HTMLButtonElement>("button:has(.lucide-columns-2)")!.click());
  const pane = () => terminals.get("right")!;
  act(() => pane().onFocus());
  expect(pane().focused).toBe(true);
  const before = pane().focusRequest;
  act(() => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
  expect(viewer()).toBeNull();
  expect(pane().focusRequest).not.toBe(before);
  const tab = pane().focusRequest;
  act(() => revealWorkspaceAgent(space.id, "right"));
  expect(pane().focusRequest).not.toBe(tab);
  const sidebar = pane().focusRequest;
  space = structuredClone(space);
  await render();
  expect(pane().focusRequest).toBe(sidebar);
});

it("reveals a hidden tree and waits for all its grids before restoring beside it", async () => {
  space.tabs.pop();
  agents[2]!.space = space.id;
  await render();
  await openDoc();
  act(() => root.render(null));
  measureOnMount = false;
  await render();
  expect(viewer()).not.toBeNull();
  await click("other");
  expect(viewer()).toBeNull();
  expect(save).not.toHaveBeenCalled();
  act(() => terminals.get("right")!.onMinimumSize!({ width: 192, height: 206 }));
  expect(save).not.toHaveBeenCalled();
  act(() => terminals.get("left")!.onMinimumSize!({ width: 192, height: 206 }));
  expect(save).toHaveBeenCalledExactlyOnceWith(space, [expect.objectContaining({
    id: "pair", root: expect.objectContaining({ second: expect.objectContaining({ kind: "split" }) }),
  })], "pair");
});

it("saves the wide divider at the measured edge without snapping to twelve percent", async () => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 2006, 600));
  await render();
  dragDivider("pointerup", 5);
  expect(save.mock.calls[0]![1][0]!.root).toMatchObject({ ratio: 192 / 2000 });
});

it("shows cancellation from the previous terminal on the active workspace", async () => {
  await render();
  storeError = "Input cancelled for right.";
  await render("other");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(storeError);
});

it("looks at a terminal's screen while a message to it is still being sent, and again once a key has changed it", async () => {
  await render();
  await act(async () => stage.onToggleViewMode!("right", "chat"));
  vi.useFakeTimers();
  const sent = Promise.withResolvers<unknown>();
  api.mockImplementation((path: string) => path.endsWith("/send") ? sent.promise : Promise.resolve(null));
  const before = screenReads().length;
  let sending!: Promise<void>;
  await act(async () => { sending = stage.onSendMessage!("right", "/status") as Promise<void>; await vi.advanceTimersByTimeAsync(1_000); });
  expect(screenReads().length).toBeGreaterThan(before);
  expect(stage.busyActionAgentId).toBeNull();
  await act(async () => { sent.resolve({ ok: true }); await sending; await vi.advanceTimersByTimeAsync(3_000); });
  await act(async () => { await stage.onSendKeys!("right", ["Escape"]); });
  const pressed = screenReads().length;
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(screenReads().length).toBeGreaterThan(pressed);
});

it("shows Space-level HandoverBar without lead, cancels via next.id with pending guard, and views successor without writing layout", async () => {
  space.tabs = [];
  agents = [{
    id: "next", source: "herdr", machine: "wsl", program: "codex", title: "next", terminalId: "wsl/t9",
    space: space.id, successorOf: "gone-lead", attention: "working", startedAt: new Date(Date.now() - 12_000).toISOString(),
    updatedAt: "2026-12-29T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
  }];
  const pendingDelete = Promise.withResolvers<unknown>();
  api.mockImplementation((path: string, init?: { method?: string }) => {
    if (path === "/api/external-agents/next/handover" && init?.method === "DELETE") return pendingDelete.promise;
    return Promise.resolve(null);
  });
  await render();
  const bar = host.querySelector("[data-handover]")!;
  expect(bar).not.toBeNull();
  expect(bar.querySelector("[data-handover-elapsed]")?.textContent).toMatch(/^\d+:\d{2}$/);
  expect(host.querySelector('[data-empty-state="handover"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Minimized"]')).toBeNull();

  const viewBtn = [...bar.querySelectorAll("button")].find((b) => b.textContent === "View new terminal")!;
  await act(async () => viewBtn.click());
  expect(getAgentToReveal()).toBe("next");
  expect(save).not.toHaveBeenCalled();
  act(() => agentRevealed());

  const cancelBtn = [...bar.querySelectorAll("button")].find((b) => b.textContent === "Keep this one")!;
  act(() => cancelBtn.click());
  expect(cancelBtn.disabled).toBe(true);
  act(() => cancelBtn.click());
  expect(api.mock.calls.filter(([p, init]) => p === "/api/external-agents/next/handover" && init?.method === "DELETE")).toHaveLength(1);
  await act(async () => { pendingDelete.resolve({ ok: true }); });
});

it("renders empty Space minimized-only and truly-empty states distinctly", async () => {
  space.tabs = [];
  agents = [{ ...agents[0]!, space: space.id }];
  await render();
  expect(host.querySelector('[data-empty-state="minimized"]')).not.toBeNull();
  expect(host.textContent).toContain("1 minimized");

  agents = [];
  await render();
  expect(host.querySelector('[data-empty-state="empty"]')).not.toBeNull();
  expect(host.querySelectorAll('[data-empty-state="empty"] .ui-button-primary')).toHaveLength(1);
});

it("shows non-blocking retry banner when coordinator overview read fails", async () => {
  agents = agents.map((agent) => agent.id === "left" ? { ...agent, coordinator: true, space: space.id } : agent);
  let fail = true;
  api.mockImplementation((path: string) => {
    if (path.endsWith("/overview")) return fail ? Promise.reject(new Error("boom")) : Promise.resolve({ goal: "Ship it", rows: [], decisions: [] });
    return Promise.resolve(null);
  });
  await render("left");
  await vi.waitFor(() => expect(host.querySelector("[data-overview-failed]")).not.toBeNull());
  fail = false;
  const retryBtn = host.querySelector<HTMLButtonElement>("[data-overview-failed] button")!;
  await act(async () => retryBtn.click());
  await vi.waitFor(() => expect(host.querySelector("[data-overview-failed]")).toBeNull());
});
