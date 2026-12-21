// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, type AppState, type Bot } from "@/state/store";
import { forgetSidebarCollapsedFoldersForTests, setSidebarFolderCollapsed } from "@/lib/sidebar-preferences";
import { forgetHandledRevealForTests } from "./sidebar-folder-reveal";

vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));

const { BotThreadList, botRowProps } = await import("./Sidebar");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot: Bot = {
  id: "maus", threadId: "loose", name: "Maus", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
  projects: [{ id: "taxes", name: "Taxes" }, { id: "trips", name: "Trips" }],
  tasks: [
    { threadId: "loose", title: "Loose chat", createdAt: 300 },
    { threadId: "filed", title: "Filed chat", createdAt: 200, projectId: "taxes" },
    { threadId: "other", title: "Other chat", createdAt: 100 },
  ],
};

const dispatch = vi.fn();
let host: HTMLElement;
let root: Root;
const openOtherThreads = async () => {
  const toggle = host.querySelector<HTMLElement>('[data-sidebar-other-threads][aria-expanded="false"]');
  if (toggle) await act(async () => { toggle.click(); });
};
const render = async (candidate: Bot = bot, pane = false, revealThread: AppState["revealThread"] = null, selected = true) => {
  await act(async () => {
    root.render(createElement(BotThreadList, { ...botRowProps({ ...initialState, revealThread }, dispatch, candidate, { density: "comfortable", query: "", onMenu: vi.fn() }),
      key: candidate.id, selected, pane, others: pane ? [true, () => {}] : undefined }));
  });
  await openOtherThreads();
};

function transfer() {
  const data = new Map<string, string>();
  return {
    effectAllowed: "all", dropEffect: "none",
    get types() { return [...data.keys()]; },
    setData: (type: string, value: string) => { data.set(type, value); },
    getData: (type: string) => data.get(type) ?? "",
  };
}
async function fire(target: Element, type: string, carrying: ReturnType<typeof transfer>, clientY = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, "dataTransfer", { value: carrying });
  await act(async () => { target.dispatchEvent(event); });
  return event;
}
const row = (threadId: string) => host.querySelector<HTMLButtonElement>(`[data-sidebar-thread-row="${threadId}"]`)!;
const folder = (id: string) => host.querySelector(`[data-sidebar-folder-row="${id}"]`)!;
const group = (id: string) => host.querySelector(`[data-sidebar-project="${id}"]`)!;
const label = () => host.querySelector<HTMLButtonElement>('[data-sidebar-folder-label="taxes"]')!;
const button = (name: string) => [...host.querySelectorAll("button")].find((button) => button.textContent === name)!;
const moves = () => dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "updateTask");

