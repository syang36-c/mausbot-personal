// @vitest-environment happy-dom
import { createElement, useRef, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatTime } from "@/lib/clock-time";
import { intlLocale, setLocale } from "@/lib/i18n";
import { formatUpdatedAt, HelperThreadGroup, SidebarThreadRow, stampClock, threadRowActions, useRevealedThreadRow, visibleSidebarThreads } from "./SidebarThreadRow";
import { folderUnreadThreadIds, markFolderRead } from "@/lib/folder-read";
import { SidebarConversationRow } from "./SidebarConversationRow";
import { useSidebarRecentMessages } from "./bot-panel/Conversations";
import { useSidebarThreadDrag } from "./SidebarThreadDrag";
import type { Bot } from "@/state/store";

vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));

type Props = ComponentProps<typeof SidebarThreadRow>;
const now = new Date(2026, 11, 20, 0, 2).getTime();
const task = { threadId: "notes", title: "Notes", updatedAt: now, openedBy: { botId: "pm", name: "Parker", at: 1 } };
const bot: Bot = { id: "bot", name: "Maus", title: "", description: "", notifications: true, unread: false, color: "green",
  threadId: "old", messages: [], modelSelection: { instanceId: "fake", model: "m" } };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function draw(...rows: Partial<Props>[]) {
  flushSync(() => root.render(rows.map((props) => createElement(SidebarThreadRow, {
    key: props.task?.threadId ?? task.threadId, task, ownerId: "bot", current: false, locale: "en", now, pane: true,
    onSelect: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), ...props,
  }))));
  return host.querySelector<HTMLButtonElement>("[data-sidebar-thread-row]")!;
}

it.each([0, 1, 6, 7, 30])("shows compact pane time %i local days ago and preserves the full timestamp", (days) => {
  vi.setSystemTime(now);
  const date = new Date(2026, 11, 20 - days, days ? 23 : 0, days ? 59 : 1);
  const updatedAt = date.getTime();
  const row = draw({ task: { ...task, updatedAt }, now: stampClock(updatedAt, now) });
  const time = row.querySelector("time")!;
  const expected = days === 0 ? formatTime(updatedAt) : date.toLocaleDateString(intlLocale(), days < 7 ? { weekday: "short" } : { month: "numeric", day: "numeric" });
  expect(time.textContent).toBe(expected);
  expect(time.getAttribute("datetime")).toBe(date.toISOString());
  expect(row.title).toContain(formatUpdatedAt(updatedAt));
  expect(host.querySelectorAll("time")).toHaveLength(1);
});

const modelProps = {
  task: { ...task, pinned: true, unread: true, modelSelection: { instanceId: "test", model: "Other" } },
  defaultModel: { instanceId: "test", model: "Base" },
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" }, models: { default: "Base", options: [] } }],
  preview: "Latest message",
} satisfies Partial<Props>;

it("puts the preview and status below the pane title and the model in the tooltip", () => {
  const row = draw(modelProps);
  const [heading, detail] = row.firstElementChild!.children;
  expect(heading.textContent).toBe("Notes" + formatTime(now));
  expect(heading.querySelector('[aria-label="Pinned"]')).not.toBeNull();
  expect(detail.textContent).toBe("Latest message");
  expect(detail.querySelector('[data-status-mark="needs"]')).not.toBeNull();
  expect(host.querySelector("[data-thread-model]")).toBeNull();
  expect(row.title).toContain("Model: Other (Test)");
  expect(row.title).toContain("opened by Parker");
});

it("replaces Closed with the named closer only when a pane preview hides the byline", () => {
  const closed = { ...task, closedBy: { botId: "qa", name: "Scout", at: 2 } };
  const row = draw({ task: closed, preview: "Latest" });
  expect(row.title.split(" · ")).toEqual(["Notes", formatUpdatedAt(now), "closed by Scout"]);
  const untitled = draw({ task: { ...closed, title: "" }, preview: "Latest" });
  expect(untitled.textContent).toContain("closed by Scout");
  expect(untitled.title).not.toContain("Scout");
});

