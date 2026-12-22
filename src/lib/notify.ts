import { STAYS_UP_KINDS, type NotificationLogEntry } from "../../shared/notification";
import { plainPreviewText } from "../../shared/plain-preview";
import { finishedNotificationsEnabled, notificationSoundsEnabled, reportNotificationsEnabled, subscribeNotificationPreferences } from "./notification-preferences";
import { reminderPopups } from "./reminder-popups";

export type NotifyFrame = NotificationLogEntry;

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

/** The desktop's todo popup beeps from main, which cannot read this page's sound switch. */
if (typeof window !== "undefined" && window.ogb?.desktopNotifications) {
  const tell = () => window.ogb?.desktopNotifications?.todoSounds?.(notificationSoundsEnabled());
  tell();
  subscribeNotificationPreferences(tell);
}

/** A reminder's banner goes by an id of its own: reading the notification leaves it up, answering the popup takes it down. */
export const reminderBannerId = (id: string) => `reminder-${id}`;

export function showNotification(
  frame: NotifyFrame,
  onOpen: (target: NotificationTarget) => void,
  avatarUrl?: string | null,
  visibleThreadId?: string | null,
) {
  // The desktop app shows its own over the whole screen.
  if (frame.kind === "reminder" && !window.ogb?.desktopNotifications) reminderPopups.add(frame);
  if (typeof Notification === "undefined") return;
  if (frame.kind === "done" && !(frame.routine ? reportNotificationsEnabled() : finishedNotificationsEnabled())) return;
  const spend = frame.kind === "spend", reminder = frame.kind === "reminder";
  if (!spend && !reminder && document.hasFocus() && visibleThreadId === frame.threadId) return;
  if (Notification.permission !== "granted") return;

  // Entries saved before the harness spoke plain text still carry Markdown; a reminder is the person's own words, whole.
  const body = reminder ? frame.body : plainPreviewText(frame.body);
  const sticky = STAYS_UP_KINDS.has(frame.kind);
  // The conversation's later news replaces neither a banner that stays up nor another reminder.
  const tag = spend ? "openmausbot:spend" : `openmausbot:${frame.botId}:${frame.threadId}${reminder ? `:${frame.id}` : sticky ? ":waiting" : ""}`;
  deliverNotification({ title: frame.title, body, tag, id: reminder ? reminderBannerId(frame.id) : frame.id, popup: reminder, picture: spend ? undefined : avatarUrl ?? undefined, silent: !notificationSoundsEnabled(), sticky, target: { botId: frame.botId, threadId: frame.threadId } }, onOpen);
}

/** What a notification carries for its click: a conversation (with the page a capture saved), or (a capture that had none)
 * what its notice said. */
export type NotificationSendTarget = (NotificationTarget & { kbPath?: string }) | { capture: { id: string; title: string; body: string } };
/** What a click opens: the same, or the saved page alone, as the desktop's click hands it back. */
export type NotificationOpenTarget = NotificationSendTarget | { kbPath: string } | { threadId?: string; todoId?: string; messageId?: string };

/** The page's own banners by notification id, held so reading one anywhere can take its banner down. */
const pageBanners = new Map<string, { close(): void }>();

/** Desktop app first, with main holding the click; the page's own notification when main shows nothing, refuses, or is absent.
 * `sticky`: the banner stays up until it is dismissed or its notification is read. `popup`: the desktop app also shows it over the whole screen. */
export function deliverNotification<T extends NotificationSendTarget>(
  note: { title: string; body: string; tag: string; id?: string; picture?: string; silent: boolean; sticky?: boolean; popup?: boolean; target: T },
  onOpen: (target: T) => void,
) {
  const { target, ...shown } = { ...note, title: placeName ? `${placeName} · ${note.title}` : note.title };
  const shownByPage = () => {
    const banner = new Notification(shown.title, { body: note.body, tag: note.tag, icon: note.picture, ...(note.silent ? { silent: true } : {}), ...(note.sticky ? { requireInteraction: true } : {}) });
    const { id } = note;
    if (id) {
      pageBanners.set(id, banner);
      banner.onclose = () => { if (pageBanners.get(id) === banner) pageBanners.delete(id); };
    }
    banner.onclick = () => {
      banner.close();
      window.focus();
      onOpen(target);
    };
  };
  const desktop = window.ogb?.desktopNotifications;
  if (!desktop) return shownByPage();
  void desktop.show({ ...shown, ...target }).then((ok) => { if (!ok) shownByPage(); }, shownByPage);
}

/** Notifications were read, here or in another app of the person's: their banners have done their work. */
export function dismissNotifications(ids: string[]) {
  for (const id of ids) {
    pageBanners.get(id)?.close();
    pageBanners.delete(id);
  }
  void window.ogb?.desktopNotifications?.dismiss(ids);
}
