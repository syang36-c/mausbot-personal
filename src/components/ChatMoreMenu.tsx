import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { Bug, Copy, Download, Gauge, GraduationCap, List, ListChecks, Monitor, MoreHorizontal, Pin, PinOff, RotateCcw, Search, SquarePen, Star, UserPlus, UserRound, Users } from "lucide-react";
import { currentTaskBot, openBotThread, visibleMessages, type Bot } from "@/state/store";
import { skillReviewEnabled } from "@/lib/feature-flags";
import { useAdvancedMode } from "@/lib/interface-mode";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { useShowThreads } from "@/lib/thread-preferences";
import { requestChatFind, useChatFindOpen } from "@/lib/chat-find";
import { usageSummary } from "@/lib/chat-usage-summary";
import {
  copyTranscriptToClipboard,
  downloadMarkdownTranscript,
  slugifyTranscriptFilename,
} from "@/lib/export-transcript";
import { conversationTranscript } from "@/lib/conversation-transcript";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { localizedTaskTitle } from "@/lib/task-title";
import { pendingTabId } from "./thread-tabs";
import { useContextAction } from "./ContextWarning";
import { ELEVATED_CONTROL, ELEVATED_HOVER, ELEVATED_OPEN } from "./elevated";
import { ShortcutHint } from "./ShortcutHint";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { MainThreadMark } from "./SidebarRowMarkers";
import { isArchived, mainThreadFirst, orderedThreadList, threadRowActions } from "./SidebarThreadRow";
import { openBotSettings } from "./bot-panel/panel-link";
import { ShareBotButton, useTeamName } from "./bot-access/ShareBotButton";
import { useConversationSide } from "./TeamSideSwitch";
import { tasksOfSide } from "@/state/team-side";
import { openConversationDialog, shareChoices } from "./conversation-share/conversation-share";
import { PUBLISH_ITEM, usePublishItem } from "./publish-template";
import { api } from "@/state/api";
import { isPlaceId } from "@/lib/place-chat";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** One item list for the chat's ⋯ menu wherever it sits; it lists the threads whenever the sidebar hides them. The
 * Simple bot panel draws the same items as rows, and its Share button holds Publish and the two that export. */
