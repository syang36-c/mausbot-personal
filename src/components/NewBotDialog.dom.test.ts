// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type AppState } from "@/state/store"; import type { Action } from "@/state/actions";
import { SettingsModal } from "./SettingsModal";
import { NewBotDialog } from "./NewBotDialog";
import { t } from "@/lib/i18n";

const f = vi.hoisted(() => ({ api: vi.fn(), close: vi.fn(), create: vi.fn(), jump: vi.fn() }));
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), api: f.api }));
vi.mock("@/lib/create-configured-bot", async (original) => ({ ...await original<typeof import("@/lib/create-configured-bot")>(), createConfiguredBot: f.create }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
vi.mock("./settings/pages/SettingsPageBody", async () => {
  const { DefaultBotSettings } = await import("./NewBotDialog");
  const { OverviewPage } = await import("./settings/pages/OverviewPage");
  return { SettingsPageBody: ({ page }: { page: string }) => page === "bots" ? createElement(DefaultBotSettings, { simple: true })
    : page === "overview" ? createElement(OverviewPage) : "Providers" };
});
vi.mock("./BotProfileAvatarCard", () => ({ BotProfileAvatarCard: () => null }));

let host: HTMLDivElement, root: Root;
const refreshInstances = vi.fn(async () => {});
const refreshModels = vi.fn(async () => {});
function Fixture({ template }: { template: boolean }) {
  const [state, update] = useState<AppState>({ ...initialState, appSettingsSection: "bots", appSettingsOpen: !template,
    selectedId: "scout", bots: [{ id: "scout", name: "Scout", modelSelection: { instanceId: "claude", model: "m" } } as AppState["bots"][number]],
    config: { features: {}, composio: { configured: false } } as AppState["config"],
    instances: [{ instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", access: "subscription",
      snapshot: { state: "available", authenticated: true }, models: { default: "m", options: [{ id: "m", label: "Model M" }] } }],
  });
  const dispatch = (action: Action) => {
    if (action.type === "togglePlugins" || action.type === "toggleSettings") f.jump(action);
    if (action.type === "toggleAppSettings") update({ ...state, appSettingsOpen: !!action.open, appSettingsSection: action.section ?? "bots" });
  };
  return createElement(BotEditorStore, { value: { state, dispatch, flushBotPatches: async () => null, refreshInstances, refreshModels },
    children: [template && createElement(NewBotDialog, { key: "template", onClose: f.close }), state.appSettingsOpen && createElement(SettingsModal, { key: "settings" })] });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.setItem("omb-advanced-mode", "1");
  f.close.mockReset();
  f.jump.mockReset();
  f.create.mockReset();
  f.api.mockReset().mockImplementation(async (path) => path === "/api/bot-defaults"
    ? { defaults: { profile: { computer: "local", approvalMode: "auto" }, memory: {}, skills: [], routines: [] }, modelSelection: { instanceId: "claude", model: "m" }, suggestedName: "Scout" }
    : { presets: [] });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === label)!;
const click = async (target: string | HTMLElement) => act(async () => (typeof target === "string" ? button(target) : target).click());
const editor = () => document.querySelector<HTMLElement>('[role=dialog][aria-busy]')!;
const field = (selector: string) => editor().querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
const type = async (selector: string, value: string) => act(async () => {
  const input = field(selector);
  Object.getOwnPropertyDescriptor(input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const escape = async (isComposing = false) => act(async () => { editor().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing })); });
const start = async (template = false) => {
  await act(async () => root.render(createElement(Fixture, { template })));
  if (!template) await click(document.querySelector<HTMLButtonElement>("[data-new-bot-defaults]")!);
};
const name = 'input[id^="bot-name-"]';
it.each([false, true])("preserves name, instructions, memory and model focus across provider settings (template=%s)", async (template) => {
  await start(template);
  await type(name, "Scout 2");
  await click("Instructions");
  await type("textarea", "Review invoices");
  await click("Memory");
  await type("textarea", "May");
  await click("Model");
  await click(field('[data-tour="model"]'));
  await click(template ? "Model providers and accounts" : document.querySelector<HTMLButtonElement>("[data-model-add-api-keys]")!);
  expect(editor().parentElement?.hidden).toBe(true);
  expect(document.querySelector("[data-settings-page-body]")?.textContent).toContain("Providers");
  await click(t(template ? "newBot.returnTemplate" : "newBot.returnDefaults"));
  expect(editor().parentElement?.hidden).toBe(false);
  expect(document.activeElement).toBe(field('[data-tour="model"]'));
  await click("Memory");
  expect(field("textarea").value).toBe("May");
  await click("Instructions");
  expect(field("textarea").value).toBe("Review invoices");
  await click("Identity");
  expect(field(name).value).toBe("Scout 2");
  expect(f.api.mock.calls.filter(([path]) => path === "/api/bot-defaults")).toHaveLength(1);
});

it.each(["apps", "bot-memory", "overview", "bots"])("returns to the unsaved defaults before leaving provider settings via %s", async (target) => {
  await start();
  await click("Instructions");
  await type("textarea", "Keep this draft");
  await click("Model");
  await click(field('[data-tour="model"]'));
  await click(document.querySelector<HTMLButtonElement>("[data-model-add-api-keys]")!);
  expect(editor().parentElement?.hidden).toBe(true);
  if (target === "overview" || target === "bots") {
    await click(document.querySelector<HTMLButtonElement>(`[data-settings-page="${target}"]`)!);
    await click(document.querySelector<HTMLButtonElement>(target === "overview" ? '[data-glance="apps"]' : "[data-new-bot-defaults]")!);
  } else {
    const search = document.querySelector<HTMLInputElement>("[data-settings-search]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, target === "apps" ? "gmail" : "memory");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(document.querySelector<HTMLButtonElement>(`[data-settings-hit="${target}"]`)!);
  }
  expect(f.jump).not.toHaveBeenCalled();
  expect(editor().parentElement?.hidden).toBe(false);
  await click("Instructions");
  expect(field("textarea").value).toBe("Keep this draft");
});

it("shows the local approval limit by the picker and save action and confirms dirty exits", async () => {
  await start();
  await click("Permissions");
  expect(editor().textContent!.split(t("newBot.localAsk"))).toHaveLength(3);
  await click("Identity");
  await type(name, "Edited");
  await escape(true);
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  await escape();
  await click("Keep editing");
  expect(field(name).value).toBe("Edited");
  await click("Cancel");
  await click("Discard changes");
  expect(editor()).toBeNull();
});

it("blocks all exits during a save and retains the form after failure", async () => {
  await start();
  await type(name, "Edited");
  let reject!: (cause: Error) => void;
  f.api.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await click("Save defaults");
  expect(editor().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(button("Saving…").disabled).toBe(true);
  await escape();
  expect(editor()).toBeTruthy();
  await act(async () => reject(new Error("save failed")));
  expect(editor().textContent).toContain("save failed");
  expect(field(name).value).toBe("Edited");
  await click("Save defaults");
  expect(editor()).toBeNull();
});

it("closes pristine defaults immediately", async () => {
  await start();
  await escape();
  expect(editor()).toBeNull();
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
});

it("requires local confirmation and blocks exits while creating a template", async () => {
  await start(true);
  await type(name, "New scout");
  let reject!: (cause: Error) => void;
  f.create.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await click(t("newBot.create"));
  expect(f.create).not.toHaveBeenCalled();
  await click(t("common.ok"));
  expect(button(t("newBot.creating")).disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(editor().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.disabled).toBe(true);
  await escape();
  expect(f.close).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  await act(async () => reject(new Error("create failed")));
  expect(editor().textContent).toContain("create failed");
  expect(field(name).value).toBe("New scout");
});
