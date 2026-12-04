import type { WireKbCapture } from "../../shared/wire";
import { t } from "./i18n";
import { deliverNotification, type NotificationOpenTarget, type NotificationSendTarget } from "./notify";
import { notificationSoundsEnabled } from "./notification-preferences";

/** Only an ended capture is worth a notice. */
export function captureNotice(capture: WireKbCapture): { title: string; body: string } | null {
  if (capture.state === "done") {
    const counts = t("kb.capture.doneBody", { added: capture.added ?? 0, updated: capture.updated ?? 0 });
    return {
      // A link copied on its own has only its host for a title; the page it became says more.
      title: t("kb.capture.doneTitle", { title: capture.page?.replace(/^.*\//, "").replace(/\.md$/, "") || capture.title }),
      body: capture.backupError ? `${counts} · ${t("kb.capture.backupFailed", { reason: capture.backupError })}` : counts,
    };
  }
  if (capture.state === "failed") return { title: t("kb.capture.failedTitle", { title: capture.title }), body: capture.error ?? "" };
  return null;
}

/** The page it saved, else its conversation; without one (a failure before a task was made), the notice itself. */
function captureTarget(capture: WireKbCapture, notice: { title: string; body: string }): NotificationSendTarget {
  if (!capture.botId || !capture.threadId) return { capture: { id: capture.id, title: notice.title, body: notice.body } };
  const thread = { botId: capture.botId, threadId: capture.threadId };
  return capture.state === "done" && capture.page ? { ...thread, kbPath: capture.page } : thread;
}

export function showCaptureNotification(capture: WireKbCapture, onOpen: (target: NotificationOpenTarget) => void): void {
  const notice = captureNotice(capture);
  if (!notice || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  deliverNotification({ title: notice.title, body: notice.body, tag: `kb:${capture.id}`, silent: !notificationSoundsEnabled(), target: captureTarget(capture, notice) }, onOpen);
}

/** What a followed capture notice shows when it has no conversation to open. */
export function captureNoticeText(target: { capture: { title: string; body: string } }): string {
  return `${target.capture.title}: ${target.capture.body}`;
}
