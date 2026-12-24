// @vitest-environment happy-dom
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, Task } from "@/state/store";
import { setTeamChats } from "@/state/team-chats";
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

function render(bot: Bot, { hidden = false, newChat, patch }: { hidden?: boolean; newChat?: NewChat; patch?: Partial<AppState> } = {}) {
  flushSync(() => root.render(createElement(BotEditorStore, {
    value: { state: { ...initialState, connected: true, bots: [bot], selectedId: bot.id, activeView: "chat", newChat,
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" }, models: { default: "m", options: [] } }], ...patch }, dispatch,
      flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
    children: createElement(BotThreadsPane, { key: bot.id, bot: newChatBot(bot, newChat), hidden }),
  })));
}

const button = (text: string, scope: ParentNode = host) => [...scope.querySelectorAll("button")].find((node) => node.textContent === text)!;
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-sidebar-thread-row="${id}"]`)!;
const more = () => host.querySelector<HTMLButtonElement>("[data-bot-threads-more] button")!;
const escape = (node: Element) => flushSync(() => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const choose = (text: string) => {
  flushSync(() => more().click());
  const item = button(text, document);
  expect(item.getAttribute("role")).toBe("menuitem");
  flushSync(() => item.click());
};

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
  setTeamChats(null);
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the threads pane beside the sidebar", () => {
  it("names each running routine once and keeps its entry when opened", () => {
    const bot = { ...atlas, tasks: [...atlas.tasks!,
      { ...thread("run", "Morning report", 5), routineRunId: "r1", busy: true },
      { ...thread("done", "Earlier run", 4), routineRunId: "r2" },
    ] };
    const runs = () => host.querySelectorAll<HTMLButtonElement>("[data-bot-threads-scroll] [data-sidebar-activity-row]");
    render(bot);
    expect(runs()).toHaveLength(1);
    expect(runs()[0]!.textContent).toContain("Morning report");
    expect(host.textContent).not.toContain("Earlier run");
    flushSync(() => runs()[0]!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "run" });
    render({ ...bot, threadId: "run" });
    expect(runs()).toHaveLength(1);
    expect(runs()[0]!.getAttribute("aria-label")).toContain("Morning report");
  });

  it("lists every thread of the open bot unfolded, and starts a new one from its header", () => {
    const pane = host.querySelector("[data-bot-threads-pane]")!;
    expect(pane.getAttribute("aria-label")).toBe("Thread list for Atlas");
    expect(pane.querySelector('h2[title="Atlas"]')?.textContent).toBe("Atlas");
    expect(pane.querySelector("h2")!.parentElement!.classList.contains("[html[data-chat-tabs-frame=advanced]_&]:pt-1.5")).toBe(true);
    for (const title of ["Report draft", "Budget check", "Old notes"]) expect(pane.textContent).toContain(title);
    const start = pane.querySelector<HTMLButtonElement>('button[aria-label="New thread with Atlas"]')!;
    expect(start.getAttribute("aria-keyshortcuts")).toContain("Control+T");
    expect(start.querySelector(".lucide-square-pen")).not.toBeNull();
    flushSync(() => start.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: "atlas" });
  });

  it("keeps Select threads in the fixed header menu and resets selection only when the bot changes", () => {
    expect(button("Select threads")).toBeUndefined();
    expect(more().closest("[data-bot-threads-scroll]")).toBeNull();
    choose("Select threads");
    expect(host.querySelector<HTMLButtonElement>('[aria-label="New thread with Atlas"]')!.disabled).toBe(true);
    flushSync(() => host.querySelector<HTMLElement>('[role="checkbox"]')!.click());
    expect(host.querySelector(".grid-cols-2 .col-span-2")?.textContent).toBe("1 selected");
    render({ ...atlas, threadId: "a-old" });
    expect(host.querySelector('[role="checkbox"][aria-checked="true"]')).not.toBeNull();
    render({ ...atlas, id: "luna", name: "Luna" });
    expect(host.querySelector("h2")?.textContent).toBe("Luna");
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
    flushSync(() => more().click());
    expect(button("Select threads", document)).toBeDefined();
  });

  it("exits empty selection with Cancel and hands focus back after Cancel or Done", () => {
    expect(document.activeElement).not.toBe(more());
    choose("Select threads");
    expect(document.activeElement).toBe(button("Select all"));
    expect(button("Cancel").disabled).toBe(false);
    flushSync(() => button("Cancel").click());
    expect(host.querySelector("[data-bulk-bar]")).toBeNull();
    expect(document.activeElement).toBe(more());
    choose("Select threads");
    flushSync(() => button("Select all").click());
    flushSync(() => button("Cancel").click());
    expect(document.activeElement).toBe(more());
    choose("Select threads");
    expect(host.textContent).toContain("0 selected");
    flushSync(() => button("Done").click());
    expect(document.activeElement).toBe(more());
  });

  it("disables Cancel while a bulk action is running", () => {
    choose("Select threads");
    flushSync(() => button("Select all").click());
    flushSync(() => button("Name by content").click());
    expect(button("Cancel").disabled).toBe(true);
    expect(button("Done").disabled).toBe(true);
  });

  it("closes the header menu before Escape clears the checked threads", () => {
    choose("Select threads");
    flushSync(() => button("Select all").click());
    more().focus();
    flushSync(() => more().click());
    escape(more());
    expect(more().getAttribute("aria-expanded")).toBe("false");
    expect(host.textContent).toContain("3 selected");
    escape(more());
    expect(host.querySelector("[data-bulk-bar]")).toBeNull();
  });

  it.each(["single", "bulk"])("returns focus outside a hidden pane after cancelling %s deletion", mode => {
    if (mode === "single") {
      flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Actions for Budget check"]')!.click());
      flushSync(() => button("Delete thread", document).click());
    } else {
      choose("Select threads");
      flushSync(() => button("Select all").click());
      button("Delete 3").focus();
      flushSync(() => button("Delete 3").click());
    }
    render(atlas, { hidden: true });
    const toggle = document.createElement("button");
    toggle.setAttribute("aria-controls", "bot-threads-pane");
    toggle.setAttribute("aria-expanded", "false");
    host.append(toggle);
    escape(document.querySelector('[role="alertdialog"]')!);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("uses the target side while loading and retries an off-side failure without showing its title", () => {
    setTeamChats({ teamId: "team", person: "ada", member: true });
    const config = { team: { id: "team", name: "Team" } } as AppState["config"];
    const bot: Bot = { ...atlas, yourAccess: "chat", tasks: [
      { ...atlas.tasks![0]!, private: true }, { ...atlas.tasks![2]!, sharedChat: true },
    ] };
    render({ ...bot, switchingTo: "a-old" }, { patch: { config } });
    expect(row("a-now")).toBeNull();
    expect(row("a-old").getAttribute("aria-busy")).toBe("true");
    const target = { botId: bot.id, threadId: "a-old", openPanel: "computer" as const };
    render(bot, { patch: { config, threadSwitchError: { ...target, message: "Offline" } } });
    expect(row("a-now").getAttribute("aria-current")).toBe("page");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not open thread · Offline");
    expect(host.textContent).not.toContain("Old notes");
    flushSync(() => button("Retry").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", ...target });
  });

  it("keeps a replacement thread busy and unselected until its snapshot is ready", () => {
    render({ ...atlas, awaitingThreadSnapshot: true });
    expect(row("a-now").getAttribute("aria-busy")).toBe("true");
    expect(row("a-now").hasAttribute("aria-current")).toBe(false);
    render(atlas);
    expect(row("a-now").hasAttribute("aria-busy")).toBe(false);
    expect(row("a-now").getAttribute("aria-current")).toBe("page");
  });

  it("replays notification and history switch options for an unlisted thread", () => {
    const target = { botId: atlas.id, threadId: "missing", focusWait: true, through: "older", whole: true } as const;
    render(atlas, { patch: { threadSwitchError: { ...target, message: "Offline" } } });
    flushSync(() => button("Retry").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", ...target });
  });

  it.each([true, false])("checks the fresh conversation warning against other-side non-routine threads (shared=%s)", shared => {
    setTeamChats({ teamId: "team", person: "ada", member: true });
    const bot: Bot = { ...atlas, yourAccess: "chat", tasks: [
      { ...atlas.tasks![0]!, private: true }, { ...atlas.tasks![1]!, private: true },
      { ...atlas.tasks![2]!, routineRunId: shared ? undefined : "routine" },
    ] };
    render(bot, { patch: { config: { team: { id: "team", name: "Team" } } as AppState["config"] } });
    choose("Select threads");
    flushSync(() => button("Select all").click());
    flushSync(() => button("Delete 2").click());
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Delete selected threads (2)?");
    expect(dialog.textContent?.includes("a new empty conversation")).toBe(!shared);
  });

  it("localizes the factory title in a switch failure", () => {
    setLocale("zh");
    render({ ...atlas, tasks: [thread("a-old", "New thread", 1)] }, { patch: { threadSwitchError: { botId: atlas.id, threadId: "a-old", message: "离线" } } });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("未命名对话 · 离线");
  });

  it("uses inset keyboard focus for advanced popover and folder menu items including radio choices", () => {
    const css = readFileSync("src/styles.css", "utf8");
    const rule = css.split('[role="menu"][data-advanced-menu] [role^="menuitem"]:focus-visible')[1]?.split("}")[0];
    expect(rule).toContain("outline: 2px solid var(--color-focus)");
    expect(rule).toContain("outline-offset: -2px");
    render({ ...atlas, projects: [{ id: "notes", name: "Notes" }] });
    flushSync(() => more().click());
    expect(document.querySelector("[data-sidebar-popover-menu][data-advanced-menu]")).not.toBeNull();
    escape(more());
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Actions for Notes folder"]')!.click());
    expect(document.querySelector("[data-thread-overlay][data-advanced-menu]")).not.toBeNull();
  });

  it("keeps Needs you legible on the row and its collapsed folder", () => {
    render({ ...atlas, projects: [{ id: "review", name: "Review" }], tasks: [
      atlas.tasks![0]!, { ...atlas.tasks![1]!, projectId: "review", activity: "waiting-on-you" },
    ] });
    const folder = host.querySelector<HTMLButtonElement>('[data-sidebar-folder-label="review"]')!;
    if (folder.getAttribute("aria-expanded") === "false") flushSync(() => folder.click());
    expect([...row("a-earlier").querySelectorAll(".text-ink")].map(node => node.textContent)).toContain("Needs you");
    flushSync(() => folder.click());
    expect([...folder.querySelectorAll("[data-status-mark]")].map((mark) => mark.getAttribute("data-status-mark"))).toEqual(["needs"]);
    expect(folder.getAttribute("aria-label")).toContain("Needs you");
  });

  it("filters each conversation side, clears old checks and treats a blank draft as private", () => {
    setTeamChats({ teamId: "team", person: "ada", member: true });
    const patch = { config: { team: { id: "team", name: "Team" } } as AppState["config"] };
    const bot: Bot = { ...atlas, yourAccess: "chat", tasks: [
      { ...atlas.tasks![0]!, private: true }, { ...atlas.tasks![1]!, private: true },
      { ...atlas.tasks![2]!, sharedChat: true }, thread("other", "Shared report", 5),
    ] };
    const ids = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-thread-row]")].map(node => node.dataset.sidebarThreadRow).sort();
    render(bot, { patch });
    expect(ids()).toEqual(["a-earlier", "a-now"]);
    choose("Select threads");
    flushSync(() => button("Select all").click());
    expect(host.textContent).toContain("2 selected");
    const shared = { ...bot, threadId: "a-old" };
    render(shared, { patch });
    expect(ids()).toEqual(["a-old", "other"]);
    expect(more()).toBeNull();
    expect(host.querySelector("[aria-keyshortcuts]")).toBeNull();
    render(shared, { patch, newChat: { botId: bot.id, session: 2, held: [] } });
    expect(ids()).toEqual(["a-earlier", "a-now"]);
    expect(host.querySelector("[data-bulk-bar]")).toBeNull();
    expect(host.textContent).toContain("New thread · No folder");
    expect(more()).not.toBeNull();
  });

  it("omits selection for a single normal thread and all header writes for a viewer", () => {
    render({ ...atlas, tasks: [atlas.tasks![0]!, { ...atlas.tasks![1]!, routineRunId: "routine" }] });
    flushSync(() => more().click());
    expect(button("New folder under Atlas", document)).toBeDefined();
    expect(button("Select threads", document)).toBeUndefined();
    render({ ...atlas, yourAccess: "view" });
    expect(more()).toBeNull();
    expect(host.querySelector('[aria-label="New thread with Atlas"]')).toBeNull();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(row("a-now")).not.toBeNull();
  });

  it("labels a failed switch with its target and retries that exact thread", () => {
    render(atlas, { patch: { threadSwitchError: { botId: atlas.id, threadId: "a-old", message: "Offline" } } });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Old notes · Offline");
    flushSync(() => button("Retry").click());
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: atlas.id, threadId: "a-old" });
    render(atlas, { patch: { threadSwitchError: { botId: "luna", threadId: "a-old", message: "Offline" } } });
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("closes anchored menus on hide while keeping selection and its checks", () => {
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Actions for Budget check"]')!.click());
    expect(document.querySelector("[data-thread-overlay][role=group]")).not.toBeNull();
    render(atlas, { hidden: true });
    expect(host.querySelector('[aria-label="Actions for Budget check"]')?.getAttribute("aria-expanded")).toBe("false");
    render(atlas);
    choose("Select threads");
    flushSync(() => button("Select all").click());
    flushSync(() => more().click());
    render(atlas, { hidden: true });
    expect(more().getAttribute("aria-expanded")).toBe("false");
    render(atlas);
    expect(host.textContent).toContain("3 selected");
  });

  it.each(["ask", "auto"] as const)("uses stored %s permissions for an old thread despite opposite draft settings", mode => {
    const bot: Bot = { ...atlas, computer: "local", approvalMode: mode, autoApprove: mode === "auto", projects: [{ id: "notes", name: "Notes" }] };
    const draft: NewChat = { botId: bot.id, session: 1, projectId: "notes", held: [{ type: "updateTask", botId: bot.id, threadId: "new-chat-atlas",
      patch: { approvalMode: mode === "ask" ? "auto" : "ask", autoApprove: mode === "ask" } }] };
    render(bot, { newChat: draft });
    expect(host.textContent).toContain("New thread · Notes");
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Actions for Budget check"]')!.click());
    flushSync(() => button("Refresh permissions", document).click());
    expect(document.body.textContent?.includes("Allow Auto mode on this computer?")).toBe(mode === "auto");
    expect(dispatch.mock.calls.some(([action]) => action.type === "refreshTaskPermissions")).toBe(mode === "ask");
    expect(newChatBot(bot, draft).approvalMode).toBe(mode === "ask" ? "auto" : "ask");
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
    choose("Select threads");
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
    expect(row("a-now").textContent).toContain("Reading a file");
    expect(host.querySelector('h2 + [role=img]')?.getAttribute("aria-label")).toBe("Working");
    expect(row("a-now").title).not.toContain("private.txt");
    expect(row("a-earlier").title).toContain("Working");
    expect(row("a-earlier").title).not.toContain("Reading a file");
    render({ ...bot, tasks: [{ ...bot.tasks![0]!, activity: "waiting-on-you" }] });
    expect(row("a-now").title).toContain("Needs you");
    expect(row("a-now").textContent).toContain("Needs you");
    expect(host.querySelector('h2 + [role=img]')?.getAttribute("aria-label")).toBe("Waiting for you…");
    expect(row("a-now").title).not.toContain("Reading a file");
  });

  it.each(["create", "edit"])("keeps the %s folder input through width changes until switching bots", (mode) => {
    const bot = { ...atlas, projects: [{ id: "notes", name: "Notes" }] };
    render(bot);
    if (mode === "create") {
      choose("New folder under Atlas");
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
    choose("Select threads");
    choose("New folder under Atlas");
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
