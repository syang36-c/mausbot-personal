// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import type { useBotSettingsDerived } from "./useBotSettingsDerived";

const fx = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/store", async (original) => {
  const actual = await original<typeof import("@/state/store")>();
  return {
    ...actual, api: fx.api,
    useStore: () => ({ state: { ...actual.initialState, config: { treg: { configured: false } } }, dispatch: fx.dispatch }),
  };
});
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: { host: {}, localComputer: { available: false } } }) }));
vi.mock("./useBotApps", () => ({ useBotApps: () => ({ phase: "loading", apps: [], connectedSlugs: [] }) }));

const { AccessSection } = await import("./AccessSection");
let host: HTMLDivElement;
let root: Root;
const save = () => host.querySelector<HTMLButtonElement>("[data-key-save]")!;

beforeEach(() => {
  setLocale("en");
  fx.api.mockReset().mockImplementation(() => new Promise(() => {}));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(AccessSection, {
    bot: { id: "scout", name: "Scout", modelSelection: { instanceId: "local", model: "test" }, xResearch: false } as Bot,
    derived: { patch: vi.fn() } as unknown as ReturnType<typeof useBotSettingsDerived>,
    parts: ["xResearch"],
  })));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

function pasteKey() {
  const input = host.querySelector<HTMLInputElement>("[data-key-input]")!;
  const clipboardData = new DataTransfer();
  clipboardData.setData("text", "treg-test-key");
  flushSync(() => input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })));
  return input;
}

it("requires explicit server-wide confirmation of a treg key even when this bot has research off", () => {
  const input = pasteKey();
  expect(input.value).toBe("treg-test-key");
  flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(fx.api).not.toHaveBeenCalledWith("/api/config", expect.anything());
  expect(host.innerHTML.split("data-key-input")[0]).toContain("Every bot on this server with research enabled can use this key. Calls are billed to your treg balance.");
  expect(save().textContent).toBe("Save for this server");
  flushSync(() => save().click());
  expect(fx.api).toHaveBeenCalledWith("/api/config", expect.objectContaining({ method: "PUT" }));
});
