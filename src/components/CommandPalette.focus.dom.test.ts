// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bot, Group } from "@/state/store";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    api: vi.fn(async () => ({ hits: [] })),
    useStore: () => ({ state: { ...original.initialState, bots: [bot], groups: [room] }, dispatch: fixture.dispatch }),
  };
});

import { CommandPalette, openCommandPalette } from "./CommandPalette";

const bot: Bot = {
  id: "focus-bot", threadId: "focus-thread", name: "Shelby", title: "", description: "",
  color: "blue", notifications: false, unread: false, busy: false, messages: [], section: "",
  modelSelection: { instanceId: "claude", model: "fake" },
};
const room = { id: "focus-room", name: "Design review", memberIds: [bot.id] } as unknown as Group;

let root: Root;
let host: HTMLDivElement;
let opener: HTMLButtonElement;
beforeEach(() => {
  host = document.createElement("div");
  opener = document.createElement("button");
  document.body.append(opener, host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  opener.remove();
  vi.clearAllMocks();
});

function open() {
  opener.focus();
  flushSync(() => root.render(createElement(CommandPalette)));
  flushSync(() => openCommandPalette());
}
const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  flushSync(() => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
const results = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')];

it("runs the result that has keyboard focus, not the one the pointer or arrows last chose", () => {
  open();
  const second = results()[1]!;
  flushSync(() => { second.focus(); second.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  press(second, "Enter");
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "select", id: room.id });
});

it("keeps Tab inside the palette and gives focus back to what opened it", () => {
  open();
  const last = results().at(-1)!;
  last.focus();
  press(last, "Tab");
  expect(document.activeElement).toBe(document.querySelector('[role="dialog"] input'));
  press(document.activeElement!, "Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