function useChatMoreItems(profile: Bot, { phoneHeader, desktopAdvanced = false, inForkPanel = false, opening = false }: {
  phoneHeader?: boolean; desktopAdvanced?: boolean; inForkPanel?: boolean; opening?: boolean;
} = {}) {
  const bot = useMemo(() => currentTaskBot(profile), [profile]);
  const messages = useMemo(() => visibleMessages(bot), [bot]);
  const state = useStoreSelector((s) => ({
    activityOpen: s.activityOpen, computerOpen: s.computerOpen && !(desktopAdvanced && s.forkPanel),
    inspectorOpen: s.inspectorOpen && !(desktopAdvanced && s.forkPanel), instances: s.instances,
  }), sameFields), dispatch = useStoreDispatch();
  const advanced = useAdvancedMode();
  const showThreads = useShowThreads();
  const findOpen = useChatFindOpen(bot.threadId);
  const switching = desktopAdvanced && !!pendingTabId(bot);
  const readOnly = desktopAdvanced && bot.yourAccess === "view";
  const [copyStatus, setCopyStatus] = useState<"copying" | "copied" | "failed" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const copyId = useRef(0);
  const resetCopy = () => {
    copyId.current++;
    setCopyStatus((status) => status === "copying" ? status : null);
  };
  const onOpenChange = (open: boolean) => { if (!open && desktopAdvanced) resetCopy(); };
  useEffect(() => {
    if (desktopAdvanced) resetCopy();
  }, [desktopAdvanced, bot.messages, bot.activeLeafId, switching]);
  useEffect(() => {
    if (!desktopAdvanced || !copyStatus || copyStatus === "copying") return;
    const timer = setTimeout(resetCopy, 2500);
    return () => clearTimeout(timer);
  }, [copyStatus, desktopAdvanced]);
  const reviewOn = useStoreSelector((s) => skillReviewEnabled(s.config));
  const [review, setReview] = useState<{ state: "running" | "applied" | "nothing" | "queued" | "failed"; count?: number } | null>(null);
  const reviewNow = () => {
    setReview({ state: "running" });
    void api<{ state: string; applied: string[] }>(`/api/bots/${profile.id}/skill-review`, { method: "POST", body: JSON.stringify({ threadId: bot.threadId }) })
      .then((report) => setReview(report.state === "applied" ? { state: "applied", count: report.applied.length }
        : report.state === "queued" || report.state === "deferred" ? { state: "queued" } : report.state === "nothing" ? { state: "nothing" } : { state: "failed" }))
      .catch(() => setReview({ state: "failed" }));
  };
  const remoteClient = window.ogb?.remoteClient?.active === true;
  // A bot of another place open in place: what this menu would show or open of this computer's own is left out.
  const placed = isPlaceId(profile.id);
  const usage = placed ? null : usageSummary(bot, state.instances);
  const hasMessages = messages.length > 0;
  const contextAction = useContextAction();
  const atFreshStart = messages.at(-1)?.compaction?.fresh === true;
  const side = useConversationSide(profile);
  const titleSwitcher = phoneHeader && !advanced;
  const threads = showThreads || titleSwitcher ? [] : mainThreadFirst(orderedThreadList((side ? tasksOfSide(profile, side) : profile.tasks ?? []).filter((task) => !task.routineRunId)), profile.mainThreadId);
  const openTask = profile.tasks?.find((task) => task.threadId === bot.threadId);
  const title = openTask?.title.trim() || bot.name;
  const transcript = () => conversationTranscript({ threadId: bot.threadId, hasMore: bot.hasMore, activeLeafId: bot.activeLeafId, title, messages, botName: bot.name, isGroup: false });
  const sharing = shareChoices(profile, openTask, Boolean(useTeamName()));
  const ownerOrAdmin = useOwnerOrAdmin();
  const canSetMain = !readOnly && !switching && ownerOrAdmin === true && !remoteClient && openTask !== undefined
    && !openTask.routineRunId && !openTask.private && !openTask.openedBy && !isArchived(openTask);
  const isMain = bot.threadId === profile.mainThreadId;
  const publishHere = usePublishItem(profile), publish = placed ? null : publishHere;
  const shareItems: SidebarMenuItem[] = readOnly || switching ? [] : [
    ...(publish ? [publish] : []),
    ...(sharing.team ? [{ key: "share-team", label: t("conversationShare.withTeam"), icon: <Users size={16} />,
      onSelect: () => openConversationDialog({ kind: "team", botId: profile.id, threadId: bot.threadId }) }] : []),
    ...(sharing.person ? [{ key: "share-person", label: t("conversationShare.withPerson"), icon: <UserPlus size={16} />,
      onSelect: () => openConversationDialog({ kind: "person", botId: profile.id, threadId: bot.threadId }) }] : []),
  ].map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item));
  const phoneItems: SidebarMenuItem[] = phoneHeader ? [
    {
      key: "profile",
      label: t("chat.openProfile"),
      icon: <UserRound size={16} />,
      onSelect: () => dispatch({ type: "toggleSettings", open: true }),
    },
  ] : [];
  const phoneScreen: SidebarMenuItem[] = phoneHeader ? [
    {
      key: "computer",
      label: t("chat.computer"),
      icon: <Monitor size={16} />,
      active: state.computerOpen,
      onSelect: () => dispatch({ type: "toggleComputer" }),
    },
  ] : [];
  const items: SidebarMenuItem[] = [
    ...phoneItems,
    {
      key: "find",
      label: t("chat.find"),
      icon: <Search size={16} />,
      active: findOpen,
      disabled: switching,
      trailing: <ShortcutHint id="find-conversation" />,
      onSelect: () => requestChatFind(bot.threadId),
    },
    ...phoneScreen,
    ...(readOnly || titleSwitcher || showThreads || side === "team" ? [] : [{
      key: "new-thread",
      heading: t("task.list"),
      separatorBefore: true,
      label: t("task.newShort"),
      icon: <SquarePen size={16} />,
      trailing: <ShortcutHint id="new-thread" />,
      onSelect: () => dispatch({ type: "newTask", botId: profile.id }),
    } satisfies SidebarMenuItem]),
    // With one thread there is nothing to switch to.
    ...(threads.length < 2 ? [] : [{
      key: "threads",
      ...(side === "team" ? { heading: t("task.list"), separatorBefore: true } : {}),
      label: t("task.switch"),
      icon: <List size={16} />,
      value: String(threads.length),
      submenu: threads.map((task) => ({
        key: `thread:${task.threadId}`,
      label: localizedTaskTitle(task.title || t("task.newShort")),
        active: task.threadId === bot.threadId,
        trailing: task.threadId === profile.mainThreadId ? <MainThreadMark threadTitle={localizedTaskTitle(task.title || t("task.newShort"))} /> : undefined,
        onSelect: () => openBotThread(dispatch, profile, task.threadId),
      })),
      onSelect: () => {},
    } satisfies SidebarMenuItem]),
    ...(readOnly ? [] : [{
      key: "start-fresh",
      label: t("chat.startFresh"),
      icon: <RotateCcw size={16} />,
      disabled: bot.busy || contextAction.pending || !hasMessages || atFreshStart || (desktopAdvanced ? switching : Boolean(bot.switchingTo)),
      title: t(bot.busy ? "contextWarning.busy" : "chat.startFresh.hint"),
      trailing: <ShortcutHint id="start-fresh" />,
      onSelect: () => contextAction.run(`/api/bots/${profile.id}/start-fresh`, { threadId: bot.threadId }),
    } satisfies SidebarMenuItem]),
    ...(!readOnly && reviewOn && !placed ? [{
      key: "review-now",
      label: t("chat.reviewNow"),
      icon: <GraduationCap size={16} />,
      disabled: switching || !hasMessages || review?.state === "running",
      title: t("chat.reviewNow.hint"),
      keepOpen: true,
      trailing: review && <span role="status" className="text-[11px] text-ink-secondary">{t(`chat.reviewNow.${review.state}`, { count: review.count ?? 0 })}</span>,
      onSelect: reviewNow,
    } satisfies SidebarMenuItem] : []),
    ...(canSetMain ? [{
      key: "set-main",
      label: t("sidebar.bot.simple.setMainThread"),
      icon: <Star size={16} />,
      disabled: isMain,
      title: isMain ? t("sidebar.bot.simple.isMainThread") : undefined,
      onSelect: () => threadRowActions(profile.id, dispatch).onSetMain({ threadId: bot.threadId }),
    } satisfies SidebarMenuItem] : []),
    ...(!titleSwitcher && openTask && !placed && !(desktopAdvanced ? switching : bot.switchingTo) && profile.yourAccess !== "view" ? [{
      key: "pin-thread",
      label: t(openTask.pinned === true ? "chat.unpinThread" : "chat.pinThread"),
      icon: openTask.pinned === true ? <PinOff size={16} /> : <Pin size={16} />,
      onSelect: () => threadRowActions(profile.id, dispatch).onPin(openTask, openTask.pinned !== true),
    } satisfies SidebarMenuItem] : []),
    ...shareItems,
    {
      key: "copy",
      heading: t(desktopAdvanced ? "chat.export.label" : "chat.export.heading"),
      separatorBefore: true,
      label: t("chat.export.copy"),
      icon: <Copy size={16} />,
      disabled: !hasMessages || switching || copyStatus === "copying",
      keepOpen: true,
      trailing: copyStatus && <span role="status" className="text-[11px] text-ink-secondary">{t(copyStatus === "copying" ? "chat.export.copying" : copyStatus === "copied" ? "chat.export.copied" : "chat.export.copyFailed")}</span>,
      onSelect: async () => {
        const request = ++copyId.current;
        if (desktopAdvanced) setCopyStatus("copying");
        const ok = await copyTranscriptToClipboard(transcript()).catch(() => false);
        setCopyStatus(request !== copyId.current ? null : ok ? "copied" : "failed");
      },
    },
    {
      key: "download",
      label: t("chat.export.download"),
      icon: <Download size={16} />,
      disabled: !hasMessages || switching || downloading,
      keepOpen: desktopAdvanced && bot.hasMore,
      trailing: downloading && <span role="status" className="text-[11px] text-ink-secondary">{t("chat.export.downloading")}</span>,
      onSelect: () => {
        const content = transcript();
        const save = (markdown: string) => downloadMarkdownTranscript(slugifyTranscriptFilename(title), markdown);
        if (typeof content === "string") save(content);
        else {
          if (desktopAdvanced) setDownloading(true);
          void content.then(save)
            .catch((cause) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }))
            .finally(() => setDownloading(false));
        }
      },
    },
    ...(usage ? [{
      key: "usage",
      label: t("chat.usage.menu"),
      icon: <Gauge size={16} />,
      separatorBefore: true,
      trailing: <span title={usage.detail} data-testid="usage-chip" className="tabular-nums text-[12px] text-ink-secondary">{usage.short}</span>,
      onSelect: () => advanced ? openBotSettings(dispatch, "usage") : dispatch({ type: "toggleAppSettings", open: true, section: "usage" }),
    } satisfies SidebarMenuItem] : []),
    ...(remoteClient ? [] : [{
      key: "activity",
      label: t("activity.panel.title"),
      icon: <ListChecks size={16} />,
      active: state.activityOpen,
      separatorBefore: !usage,
      onSelect: () => dispatch({ type: "toggleActivity" }),
    } satisfies SidebarMenuItem, ...(placed ? [] : [{
      key: "inspector",
      label: t(inForkPanel ? "chat.openForkInspector" : "chat.inspector"),
      wrap: inForkPanel,
      disabled: switching || opening,
      icon: <Bug size={16} />,
      active: !inForkPanel && state.inspectorOpen,
      // Simple mode keeps Activity and Inspector together, as the panel's menu draws them.
      separatorBefore: advanced,
      onSelect: () => dispatch(inForkPanel
        ? { type: "switchTask", botId: bot.id, threadId: bot.threadId, openPanel: "inspector" }
        : { type: "toggleInspector" }),
    } satisfies SidebarMenuItem])]),
  ];
  return { items, onOpenChange, computerOpen: state.computerOpen, switching, on: findOpen || (!inForkPanel && (state.inspectorOpen || state.activityOpen)) };
}

