import type { Notification } from "../../shared/notification";
import { plainPreviewText } from "../../shared/plain-preview";
import { finishedNotificationsEnabled, notificationSoundsEnabled, reportNotificationsEnabled } from "./notification-preferences";

export type NotifyFrame = Notification;

export type NotificationTarget = Pick<NotifyFrame, "botId" | "threadId">;

/** On a team's page in the desktop app, its name: notifications then say which place they come from ("Acme · Scout"). */
let placeName: string | null = null;
export function setNotificationPlace(name: string | null) {
  placeName = name;
}

/** Call from the click: browsers may reject a permission request made later from an SSE frame. Resolves to the permission now in force. */
export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
  if (typeof Notification === "undefined") return null;
  try {
    return Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  } catch {
    return Notification.permission;
  }
}

export function showNotification(
  frame: NotifyFrame,
  onOpen: (target: NotificationTarget) => void,
  avatarUrl?: string | null,
  visibleThreadId?: string | null,
) {
  if (typeof Notification === "undefined") return;
  if (frame.kind === "done" && !(frame.routine ? reportNotificationsEnabled() : finishedNotificationsEnabled())) return;
  const spend = frame.kind === "spend";
  if (!spend && document.hasFocus() && visibleThreadId === frame.threadId) return;
  if (Notification.permission !== "granted") return;

  // Entries saved before the harness spoke plain text still carry Markdown.
  const body = plainPreviewText(frame.body);
  const tag = spend ? "openmausbot:spend" : `openmausbot:${frame.botId}:${frame.threadId}`;
  deliverNotification({ title: frame.title, body, tag, picture: spend ? undefined : avatarUrl ?? undefined, silent: !notificationSoundsEnabled(), target: { botId: frame.botId, threadId: frame.threadId } }, onOpen);
}

/** What a notification carries for its click: a conversation (with the page a capture saved), or (a capture that had none)
 * what its notice said. */
export type NotificationSendTarget = (NotificationTarget & { kbPath?: string }) | { capture: { id: string; title: string; body: string } };
/** What a click opens: the same, or the saved page alone, as the desktop's click hands it back. */
export type NotificationOpenTarget = NotificationSendTarget | { kbPath: string };

/** Desktop app first, with main holding the click; the page's own notification when main shows nothing, refuses, or is absent. */
export function deliverNotification<T extends NotificationSendTarget>(
  note: { title: string; body: string; tag: string; picture?: string; silent: boolean; target: T },
  onOpen: (target: T) => void,
) {
  const { target, ...shown } = { ...note, title: placeName ? `${placeName} · ${note.title}` : note.title };
  const shownByPage = () => {
    new Notification(shown.title, { body: note.body, tag: note.tag, icon: note.picture, ...(note.silent ? { silent: true } : {}) }).onclick = () => {
      window.focus();
      onOpen(target);
    };
  };
  const desktop = window.ogb?.desktopNotifications;
  if (!desktop) return shownByPage();
  void desktop.show({ ...shown, ...target }).then((ok) => { if (!ok) shownByPage(); }, shownByPage);
}
