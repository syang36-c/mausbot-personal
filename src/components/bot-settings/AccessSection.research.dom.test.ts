// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { createAppStore } from "@/state/app-store";
import { StoreSourceContext } from "@/state/store-context";
import { initialState, reducer, type Bot } from "@/state/store";
import type { useBotSettingsDerived } from "./useBotSettingsDerived";

const fx = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/store", async (original) => {
  const actual = await original<typeof import("@/state/store")>();
  return { ...actual, api: fx.api };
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
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  fx.api.mockReset().mockImplementation(() => new Promise(() => {}));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const store = { ...createAppStore(reducer, initialState), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };
  flushSync(() => root.render(createElement(StoreSourceContext.Provider, { value: store }, createElement(AccessSection, {
    bot: { id: "scout", name: "Scout", modelSelection: { instanceId: "local", model: "test" }, xResearch: false } as Bot,
    derived: { patch: vi.fn() } as unknown as ReturnType<typeof useBotSettingsDerived>,
    parts: ["xResearch"],
  }))));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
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

it("keeps a newly saved treg key editable when its delayed check fails", async () => {
  const check = Promise.withResolvers<unknown>();
  fx.api.mockResolvedValueOnce({ treg: { configured: true } }).mockReturnValueOnce(check.promise);
  pasteKey();
  flushSync(() => save().click());
  await vi.waitFor(() => expect(fx.api).toHaveBeenCalledWith("/api/keys/test", expect.anything()));
  expect(host.querySelector("[data-key-masked]")).not.toBeNull();
  check.resolve({ check: "treg", ok: false, message: "This key was revoked." });
  await vi.waitFor(() => expect(host.querySelector("[role=alert]")?.textContent).toContain("This key was revoked."));
  expect(host.querySelector<HTMLButtonElement>("[data-key-remove]")?.disabled).toBe(false);
  flushSync(() => host.querySelector<HTMLButtonElement>("[data-key-replace]")!.click());
  expect(host.querySelector("[data-key-input]")).not.toBeNull();
});
