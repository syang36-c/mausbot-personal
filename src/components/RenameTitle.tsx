import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { Pencil } from "lucide-react";

import { nextRename } from "@/lib/rename";
import { imeComposing } from "@/lib/send-key";
import { cn } from "@/lib/cn";
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile";

export function RenameTitle({
  value,
  onCommit,
  onEditingChange,
  onActivate,
  showEditButton = false,
  editable = true,
  compact = false,
  editRequest = 0,
  startEditing = false,
  thread = false,
  title,
  className,
  editButtonClassName,
  inputClassName,
}: {
  value: string;
  onCommit: (next: string) => void;
  onEditingChange?: (editing: boolean) => void;
  onActivate?: () => void;
  showEditButton?: boolean;
  /** False: the name is shown and opens `onActivate`, with no way to rename it here (a My Cloud bot open in place). */
  editable?: boolean;
  compact?: boolean;
  editRequest?: number;
  /** Mounts straight into the field, for a caller that shows the field only while renaming. */
  startEditing?: boolean;
  thread?: boolean;
  title?: string;
  className?: string;
  editButtonClassName?: string;
  inputClassName?: string;
}) {
  const [editing, setEditing] = useState(startEditing && editable);
  const [draft, setDraft] = useState(value);
  const handledRequest = useRef(editRequest);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  const setMode = (next: boolean) => {
    setEditing(next);
    onEditingChange?.(next);
  };

  useEffect(() => {
    if (editRequest === handledRequest.current) return;
    handledRequest.current = editRequest;
    if (editRequest === 0 || !editable) return;
    setDraft(value);
    setMode(true);
  }, [editRequest]);

  const finish = (save: boolean) => {
    const next = save ? nextRename(value, draft) : null;
    setMode(false);
    if (next) onCommit(next);
    else setDraft(value);
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        dir={thread ? "auto" : undefined}
        maxLength={thread ? 80 : BOT_PROFILE_LIMITS.name}
        aria-label={t(thread ? "task.renameAria" : "rename.aria")}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (imeComposing(event.nativeEvent)) { event.stopPropagation(); return; }
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          const row = compact && event.currentTarget.closest<HTMLElement>("[data-sidebar-bot-row]");
          const owner = thread && event.currentTarget.closest<HTMLElement>("[data-chathead-pill], [data-tab-id]");
          finish(event.key === "Enter");
          if (owner) requestAnimationFrame(() => {
            (owner.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? owner).focus({ preventScroll: true });
          });
          if (row) requestAnimationFrame(() => {
            if (document.activeElement === document.body) row.focus({ preventScroll: true });
          });
        }}
        className={cn("min-w-0 bg-transparent text-ink focus:outline-none", inputClassName)}
      />
    );
  }

  const startRename = (event: { preventDefault(): void; stopPropagation(): void }) => {
    if (!editable) return;
    event.preventDefault();
    event.stopPropagation();
    setDraft(value);
    setMode(true);
  };

  if (showEditButton) {
    return (
      <span className="flex min-w-0 items-center gap-0.5">
        {onActivate ? (
          <button
            type="button"
            onClick={onActivate}
            aria-label={t("chat.openProfileAria", { name: value })}
            className={cn("min-w-0 truncate text-left", className)}
            title={t("chat.openProfile")}
          >
            {value}
          </button>
        ) : (
          <span className={cn("min-w-0 truncate", className)}>{value}</span>
        )}
        {editable && <button
          type="button"
          onClick={startRename}
          aria-label={t("rename.named", { name: value })}
          title={t("rename.agent")}
          className={cn("flex size-10 shrink-0 items-center justify-center rounded text-ink-secondary opacity-70 hover:bg-raised hover:text-ink hover:opacity-100", editButtonClassName)}
        >
          <Pencil size={12} />
        </button>}
      </span>
    );
  }

  return (
    <span
      className={className}
      title={title ?? t("rename.doubleClick")}
      tabIndex={compact ? -1 : 0}
      role={compact ? undefined : "button"}
      aria-label={compact ? undefined : t("rename.named", { name: value })}
      onDoubleClick={startRename}
      onKeyDown={(event) => {
        if (!imeComposing(event.nativeEvent) && (event.key === "Enter" || event.key === " ")) {
          startRename(event);
        }
      }}
    >
      {value}
    </span>
  );
}