it.each([
  { state: "Archived", fields: { archivedAt: 0 }, current: true },
  { state: "Snoozed", fields: { snoozedUntil: 0 }, current: false },
])("marks a pane preview as $state without duplicating the state in text", ({ state, fields, current }) => {
  const props = { task: { ...task, ...fields }, current };
  const row = draw({ ...props, preview: "Latest" });
  const detail = row.firstElementChild!.children[1];
  const icon = detail.querySelector(`[role="img"][aria-label="${state}"]`)!;
  expect(icon.getAttribute("width")).toBe("12");
  expect(icon.classList.contains("shrink-0")).toBe(true);
  expect(detail.textContent).toBe("Latest");
  expect(row.title.split(" · ")).toEqual(["Notes", formatUpdatedAt(now), state]);
  const fallback = draw(props);
  expect(fallback.textContent).toContain(state);
  expect(fallback.querySelector('[role="img"]')).toBeNull();
});

it("keeps the pane pin independent of the star and omits redundant main markers", () => {
  const props = { main: true, task: { ...task, pinned: true } };
  const row = draw(props);
  const star = row.querySelector("[data-main-thread-mark]")!;
  expect(star.getAttribute("aria-label")).toBe("Main thread");
  expect(star.hasAttribute("aria-description")).toBe(false);
  expect(star.classList.contains("[&>svg]:fill-none")).toBe(true);
  expect(row.querySelector('[aria-label="Pinned"]')?.getAttribute("width")).toBe("12");
  expect(row.title).toContain("Pinned");
  expect(row.querySelectorAll("svg")).toHaveLength(2);
  const standard = draw({ ...props, task: { ...props.task, title: "Main" } });
  expect(standard.querySelector("[data-main-thread-mark]")).toBeNull();
  expect(standard.querySelectorAll("svg")).toHaveLength(1);
  expect(standard.getAttribute("aria-label")).toBe("Main");
  expect(document.getElementById(standard.getAttribute("aria-describedby")!)!.textContent!.match(/Pinned/g)).toHaveLength(1);
  const sidebar = draw({ ...props, pane: false });
  expect(sidebar.title).not.toContain("Pinned");
  expect(sidebar.querySelector("[data-main-thread-mark]")!.hasAttribute("aria-description")).toBe(false);
});

it("uses the pane byline as a fallback and omits an empty second line", () => {
  const row = draw({ main: true });
  const [heading, detail] = row.firstElementChild!.children;
  expect(heading.querySelector("[data-main-thread-mark]")).not.toBeNull();
  expect(heading.textContent).not.toContain("Parker");
  expect(detail.textContent).toBe("opened by Parker");
  const plain = draw({ task: { threadId: "empty", title: "New thread" }, preview: "Only once" });
  expect(plain.firstElementChild!.children).toHaveLength(1);
  expect(plain.textContent).toBe("Only once");
  expect(plain.querySelector("time")).toBeNull();
});

it("keeps a pane status line without a preview or byline", () => {
  const row = draw({ task: { threadId: "wait", title: "Decision", activity: "waiting-on-you" } });
  const [heading, detail] = row.firstElementChild!.children;
  expect(heading.textContent).toBe("Decision");
  expect(detail.textContent).toBe("Needs you");
  expect(draw({ task: { threadId: "team", title: "Review", waitingForTeammates: true, busy: true } }).textContent).toBe("ReviewWaiting on teammate");
  expect(draw({ task: { threadId: "queue", title: "Later", queued: true } }).textContent).toBe("LaterQueued");
});

it("keeps the sidebar byline beside the title and the relative time and model outside the button", () => {
  const row = draw({ ...modelProps, pane: false });
  expect(row.firstElementChild!.firstElementChild!.textContent).toContain("opened by Parker");
  expect(row.querySelector("time")).toBeNull();
  expect(host.querySelector("time")?.textContent).toBe("just now");
  expect(host.querySelector("[data-thread-model]")).not.toBeNull();
});

