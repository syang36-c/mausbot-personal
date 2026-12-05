import type { WireKbCapture } from "../../shared/kb-capture";
import { t } from "./i18n";
import { deliverNotification, type NotificationOpenTarget, type NotificationSendTarget } from "./notify";
import { notificationSoundsEnabled } from "./notification-preferences";

const FAILURE = { "no-steward": "kb.ask.noSteward", unfinished: "kb.ingest.reason.unfinished", error: "kb.ingest.reason.error" } as const;

/** The fixed words for why a capture failed; a record from before reasons were kept reads as an error. */
export const captureFailure = (capture: WireKbCapture): string => t(FAILURE[capture.reason ?? "error"]);

/** Only an ended capture is worth a notice. */
export function captureNotice(capture: WireKbCapture): { title: string; body: string } | null {
  if (capture.state === "done") {
    const counts = t("kb.capture.doneBody", { added: capture.added ?? 0, updated: capture.updated ?? 0 });
    return {
      // A link copied on its own has only its host for a title; the page it became says more.
      title: t("kb.capture.doneTitle", { title: capture.page?.replace(/^.*\//, "").replace(/\.md$/, "") || capture.title }),
      body: capture.backupError ? `${counts} · ${t("kb.capture.backupFailed")}` : counts,
    };
  }
  if (capture.state === "failed") return { title: t("kb.capture.failedTitle", { title: capture.title }), body: captureFailure(capture) };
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
