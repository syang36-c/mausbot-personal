// @vitest-environment happy-dom
import { createElement, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { BotProjectDialog, FolderActions } from "./BotProjects";
import { RenameTitle } from "./RenameTitle";
import { AvatarCornerDot } from "./SidebarRowMarkers";

const dispatch = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-select", () => ({ useStoreDispatch: () => dispatch }));

const project = { id: "notes", name: "Notes" };
const bot = { id: "bot", name: "Maus", projects: [project] } as Bot;
let host: HTMLDivElement;
let root: Root;
const key = (target: Element, key: string, isComposing = false) => flushSync(() =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true })));
const name = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
const change = (value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name(), value);
  name().dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(() => {
  setLocale("en");
  dispatch.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it.each(["create", "edit"])("locks the saving %s dialog and ignores its callback after replacement", (mode) => {
  const onCreated = vi.fn(), onClose = vi.fn();
  const render = (key: string) => flushSync(() => root.render(createElement(BotProjectDialog, {
    key, bot, project: mode === "edit" ? project : undefined, onCreated, onClose,
  })));
  render("first");
  change("First");
  key(name(), "Escape", true);
  expect(onClose).not.toHaveBeenCalled();
  flushSync(() => document.querySelector<HTMLButtonElement>('[aria-label="Choose folder icon"]')!.click());
  const emoji = document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')[1]!;
  key(emoji, "Escape", true);
  expect(emoji.isConnected).toBe(true);
  key(emoji, "Escape");
  expect(emoji.isConnected).toBe(false);
  flushSync(() => name().form!.requestSubmit());
  const request = dispatch.mock.calls[0]![0];
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.getAttribute("aria-busy")).toBe("true");
  expect(dialog.querySelector("button:not(:disabled)")).toBeNull();
  key(dialog, "Escape");
  flushSync(() => dialog.parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  expect(onClose).not.toHaveBeenCalled();
  render("second");
  change("Second");
  const second = name();
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  flushSync(() => mode === "edit" ? request.onSaved() : request.onCreated(project));
  expect(onCreated).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(name()).toBe(second);
  expect(name().value).toBe("Second");
  expect(document.activeElement).toBe(second);
  expect(scroll).not.toHaveBeenCalled();
  flushSync(() => second.form!.requestSubmit());
  const next = dispatch.mock.calls[1]![0];
  flushSync(() => mode === "edit" ? next.onSaved() : next.onCreated(project));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onCreated).toHaveBeenCalledTimes(mode === "edit" ? 0 : 1);
});

it.each([true, false])("restores folder dialog focus to a visible control with hidden=%s", (hidden) => {
  const render = (open: boolean) => flushSync(() => root.render(createElement("div", {},
    createElement("button", { "aria-controls": "bot-threads-pane", "aria-expanded": false }),
    createElement("aside", { "data-bot-threads-pane": "" }, createElement("button")),
    open && createElement(BotProjectDialog, { bot, project, onClose: () => render(false) }),
  )));
  render(false);
  const trigger = host.querySelector("aside button") as HTMLButtonElement;
  trigger.focus();
  render(true);
  host.querySelector("aside")!.hidden = hidden;
  key(name(), "Escape");
  expect(document.activeElement).toBe(hidden ? host.querySelector("button") : trigger);
});

it("leaves only personal read in a read-only folder menu and closes on pane hide", () => {
  const onMarkRead = vi.fn();
  function Row() {
    const [menu, onMenuChange] = useState<ComponentProps<typeof FolderActions>["menu"]>(null);
    return createElement(FolderActions, { project, pane: true, readOnly: true, canMarkRead: true, saving: false, canMoveUp: true,
      canMoveDown: true, menu, onMenuChange, onMarkRead, onMove: vi.fn(), onEdit: vi.fn() });
  }
  host.dataset.botThreadsPane = "";
  flushSync(() => root.render(createElement(Row)));
  const trigger = host.querySelector("button")!;
  flushSync(() => trigger.click());
  expect(trigger.classList.contains("aria-expanded:opacity-100")).toBe(true);
  const menu = document.querySelector('[role="menu"]')!;
  expect(menu.textContent).toBe("Mark folder as read");
  flushSync(() => menu.querySelector("button")!.click());
  expect(onMarkRead).toHaveBeenCalledOnce();
  host.hidden = true;
  flushSync(() => host.dispatchEvent(new Event("threadspanehide")));
  expect(menu.isConnected).toBe(false);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

it.each(["Escape", "Enter"])("keeps composing compact names and returns to the bot row after %s", async (end) => {
  const onCommit = vi.fn();
  flushSync(() => root.render(createElement("div", { tabIndex: 0, "data-sidebar-bot-row": "bot" },
    createElement(RenameTitle, { value: "Name", onCommit, compact: true }),
    createElement(AvatarCornerDot, { compact: true, activity: "failed", large: false }))));
  const label = host.querySelector<HTMLElement>("[data-sidebar-bot-row] > span")!;
  expect(label.hasAttribute("role")).toBe(false);
  expect(label.tabIndex).toBe(-1);
  expect(host.querySelector('[role="status"]')!.classList.contains("ring-[var(--row)]")).toBe(true);
  key(label, "Enter");
  const editor = host.querySelector("input")!;
  key(editor, end, true);
  expect(document.activeElement).toBe(editor);
  key(editor, end);
  await new Promise(requestAnimationFrame);
  expect(document.activeElement).toBe(host.firstElementChild);
  expect(onCommit).not.toHaveBeenCalled();
});