function RoundChatMoreMenu({ bot, phoneHeader }: { bot: Bot; phoneHeader: boolean }) {
  const { items, on } = useChatMoreItems(bot, { phoneHeader });
  const advanced = useAdvancedMode();
  return (
    <SidebarPopoverMenu
      items={items}
      ariaLabel={t("chat.more")}
      triggerClassName="rounded-full"
      triggerTitle={t("chat.more")}
      renderTrigger={({ open }) => (
        <span
          data-testid="chat-more"
          className={cn(
            "flex size-9 items-center justify-center rounded-full",
            advanced ? "bg-raised/50 transition-colors hover:bg-raised" : cn(ELEVATED_CONTROL, ELEVATED_HOVER, open && ELEVATED_OPEN),
            "max-md:size-9 max-md:border max-md:border-hairline max-md:bg-card",
            open || on ? "text-accent" : "text-ink",
          )}
        >
          <MoreHorizontal size={16} />
        </span>
      )}
    />
  );
}

/**
 * The chat's ⋯ menu as a round button, for a spot outside the chat such as the bot panel's top bar: find in
 * conversation (opens the chat's find bar), threads the sidebar hides, share, usage, activity and the inspector.
 */
export function ChatMoreMenu({ bot, phoneHeader = false }: { bot: Bot; phoneHeader?: boolean }): JSX.Element {
  // Keyed by thread so a "Copied" note never follows the panel into another conversation.
  return <RoundChatMoreMenu key={bot.threadId} bot={bot} phoneHeader={phoneHeader} />;
}

