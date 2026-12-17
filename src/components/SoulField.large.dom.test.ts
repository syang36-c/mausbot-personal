// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";

const fx = vi.hoisted(() => ({ request: vi.fn() }));
// "Open large" is an Advanced-mode action.
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: vi.fn(), flushBotPatches: () => Promise.resolve() }) };
});

const { SoulField } = await import("./SoulField");
const { BotEditorContext } = await import("./bot-settings/BotEditorContext");

let host: HTMLDivElement;
let root: Root;
const bot = (soul: string): Bot => ({
  id: "bot-1", threadId: "thread-1", name: "Scout", title: "Scout", description: "", notifications: false, color: "green", unread: false,
  modelSelection: { instanceId: "local", model: "test-model" }, messages: [], soul,
});
const render = (value: Bot, onPatch: (patch: { soul?: string }) => void) => flushSync(() => root.render(
  createElement(BotEditorContext.Provider, { value: { request: fx.request } }, createElement(SoulField, { bot: value, onPatch })),
));
const openLarge = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Open large");
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const type = (box: HTMLTextAreaElement, value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(() => {
  setLocale("en");
  fx.request.mockReset();
  fx.request.mockRejectedValue(new Error("offline"));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

describe("the standing instructions editor opened large", () => {
  it("edits the same instructions with the byte count, and Escape returns to the settings", () => {
    const onPatch = vi.fn();
    render(bot("# Rules\nBe brief."), onPatch);
    expect(openLarge(), "the Soul editor offers a large view").toBeDefined();
    openLarge()!.focus();
    flushSync(() => openLarge()!.click());

    const panel = dialog()!;
    expect(panel.getAttribute("aria-modal")).toBe("true");
    const large = panel.querySelector("textarea")!;
    expect(large.value).toBe("# Rules\nBe brief.");
    expect(document.activeElement).toBe(large);
    expect(document.getElementById(large.getAttribute("aria-labelledby")!)!.textContent).toBe("Instructions");
    expect(panel.getAttribute("aria-labelledby")).toBe(large.getAttribute("aria-labelledby"));
    expect(document.getElementById(large.getAttribute("aria-describedby")!)!.textContent).toBe("17 / 24,000 bytes");

    type(large, "# Rules\nBe brief and kind.");
    expect(onPatch).toHaveBeenLastCalledWith({ soul: "# Rules\nBe brief and kind." });
    expect(panel.textContent).toContain("26 / 24,000 bytes");

    const settingsEscape = vi.fn();
    window.addEventListener("keydown", settingsEscape);
    flushSync(() => large.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    window.removeEventListener("keydown", settingsEscape);
    expect(dialog()).toBeNull();
    expect(settingsEscape, "the bot settings stay open").not.toHaveBeenCalled();
    expect(host.querySelector("textarea")!.value).toBe("# Rules\nBe brief and kind.");
    expect(document.activeElement).toBe(openLarge());
  });

  it("shows an edit over the limit as not saved", () => {
    const onPatch = vi.fn();
    render(bot("Be brief."), onPatch);
    flushSync(() => openLarge()!.click());
    const large = dialog()!.querySelector("textarea")!;
    type(large, "汉".repeat(8_001));
    expect(onPatch).not.toHaveBeenCalled();
    expect(large.getAttribute("aria-invalid")).toBe("true");
    expect(dialog()!.textContent).toContain("24,003 / 24,000 bytes — not saved");
    expect(dialog()!.querySelector("mark")?.textContent).toBe("汉");
    expect([...dialog()!.querySelectorAll("button")].find(button => button.textContent === "Done")?.disabled).toBe(true);
    flushSync(() => root.render(null));
    render(bot("Be brief."), onPatch);
    const field = host.querySelector("textarea")!;
    expect(field.value).toBe("汉".repeat(8_001));
    type(field, "x".repeat(23_999) + "🐭");
    expect(host.querySelector("mark")?.textContent).toBe("🐭");
    type(field, "汉".repeat(8_000));
    expect(onPatch).toHaveBeenLastCalledWith({ soul: "汉".repeat(8_000) });
    expect(host.querySelector("mark")).toBeNull();
  });

  it("discards overlong instructions only when requested", () => {
    const onPatch = vi.fn();
    render(bot("Saved"), onPatch);
    type(host.querySelector("textarea")!, "汉".repeat(8_001));
    const discard = [...host.querySelectorAll("button")].find(button => button.textContent === "Discard changes")!;
    flushSync(() => discard.click());
    expect(host.querySelector("textarea")!.value).toBe("Saved");
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("keeps the entire overlong text in the creation draft", () => {
    const onPatch = vi.fn();
    flushSync(() => root.render(createElement(BotEditorContext.Provider, { value: { request: fx.request, draft: true } },
      createElement(SoulField, { bot: bot("original"), onPatch }))));
    type(host.querySelector("textarea")!, "汉".repeat(8_001));
    expect(onPatch).toHaveBeenCalledWith({ soul: "汉".repeat(8_001) });
  });

  it("closes with Done or a click outside", () => {
    render(bot(""), vi.fn());
    flushSync(() => openLarge()!.click());
    const done = [...dialog()!.querySelectorAll("button")].find((button) => button.textContent === "Done")!;
    flushSync(() => done.click());
    expect(dialog()).toBeNull();

    flushSync(() => openLarge()!.click());
    const scrim = dialog()!.parentElement!;
    flushSync(() => scrim.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(dialog()).toBeNull();
  });
});
