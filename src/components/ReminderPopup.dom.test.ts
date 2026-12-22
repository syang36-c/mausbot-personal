// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { showNotification, type NotifyFrame } from "@/lib/notify";
import { reminderPopups } from "@/lib/reminder-popups";
import { ReminderPopup, SETTLE_MS } from "./ReminderPopup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reminder = (id: string, body: string): NotifyFrame => ({ kind: "reminder", id, body, botId: "scout", botName: "Scout", threadId: `t-${id}`, title: "Reminder from Scout", at: 0, read: false });
const popup = () => document.querySelector('[role="alertdialog"]');
const press = (label: string) => act(async () => { [...popup()!.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });
const close = vi.fn();

beforeEach(() => {
  setLocale("en");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("Notification", class { static permission = "granted"; constructor(_title: string, public options: NotificationOptions) {} close() { close(this.options.tag); } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete (window as unknown as { ogb?: unknown }).ogb; reminderPopups.current().forEach(({ id }) => reminderPopups.close(id)); document.body.innerHTML = ""; });

it("puts each due reminder over the page until it is answered, never by a key already on its way, and takes its banner down", async () => {
  const onOpen = vi.fn(), host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  await act(async () => { root.render(createElement(ReminderPopup, { onOpen })); });
  expect(popup()).toBeNull();
  await act(async () => {
    showNotification({ ...reminder("n-0", "Done"), kind: "done" }, vi.fn());
    showNotification(reminder("r-1", "Call the bank\n**now**"), vi.fn());
    showNotification(reminder("r-2", "Drink water"), vi.fn());
  });
  expect(popup()!.textContent).toContain("Call the bank\n**now**");
  await press("Got it");
  expect(popup()!.textContent).toContain("Call the bank");
  vi.advanceTimersByTime(SETTLE_MS);
  await press("Got it");
  expect(close.mock.calls).toEqual([["openmausbot:scout:t-r-1:r-1"]]);
  expect(onOpen).not.toHaveBeenCalled();
  expect(popup()!.textContent).toContain("Drink water");
  vi.advanceTimersByTime(SETTLE_MS);
  await press("Open chat");
  expect(onOpen).toHaveBeenCalledWith({ botId: "scout", threadId: "t-r-2" });
  expect(popup()).toBeNull();
  await act(async () => { root.unmount(); });
});

it("leaves it to the desktop app, which shows its own over the whole screen", () => {
  const show = vi.fn(async (_note: unknown) => true);
  (window as unknown as { ogb?: unknown }).ogb = { desktopNotifications: { show } };
  showNotification(reminder("r-3", "Stretch"), vi.fn());
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ id: "reminder-r-3", popup: true, sticky: true }));
  expect(reminderPopups.current()).toEqual([]);
});