export const EXPORT_ITEMS = ["copy", "download"];

/** The Share button's items: Publish, then this conversation copied or downloaded. */
const exportItems = (items: SidebarMenuItem[]): SidebarMenuItem[] => [
  ...items.filter((item) => item.key === PUBLISH_ITEM).map((item) => ({ ...item, separatorBefore: false })),
  ...items.filter((item) => EXPORT_ITEMS.includes(item.key)).map((item, index) => ({
    ...item, heading: undefined, separatorBefore: index === 0, label: t(item.key === "copy" ? "chat.export.copyConversation" : "chat.export.downloadConversation"),
  })),
];

/** The ⋯ in a team bot's Share dialog: Publish, and this conversation copied or downloaded. */
export function ExportMore({ bot, desktopAdvanced }: { bot: Bot; desktopAdvanced?: boolean }) {
  const { items, onOpenChange } = useChatMoreItems(bot, { desktopAdvanced });
  return (
    <SidebarPopoverMenu items={exportItems(items)} onOpenChange={onOpenChange} ariaLabel={t("chat.more")} align="end" triggerTitle={t("chat.more")}
      triggerClassName="flex shrink-0 rounded-md p-1.5 text-ink-secondary hover:bg-ink/[0.06] hover:text-ink aria-expanded:bg-ink/[0.06]"
      renderTrigger={() => <MoreHorizontal size={16} aria-hidden="true" />} />
  );
}

