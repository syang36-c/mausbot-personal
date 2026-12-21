// @vitest-environment happy-dom
import { createElement, useRef, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatTime } from "@/lib/clock-time";
import { intlLocale, setLocale } from "@/lib/i18n";
import { formatUpdatedAt, HelperThreadGroup, SidebarThreadRow, stampClock, useRevealedThreadRow } from "./SidebarThreadRow";

vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));

type Props = ComponentProps<typeof SidebarThreadRow>;
const now = new Date(2026, 11, 20, 0, 2).getTime();
const task = { threadId: "notes", title: "Notes", updatedAt: now, openedBy: { botId: "pm", name: "Parker", at: 1 } };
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
  expect(detail.querySelector('[aria-label="Unread"]')).not.toBeNull();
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

it("describes a pinned main thread on its pane star without adding a pin", () => {
  const props = { main: true, task: { ...task, pinned: true } };
  const row = draw(props);
  const star = row.querySelector("[data-main-thread-mark]")!;
  expect(star.getAttribute("aria-label")).toBe("Main thread");
  expect(star.getAttribute("aria-description")).toBe("Pinned");
  expect(row.title).toContain("Pinned");
  expect(row.querySelectorAll("svg")).toHaveLength(1);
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
  expect(detail.textContent).toBe("Waiting");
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

it.each([
  { title: "New thread", height: "h-8" },
  { title: "Notes", height: "h-12" },
])("preserves the pane height $height while renaming", ({ title, height }) => {
  const row = draw({ task: { threadId: "notes", title }, preview: "Latest" });
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const input = host.querySelector("input")!;
  expect(input.parentElement!.classList.contains(height)).toBe(true);
  expect(input.classList.contains("my-0")).toBe(true);
});

it.each(["Enter", "Escape", "blur"])("restores pane row focus only for keyboard rename completion via %s", async (end) => {
  const row = draw({ task: { ...task, title: "New thread" }, preview: "First" }, { task: { threadId: "other", title: "Other" } });
  const other = host.querySelector<HTMLButtonElement>('[data-sidebar-thread-row="other"]')!;
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const input = host.querySelector("input")!;
  expect(input.value).toBe("New thread");
  expect(input.parentElement!.querySelector("[aria-expanded]")).toBeNull();
  flushSync(() => {
    if (end === "blur") other.focus();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: end, bubbles: true }));
  });
  await new Promise(requestAnimationFrame);
  expect(host.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(end === "blur" ? other : host.querySelector('[data-sidebar-thread-row="notes"]'));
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
  expect(row.parentElement!.classList.contains("hover:bg-raised/60")).toBe(true);
  for (const pane of [true, false]) {
    flushSync(() => root.render(createElement(HelperThreadGroup, { tasks: [task], pane, renderThread: () => null })));
    const toggle = host.querySelector("button")!;
    expect(toggle.classList.contains("hover:bg-raised/60")).toBe(pane);
    expect(toggle.classList.contains("rounded-lg")).toBe(pane);
    expect(toggle.lastElementChild!.classList.contains("text-ink-tertiary")).toBe(pane);
    expect(toggle.lastElementChild!.classList.contains("opacity-50")).toBe(!pane);
  }
});
