import type { NotificationLogEntry } from "../../shared/notification";

export const NOTIFICATION_FEED_LIMIT = 500;

export type NotificationFeedAction =
  | { type: "notificationsHydrated"; notifications: NotificationLogEntry[] }
  | { type: "notificationReceived"; entry: NotificationLogEntry }
  | { type: "notificationRead"; id: string }
  | { type: "notificationsRead"; ids: string[] }
  | { type: "notificationsMarkAllRead" }
  | { type: "notificationsCleared"; before?: number }
  | { type: "notificationsClearSettled"; before: number };

const FEED_ACTIONS: ReadonlySet<string> = new Set<NotificationFeedAction["type"]>([
  "notificationsHydrated", "notificationReceived", "notificationRead", "notificationsRead", "notificationsMarkAllRead", "notificationsCleared", "notificationsClearSettled",
]);

/** The feed's own actions, which the app's reducer hands straight to reduceNotificationFeed. */
export function isNotificationFeedAction(action: { type: string }): action is NotificationFeedAction {
  return FEED_ACTIONS.has(action.type);
}

/** The cutoff of a clear the server has not been told of yet, until it is settled: a snapshot meanwhile must not bring its entries back. */
export const clearedBeforeAfter = (pending: number | null, action: NotificationFeedAction): number | null =>
  action.type === "notificationsCleared" ? action.before ?? Infinity : action.type === "notificationsClearSettled" && action.before === pending ? null : pending;

/** Newest first. Hydration takes the server's copy of each entry it returns and keeps live entries it has not seen yet. */
export function reduceNotificationFeed(feed: NotificationLogEntry[], action: NotificationFeedAction, clearedBefore: number | null = null): NotificationLogEntry[] {
  switch (action.type) {
    case "notificationsHydrated": {
      const served = new Set(action.notifications.map((entry) => entry.id));
      return [...feed.filter((entry) => !served.has(entry.id)), ...action.notifications.filter((entry) => clearedBefore === null || entry.at >= clearedBefore)]
        .sort((a, b) => b.at - a.at)
        .slice(0, NOTIFICATION_FEED_LIMIT);
    }
    case "notificationReceived":
      return feed.some((entry) => entry.id === action.entry.id) ? feed : [action.entry, ...feed].slice(0, NOTIFICATION_FEED_LIMIT);
    case "notificationRead":
      return feed.map((entry) => (entry.id === action.id && !entry.read ? { ...entry, read: true } : entry));
    case "notificationsRead": {
      const ids = new Set(action.ids);
      return feed.map((entry) => (ids.has(entry.id) && !entry.read ? { ...entry, read: true } : entry));
    }
    case "notificationsMarkAllRead":
      return feed.map((entry) => (entry.read ? entry : { ...entry, read: true }));
    case "notificationsCleared": {
      const { before } = action;
      return before === undefined ? [] : feed.filter((entry) => entry.at >= before);
    }
    case "notificationsClearSettled":
      return feed;
  }
}