export function ChatHeaderMenu({ bot, inForkPanel = false, opening, onComputer, computerLabel }: {
  bot: Bot;
  inForkPanel?: boolean;
  opening?: boolean;
  onComputer?: (opener: HTMLElement, keyboard: boolean) => void;
  computerLabel?: string;
}): JSX.Element {
  const phone = useMediaQuery(PHONE_LAYOUT);
  const desktopAdvanced = useAdvancedMode() && !phone;
  const { items, on, onOpenChange, computerOpen, switching } = useChatMoreItems(bot, { desktopAdvanced, opening, inForkPanel: desktopAdvanced && inForkPanel });
  const trigger = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  const hasComputer = Boolean(onComputer);
  useEffect(() => {
    if (!hasComputer) return;
    const button = trigger.current?.closest("[data-chathead-controls]")?.querySelector<HTMLElement>('[data-tour="computer"]');
    if (!button) return;
    const observer = new ResizeObserver(() => setCompact(getComputedStyle(button).display === "none"));
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasComputer]);
  if (compact && onComputer) {
    items.splice(1, 0, {
      key: "computer", label: computerLabel ?? t("chat.computer"), icon: <Monitor size={16} />,
      active: !inForkPanel && computerOpen, disabled: switching, wrap: inForkPanel,
      onSelect: () => onComputer(trigger.current!.closest("button")!, document.activeElement?.matches(":focus-visible") === true),
    });
  }
  return (
    <SidebarPopoverMenu
      items={items}
      ariaLabel={t("chat.more")}
      onOpenChange={onOpenChange}
      {...(desktopAdvanced ? { align: "end" as const } : { openOnHover: true, placement: "below" as const })}
      renderTrigger={({ open }) => (
        <span ref={trigger}
          data-testid="chat-more"
          className={cn(
            "flex size-9 items-center justify-center rounded-full transition-colors hover:bg-ink/[0.06]",
            open || on ? "text-accent" : "text-ink-secondary hover:text-ink",
          )}
          title={t("chat.more")}
        >
          <MoreHorizontal size={16} />
        </span>
      )}
    />
  );
}

const PANEL_THREAD_ITEMS = ["find", "start-fresh", "set-main", "share-team", "share-person", "usage", "activity", "inspector"];

const startsGroup = (items: SidebarMenuItem[]) => items.map((item, index) => ({ ...item, heading: undefined, separatorBefore: index === 0 }));

/** The bot panel's one ⋯: this bot's settings, this thread's actions, then Publish and this thread copied or downloaded. */
export function PanelMoreMenu({ bot, className, place = "home" }: PanelMoreProps): JSX.Element {
  const team = useTeamName();
  const menu = <PanelMoreSheet key={bot.threadId} bot={bot} className={className} place={place} />;
  if (!team) return menu;
  const share = <ShareBotButton bot={bot} className={className} headerMenu={<ExportMore key={bot.threadId} bot={bot} />} />;
  // The first page reads gear, ⋯, Share from its start edge; an inner page's header ends on ⋯.
  return place === "home" ? <>{menu}{share}</> : <>{share}{menu}</>;
}

/** `home`: a round button at the panel's start, opening from that edge. `page`: an inner page's header button at its end,
 * opening from the end edge. */
type PanelMorePlace = "home" | "page";
type PanelMoreProps = { bot: Bot; className: string; place?: PanelMorePlace };

// Bot settings is the gear beside this menu in the panel's header, not an item in it.
function PanelMoreSheet({ bot, className, place }: PanelMoreProps): JSX.Element {
  const home = place === "home";
  const { items } = useChatMoreItems(bot);
  const thread = PANEL_THREAD_ITEMS.flatMap((key) => items.filter((item) => item.key === key));
  const sheet = [...startsGroup(thread), ...startsGroup(exportItems(items))].map((item, index) => index === 0 ? { ...item, separatorBefore: false } : item);
  return (
    <SidebarPopoverMenu
      items={sheet}
      ariaLabel={t("chat.more")}
      align={home ? "start" : "end"}
      triggerClassName={home ? "rounded-full" : "rounded-lg"}
      triggerTitle={t("chat.more")}
      renderTrigger={({ open }) => (
        <span data-panel-share data-panel-more className={cn(className, open && (home ? ELEVATED_OPEN : "bg-ink/[0.08] text-ink"))}>
          <MoreHorizontal size={16} aria-hidden="true" />
        </span>
      )}
    />
  );
}
