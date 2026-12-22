import type { TodoAlerts, TodoOpResult, TodoOpsRequest } from "../packages/phone-protocol/src/todo.ts";
export type DesktopNotificationNote = {
  title: string;
  body: string;
  tag?: string;
  /** The notification's id in the feed: reading it takes the banner down. */
  id?: string;
  silent?: boolean;
  /** Stays up until it is dismissed or its notification is read. */
  sticky?: boolean;
  /** Also shown over the whole screen, above other apps, until the person answers it (reminder-overlay.mjs). */
  popup?: boolean;
  /** The bot's picture, on the page's own origin. */
  picture?: string;
  /** A knowledge-base page (`wiki/…` or `raw/…`) the click opens instead of the thread. */
  kbPath?: string | null;
} & ({ botId: string; threadId: string } | { capture: { id: string; title: string; body: string } });

/** What the system does with this app's notifications, as far as main can tell: `unasked` and `asking` only on macOS. */
export type SystemNotificationState = "on" | "blocked" | "unasked" | "asking" | "unsupported";

export interface DesktopNotificationStatus {
  state: SystemNotificationState;
  /** The system has a settings page for this app's notifications that `openSettings` can open. */
  settings: boolean;
}

export interface DesktopNotificationTest extends DesktopNotificationStatus {
  /** What the system did with the test banner; `unknown` when it said nothing in time. */
  tested: "shown" | "failed" | "unknown";
  /** The system's own words for a failure, to copy into a bug report. */
  detail?: string;
}

export interface DesktopNotificationsBridge {
  /** Resolves false when main shows nothing (no system support, or not this window's page): the page shows its own. */
  show(note: DesktopNotificationNote): Promise<boolean>;
  /** Takes down this place's banners of notifications that were read. */
  dismiss(ids: string[]): Promise<boolean>;
  /** A click on one of them brought this page up: open that thread. */
  onOpen(cb: (target: { botId: string; threadId: string } | { kbPath: string } | { capture: { id: string; title: string; body: string } } | { threadId?: string; todoId?: string; messageId?: string }) => void): () => void;
  /** Absent in an app older than this page. Null when this page may not ask. */
  status?(): Promise<DesktopNotificationStatus | null>;
  /** Shows a banner now and reports what the system did with it; on macOS the first one is what makes macOS ask. */
  test?(note: { title: string; body: string; silent?: boolean }): Promise<DesktopNotificationTest | null>;
  /** Opens the system's notification settings; false where there is no such page. */
  openSettings?(): Promise<boolean>;
  /** A remote server's todos, for this computer to ring; false when main draws nothing for this page. */
  todoAlerts?(alerts: TodoAlerts): Promise<boolean>;
  /** The "notification sounds" switch, for the todo popup's beep; on until told. */
  todoSounds?(on: boolean): void;
  /** An answer to send to this page's server; say what came back with `todoOpsResult` within 30 seconds. */
  onTodoOps?(run: (ask: { requestId: string; request: TodoOpsRequest }) => void): () => void;
  todoOpsResult?(answer: { requestId: string; results?: TodoOpResult[]; error?: string }): void;
}
