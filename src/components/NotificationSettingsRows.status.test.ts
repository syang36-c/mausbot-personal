// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { DesktopNotificationStatus } from "@/lib/notification-status";

type DesktopNotificationTest = DesktopNotificationStatus & { tested: "shown" | "failed" | "unknown"; detail?: string };

vi.mock("@/lib/notification-preferences", () => ({
  useNotificationSounds: () => true,
  setNotificationSounds: vi.fn(),
  useNotificationFeed: () => false,
  setNotificationFeed: vi.fn(),
  subscribeNotificationPreferences: () => () => {},
}));

let root: Root | undefined;
let container: HTMLDivElement;
let permission: NotificationPermission;
const requestPermission = vi.fn(async (): Promise<NotificationPermission> => { permission = "granted"; return "granted"; });
const shown: { title: string; options: NotificationOptions }[] = [];

class FakeNotification {
  static get permission() { return permission; }
  static requestPermission = requestPermission;
  onshow: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclick: (() => void) | null = null;
  constructor(title: string, options: NotificationOptions) {
    shown.push({ title, options });
    queueMicrotask(() => this.onshow?.());
  }
  close() {}
}

function desktopBridge(status: DesktopNotificationStatus, test?: DesktopNotificationTest) {
  const bridge = {
    show: vi.fn(), onOpen: vi.fn(),
    status: vi.fn(async () => status),
    test: vi.fn(async () => test ?? { ...status, tested: "shown" as const }),
    openSettings: vi.fn(async () => true),
  };
  Object.assign(window, { ogb: { platform: "darwin", desktopNotifications: bridge } });
  return bridge;
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  shown.length = 0;
  permission = "default";
  setLocale("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Notification", FakeNotification);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container.remove();
  delete (window as { ogb?: unknown }).ogb;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(advanced = false) {
  const { NotificationRows } = await import("./NotificationSettingsRows");
  await act(async () => root!.render(createElement(NotificationRows, { simple: true, advanced })));
}
const button = (name: string) => [...container.querySelectorAll("button")].find((each) => each.textContent === name);
const click = async (name: string) => { await act(async () => button(name)!.click()); };

it("asks only from Allow, and the status row leaves once allowed", async () => {
  await mount();
  expect(container.textContent).toContain("Notifications aren't on yet");
  expect(requestPermission).not.toHaveBeenCalled();
  await click("Allow notifications");
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain("aren't on yet");
  expect(button("Allow notifications")).toBeUndefined();
  expect(container.textContent).not.toContain("Notifications are on");
  expect(button("Send a test")).toBeUndefined();
});

it("in a browser that blocks the site, says so with no button that can't help", async () => {
  permission = "denied";
  await mount();
  expect(container.textContent).toContain("This browser is blocking MausBot's notifications");
  expect(container.textContent, "said once, by the status").not.toContain("Notifications are blocked for this site");
  expect(button("Send a test")).toBeUndefined();
  expect(button("Allow notifications")).toBeUndefined();
});

it("in the desktop app, reads what macOS said without showing anything, and opens its settings when blocked", async () => {
  const bridge = desktopBridge({ state: "blocked", settings: true });
  permission = "granted";
  await mount();
  expect(bridge.status).toHaveBeenCalled();
  expect(bridge.test).not.toHaveBeenCalled();
  expect(container.textContent).toContain("macOS isn't showing MausBot's notifications");
  expect(button("Send a test")).toBeUndefined();
  await click("Open System Settings");
  expect(bridge.openSettings).toHaveBeenCalledOnce();
  expect(button("Open System Settings"), "back from System Settings, a test tells whether it worked").toBeUndefined();
  bridge.test.mockResolvedValueOnce({ state: "blocked", settings: true, tested: "failed" });
  await click("Send a test");
  expect(button("Open System Settings"), "still refused: System Settings again").toBeDefined();
  await click("Open System Settings");
  bridge.test.mockResolvedValueOnce({ state: "on", settings: true, tested: "shown" });
  await click("Send a test");
  expect(container.textContent).not.toContain("Notifications are on");
});

it("in the desktop app, a successful system test removes the permission prompt", async () => {
  const bridge = desktopBridge({ state: "unasked", settings: true }, { state: "on", settings: true, tested: "shown" });
  permission = "granted";
  await mount();
  expect(container.textContent).toContain("Check that notifications reach you");
  expect(container.textContent).not.toContain("aren't on yet");
  await click("Send a test");
  expect(bridge.test).toHaveBeenCalledWith({ title: "MausBot can notify you", body: expect.any(String), silent: false });
  expect(container.textContent).not.toContain("Notifications are on");
  expect(button("Send a test")).toBeUndefined();
});

it("on macOS, a first refusal says to answer macOS's question", async () => {
  desktopBridge({ state: "asking", settings: true });
  permission = "granted";
  await mount();
  expect(container.textContent).toContain("Choose Allow when macOS asks");
  expect(button("Send a test")).toBeDefined();
  expect(button("Open System Settings")).toBeUndefined();
});

it("Simple shows the sounds switch alone and Advanced adds the feed", async () => {
  permission = "granted";
  await mount();
  const titles = () => [...container.querySelectorAll('[data-setting-row], [role="group"]')].map((row) => row.textContent ?? "");
  expect(titles().some((row) => row.includes("Notification feed"))).toBe(false);
  expect([...container.querySelectorAll('[role="switch"]')].map((each) => each.getAttribute("aria-label"))).toEqual(["Notification sounds"]);
  expect(container.textContent).not.toContain("Notifications are on");
  expect(container.textContent).toContain("Notification sounds");
  expect(container.querySelector('[data-settings-block="notification-status"]')).not.toBeNull();
  await act(async () => root!.unmount());
  root = createRoot(container);
  await mount(true);
  expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2);
  expect(container.textContent).toContain("Notification feed");
});
