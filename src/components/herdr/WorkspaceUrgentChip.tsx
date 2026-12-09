import { useMemo, useRef, useState } from "react";
import { BellDot, CircleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import type { AppState } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { MENU_SHEET } from "@/components/menu-recipe";
import { useMenuMotion } from "@/components/MenuMotion";
import {
  attentionJump, attentionOwnerName, AttentionThreadRows, crossBotAttentionThreads, type AttentionThread,
} from "@/components/SidebarBotActivity";

/** What the spaces view hides that the person still has to see: a bot or room conversation that waits on them, then
 * one with a reply they have not read. A thread still at work is not news yet. */
export function urgentThreads(entries: readonly AttentionThread[]): AttentionThread[] {
  const waiting = entries.filter((entry) => entry.task.activity === "waiting-on-you");
  const unread = entries.filter((entry) => entry.task.activity !== "waiting-on-you" && entry.task.unread === true
    && !entry.task.busy && entry.task.activity !== "working" && !entry.task.queued);
  return [...waiting, ...unread];
}

const pick = (state: AppState) => ({ bots: state.bots, pendingQueued: state.pendingQueued, groups: state.groups, config: state.config });

function useUrgent(enabled = true) {
  const state = useStoreSelector(pick, sameFields);
  const entries = useMemo(() => enabled ? urgentThreads(crossBotAttentionThreads(state.bots, state.pendingQueued, undefined, state.groups)) : [],
    [enabled, state.bots, state.pendingQueued, state.groups]);
  return { state, entries };
}

/** The bots tab's mark while a bot or room conversation needs the person: "waiting" outranks "unread". Off (and not
 * computed) while the bots tab itself is open. */
export function useUrgentMark(enabled: boolean): "waiting" | "unread" | null {
  const first = useUrgent(enabled).entries[0];
  return first ? first.task.activity === "waiting-on-you" ? "waiting" : "unread" : null;
}

/** The tab strip's notice of bot and room conversations, so the spaces view never hides one that needs the person. */
export function WorkspaceUrgentChip() {
  const { state, entries } = useUrgent(), dispatch = useStoreDispatch();
  const [open, setOpen] = useState(false);
  const motion = useMenuMotion(open);
  const box = useRef<HTMLDivElement>(null);
  usePopoverDismiss(open, box, () => setOpen(false));
  const first = entries[0];
  if (!first) return null;
  const waiting = first.task.activity === "waiting-on-you";
  const Icon = waiting ? CircleAlert : BellDot;
  const label = `${t("needsYou.title")}: ${attentionOwnerName(first)} · ${first.task.title}`;
  return (
    <div ref={box} className="relative">
      <button
        type="button" data-workspace-urgent={waiting ? "waiting" : "unread"} title={label} aria-label={entries.length > 1 ? `${label} (+${entries.length - 1})` : label}
        onClick={() => entries.length === 1 ? attentionJump(dispatch, first, state) : setOpen((value) => !value)}
        className={cn("flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium transition-colors hover:bg-card",
          waiting ? "border-warning/40 bg-warning/10 text-warning" : "border-accent/35 bg-accent/10 text-ink")}
      >
        <Icon size={13} aria-hidden="true" className={cn("shrink-0", waiting ? "text-warning" : "text-accent")} />
        <span className="shrink-0">{attentionOwnerName(first)}</span>
        <span className="min-w-0 truncate font-normal text-ink-secondary">{first.task.title}</span>
        {entries.length > 1 && <span className="shrink-0 rounded-full bg-ink/[0.08] px-1.5 text-[11px] tabular-nums">+{entries.length - 1}</span>}
      </button>
      {motion.shown && (
        <div className={cn("absolute right-0 top-full z-40 mt-1 w-72 overflow-hidden", MENU_SHEET, motion.className)} {...motion.exitProps}>
          <div className="px-2 py-1 text-[13px] font-medium text-ink">{t("needsYou.title")}</div>
          <AttentionThreadRows inset unreadDot entries={entries} onJump={(entry) => { setOpen(false); attentionJump(dispatch, entry, state); }} />
        </div>
      )}
    </div>
  );
}
