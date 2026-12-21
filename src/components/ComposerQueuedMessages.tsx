import { CornerDownRight, Pencil, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { SteerQueueReason } from "../../shared/wire";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import { t } from "@/lib/i18n";
import { replySnippet } from "@/lib/replies";
import { splitTranscriptCitations } from "@/lib/citations";
import { BubbleEditor } from "./BubbleEditor";

const ATTACHMENT_TAG = /<attached-(?:image|file)\s/;
export function isTurnVideo(file: { path: string }): boolean {
  return /\.(mp4|mov|webm)$/i.test(file.path);
}

export function queuedMediaBlocksSteering(text: string, steerImages: boolean | undefined): boolean {
  if (!ATTACHMENT_TAG.test(text)) return false;
  const { images, files } = splitTranscriptAttachments(text);
  return (!steerImages && images.length > 0) || files.some(isTurnVideo);
}

function queuedMessageLabel(text: string): string {
  if (text.includes("<pasted-text")) {
    const { display, images, files } = splitTranscriptAttachments(text);
    text = [display, ...images.map(() => t("chat.reply.image")), ...files.map(() => t("chat.reply.file"))].join(" ");
  }
  return splitTranscriptCitations(text).citations.length || ATTACHMENT_TAG.test(text) ? replySnippet(text, 500) : text;
}

export function composerCanSteerQueuedMessages(
  busy: boolean,
  locked: boolean,
  pendingCount: number,
  approvalPending = false,
): boolean {
  return busy && !locked && !approvalPending && pendingCount > 0;
}

export function roomSteersQueued(busyEngineCanSteer: boolean, busyBotId: string | null | undefined): boolean {
  return busyEngineCanSteer || !busyBotId;
}

function QueuedEditor({ initial, onCancel, onSubmit, onUnsent }: {
  initial: string;
  onCancel: () => void;
  onSubmit: (text: string) => void;
  onUnsent: (text: string) => void;
}) {
  const unsent = useRef<string | null>(null);
  const leave = useEffectEvent(() => { if (unsent.current !== null) onUnsent(unsent.current); });
  useEffect(() => leave, []);
  return <BubbleEditor
    initial={initial}
    onChange={(text) => { unsent.current = text === initial ? null : text; }}
    onCancel={() => { unsent.current = null; onCancel(); }}
    onSubmit={(text) => { unsent.current = null; onSubmit(text); }}
  />;
}

export function QueuedComposerMessages({
  items,
  onSteer,
  steerMode = "all",
  steering = false,
  held = false,
  stacked = false,
  onCancel,
  onEdit,
  onEditUnsent,
  oneThreadPerBot = false,
  onSeePlans,
}: {
  items: Array<{ queueId: string; text: string; reason?: SteerQueueReason }>;
  oneThreadPerBot?: boolean;
  onSeePlans?: () => void;
  onSteer?: () => void;
  steerMode?: "all" | "next";
  steering?: boolean;
  held?: boolean;
  stacked?: boolean;
  onCancel: (queueId: string) => void;
  onEdit?: (queueId: string, text: string) => void;
  /** An open edit whose row left the queue, or whose composer closed, before the edit was sent. */
  onEditUnsent?: (text: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (!items.length) return null;

  const multiple = items.length > 1;
  const steerLabel = steering
    ? t("composer.queued.steering")
    : multiple ? t(steerMode === "all" ? "composer.queued.steerAll" : "composer.queued.steerNext") : t("composer.queued.steer");
  const steerDescription = multiple
    ? steerMode === "all" ? t("composer.queued.steerAllHint", { count: items.length }) : t("composer.queued.steerNextHint")
    : t("composer.queued.steerHint");

  return (
    <div
      className={`relative z-[1] mx-3 rounded-t-2xl border border-b-0 border-hairline/40 bg-raised/95 shadow-sm backdrop-blur-sm ${stacked ? "" : "-mb-3 max-h-[40dvh] overflow-y-auto pb-3"}`}
      aria-label={
        items.length === 1
          ? t("composer.queued.regionOne")
          : t("composer.queued.regionMany", { count: items.length })
      }
      aria-live="polite"
    >
      {held && <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.roomHeld")}</p>}
      {items.some((item) => item.reason === "group-turn") && (
        <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.groupTurn")}</p>
      )}
      {items.some((item) => item.reason === "capacity") && (
        <p className="px-3 pt-2 text-[12px] text-ink-secondary">
          {t(oneThreadPerBot ? "composer.queued.capacityStarter" : "composer.queued.capacity")}
          {oneThreadPerBot && onSeePlans && <>{" "}<button type="button" className="underline" onClick={onSeePlans}>{t("composer.queued.seePlans")}</button></>}
        </p>
      )}
      <ul className="divide-y divide-hairline/25" aria-label={t("composer.queued.list")}>
        {items.map((item, index) => {
          if (editing === item.queueId && onEdit) return <li key={item.queueId} className="p-2">
            <QueuedEditor initial={item.text} onCancel={() => setEditing(null)} onSubmit={(text) => { setEditing(null); onEdit(item.queueId, text); }} onUnsent={(text) => onEditUnsent?.(text)} />
          </li>;
          const label = queuedMessageLabel(item.text);
          const editLabel = t("composer.queued.editAria", { index: index + 1, count: items.length });
          return <li key={item.queueId} className="flex min-h-10 min-w-0 items-center gap-2 px-2.5 py-1.5">
            <CornerDownRight
              size={14}
              className="shrink-0 text-ink-secondary"
              aria-hidden="true"
            />
            <span dir="auto" className="min-w-0 flex-1 truncate text-[14px] text-ink" title={label}>
              {label}
            </span>
            {index === 0 && onSteer && (
              <button
                type="button"
                onClick={onSteer}
                disabled={steering}
                aria-label={steering ? t("composer.queued.steeringAria") : steerDescription}
                title={steerDescription}
                className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-wait disabled:opacity-60"
              >
                <CornerDownRight
                  size={13}
                  strokeWidth={2}
                  className={steering ? "animate-pulse motion-reduce:animate-none" : undefined}
                  aria-hidden="true"
                />
                {steerLabel}
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={() => setEditing(item.queueId)}
                aria-label={editLabel}
                title={editLabel}
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onCancel(item.queueId)}
              aria-label={t("composer.queued.deleteAria", { index: index + 1, count: items.length })}
              title={t("composer.queued.deleteTitle")}
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </li>;
        })}
      </ul>
    </div>
  );
}