it.each([true, false])("names untitled checkboxes by their distinct previews with pane=%s", (pane) => {
  draw(...["First", "Second"].map((preview) => ({
    pane, preview, selectMode: true, task: { threadId: preview, title: "New thread", updatedAt: now },
  })));
  expect([...host.querySelectorAll('[role="checkbox"]')].map((row) => row.getAttribute("aria-label"))).toEqual(["Select First", "Select Second"]);
  expect(host.querySelector("[aria-expanded]")).toBeNull();
  expect(host.querySelector("time")!.className).not.toContain("opacity-0");
});

it("keeps a pane link separate from the menu and uses the preview for both action labels", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const row = draw({ task: { ...task, title: "", link: "https://example.org" }, preview: "First" });
  expect(row.title).toContain("First");
  expect(host.querySelector("a")!.parentElement).toBe(row.parentElement);
  const menu = host.querySelector<HTMLButtonElement>("[aria-expanded]")!;
  expect(menu.getAttribute("aria-label")).toBe("Actions for First");
  expect(menu.classList.contains("end-8")).toBe(true);
  const time = row.querySelector("time")!;
  expect(time.parentElement!.classList.contains("touch:pe-6")).toBe(true);
  expect(time.classList.contains("md:group-hover/thread:opacity-0")).toBe(true);
  flushSync(() => menu.click());
  expect(document.querySelector("[data-thread-overlay]")?.getAttribute("aria-label")).toBe("Actions for First");
  expect(time.classList.contains("opacity-0")).toBe(true);
  expect(time.classList.contains("touch:opacity-100!")).toBe(true);
});

it.each([{ pane: true, title: "" }, { pane: false, title: "New thread" }])("names move and delete by the preview with pane=$pane", ({ pane, title }) => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  draw({ pane, task: { ...task, title }, preview: "First", folders: [{ id: "f", name: "Folder" }], onMove: vi.fn() });
  flushSync(() => host.querySelector<HTMLButtonElement>("[aria-expanded]")!.click());
  const menu = document.querySelector("[data-thread-overlay]")!;
  expect(menu.querySelector('[aria-label="Move First to folder"]')).not.toBeNull();
  const remove = [...menu.querySelectorAll("button")].find((button) => button.textContent === "Delete thread")!;
  flushSync(() => remove.click());
  expect(document.querySelector("#confirm-dialog-body")?.textContent).toContain("“First”");
});

it.each(["New thread", "Notes"])("preserves pane height through preview loading and renaming %s", (title) => {
  const loading = draw({ task: { threadId: "notes", title }, previewLoading: true });
  expect(loading.classList.contains("min-h-12")).toBe(true);
  expect(loading.querySelector(".h-2")).not.toBeNull();
  const row = draw({ task: { threadId: "notes", title }, preview: "Latest" });
  expect(row).toBe(loading);
  expect(row.classList.contains("min-h-12")).toBe(true);
  expect(row.querySelector(".h-2")).toBeNull();
  expect(host.querySelector("[aria-expanded]")!.classList.contains(title === "Notes" ? "top-1" : "top-1/2")).toBe(true);
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const input = host.querySelector("input")!;
  expect(input.parentElement!.classList.contains("h-12")).toBe(true);
  expect(input.classList.contains("my-0")).toBe(true);
});

it.each(["Enter", "Escape", "blur"])("restores pane row focus only for keyboard rename completion via %s", async (end) => {
  const onRename = vi.fn();
  const row = draw({ task: { ...task, title: "New thread" }, preview: "First", onRename }, { task: { threadId: "other", title: "Other" } });
  const other = host.querySelector<HTMLButtonElement>('[data-sidebar-thread-row="other"]')!;
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const input = host.querySelector("input")!;
  expect(input.value).toBe("Untitled chat");
  expect(input.parentElement!.querySelector("[aria-expanded]")).toBeNull();
  flushSync(() => {
    if (end === "blur") other.focus();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: end, bubbles: true }));
  });
  await new Promise(requestAnimationFrame);
  expect(host.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(end === "blur" ? other : host.querySelector('[data-sidebar-thread-row="notes"]'));
  expect(onRename).not.toHaveBeenCalled();
});

