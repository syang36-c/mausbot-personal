// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ADVANCED_MODE_KEY } from "@/lib/interface-mode";

const api = vi.fn();
vi.mock("@/state/store", () => ({ api: (...args: unknown[]) => api(...args) }));

const { setLocale } = await import("@/lib/i18n");
const { ResetCloudComputerButton } = await import("./ResetCloudComputerButton");
type View = import("./ResetCloudComputerButton").CloudResetView;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { document.body.innerHTML = ""; api.mockReset(); localStorage.removeItem(ADVANCED_MODE_KEY); vi.unstubAllGlobals(); });

const stuck: View = {
  computer: "cloud", cloudBackend: "box", canManage: true, busy: false, pending: false,
  phase: "busy-boat", boatState: "starting", refusal: undefined,
};

it("keeps saying the old cloud desktop is still being deleted after the panel goes back to checking", async () => {
  setLocale("en");
  localStorage.setItem(ADVANCED_MODE_KEY, "0");
  vi.stubGlobal("confirm", () => true);
  api.mockResolvedValue({ ok: true, pending: true });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const draw = (view: View) => createElement(ResetCloudComputerButton, { botId: "bot-a", botName: "Ada", view, onReset: () => root.render(draw({ ...view, phase: "checking", boatState: null })) });
  await act(async () => { root.render(draw(stuck)); });
  await act(async () => { host.querySelector("button")!.click(); });
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector("[role=status]")?.textContent).toContain("Ada");
  await act(async () => { root.unmount(); });
});

it("focuses Cancel, guards a pending cloud reset and reports a failure in the same dialog", async () => {
  setLocale("en");
  localStorage.setItem(ADVANCED_MODE_KEY, "1");
  const request = Promise.withResolvers<never>();
  api.mockReturnValue(request.promise);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const onReset = vi.fn();
  await act(async () => root.render(createElement(ResetCloudComputerButton, { botId: "bot-a", botName: "Ada", view: stuck, onReset })));
  const open = () => act(async () => host.querySelector("button")!.click());
  const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  await open();
  expect(document.activeElement?.textContent).toBe("Cancel");
  await escape();
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  expect(api).not.toHaveBeenCalled();
  await open();
  const dialog = document.querySelector("[role=alertdialog]")!;
  expect(dialog.textContent).toContain("Reset Ada's cloud desktop?");
  expect(dialog.textContent).toContain("All files and browser sign-ins will be permanently deleted.");
  const confirm = dialog.querySelector<HTMLButtonElement>("button:last-child")!;
  expect(confirm.textContent).toBe("Delete and reset");
  await act(async () => confirm.click());
  expect(api).toHaveBeenCalledWith("/api/bots/bot-a/computer/remove", { method: "POST", body: "{}" });
  expect(confirm.textContent).toBe("Resetting…");
  expect(confirm.disabled).toBe(true);
  await escape();
  await act(async () => { dialog.parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(dialog.isConnected).toBe(true);
  await act(async () => request.reject(new Error("Cloud unavailable")));
  expect(dialog.querySelector("[role=alert]")?.textContent).toBe("Cloud unavailable");
  expect(confirm.disabled).toBe(false);
  expect(onReset).not.toHaveBeenCalled();
  api.mockResolvedValue({ pending: true });
  await act(async () => confirm.click());
  expect(dialog.isConnected).toBe(false);
  expect(onReset).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[role=status]")?.textContent).toContain("Ada");
  await act(async () => root.unmount());
});
