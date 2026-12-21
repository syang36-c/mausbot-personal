// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OtherOpenAiCompatServers, GEMINI_PRESET } from "./OpenAiCompatServerList";
import { NoEngines } from "./NoEngines";
import { t } from "@/lib/i18n";
import { ApiError } from "@/state/store";

const f = vi.hoisted(() => ({
  instances: ["A", "B"].map((name) => ({ displayName: name, instanceId: "openai-compat-" + name, url: "https://" + name.toLowerCase() + ".example/v1", driverKind: "openai-compat", snapshot: {} })),
  api: vi.fn(), refreshInstances: vi.fn(), dispatch: vi.fn(),
}));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(), api: f.api,
  useStore: () => ({ state: { instances: f.instances, bots: [] }, dispatch: f.dispatch, refreshInstances: f.refreshInstances }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true }));
vi.mock("./DesktopCapabilities", () => ({ WindowDragStrip: () => null }));

let host: HTMLDivElement, root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  f.api.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(OtherOpenAiCompatServers)));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const input = (name: string) => host.querySelector<HTMLInputElement>(`input[${name.includes("=") ? name : 'name=' + name}]`)!;
const change = async (node: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
  node.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => node.textContent === label || node.getAttribute("aria-label") === label)!;
const click = (label: string) => act(async () => button(label).click());
const key = () => input("type=password");

it("binds a typed secret to its origin and clears provider fields when applying Gemini", async () => {
  await change(input("name"), "My gateway");
  await change(input("url"), "https://a.example/v1");
  await change(key(), "key-a");
  await change(input("models"), "my-model");
  await act(async () => input("type=checkbox").click());
  await change(input("url"), "https://a.example/v2");
  expect(button("Add server").disabled).toBe(false);
  await change(input("url"), "https://b.example/v2");
  expect(key().value).toBe("");
  expect(button("Add server").disabled).toBe(true);
  expect(document.getElementById(key().getAttribute("aria-describedby")!)?.textContent).toContain("Re-enter");
  await change(key(), "key-b");
  expect(button("Add server").disabled).toBe(false);
  await click(t("apiInstances.geminiPreset"));
  expect(input("url").value).toBe(GEMINI_PRESET.url);
  expect(key().value).toBe("");
  expect(input("models").value).toBe("");
  expect(input("type=checkbox").checked).toBe(false);
  expect(document.activeElement).toBe(key());
  expect(f.api).not.toHaveBeenCalled();
});

it("focuses the first invalid field and enforces model count and length on add and edit", async () => {
  await change(input("name"), "a".repeat(81));
  await change(input("url"), "ftp://a.example");
  await change(key(), "fixture");
  await change(input("models"), Array.from({ length: 65 }, (_, i) => "m" + i).join(","));
  await click("Add server");
  expect(document.activeElement).toBe(input("name"));
  await change(input("name"), "a".repeat(80));
  await click("Add server");
  expect(document.activeElement).toBe(input("url"));
  await change(input("url"), "https://a.example");
  await change(key(), "replacement");
  await click("Add server");
  expect(document.activeElement).toBe(input("models"));
  expect(document.getElementById(input("models").getAttribute("aria-describedby")!)?.textContent).toContain("64");
  await click(t("apiInstances.editServer", { name: "A" }));
  const models = host.querySelector<HTMLInputElement>('[data-server] input[aria-label="Model IDs for A"]')!;
  await change(models, "m".repeat(201));
  await click(t("common.save"));
  expect(document.activeElement).toBe(models);
  expect(document.getElementById(models.getAttribute("aria-describedby")!)?.textContent).toContain("200");
  expect(f.api).not.toHaveBeenCalled();
});

it("isolates progress, errors and success per server and confirms the host before deletion", async () => {
  const [first, second] = host.querySelectorAll<HTMLElement>("[data-server]");
  const refresh = (name: string) => t("apiInstances.refreshModels", { name });
  expect(first!.querySelector("[title='A']")).toBeTruthy();
  expect(first!.querySelector("[title='https://a.example/v1']")).toBeTruthy();
  let reject!: () => void;
  f.api.mockImplementationOnce(() => new Promise((_, fail) => { reject = () => fail(new Error("offline")); }));
  await click(refresh("A"));
  expect(button(refresh("A")).disabled).toBe(true);
  expect(button(refresh("A")).querySelector('svg[width="14"]')).toBeTruthy();
  expect(button(refresh("B")).disabled).toBe(false);
  f.api.mockResolvedValueOnce({ instances: f.instances });
  await click(refresh("B"));
  await act(async () => reject());
  expect(first!.querySelector("[role=alert]")?.textContent).toBe("offline");
  expect(second!.querySelector("[role=status]")?.textContent).toBe(t("apiInstances.refreshed"));
  await click("Remove A");
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("a.example");
  expect(document.activeElement?.textContent).toBe("Cancel");
  await click("Cancel");
  expect(f.api).toHaveBeenCalledTimes(2);
  await click("Remove A");
  f.api.mockRejectedValueOnce(new ApiError("busy", 409));
  await click("Remove");
  expect(first!.querySelector("[role=alert]")?.textContent).toBe(t("apiInstances.inUse"));
  await click("Remove A");
  f.api.mockRejectedValueOnce(new ApiError("busy", 409, { error: "provider settings are already being updated" }));
  await click("Remove");
  expect(first!.querySelector("[role=alert]")?.textContent).toBe(t("apiInstances.providerBusy"));
});

it("reports a failed manual check on the no-engines screen", async () => {
  f.refreshInstances.mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(createElement(NoEngines)));
  await click(t("common.checkAgain"));
  expect(f.refreshInstances).toHaveBeenCalledWith({ reportErrors: true });
  expect(host.querySelector("[role=alert]")?.textContent).toBe(t("noEngines.checkError"));
});
