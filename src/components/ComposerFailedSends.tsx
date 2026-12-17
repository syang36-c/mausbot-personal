import { X } from "lucide-react";
import { t } from "@/lib/i18n";
import { plainErrorLine } from "@/lib/plain-error";
import { forgetFailedComposerSend, type FailedComposerSend } from "@/lib/drafts";

/** A row per message that didn't send: its text, why, Retry (unless its text is back in the message box), and dismiss. */
export function ComposerFailedSends({ draftId, failedSends, onRetry, onDismiss }: {
  draftId: string;
  failedSends: readonly FailedComposerSend[];
  onRetry: (failed: FailedComposerSend) => void;
  onDismiss?: (failed: FailedComposerSend) => void;
}) {
  return failedSends.map((failed) => (
    <div
      key={failed.id}
      role="alert"
      className="mb-2 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {t("composer.failed.notSent", {
            text: failed.text.trim() || t("composer.failed.attachment"),
          })}
        </span>
        {failed.reason && <span className="block break-words text-[12px] text-ink-secondary">{plainErrorLine(failed.reason) ?? failed.reason}</span>}
      </span>
      {!failed.inBox && (
        <button
          type="button"
          onClick={() => onRetry(failed)}
          className="shrink-0 rounded px-2 py-1 font-medium hover:bg-danger/10"
        >
          {t("chat.retry")}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          forgetFailedComposerSend(draftId, failed.id);
          onDismiss?.(failed);
        }}
        aria-label={t("composer.failed.dismissAria")}
        title={t("composer.failed.dismiss")}
        className="flex size-5 shrink-0 items-center justify-center rounded hover:bg-danger/10"
      >
        <X size={13} strokeWidth={2.5} />
      </button>
    </div>
  ));
}