it("starts F2 with the localized factory title without saving a translation or preview on blur", () => {
  setLocale("zh");
  const onRename = vi.fn();
  const row = draw({ task: { ...task, title: "New thread" }, preview: "First", onRename });
  flushSync(() => row.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })));
  const input = host.querySelector("input")!;
  expect(input.value).toBe("未命名对话");
  flushSync(() => input.blur());
  expect(host.querySelector("input")).toBeNull();
  expect(onRename).not.toHaveBeenCalled();
});

it.each([true, false])("returns focus after Enter removes a search row only if focus is on body=%s", async (onBody) => {
  const focusAfterRenameGone = vi.fn();
  const row = draw({ pane: false, focusAfterRenameGone, onRename: () => root.render(createElement("button")) });
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const input = host.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Revised");
  flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
  flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(host.querySelector("[data-sidebar-thread-row]")).toBeNull();
  if (!onBody) host.querySelector("button")!.focus();
  await new Promise(requestAnimationFrame);
  expect(focusAfterRenameGone).toHaveBeenCalledTimes(onBody ? 1 : 0);
});

it("scopes reveal to its list and consumes a nonce only after scrolling a mounted row", () => {
  function List({ nonce, shown }: { nonce: number; shown: boolean }) {
    const list = useRef<HTMLDivElement>(null);
    useRevealedThreadRow({ threadId: "notes", nonce }, "notes", list);
    return createElement("div", { ref: list }, shown && createElement("button", { "data-sidebar-thread-row": "notes" }));
  }
  const render = (nonce: number, shown: boolean) => flushSync(() => root.render([
    createElement("button", { key: "other", "data-sidebar-thread-row": "notes" }),
    createElement(List, { key: "list", nonce, shown }),
  ]));
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    render(1, false);
    expect(scroll).not.toHaveBeenCalled();
    render(1, true);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(host.lastElementChild!.firstElementChild);
    render(1, false);
    render(1, true);
    expect(scroll).toHaveBeenCalledTimes(1);
    render(2, true);
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    scroll.mockRestore();
  }
});

it("uses the pane hover and count styles only for pane helper groups", () => {
  const row = draw({});
  expect(row.parentElement!.classList.contains("hover:bg-ink/[0.04]")).toBe(true);
  for (const pane of [true, false]) {
    flushSync(() => root.render(createElement(HelperThreadGroup, { tasks: [task], pane, renderThread: () => null })));
    const toggle = host.querySelector("button")!;
    expect(toggle.classList.contains("hover:bg-ink/[0.04]")).toBe(pane);
    expect(toggle.classList.contains("rounded-lg")).toBe(pane);
    expect(toggle.lastElementChild!.classList.contains("text-ink-tertiary")).toBe(pane);
    expect(toggle.lastElementChild!.classList.contains("opacity-50")).toBe(!pane);
    flushSync(() => toggle.click());
    expect(host.querySelector('[role="group"]')?.classList.contains("ps-3")).toBe(pane);
    expect(host.querySelector('[role="group"]')?.classList.contains("space-y-0.5")).toBe(pane);
    flushSync(() => toggle.click());
  }
});

it("keeps the current bar when checked and describes unavailable running rows", () => {
  const row = draw({ current: true });
  expect(row.parentElement!.classList.contains("bg-ink/[0.06]")).toBe(true);
  expect(row.classList.contains("focus-visible:-outline-offset-2!")).toBe(true);
  draw({ current: true, selectMode: true, checked: true, task: { ...task, link: "https://example.org" } });
  expect(row.parentElement!.classList.contains("bg-accent/10")).toBe(true);
  expect(row.parentElement!.classList.contains("before:bg-accent")).toBe(true);
  expect(host.querySelector("a")).toBeNull();
  draw({ selectMode: true, task: { ...task, busy: true } });
  expect(document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).toContain("Running threads cannot be selected");
});

