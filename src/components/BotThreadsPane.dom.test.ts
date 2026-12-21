// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Task } from "@/state/store";
import { newChatBot, type NewChat } from "@/state/new-chat";

vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("@/lib/thread-preferences", async (original) => ({ ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => true }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));

const { BotThreadsPane } = await import("./BotThreadsPane");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");

const thread = (threadId: string, title: string, updatedAt: number): Task =>
  ({ threadId, title, createdAt: 1, updatedAt, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" });
const atlas: Bot = {
  id: "atlas", threadId: "a-now", name: "Atlas", title: "", description: "", color: "green", notifications: true, unread: false, busy: false,
  messages: [], modelSelection: { instanceId: "test", model: "m" },
  tasks: [thread("a-now", "Report draft", 3), thread("a-earlier", "Budget check", 2), thread("a-old", "Old notes", 1)],
};
const dispatch = vi.fn();
let host: HTMLDivElement;
let root: Root;

function render(bot: Bot, { hidden = false, newChat }: { hidden?: boolean; newChat?: NewChat } = {}) {
  flushSync(() => root.render(createElement(BotEditorStore, {
    value: { state: { ...initialState, connected: true, bots: [bot], selectedId: bot.id, activeView: "chat", newChat,
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" }, models: { default: "m", options: [] } }] }, dispatch,
      flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
    children: createElement(BotThreadsPane, { key: bot.id, bot: newChatBot(bot, newChat), hidden }),
  })));
}

const button = (text: string, scope: ParentNode = host) => [...scope.querySelectorAll("button")].find((node) => node.textContent === text)!;
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-sidebar-thread-row="${id}"]`)!;

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  setLocale("en");
  dispatch.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  render(atlas);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the threads pane beside the sidebar", () => {
  it("lists every thread of the open bot unfolded, and starts a new one from its header", () => {
    const pane = host.querySelector("[data-bot-threads-pane]")!;
    expect(pane.getAttribute("aria-label")).toContain("Atlas");
    expect(pane.querySelector('h2[title="Atlas"]')?.textContent).toBe("Atlas");
    expect(pane.querySelector("h2")!.parentElement!.classList.contains("[html[data-chat-tabs-frame=advanced]_&]:pt-1.5")).toBe(true);
    for (const title of ["Report draft", "Budget check", "Old notes"]) expect(pane.textContent).toContain(title);
    flushSync(() => pane.querySelector<HTMLButtonElement>('button[aria-label="New thread"]')!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
  });

  it("aligns Select threads at the start and resets selection only when the bot changes", () => {
    const select = button("Select threads");
    expect(select.classList.contains("px-2")).toBe(true);
    expect(select.parentElement!.classList.contains("justify-start")).toBe(true);
    expect(select.previousElementSibling).toBeNull();
    flushSync(() => select.click());
    flushSync(() => host.querySelector<HTMLElement>('[role="checkbox"]')!.click());
    expect(host.querySelector(".grid-cols-2 .col-span-2")?.textContent).toBe("1 selected");
    render({ ...atlas, threadId: "a-old" });
    expect(host.querySelector('[role="checkbox"][aria-checked="true"]')).not.toBeNull();
    render({ ...atlas, id: "luna", name: "Luna" });
    expect(host.querySelector("h2")?.textContent).toBe("Luna");
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
    expect(host.textContent).toContain("Select threads");
  });

  it("exits empty selection with Cancel and hands focus back after Cancel or Done", () => {
    expect(document.activeElement).not.toBe(button("Select threads"));
    flushSync(() => button("Select threads").click());
    expect(document.activeElement).toBe(button("Select all"));
    expect(button("Cancel").disabled).toBe(false);
    flushSync(() => button("Cancel").click());
    expect(host.querySelector("[data-bulk-bar]")).toBeNull();
    expect(document.activeElement).toBe(button("Select threads"));
    flushSync(() => button("Select threads").click());
    flushSync(() => button("Select all").click());
    flushSync(() => button("Cancel").click());
    expect(document.activeElement).toBe(button("Select threads"));
    flushSync(() => button("Select threads").click());
    expect(host.textContent).toContain("0 selected");
    flushSync(() => button("Done").click());
    expect(document.activeElement).toBe(button("Select threads"));
  });

  it("disables Cancel while a bulk action is running", () => {
    flushSync(() => button("Select threads").click());
    flushSync(() => button("Select all").click());
    flushSync(() => button("Name by content").click());
    expect(button("Cancel").disabled).toBe(true);
  });

  it("reserves the changing bulk bar height for scrolling until selection ends", () => {
    const scroller = host.querySelector<HTMLElement>("[data-bot-threads-scroll]")!;
    let resize!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private update: () => void) {}
      observe(target: Element) { if (target.hasAttribute("data-bulk-bar")) resize = this.update; }
      disconnect = disconnect;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 250, 99));
    flushSync(() => button("Select threads").click());
    expect(scroller.style.scrollPaddingBlockEnd).toBe("99px");
    expect(scroller.style.paddingBottom).toBe("99px");
    const bar = host.querySelector<HTMLElement>("[data-bulk-bar]")!;
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 250, 120));
    resize();
    expect(scroller.style.scrollPaddingBlockEnd).toBe("120px");
    expect(scroller.style.paddingBottom).toBe("120px");
    expect(bar.style.bottom).toBe("-120px");
    expect(bar.style.marginBottom).toBe("-120px");
    flushSync(() => button("Cancel").click());
    expect(disconnect).toHaveBeenCalled();
    expect(scroller.style.scrollPaddingBlockEnd).toBe("");
    expect(scroller.style.paddingBottom).toBe("");
  });

  it("compares existing threads to the stored model while a blank draft uses another", () => {
    const selection = { instanceId: "test", model: "Other" };
    const bot = { ...atlas, tasks: [atlas.tasks![0]!, { ...atlas.tasks![1]!, modelSelection: selection }] };
    const draft: NewChat = { botId: bot.id, session: 1, held: [] };
    render(bot, { newChat: draft });
    const titles = [row("a-now").title, row("a-earlier").title];
    expect(titles[0]).not.toContain("Model:");
    expect(titles[1]).toContain("Model: Other (Test)");
    render(bot, { newChat: { ...draft, held: [{ type: "setModel", botId: bot.id, selection }] } });
    expect([row("a-now").title, row("a-earlier").title]).toEqual(titles);
    expect(host.querySelector('[aria-current="page"]')).toBeNull();
  });

  it("shows the sanitized live step only on the working current thread", () => {
    const bot: Bot = { ...atlas, id: "working", busy: true,
      tasks: atlas.tasks!.map((task) => ({ ...task, busy: true, activity: "working" })),
      messages: [
        { id: "step", at: 1, role: "bot", kind: "activity", tool: { name: "read_file", step: { activity: "read", target: "private.txt" } } },
        { id: "receipt", at: 2, role: "bot", kind: "digest" },
      ],
    };
    render(bot);
    expect(row("a-now").title).toContain("Reading a file");
    expect(row("a-now").title).not.toContain("private.txt");
    expect(row("a-earlier").title).toContain("Working");
    expect(row("a-earlier").title).not.toContain("Reading a file");
    render({ ...bot, tasks: [{ ...bot.tasks![0]!, activity: "waiting-on-you" }] });
    expect(row("a-now").title).toContain("Waiting");
    expect(row("a-now").title).not.toContain("Reading a file");
  });

  it.each(["create", "edit"])("keeps the %s folder input through width changes until switching bots", (mode) => {
    const bot = { ...atlas, projects: [{ id: "notes", name: "Notes" }] };
    render(bot);
    if (mode === "create") {
      flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="New folder under Atlas"]')!.click());
    } else {
      flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Actions for Notes folder"]')!.click());
      flushSync(() => button("Folder settings", document).click());
    }
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Unfinished");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const hidden of [true, false]) {
      render(bot, { hidden });
      expect(host.querySelector<HTMLElement>("[data-bot-threads-pane]")!.hidden).toBe(hidden);
      expect(document.querySelector('[role="dialog"] input')).toBe(input);
      expect(input.value).toBe("Unfinished");
    }
    render({ ...atlas, id: "luna" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each(["Notes", "Ideas"])("ignores delayed folder moves after scrolling and opening the %s menu", (name) => {
    render({ ...atlas, projects: [{ id: "notes", name: "Notes" }, { id: "ideas", name: "Ideas" }] });
    const notes = host.querySelector<HTMLButtonElement>('[aria-label="Actions for Notes folder"]')!;
    const next = host.querySelector<HTMLButtonElement>(`[aria-label="Actions for ${name} folder"]`)!;
    flushSync(() => notes.click());
    flushSync(() => button("Move folder down", document).click());
    const move = dispatch.mock.calls.find(([action]) => action.type === "reorderProjects")![0];
    flushSync(() => host.querySelector("[data-bot-threads-scroll]")!.dispatchEvent(new Event("scroll")));
    flushSync(() => next.click());
    flushSync(() => move.onSaved());
    expect(next.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).not.toBe(notes);
  });

  it("aligns the folder menu above the end of a low trigger and closes it on pane scroll", () => {
    render({ ...atlas, projects: [{ id: "notes", name: "Notes" }] });
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Actions for Notes folder"]')!;
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(450, window.innerHeight - 40, 24, 24));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(220);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(150);
    flushSync(() => trigger.click());
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.style.left).toBe("254px");
    expect(menu.style.top).toBe(`${window.innerHeight - 40 - 6 - 150}px`);
    flushSync(() => host.querySelector("[data-bot-threads-scroll]")!.dispatchEvent(new Event("scroll")));
    expect(menu.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(trigger);
  });

  it("scrolls the new folder label into view once its row is mounted", () => {
    flushSync(() => button("Select threads").click());
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="New folder under Atlas"]')!.click());
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Notes");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    flushSync(() => input.form!.requestSubmit());
    const project = { id: "notes", name: "Notes" };
    const create = dispatch.mock.calls.find(([action]) => action.type === "createProject")![0];
    flushSync(() => create.onCreated(project));
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    render({ ...atlas, projects: [project] }, { hidden: true });
    expect(scroll).not.toHaveBeenCalled();
    render({ ...atlas, projects: [project] });
    expect(scroll.mock.contexts).toContain(host.querySelector('[data-sidebar-folder-label="notes"]'));
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("keeps every thread listed after one of them is opened", () => {
    const pane = host.querySelector("[data-bot-threads-pane]")!;
    const row = [...pane.querySelectorAll<HTMLElement>("button, [role=button], a")].find((node) => node.textContent?.includes("Budget check"))!;
    flushSync(() => row.click());
    for (const title of ["Report draft", "Budget check", "Old notes"]) expect(pane.textContent).toContain(title);
  });
});
