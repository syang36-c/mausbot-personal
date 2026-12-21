import { createContext, memo, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { withoutCitationMarkers } from "@/lib/citations";
import { cloudWorkNow, cloudWorkTitle, noteCloudUnanswered, onCloudWork } from "@/lib/cloud-work";
import { cn } from "@/lib/cn";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import { useCopyFeedback } from "@/lib/copy-text";
import { cancelDraftSendRequest, forgetFailedComposerSend, type FailedComposerSend } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { plainErrorLine } from "@/lib/plain-error";
import { NOT_ANSWERED } from "./ChatErrorBanner";
import { UndoToast, UndoToastStack, useUndoToast } from "./UndoToast";

type Props = {
  draftId: string;
  failedSends: readonly FailedComposerSend[];
  onRetry: (failed: FailedComposerSend) => void;
  onDismiss?: (failed: FailedComposerSend) => void;
  focusComposer?: () => void;
  desktopAdvanced?: boolean;
  retryDisabled?: boolean;
  waitingForUpload?: boolean;
};

type Batch = Pick<Props, "draftId" | "onDismiss" | "focusComposer"> & { rows: FailedComposerSend[] };
const Discards = createContext<{ batches: Batch[]; discard: (batch: Batch) => void } | null>(null);

function DiscardToast({ batch, done }: { batch: Batch; done: () => void }) {
  const [toast] = useUndoToast({
    text: t("composer.failed.discarded", { count: batch.rows.length }),
    undo: () => batch.focusComposer?.(),
    expire: () => {
      for (const failed of batch.rows) {
        forgetFailedComposerSend(batch.draftId, failed.id);
        batch.onDismiss?.(failed);
      }
      done();
    },
  });
  return <UndoToast inline toast={toast} onDone={done} />;
}

export function ComposerDiscardProvider({ children }: { children?: ReactNode }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const discard = (next: Batch) => setBatches((all) => [...all.filter((batch) => batch.draftId !== next.draftId), next]);
  return <Discards value={{ batches, discard }}>
    {children}
    {batches.length > 0 && <UndoToastStack>
      {batches.map((batch) => <DiscardToast key={batch.rows.at(-1)!.id} batch={batch}
        done={() => setBatches((all) => all.filter((current) => current !== batch))} />)}
    </UndoToastStack>}
  </Discards>;
}

const action = "rounded px-2 py-1 font-medium hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50";

const CopyFailedText = memo(function CopyFailedText({ failed, disabled }: { failed: FailedComposerSend; disabled: boolean }) {
  const { display, images, files } = splitTranscriptAttachments(withoutCitationMarkers(failed.requestText));
  const notes = failed.pointed?.map((item) => "note" in item ? item.note : "") ?? [];
  const text = [display, ...notes].filter(Boolean).join("\n\n") || [...images, ...files].map((file) => file.name).join("\n") || failed.text;
  const { state, copy } = useCopyFeedback(text);
  return (
    <button type="button" className={action} disabled={disabled || !text} onClick={copy} aria-live="polite">
      {t(state === "copied" ? "chat.draftBlock.copied" : state === "failed" ? "common.copyFailed" : "composer.failed.copy")}
    </button>
  );
});

function FailedRows({ draftId, failedSends, onRetry, onDismiss, focusComposer, desktopAdvanced, retryDisabled }: Props) {
  const work = useSyncExternalStore(onCloudWork, cloudWorkNow, cloudWorkNow);
  const discards = useContext(Discards);
  const discarded = discards?.batches.find((batch) => batch.draftId === draftId)?.rows ?? [];
  useEffect(() => {
    if (desktopAdvanced && failedSends.some(({ reason }) => reason && NOT_ANSWERED.test(reason))) noteCloudUnanswered();
  }, [desktopAdvanced, failedSends]);
  const dismiss = (failed: FailedComposerSend) => {
    forgetFailedComposerSend(draftId, failed.id);
    onDismiss?.(failed);
  };
  return (
    <div className={desktopAdvanced ? "max-h-[30dvh] overflow-y-auto" : "contents"}>
      {failedSends.map((failed) => {
        const retrying = failed.status === "retrying";
        const unconfirmed = failed.status === "unconfirmed";
        if (discarded.includes(failed) || (!desktopAdvanced && (retrying || (unconfirmed && failed.inBox)))) return null;
        const maintenance = desktopAdvanced && failed.reason && NOT_ANSWERED.test(failed.reason) && work;
        const quiet = maintenance || retrying || (desktopAdvanced && unconfirmed);
        const text = failed.text.trim() || t("composer.failed.attachment");
        return (
          <div key={failed.id} role={quiet ? "status" : "alert"} data-chat-cloud-work={maintenance ? "" : undefined}
            className={cn("mb-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px]",
              desktopAdvanced && "flex-wrap",
              quiet ? "border-hairline/40 bg-panel text-ink-secondary" : "border-danger/30 bg-danger/10 text-danger")}>
            <div className={cn("min-w-0 flex-1", desktopAdvanced && "basis-40")}>
              <div dir="auto" className="truncate">{quiet ? text : t("composer.failed.notSent", { text })}</div>
              {desktopAdvanced && unconfirmed && <div>{t("composer.failed.unconfirmed")}</div>}
              {maintenance ? (
                <div>{cloudWorkTitle(maintenance, maintenance.name ?? null)} · {t(failed.inBox ? "composer.failed.restored" : "composer.failed.kept")}</div>
              ) : failed.reason && <div className="break-words text-[12px] text-ink-secondary">{plainErrorLine(failed.reason) ?? failed.reason}</div>}
            </div>
            <div className={desktopAdvanced ? "ms-auto flex flex-wrap items-center gap-1" : "contents"}>
              {!failed.inBox && <>
                {desktopAdvanced && <CopyFailedText failed={failed} disabled={retrying} />}
                <button type="button" disabled={retrying || retryDisabled} onClick={() => { onRetry(failed); if (desktopAdvanced) focusComposer?.(); }}
                  className={desktopAdvanced ? action : "shrink-0 rounded px-2 py-1 font-medium hover:bg-danger/10"}>
                  {t(retrying ? "composer.failed.retrying" : "chat.retry")}
                </button>
              </>}
              {desktopAdvanced ? (
                <button type="button" disabled={retrying} className={action}
                  onClick={() => {
                    if (failed.inBox) dismiss(failed);
                    else discards?.discard({ draftId, rows: [...discarded, failed], onDismiss, focusComposer });
                    focusComposer?.();
                  }}>
                  {t(failed.inBox ? "composer.failed.close" : "composer.failed.discard")}
                </button>
              ) : (
                <button type="button" onClick={() => dismiss(failed)} aria-label={t("composer.failed.dismissAria")} title={t("composer.failed.dismiss")}
                  className="flex size-5 shrink-0 items-center justify-center rounded hover:bg-danger/10">
                  <X size={13} strokeWidth={2.5} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ComposerFailedSends(props: Props) {
  return <>
    {props.failedSends.length > 0 && <FailedRows key={props.draftId} {...props} />}
    {props.desktopAdvanced && props.waitingForUpload && (
      <div role="status" className="mb-2 flex items-center gap-1 rounded-lg bg-panel px-3 py-1 text-[13px] text-ink-secondary">
        {t("composer.citation.sendAfterUpload")} ·
        <button type="button" className={action} onClick={() => { cancelDraftSendRequest(props.draftId); props.focusComposer?.(); }}>
          {t("common.cancel")}
        </button>
      </div>
    )}
  </>;
}