it("keeps archived unread titles prominent and shows archive alongside the closer", () => {
  const title = "公众号编辑部".repeat(15);
  const row = draw({ task: { ...task, title, archivedAt: 0, unread: true, pinned: true, closedBy: { name: "A", botId: "a", at: 1 } } });
  const name = row.querySelector<HTMLElement>("[dir=auto]")!;
  expect(name.title).toBe(title);
  expect(name.classList.contains("font-[650]")).toBe(true);
  expect(name.classList.contains("text-ink")).toBe(true);
  expect(row.querySelector('[data-status-mark="needs"]')?.classList.contains("ms-auto")).toBe(true);
  expect(row.querySelector('[aria-label="Archived"]')).not.toBeNull();
  expect(row.querySelector("time")?.classList.contains("text-[11px]")).toBe(true);
  expect(row.querySelector("time")?.textContent).toMatch(/AM/);
  const description = document.getElementById(row.getAttribute("aria-describedby")!)!.textContent!;
  expect(description).toContain("Unread · Pinned · Archived · closed by A");
  expect(description).toContain(formatUpdatedAt(now));
});

it("shows the live step with the previous preview in its tooltip and keeps other summaries", () => {
  const row = draw({ task: { ...task, busy: true }, current: true, activityLabel: "Reading a file", preview: "Prior" },
    { task: { ...task, threadId: "other", busy: true }, preview: "Other summary" });
  expect(row.querySelector('[title="Prior"]')?.textContent).toBe("Reading a file");
  expect(host.querySelector('[data-sidebar-thread-row="other"]')?.textContent).toContain("Other summary");
});

it("opens once before double-click rename and toggles once in bulk", () => {
  const onSelect = vi.fn(), onToggleSelect = vi.fn();
  const clickTwice = (row: HTMLElement) => flushSync(() => {
    for (const detail of [1, 2]) row.dispatchEvent(new MouseEvent("click", { detail, bubbles: true }));
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  clickTwice(draw({ onSelect, onToggleSelect, selectMode: true }));
  expect(onToggleSelect).toHaveBeenCalledOnce();
  expect(host.querySelector("input")).toBeNull();
  clickTwice(draw({ onSelect, onToggleSelect }));
  expect(onSelect).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(host.querySelector("input"));
});

const key = (el: Element, key: string, shiftKey = false) => flushSync(() =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })));
const sheet = () => document.querySelector<HTMLElement>("[data-thread-overlay]")!;
const action = () => host.querySelector<HTMLButtonElement>("[aria-expanded]")!;
const pick = (text: string) => flushSync(() => [...sheet().querySelectorAll("button")].find(b => b.textContent === text)!.click());

it("uses F2 without opening a thread and respects shared and read-only restrictions", () => {
  const onSelect = vi.fn();
  const row = draw({ task: { ...task, sharedChat: true }, onSelect });
  key(row, "F2");
  expect(host.querySelector("input")).toBeNull();
  draw({ onSelect });
  key(row, "F2");
  expect(document.activeElement).toBe(host.querySelector("input"));
  expect(onSelect).not.toHaveBeenCalled();
});

it("limits a read-only row to link copy and personal read without opening it", async () => {
  const dispatch = vi.fn(), onSelect = vi.fn();
  const fetch = vi.fn(async () => Response.json({ bot: { id: "bot" } }));
  vi.stubGlobal("fetch", fetch);
  const row = draw({ ...threadRowActions("bot", dispatch), task: { ...task, unread: true }, onSelect, readOnly: true, draggable: true });
  expect(row.hasAttribute("draggable")).toBe(false);
  key(row, "F2");
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(host.querySelector("input")).toBeNull();
  flushSync(() => action().click());
  expect([...sheet().querySelectorAll("button")].map(b => b.textContent)).toEqual(["Copy link", "Mark as read"]);
  pick("Mark as read");
  expect(document.activeElement).toBe(action());
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: "botPatched", bot: { id: "bot" } }));
  expect(fetch).toHaveBeenCalledWith("/api/bots/bot/read", expect.objectContaining({ method: "POST", body: '{"threadId":"notes"}' }));
  expect(onSelect).not.toHaveBeenCalled();
});

