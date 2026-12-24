import { Inbox } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { closeInbox, openInbox, useInboxPanel, useInboxSupport, useInboxView } from "@/state/inbox";
import { useStoreSelector } from "@/state/store-select";
import { useTeamPeople } from "@/state/team-people";
import { forYouCount, inboxFixes } from "./inbox/inbox-view";
import { botMark, markOf, roomMark, type Mark } from "@/lib/sidebar-attention";
import { CornerMark, StatusMark } from "./StatusMark";

/** An icon in Advanced's top bar, sized as its + button. */
export const TOP_BAR_ICON = "flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

type InboxEntry = { count: number; needs: boolean; label: string; open: boolean; toggle: () => void };

function useInboxEntry(onOpened?: () => void): InboxEntry | null {
  const support = useInboxSupport();
  const view = useInboxView();
  const team = useTeamPeople();
  const { open } = useInboxPanel();
  const count = forYouCount(view) + inboxFixes(team?.needsYou, view).length;
  const threadNeeds = useStoreSelector((state) => state.bots.some((bot) => !bot.hidden && botMark(bot) === "needs")
    || state.groups.some((group) => !group.dm && roomMark(group, state.bots) === "needs"));
  if (support === "no") return null;
  const needs = count > 0 || threadNeeds;
  const label = count > 0 ? t("inbox.row.count", { count }) : needs ? `${t("inbox.panel.title")}, ${t("sidebar.preview.waiting")}` : t("inbox.panel.title");
  const toggle = () => {
    if (open) closeInbox();
    else { openInbox(); onOpened?.(); }
  };
  return { count, needs, label, open, toggle };
}

const entryMark = (entry: InboxEntry, running: boolean): Mark => markOf({ needs: entry.needs, working: running });

function InboxIconButton({ entry, className, iconSize, running }: { entry: InboxEntry; className: string; iconSize: number; running: boolean }) {
  const { count, label, open, toggle } = entry;
  return (
    <button type="button" data-sidebar-inbox={count} aria-label={label} title={label} aria-pressed={open} onClick={toggle} className={className}>
      <Inbox size={iconSize} aria-hidden="true" />
      <CornerMark mark={entryMark(entry, running)} label="" />
    </button>
  );
}

/** Inbox as one of Simple's top icons, in the look `className` gives it: and its mark. */
export function SidebarInboxButton({ className, iconSize, running }: { className: string; iconSize: number; running: boolean }) {
  const entry = useInboxEntry();
  if (!entry) return null;
  return <InboxIconButton entry={entry} className={cn("relative", className, entry.open && "bg-ink/[0.06] text-ink")} iconSize={iconSize} running={running} />;
}

export function SidebarInboxRow({ icons, top = false, large, running, onOpened }: {
  icons: boolean;
  /** An icon in the sidebar's top bar, sized as its + button. */
  top?: boolean;
  /** Simple's row, sized as its bots' rows are. */
  large: boolean;
  running: boolean;
  onOpened?: () => void;
}) {
  const entry = useInboxEntry(onOpened);
  if (!entry) return null;
  if (top) {
    return <InboxIconButton entry={entry} iconSize={16} running={running}
      className={cn("relative", TOP_BAR_ICON, entry.open && "bg-ink/[0.08] text-ink")} />;
  }
  if (icons) {
    return <InboxIconButton entry={entry} iconSize={20} running={running}
      className={cn("relative mx-auto mb-1 flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus", entry.open && "bg-raised text-ink")} />;
  }
  const { count, label, open, toggle } = entry;
  return (
    <div className="px-3 pb-1">
      <button type="button" data-sidebar-inbox={count} aria-label={label} title={label} aria-pressed={open} onClick={toggle}
        className={cn("flex w-full min-w-0 items-center gap-2.5 rounded-xl p-2 text-start outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-accent/60")}>
        <span className={cn("grid shrink-0 place-items-center rounded-full", open ? "bg-ink/[0.16] text-ink" : "bg-raised text-ink-secondary", large ? "size-9" : "size-8")}>
          <Inbox size={16} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-ink">{t("inbox.panel.title")}</span>
        <StatusMark mark={entryMark(entry, running)} label="" />
      </button>
    </div>
  );
}
