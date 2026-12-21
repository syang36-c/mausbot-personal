// @vitest-environment happy-dom
// The settings dialog closes on Escape, unless something inside it already handled that Escape (a popover menu
// closing, a field clearing).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { openBotSettings } from "./bot-panel/panel-link";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), access: false }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({ state: { ...original.initialState, settingsOpen: true, ...(fixture.access && { botSettingsSection: "access", botSettingsExpandAccordion: true }) }, dispatch: fixture.dispatch, flushBotPatches: () => Promise.resolve(null) }),
  };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, readAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({ dragProps: {}, padClass: "" }),
  useDesktopCapabilities: () => ({ capabilities: { host: {}, localComputer: { available: false } } }),
}));
vi.mock("./bot-settings/useBotApps", () => ({ useBotApps: () => ({ phase: "loading", apps: [], connectedSlugs: [] }) }));
vi.mock("./bot-settings/useBotSettingsDerived", () => ({ useBotSettingsDerived: () => ({ patch: vi.fn() }) }));
vi.mock("./bot-settings/useSlackManagement", () => ({ useSlackManagementUrl: () => null }));
vi.mock("./bot-settings/MemorySection", () => ({ MemorySection: () => null }));
vi.mock("./bot-settings/useBotOverview", () => ({
  useBotOverview: () => ({ overview: null, overviewError: false, prompt: null, promptError: false }),
  useBotHistory: () => ({ rows: null, error: false, revision: null, rollingBack: false }),
  HistoryRollbackDialog: () => null,
}));

const { BotSettingsDialog } = await import("./BotSettingsDialog");

const bot: Bot = {
  id: "scout", threadId: "thread-scout", name: "Scout", title: "", description: "", soul: "",
  notifications: true, color: "green", unread: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
};

let host: HTMLDivElement;
let root: Root;
const dialog = () => host.querySelector<HTMLElement>('aside[role="dialog"]')!;
const escape = (target: Element) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
const closes = () => fixture.dispatch.mock.calls.filter(([action]) => action.type === "toggleSettings" && action.open === false);

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  fixture.access = false;
  fixture.dispatch.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(BotSettingsDialog, { bot })));
});
afterEach(() => {
  flushSync(() => root.unmount());
  vi.unstubAllGlobals();
  host.remove();
});

describe("Escape in the bot settings dialog", () => {
  it("closes the dialog", () => {
    escape(dialog());
    expect(closes()).toHaveLength(1);
  });

  it("leaves the dialog open when something inside already handled the Escape", () => {
    const section = dialog().querySelector("[data-bot-settings-section] button")!;
    section.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    escape(section);
    expect(closes()).toHaveLength(0);
    escape(section);
    expect(closes()).toHaveLength(1);
  });
});

it("scrolls a named access link to the saved grant and its remove button", () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  try {
    fixture.access = true;
    flushSync(() => {
      openBotSettings(fixture.dispatch, "access", { botId: bot.id, page: "always" });
      root.render(createElement(BotSettingsDialog, { bot: { ...bot, alwaysAllow: ["shell.run"] } }));
    });
    const target = scroll.mock.instances.at(-1) as HTMLElement;
    expect(target.textContent).toContain("shell.run");
    expect(target.querySelector('button[aria-label*="shell.run"]')).not.toBeNull();
    expect(target).not.toBe(dialog().querySelector('[data-bot-settings-section="access"]'));
  } finally { scroll.mockRestore(); }
});

it("keeps the bot settings search and panel open during IME Escape", () => {
  const field = dialog().querySelector<HTMLInputElement>("input[placeholder]")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "名称");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const target of [field, dialog()]) {
    const event = new KeyboardEvent("keydown", { bubbles: true, key: "Escape", isComposing: target === field });
    if (target !== field) Object.defineProperty(event, "keyCode", { value: 229 });
    flushSync(() => target.dispatchEvent(event));
  }
  expect(field.value).toBe("名称");
  expect(closes()).toHaveLength(0);
});