it("excludes main and routine records from folder reads and folder-name search and only permits unfiling main", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const folders = [{ id: "f", name: "Archive" }];
  const filed = { ...task, createdAt: 1, projectId: "f", unread: true };
  const tasks = [filed, { ...filed, threadId: "run", routineRunId: "r" }, { ...filed, threadId: "child" }];
  const owner = { id: "bot", mainThreadId: task.threadId, threadId: "child", unread: true, tasks };
  expect(folderUnreadThreadIds(owner, "f")).toEqual(["child"]);
  expect(visibleSidebarThreads(tasks, "child", "archive", folders, true, [], task.threadId)).toEqual([tasks[2]]);
  const request = vi.fn().mockResolvedValue({ bot: owner });
  await markFolderRead(owner, "f", request, vi.fn());
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/bots/bot/read", { method: "POST", body: '{"threadId":"child"}' });
  const onMove = vi.fn();
  draw({ main: true, task: filed, folders, onMove });
  flushSync(() => action().click());
  expect(sheet().querySelector("select")).toBeNull();
  pick("Remove from folder");
  expect(onMove).toHaveBeenCalledExactlyOnceWith(filed, null);
});

it("aligns pane menus to the end, returns to their opener and dismisses only for owner scroll or hide", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host.dataset.botThreadsPane = "";
  host.dataset.botThreadsScroll = "";
  const row = draw({});
  const trigger = action();
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 40, 24, 24));
  flushSync(() => trigger.click());
  expect(sheet().style.left).toBe("104px");
  expect(sheet().style.top).toBe("70px");
  const items = [...sheet().querySelectorAll("button")];
  key(items[0]!, "ArrowDown");
  expect(document.activeElement).toBe(items[1]);
  key(items[1]!, "End");
  expect(document.activeElement).toBe(items.at(-1));
  key(items.at(-1)!, "Tab");
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(trigger);
  key(row, "F10", true);
  key(sheet(), "Escape");
  expect(document.activeElement).toBe(row);
  flushSync(() => trigger.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 130, clientY: 170 })));
  expect(sheet().style.left).toBe("130px");
  expect(sheet().style.top).toBe("170px");
  flushSync(() => sheet().dispatchEvent(new Event("scroll")));
  expect(sheet()).not.toBeNull();
  flushSync(() => host.dispatchEvent(new Event("scroll")));
  expect(sheet()).toBeNull();
  flushSync(() => trigger.click());
  host.hidden = true;
  flushSync(() => host.dispatchEvent(new Event("threadspanehide")));
  expect(sheet()).toBeNull();
});

it("keeps a reopened menu when the old title request succeeds and follows the pinned row", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host.dataset.botThreadsScroll = "";
  const onRegenerateTitle = vi.fn(), onPin = vi.fn();
  const row = draw({ onRegenerateTitle, onPin });
  const scroll = vi.spyOn(row, "scrollIntoView");
  flushSync(() => action().click());
  pick("Regenerate title");
  key(sheet(), "Escape");
  flushSync(() => action().click());
  flushSync(() => onRegenerateTitle.mock.calls[0]![1](true));
  expect(sheet()).not.toBeNull();
  pick("Pin");
  await new Promise(requestAnimationFrame);
  expect(onPin).toHaveBeenCalledWith(task, true);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  expect(document.activeElement).toBe(row);
});

it("scrolls the current pane row on show and draft completion without replaying a reveal", () => {
  host.dataset.botThreadsPane = "";
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  function List({ id }: { id: string | null }) {
    const list = useRef<HTMLDivElement>(null);
    useRevealedThreadRow({ threadId: "notes", nonce: 10 }, id, list);
    return createElement("div", { ref: list }, createElement("button", { "data-sidebar-thread-row": id }));
  }
  const render = (id: string | null) => flushSync(() => root.render(createElement(List, { id })));
  host.hidden = true;
  render("notes");
  expect(scroll).not.toHaveBeenCalled();
  host.hidden = false;
  host.dispatchEvent(new Event("threadspaneshow"));
  render("notes");
  expect(scroll).toHaveBeenCalledTimes(1);
  render(null);
  render("draft-sent");
  render("draft-sent");
  expect(scroll).toHaveBeenCalledTimes(2);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});

