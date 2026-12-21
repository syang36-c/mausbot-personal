import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import { splitTranscriptCitations } from "@/lib/citations";
import { composeMessage, splitTranscriptAttachments } from "@/lib/composer-attachments";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { imeComposing, sendsMessage, useSendKey } from "@/lib/send-key";
import type { userBubbleStyle } from "@/lib/user-bubble-tone";
import { SIMPLE_BUBBLE_MAX, SIMPLE_USER_BUBBLE } from "./chat-bubble";

export function BubbleEditor({
  initial,
  onCancel,
  onSubmit,
  onChange,
  editDraft,
  bubbleStyle,
}: {
  initial: string;
  onCancel: () => void;
  onSubmit: (text: string) => void;
  onChange?: (text: string) => void;
  editDraft?: RefObject<string | null>;
  bubbleStyle?: ReturnType<typeof userBubbleStyle>;
}) {
  const simple = !useAdvancedMode();
  const { display, attachments } = useMemo(() => {
    const cited = splitTranscriptCitations(initial);
    const { display, images, files } = splitTranscriptAttachments(cited.display);
    return { display, attachments: [
      ...cited.citations,
      ...images.map((image) => ({ ...image, kind: "image" as const })),
      ...files.map((file) => ({ ...file, kind: "file" as const })),
    ] };
  }, [initial]);
  const [draft, setDraft] = useState(editDraft?.current ?? display);
  const sendKey = useSendKey();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const submit = () => {
    const text = composeMessage(draft, attachments);
    if (text) onSubmit(text);
  };
  return (
    <div
      data-chat-bubble={simple ? "simple" : ""}
      className={cn(
        "w-full",
        simple ? cn(SIMPLE_BUBBLE_MAX, SIMPLE_USER_BUBBLE, "py-2") : "max-w-[min(var(--chat-bubble-max),var(--chat-bubble-pct))] rounded-2xl border border-hairline/40 bg-bubble-user px-4 py-3",
        editDraft && "rounded-4xl",
        bubbleStyle && "user-bubble-colored",
      )}
      style={bubbleStyle}
    >
      {attachments.map((item, index) => <div key={index} className="truncate text-sm">
        {item.kind === "citation" ? item.quote : item.name}
      </div>)}
      <textarea
        ref={ref}
        dir="auto"
        aria-label={t("chat.editMessage")}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (editDraft) editDraft.current = e.target.value;
          onChange?.(composeMessage(e.target.value, attachments));
        }}
        onKeyDown={(e) => {
          if (imeComposing(e.nativeEvent)) return;
          if (sendsMessage(e.nativeEvent, sendKey)) {
            e.preventDefault();
            submit();
          }
          if (e.key === "Escape") onCancel();
        }}
        rows={Math.min(10, Math.max(2, draft.split("\n").length))}
        className={cn("w-full resize-none bg-transparent text-ink focus:outline-none", editDraft ? "chat-text text-[15px]" : simple ? "leading-[22px]" : "text-[15px] leading-relaxed")}
      />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        {editDraft && <span className="me-auto text-xs text-ink-secondary">{t("chat.editVersions")}</span>}
        <button
          onClick={onCancel}
          className="rounded-full px-3 py-1 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={submit}
          disabled={!draft.trim() && !attachments.length}
          className="rounded-full bg-accent px-3 py-1 text-[13px] font-medium text-white disabled:opacity-40"
        >
          {editDraft ? t("chat.editResend") : t("chat.send")}
        </button>
      </div>
    </div>
  );
}