beforeEach(() => {
  dispatch.mockReset();
  localStorage.clear();
  forgetSidebarCollapsedFoldersForTests();
  forgetHandledRevealForTests();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("dragging a conversation in the sidebar", () => {
  it("files a conversation in the folder it is dropped on, and marks that folder while it hovers", async () => {
    await render();
    expect(row("other").getAttribute("draggable")).toBe("true");
    const carrying = transfer();
    await fire(row("other"), "dragstart", carrying);
    expect((await fire(folder("trips"), "dragover", carrying)).defaultPrevented).toBe(true);
    expect(folder("trips").className).toContain("outline-accent");
    expect(group("trips").className).not.toContain("outline-accent");
    await fire(folder("trips"), "drop", carrying);
    expect(moves()).toEqual([{ type: "updateTask", botId: "maus", threadId: "other", patch: { projectId: "trips" } }]);
    expect(folder("trips").className).not.toContain("outline-accent");
  });

  it("lets a regular sidebar row take a conversation out of a folder", async () => {
    await render();
    const carrying = transfer();
    await fire(row("filed"), "dragstart", carrying);
    expect((await fire(row("other"), "dragover", carrying)).defaultPrevented).toBe(true);
    await fire(row("other"), "drop", carrying);
    expect(moves()).toEqual([{ type: "updateTask", botId: "maus", threadId: "filed", patch: { projectId: null } }]);
  });

  it("ignores gaps, the main thread and the footer while dragging a filed thread", async () => {
    await render({ ...bot, mainThreadId: "loose" }, true);
    for (const target of [group("taxes").parentElement!, row("loose"), row("other"), button("Select threads")]) {
      const carrying = transfer();
      await fire(row("filed"), "dragstart", carrying);
      await fire(folder("trips"), "dragover", carrying);
      expect((await fire(target, "dragover", carrying)).defaultPrevented).toBe(false);
      expect(carrying.dropEffect).toBe("none");
      expect(group("trips").className).not.toContain("outline-accent");
      await fire(target, "drop", carrying);
      expect(moves()).toEqual([]);
    }
  });

  it("accepts a child row as a drop on its whole folder", async () => {
    await render({ ...bot, tasks: [...bot.tasks!, { threadId: "trip", title: "Trip", createdAt: 4, projectId: "trips" }] }, true);
    const carrying = transfer();
    await fire(row("filed"), "dragstart", carrying);
    await fire(row("trip"), "dragover", carrying);
    expect(group("trips").className).toContain("outline-accent");
    await fire(row("trip"), "drop", carrying);
    expect(moves()).toEqual([{ type: "updateTask", botId: "maus", threadId: "filed", patch: { projectId: "trips" } }]);
    expect(group("trips").className).not.toContain("outline-accent");
  });

  it("draws reorder lines before or after the entire folder", async () => {
    await render(bot, true);
    vi.spyOn(folder("taxes"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
    const carrying = transfer();
    await fire(folder("trips"), "dragstart", carrying);
    await fire(folder("taxes"), "dragover", carrying, 1);
    expect(group("taxes").className).toContain("shadow-[0_-2px");
    await fire(folder("taxes"), "dragover", carrying, 31);
    expect(group("taxes").className).toContain("shadow-[0_2px");
    await fire(folder("taxes"), "drop", carrying, 31);
    expect(group("taxes").className).not.toContain("shadow-");
  });

  it.each([false, true])("takes a filed conversation out on the drop place shown while it is dragged, and refuses its own folder with pane=%s", async (pane) => {
    await render(bot, pane);
    expect(host.querySelector("[data-thread-drop-unfiled]")).toBeNull();
    const carrying = transfer();
    await fire(row("filed"), "dragstart", carrying);
    expect(host.querySelector("[data-thread-drop-unfiled]")?.textContent).toBe("Remove from folder");
    expect((await fire(folder("taxes"), "dragover", carrying)).defaultPrevented).toBe(false);
    await fire(folder("taxes"), "drop", carrying);
    expect(moves()).toEqual([]);

    await fire(row("filed"), "dragstart", carrying);
    await fire(host.querySelector("[data-thread-drop-unfiled]")!, "drop", carrying);
    expect(moves()).toEqual([{ type: "updateTask", botId: "maus", threadId: "filed", patch: { projectId: null } }]);
    expect(host.querySelector("[data-thread-drop-unfiled]")).toBeNull();
  });

  it("leaves the main conversation and a bot without folders undraggable", async () => {
    await render({ ...bot, mainThreadId: "loose" });
    expect(row("loose").hasAttribute("draggable")).toBe(false);
    expect(row("other").getAttribute("draggable")).toBe("true");
    await render({ ...bot, projects: [] });
    expect(row("other").hasAttribute("draggable")).toBe(false);
  });

  it("does not take a drag that carries no conversation", async () => {
    await render();
    const files = transfer();
    files.setData("Files", "");
    expect((await fire(folder("trips"), "dragover", files)).defaultPrevented).toBe(false);
    await fire(folder("trips"), "drop", files);
    expect(moves()).toEqual([]);
  });
});

describe("the pane's thread list", () => {
  it("opens a hidden current thread on a keyed pane mount and respects later manual collapse", async () => {
    await render(bot, true);
    const other = { ...bot, id: "second", threadId: "filed" };
    setSidebarFolderCollapsed(other.id, "taxes", true);
    await render(other, true);
    expect(row("filed")).not.toBeNull();
    await act(async () => label().click());
    await render({ ...other }, true);
    expect(row("filed")).toBeNull();
    await render({ ...other, id: "third" });
    await render(other);
    expect(row("filed")).toBeNull();
  });

  it("keeps a collapsed folder closed if its current thread is already pinned", async () => {
    setSidebarFolderCollapsed(bot.id, "taxes", true);
    await render({ ...bot, threadId: "filed", tasks: bot.tasks!.map((task) => ({ ...task, pinned: task.threadId === "filed" })) }, true);
    expect(label().getAttribute("aria-expanded")).toBe("false");
    expect(row("filed")).not.toBeNull();
  });

  it("shows one pane empty state when only routine runs remain", async () => {
    const empty = { ...bot, projects: [], tasks: [{ ...bot.tasks![0]!, routineRunId: "run" }] };
    await render(empty, true);
    expect(host.textContent).toBe("No threads yet");
    await render(empty);
    expect(host.textContent).not.toContain("No threads yet");
  });

  it("scrolls to the revealed thread after its collapsed folder opens", async () => {
    await render(bot, true);
    await act(async () => label().click());
    expect(row("filed")).toBeNull();
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    await render({ ...bot, threadId: "filed" }, true, { threadId: "filed", nonce: 1 });
    expect(scroll.mock.contexts).toEqual([row("filed")]);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("combines the pane folder icon and toggle and preserves collapse during bulk selection", async () => {
    await render(bot, true);
    expect([...folder("taxes").querySelectorAll("[aria-expanded]:not([aria-haspopup])")]).toEqual([label()]);
    expect(folder("taxes").querySelectorAll("button")).toHaveLength(3);
    expect(label().classList.contains("ps-2")).toBe(true);
    expect(label().children[0]!.textContent).toBe("Taxes");
    expect(label().children[1]!.className).toContain("text-ink-tertiary");
    expect(label().children[1]!.className).not.toContain("opacity-50");
    expect(folder("taxes").className).toContain("hover:bg-raised/60");
    expect(folder("taxes").className).toContain("rounded-lg");
    expect(group("taxes").querySelector('[role="group"]')!.className).toContain("ps-3 space-y-0.5");
    expect(group("trips").querySelector("p")!.classList.contains("px-2")).toBe(true);
    expect([...group("taxes").parentElement!.children].find((el) => el.textContent === "Threads")!.classList.contains("px-2")).toBe(true);
    expect(label().querySelector("svg.lucide-folder")).not.toBeNull();
    expect(label().querySelector("svg.lucide-chevron-right")).not.toBeNull();
    await act(async () => label().click());
    await act(async () => button("Select threads").click());
    expect(label().disabled).toBe(true);
    expect(row("filed")).not.toBeNull();
    await act(async () => label().click());
    await act(async () => button("Done").click());
    expect(label().getAttribute("aria-expanded")).toBe("false");
    expect(row("filed")).toBeNull();
  });

  it("sorts unfiled threads by pin and recency in both pane and selection order", async () => {
    await render({ ...bot, tasks: [...bot.tasks!, { threadId: "pin", title: "Pinned", createdAt: 1, pinned: true },
      { threadId: "latest", title: "Latest", createdAt: 2, lastThreadOrderAt: 500 }] }, true);
    const order = () => [...host.querySelectorAll("[data-sidebar-thread-row]")].map((el) => el.getAttribute("data-sidebar-thread-row"));
    expect(order()).toEqual(["filed", "pin", "latest", "loose", "other"]);
    await act(async () => button("Select threads").click());
    expect(order()).toEqual(["filed", "pin", "latest", "loose", "other"]);
  });

  it("ignores a second click on the prefetched target while allowing a switch back", async () => {
    await render(bot, true);
    await act(async () => row("other").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "other" });
    dispatch.mockClear();
    await render({ ...bot, threadId: "other", switchingTo: "other" }, true);
    await act(async () => row("other").click());
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => row("loose").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "loose" });
  });

  it("reselects the prefetched target after leaving the bot", async () => {
    const pending = { ...bot, threadId: "other", switchingTo: "other" };
    await render(pending);
    await act(async () => row("other").click());
    expect(dispatch).not.toHaveBeenCalled();
    await render(pending, false, null, false);
    await act(async () => row("other").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "select", id: bot.id });
  });
});