it("shows a neutral pending switch only before the destination becomes current", () => {
  const render = (threadId: string) => {
    flushSync(() => root.render(createElement(SidebarConversationRow, {
      task, bot: { ...bot, threadId, switchingTo: "notes" }, instances: [], generation: 0, ownerId: bot.id, current: threadId === "notes", pane: true, locale: "en",
      onSelect: vi.fn(), onDelete: vi.fn(), onRename: vi.fn(),
    })));
    return host.querySelector("[data-sidebar-thread-row]")!;
  };
  const row = render("old");
  expect(row.getAttribute("aria-busy")).toBe("true");
  expect(row.querySelector("time")).toBeNull();
  expect(row.querySelector(".text-ink-tertiary.animate-spin")).not.toBeNull();
  expect(render("notes").getAttribute("aria-busy")).toBeNull();
  expect(row.getAttribute("aria-current")).toBe("page");
  expect(row.querySelector("time")).not.toBeNull();
});

it("settles failed pane previews and retries on re-entry without retrying empty results", async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal("fetch", fetch);
  function Preview({ visible }: { visible: boolean }) {
    const line = useSidebarRecentMessages(bot, { threadId: "retry" }, visible, 0);
    return line.loading ? "loading" : line.messages ? "empty" : "missing";
  }
  const render = (visible: boolean) => flushSync(() => root.render(createElement(Preview, { visible })));
  render(true);
  expect(host.textContent).toBe("loading");
  await vi.waitFor(() => expect(host.textContent).toBe("missing"));
  render(true);
  expect(fetch).toHaveBeenCalledOnce();
  render(false);
  render(true);
  await vi.waitFor(() => expect(host.textContent).toBe("empty"));
  render(false);
  render(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("offers a sticky unfile target only while dragging an enabled pane row", () => {
  function List({ enabled }: { enabled: boolean }) {
    const drag = useSidebarThreadDrag({ tasks: [{ threadId: "filed", projectId: "work" }], folderIds: ["work"], onMove: vi.fn(), pane: true });
    return createElement("div", drag.zone, createElement("button", { "data-sidebar-thread-row": "filed", draggable: enabled }), drag.slot);
  }
  for (const enabled of [false, true]) {
    flushSync(() => root.render(createElement(List, { enabled })));
    const event = new MouseEvent("dragstart", { bubbles: true });
    Object.defineProperty(event, "dataTransfer", { value: { setData: vi.fn() } });
    flushSync(() => host.querySelector("button")!.dispatchEvent(event));
    expect(Boolean(host.querySelector("[data-thread-drop-unfiled].sticky.bottom-2"))).toBe(enabled);
  }
});

it("keeps focus through menu content resizes but closes when the pane changes width", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  let resize!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  host.dataset.botThreadsPane = "";
  const width = vi.spyOn(host, "offsetWidth", "get").mockReturnValue(256);
  draw({});
  flushSync(() => action().click());
  const buttons = sheet().querySelectorAll("button");
  key(buttons[0]!, "ArrowDown");
  vi.spyOn(sheet(), "offsetHeight", "get").mockReturnValue(window.innerHeight);
  flushSync(() => resize());
  expect(document.activeElement).toBe(buttons[1]);
  expect(sheet().style.top).toBe("8px");
  width.mockReturnValue(320);
  flushSync(() => resize());
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(action());
});

it("leaves folder choices to Select and follows a move into a collapsed folder", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  host.dataset.botThreadsScroll = "";
  const onMove = vi.fn(() => root.render(createElement("button", { "data-sidebar-folder-label": "work", "aria-expanded": false })));
  draw({ onMove, folders: [{ id: "work", name: "Work" }] });
  flushSync(() => action().click());
  const trigger = sheet().querySelector<HTMLButtonElement>("[data-select-trigger]")!;
  trigger.focus();
  key(trigger, "ArrowDown");
  const list = document.querySelector('[role="listbox"]')!;
  expect(list).not.toBeNull();
  key(list, "End");
  expect(sheet()).not.toBeNull();
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  key(list, "Enter");
  await new Promise(requestAnimationFrame);
  expect(onMove).toHaveBeenCalledExactlyOnceWith(task, "work");
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("[data-sidebar-folder-label]"));
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});
