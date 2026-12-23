import { groupDisplayName } from "@/lib/group-name";
import { OrganizationIdentity } from "./OrganizationIdentity";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch } from "react";
import { createPortal, flushSync } from "react-dom";
import { NoticeToast } from "./NoticeCard";
import { Archive, ChevronRight, Crown, FolderInput, FolderPlus, LayoutTemplate, Loader2, MessageSquarePlus, MoreHorizontal, Network, Phone, Pin, Plus, Search, SquarePen, Trash2, Users } from "lucide-react";
import { botPendingQueued, botRoutineRuns, sameBotRowProps, sidebarState } from "./sidebar-state"; import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select"; import { useStoreRef } from "@/state/store-ref"; import { sameDrawnBots } from "@/lib/drawn-bots";
import { api, formatTime, visibleMessages, currentTaskBot, botOpensTo, openBot, openThread, type AppState, type Bot, type BotProject, type Group, type InstanceInfo, type Message } from "@/state/store"; import type { Action } from "@/state/actions";
import { approvalModeFor } from "../../shared/approval-mode";
import { liveActivityLabel, sidebarMessage } from "@/lib/live-activity";
import { SidebarWorkingStep, workingThreadId } from "./SidebarWorkingStep"; import { FadeLine } from "./FadeLine";
import { openBotRow, openTaskRow } from "@/state/thread-navigation";
import { useTeamSide } from "@/state/team-side";
import { mayRename, useTeamPeople } from "@/state/team-people";
import { openRoomRow } from "@/lib/last-room-thread";

import { BotAvatar } from "./Avatar"; import { useMotionBeat } from "./mascot-beat";
import { BotEngineMark, BotModelBadge, botTooltip } from "./BotModelBadge"; import { SidebarBotRole } from "./BotRole";
import { stateForBot } from "@/lib/mascot";
import { cn } from "@/lib/cn";
import { searchMatchesThreads, useSearchDisclosure } from "@/lib/search-disclosure";
import { matchesTaskTitle } from "@/lib/task-title";
import { useHeldMenuMotion, useMenuMotion } from "./MenuMotion";
import { lastNonReceipt } from "@/lib/receipts";
import { botPreview, groupPreview, lastLine, waitingPreview } from "./sidebar-preview";
import { activeLocale, t } from "@/lib/i18n"; import { isBotHeld } from "@/lib/bot-pause";
import type { LocaleKey } from "@/locales";
import { ConfirmDialog } from "./ConfirmDialog";
import { BulkSelectFilters, ThreadListFooter, archiveThreadsInBulk, deleteThreadsInBulk, retitleThreadsInBulk, useBulkSelect } from "./BulkSelectBar";
import { SidebarThreadLabels, ThreadFoldChevron, useFillOnLabel } from "./SidebarThreadLabels";
import { RoomMark, StackedMauses } from "./StackedMauses";
import { LocalComputerAutoWarning } from "./LocalComputerAutoWarning";
import { useDesktopCapabilities, windowFramed } from "./DesktopCapabilities";
import { useDepartmentManageCheck, useDepartmentOpenCheck } from "@/lib/use-department-lead"; import { departmentRoomShown, openDepartmentRoom, SidebarDepartmentDialogs, TeamHubDefaultRow, type DefaultGroupRowDraw } from "./DefaultGroupRow"; import { ImportDialog, ShareTemplateDialog, TeamDialog, TeamLibraryPanel, TeamSettingsDialog } from "./lazy-screens";
import { SidebarNewChatPanel } from "./SidebarNewChatPanel";
import { RenameTitle } from "./RenameTitle";
import { BotProjectDialog, FolderActions, FolderIcon, navigateThreadMenu } from "./BotProjects";
import { NewTaskFolderDialog } from "./NewTaskFolderDialog";
import { GroupThreadList } from "./SidebarGroupThreadList";
import { RoomContextMenu } from "./SidebarRoomContextMenu";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { draggedFolder, FOLDER_DRAG_TYPE, moveFolder, placeFolder } from "@/lib/folder-order";
import { folderUnreadThreadIds, markFolderRead } from "@/lib/folder-read";
import { HelperThreadGroup, isArchived, isSnoozed, isWorking, orderedThreadList, partitionHelperThreads, stampClock, threadRecency, threadRowActions, useRelativeNow, useRevealedThreadRow, useSnoozeExpiry, visibleSidebarThreads } from "./SidebarThreadRow"; import { SidebarConversationRow } from "./SidebarConversationRow"; import { useSidebarThreadDrag } from "./SidebarThreadDrag";
import { SIDEBAR_MIN_WIDTH, setSidebarDensity, setSidebarFolderCollapsed, useSidebarCollapsedFolders, useSidebarDensity, usePinnedCircles, useUniversalPins, type SidebarDensity } from "@/lib/sidebar-preferences"; import { armEdge, disarmEdge, setEdgePin, toggleEdgePin, useEdgePull } from "@/lib/edge-pull"; import { KeepOpen } from "./EdgePull";
import { useOpenCurrentFolder } from "./sidebar-folder-reveal";
import {
  ATTENTION_SECTION_ID,
  BOT_CHATS_SECTION_ID,
  BOTS_SECTION_ID,
  CHANNELS_SECTION_ID,
  PINNED_SECTION_ID,
  TOOLS_SECTION_ID,
  UNREAD_SECTION_ID,
  partitionSidebarBots,
  partitionSidebarGroups,
  pinnedCircleThreadListVisible,
  sectionsInUse,
  sidebarBotRows,
  sidebarSectionLabel,
  userSectionId,
  userSectionName,
  withPrimaryTile,
  withUnreadSection,
} from "@/lib/sidebar-layout";
import { stepKey, type BotDropPlace } from "@/lib/sidebar-bot-drop";
import { BotDropLine, botRowDropClass, useSidebarBotDrag, type BotRowDrag } from "./SidebarBotDrag";
import { useSidebarRoomDrag } from "./SidebarRoomDrag";
import { useSidebarSections } from "./SidebarSections";
import { departmentNames, moveBotsToSection, useDepartmentOrder } from "./bot-sections";
import { sidebarSectionAttention } from "@/lib/sidebar-attention";
import { botListItemPointerIntent } from "@/lib/sidebar-selection";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarPhoneBar } from "./SidebarPhoneBar";
import { PhoneHero } from "./SidebarPhoneHero";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { GlassBar, GlassScrollFrame, GlassScroller } from "./GlassScrollFrame";
import { DesktopWorkspaceSwitcher, endCloudHowTo } from "./DesktopWorkspaceSwitcher"; import { PlaceTint } from "./PlaceTint"; import { ChromeRailToggle } from "./ChromeRailToggle";
import { useCloudOwner } from "./CloudOwner"; import { OtherPlaceLine } from "./OtherPlaceBots"; import { BotPlaceBadge, BotPlaceMark } from "./BotPlaceMark"; import { isPlacedBot, otherPlaceDispatch, placedLine, rowPlaceMark, useOneListHere, useOtherPlaceBots } from "@/lib/place-rows"; import { openPlacedMenu, PlacedBotMenuHost, PlacedRowActions } from "./PlacedBotMenu"; import { isPlaceId } from "@/lib/place-chat"; import { useOneList } from "./one-list-sidebar"; import { PlaceGroups, PlaceListTop, usePlaceList } from "./PlaceGroups"; const NO_SECTIONS: string[] = []; import type { BotHome } from "@/lib/places-together"; import { NewBotItems } from "./LivesOn";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { NeedsYouButton, OwnerPickerHost } from "./TeamOwner"; import { SidebarPeople } from "./SidebarPeople"; import { TodoEntry } from "./todos/TodoEntry"; import { KbEntry } from "./kb/KbEntry"; import { SidebarInboxButton, SidebarInboxRow, TOP_BAR_ICON } from "./SidebarInboxRow"; import { TeamSideSwitch, threadReadOnly, useTeamSideLists } from "./TeamSideSwitch"; import { SidebarActiveThreads } from "./SidebarActiveThreads"; import { setAttentionPinned, useAttentionPinned } from "./inbox/attention-pinned"; import { useInboxSupport } from "@/state/inbox";
import { TeamMenuItems } from "./SidebarTeamMenu";
import { MENU_ITEM, MENU_ITEM_SEPARATOR, MENU_SHEET } from "./menu-recipe";
import { ELEVATED_CONTROL } from "./elevated";
export { TeamMenuItems };
import { SidebarResizeHandle, useSidebarWidth } from "./SidebarResizeHandle";
import { SidebarPinnedArea } from "./SidebarPinnedArea";
import { PHONE_TOP_BUTTON, SIMPLE_DESK_BUTTON, SIMPLE_ROW_FOCUS, SIMPLE_TOP_BUTTON, SidebarIconsSearch, SidebarSearchPill, sidebarCorner, watchSidebarSelection } from "./SidebarSimpleTop"; import { departmentCardTint } from "./SidebarTeamColor";
import { imeComposing } from "@/lib/send-key";
import { reducedMotion } from "@/lib/onboarding";
import { isSidebarToggle } from "@/lib/keyboard-shortcuts";
import { SidebarRailSeparator, SimpleRailFooter } from "./SidebarSimpleRail";
import { useShowThreads } from "@/lib/thread-preferences";
import { useBotUnread } from "./unread-notice";
import { attentionHasRunningWork, attentionJump, crossBotAttentionThreads, hasCrossBotRunningWork, runningRoutineRun, SidebarBotActivity, sidebarBotActivityTasks, sidebarBotStatus } from "./SidebarBotActivity";
import { DROP_ZONE, SidebarTileGrid, useTileUnpinDrop } from "./SidebarTiles"; import { InvitePeopleMenuItem } from "./InvitePeople";
import { BotContextMenu } from "./SidebarBotMenu";
export { BotContextMenu };
import { AvatarActivityDot, AvatarCornerDot, RowDot, RowRole, RowStatusText, rowSecondLine, rowSelectedSurface, rowSurface } from "./SidebarRowMarkers";
import { SidebarAttentionPanel } from "./SidebarAttentionPanel";
import { useLiveMedia } from "@/lib/live-call-media";
import { LiveCallPill, liveBadgeFor } from "./LiveCallPill";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { useAdvancedMode } from "@/lib/interface-mode"; import { useRoomFeed } from "./room-feed/use-room-feed"; import { feedPreview, roomFeedShows } from "@/lib/room-feed";
import { myDefaultBot, someoneElsesDefaultBot, useViewerEmail, useWelcomingBot } from "@/lib/default-bot";
import { PinnedBotRoster, PinnedCircleThreadSection } from "./PinnedCircleThreads";
import { archiveBotWithNotice, currentArchivableBot, onArchiveNotice, type ArchiveNotice } from "./bot-archive";
import { ArchivedBotsPanel, botConfirmProps, type BotConfirmKind } from "./ArchivedBotsPanel"; import { MovedBotRows } from "./MoveToTeam"; import { MovedToMyCloudRow } from "./MoveToMyCloud"; import { MovedToPlaceRows } from "./MoveToPlace"; import { RowMoveLine, RowMoveNoteOf } from "./MoveTo";
import { NewRoomPanel, SearchResults } from "./lazy-views";
import { SectionPicker } from "./SidebarSectionPicker"; import { createSidebarSpaceResolver, SidebarAtelierTopPill, SidebarExternalAgents, SidebarExternalSessions, SidebarWorkspaceModeBar } from "./SidebarExternalAgents"; import { clearWorkspaceSelection, hasWorkspaceSelection, openNewProjectSessionDialog, useHasWorkspaceSelection, useSidebarWorkspaceMode } from "@/lib/external-agents-store";

export { PinnedBotCircle, PinnedCircleThreadPanel, PinnedCircleThreadSection } from "./PinnedCircleThreads";
export { ArchivedBotRow, ArchivedBotsPanel, archivedDeleteAllCopy, botConfirmCopy, type BotConfirmKind } from "./ArchivedBotsPanel";
import { roomDeleteCopy } from "./room-delete-copy"; export { roomDeleteCopy };

/** The centre of macOS's traffic lights (14px tall) with the window's frame off, where the window puts them at 16,16. */
export const MAC_TRAFFIC_LIGHT_CENTER_Y = 23;

const SECTION_LABEL_KEYS: Record<string, LocaleKey> = {
  [PINNED_SECTION_ID]: "sidebar.section.pinned",
  [UNREAD_SECTION_ID]: "sidebar.section.unread",
  [CHANNELS_SECTION_ID]: "sidebar.section.channels",
  [BOT_CHATS_SECTION_ID]: "sidebar.section.botChats",
  [BOTS_SECTION_ID]: "sidebar.section.bots",
};

function sectionLabel(id: string): string {
  const key = SECTION_LABEL_KEYS[id];
  return key ? t(key) : sidebarSectionLabel(id);
}

export interface MenuState {
  botId: string;
  x: number;
  y: number;
}

export function openBotContextMenu(onMenu: (menu: MenuState) => void, botId: string, event: React.MouseEvent) {
  event.preventDefault();
  onMenu({ botId, x: event.clientX, y: event.clientY });
}

export const GroupListItem = memo(function GroupListItem({ group, viewerEmail, density, query = "", onMenu, onOpen, onOpened }: {
  group: Group;
  viewerEmail?: string | null;
  density: SidebarDensity;
  query?: string;
  onOpened?: () => void;
  onMenu: (menu: { groupId: string; x: number; y: number }) => void; /** A default group nobody opened yet (DefaultGroupRow): what a click or New thread does. */ onOpen?: (newThread: boolean) => void;
}) {
  const store = useStoreRef(), { dispatch } = store;
  const bots = useStoreSelector((s) => s.bots, sameDrawnBots), instances = useStoreSelector((s) => s.instances);
  const advanced = useAdvancedMode(), feed = useRoomFeed(group);
  const extSelected = useHasWorkspaceSelection(), selected = useStoreSelector((s) => s.activeView === "chat" && s.selectedId === group.id) && !extSelected;
  const [threadsOpen, setThreadsOpen] = useSearchDisclosure(`group:${group.id}`, query ?? "", searchMatchesThreads(query ?? "", group.tasks), selected);
  const wasSelected = useRef(selected);
  useEffect(() => {
    if (selected && !wasSelected.current) setThreadsOpen(true);
    wasSelected.current = selected;
  }, [selected]);
  const hasThreadList = !feed && ((group.tasks?.length ?? 1) > 1 || Boolean(query));
  const expanded = !group.dm && threadsOpen && density !== "icons" && hasThreadList;
  const simpleRow = !advanced && density === "comfortable";
  const railTile = !advanced && density === "icons";
  const roomBusy = Boolean(group.busyBotId) || Boolean(group.working);
  const members = group.memberIds
    .map((id) => bots.find((b) => b.id === id))
    .filter((b): b is Bot => Boolean(b));
  const last = group.messages.at(-1), preview = group.description || (feed && feedPreview(group)) || groupPreview(group, bots, instances, advanced);
  return (
    <>
    <div className={cn("group relative", railTile && "mx-auto w-[54px]")}>
    <button
      data-sidebar-group-row={group.id}
      aria-current={selected && !expanded ? "page" : undefined}
      onClick={() => {
        if (onOpen) return onOpen(false);
        openRoomRow(dispatch, group, store.state(), viewerEmail);
        onOpened?.();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!onOpen) onMenu({ groupId: group.id, x: e.clientX, y: e.clientY });
      }}
      // The ContextMenu key's native event carries no useful coordinates.
      onKeyDown={(e) => {
        if (onOpen || (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10"))) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onMenu({ groupId: group.id, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      }}
      className={cn(
        "relative flex w-full items-center rounded-md text-left", SIMPLE_ROW_FOCUS,
        density === "icons" ? (railTile ? "h-[54px] justify-center" : "justify-center px-1 py-1.5") : simpleRow
          ? cn("gap-2.5 rounded-xl py-2 pr-2 group-hover:pr-9 group-focus-within:pr-9 max-md:pr-9 touch:pr-9 md:h-[54px] md:py-0", !group.dm && hasThreadList ? "pl-6" : "pl-2") : "gap-2 py-1.5 pl-6 pr-9",
        selected && !expanded ? rowSelectedSurface : "hover:bg-ink/[0.06]",
      )}
      title={density === "icons" ? groupDisplayName(group) : undefined}
      aria-label={density === "icons" ? groupDisplayName(group) : undefined}
    >
      {group.dm ? <StackedMauses members={members} density={railTile ? "comfortable" : density} large={simpleRow || railTile} /> : <RoomMark density={railTile ? "comfortable" : density} large={simpleRow || railTile} />}
      <div className={cn("min-w-0 flex-1", density === "icons" && "hidden")}>
        <div className={cn("flex items-baseline justify-between gap-2", simpleRow && "pr-7")}>
          <span className="truncate text-[14px] font-medium leading-5 text-ink">{groupDisplayName(group)}</span>
          {advanced && selected && last && !expanded && <span className="shrink-0 text-[12px] font-medium leading-4 text-ink-secondary">{formatTime(last.at)}</span>}
          {!simpleRow && expanded && group.unread && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label={t("task.unreadMany")} />}
          {simpleRow && !expanded && group.unread && <RowDot />}
        </div>
        {!expanded && (preview || group.unread) && <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] leading-[18px] text-ink-secondary">{preview}</span>
          {!simpleRow && group.unread && <span className="size-2 shrink-0 rounded-full bg-accent" />}
        </div>}
        {simpleRow && <RowStatusText unread={group.unread} />}
      </div>
      {density === "icons" && group.unread && (
        <span className={cn("absolute size-2 rounded-full border border-panel bg-accent", railTile ? "right-1 top-1" : "bottom-1.5 right-1.5")} />
      )}
    </button>
    {!group.dm && density !== "icons" && hasThreadList && <button type="button" aria-label={t(expanded ? "task.collapseNamed" : "task.expandNamed", { name: groupDisplayName(group) })} aria-expanded={expanded}
      onClick={() => setThreadsOpen((open) => !open)} className="absolute left-0.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-ink-secondary outline-none hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60">
      <ChevronRight aria-hidden="true" size={12} className={cn("transition-transform", expanded && "rotate-90")} />
    </button>}
    {!group.dm && density !== "icons" && <button type="button" disabled={roomBusy && !feed} aria-label={t("task.newShort")} title={t(roomBusy && !feed ? "task.newBusy" : "task.newShort")}
      onClick={() => { if (onOpen) return onOpen(true); setThreadsOpen(true); dispatch({ type: "newGroupTask", groupId: group.id }); }}
      className="pointer-events-none absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-ink-secondary opacity-0 hover:bg-raised hover:text-ink disabled:opacity-40 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-md:pointer-events-auto max-md:opacity-70 touch:pointer-events-auto touch:opacity-70 touch:disabled:opacity-40"><Plus size={16} /></button>}
    </div>
    {expanded && <GroupThreadList group={group} selected={selected} query={groupDisplayName(group).toLowerCase().includes(query.toLowerCase()) ? "" : query} />}
    </>
  );
});

const NO_FOLDERS: BotProject[] = [];

const RAIL_ROW = "[data-sidebar-bot-row][role=button]:not([data-sidebar-pinned-circle])";
const PANE_ROW = "[data-sidebar-thread-row], [data-sidebar-folder-label], [data-sidebar-helper-threads] > button, [data-thread-group] > button";

function useRowNavigation(root: React.RefObject<HTMLElement | null>, selector: string, enabled: boolean) {
  useLayoutEffect(() => {
    const list = root.current;
    if (!list || !enabled) return;
    let rows: HTMLElement[] = [];
    let current: HTMLElement | undefined;
    let parent: HTMLElement | null = null;
    let focused = false;
    const container = (row: HTMLElement) => row.closest("[data-sidebar-project], [data-sidebar-helper-threads], [data-thread-group]");
    const tab = (row: HTMLElement, index: number) => {
      if (row.tabIndex !== index) row.tabIndex = index;
      for (const action of row.parentElement?.children ?? []) {
        if ((action instanceof HTMLButtonElement || action instanceof HTMLAnchorElement) && action.tabIndex !== index) action.tabIndex = index;
      }
    };
    const rowOf = (target: EventTarget | null) => target instanceof HTMLElement ? rows.find(row => row.parentElement === target.parentElement) : undefined;
    const sync = () => {
      const old = current ? rows.indexOf(current) : -1;
      rows = [...list.querySelectorAll<HTMLElement>(selector)].filter(row => !row.matches(":disabled"));
      const lost = current && !rows.includes(current);
      const selected = rows.find(row => row.hasAttribute("aria-current"));
      if (lost) {
        const id = current?.dataset.sidebarThreadRow ?? current?.dataset.sidebarBotRow;
        const moved = id && rows.find(row => (row.dataset.sidebarThreadRow ?? row.dataset.sidebarBotRow) === id);
        current = moved || (parent?.getAttribute("aria-expanded") === "false" && rows.includes(parent) ? parent : rows[Math.min(old, rows.length - 1)]);
      }
      current = rowOf(document.activeElement) ?? (focused ? current : selected) ?? current ?? rows[0];
      rows.forEach(row => tab(row, row === current ? 0 : -1));
      if (lost && focused && document.activeElement === document.body && !list.closest("[hidden]")) current?.focus();
    };
    const focus = (event: FocusEvent) => {
      const row = rowOf(event.target);
      focused = !!row;
      if (!row) return;
      if (current && row !== current) tab(current, -1);
      current = row;
      tab(row, 0);
      parent = container(row)?.querySelector<HTMLElement>(selector) ?? null;
    };
    const blur = (event: FocusEvent) => { if (event.relatedTarget) focused = false; };
    const navigate = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || imeComposing(event)) return;
      const row = event.target as HTMLElement;
      const index = rows.indexOf(row);
      if (index < 0) return;
      const key = event.key;
      if (key === "ArrowLeft" || key === "ArrowRight") {
        if (selector !== PANE_ROW) return;
        const expand = (key === "ArrowRight") !== (getComputedStyle(list).direction === "rtl");
        if (row.hasAttribute("aria-expanded") && row.getAttribute("aria-expanded") !== String(expand)) row.click();
        else if (!expand) container(row)?.querySelector<HTMLElement>(selector)?.focus();
        else return;
      } else {
        const to = key === "Home" ? 0 : key === "End" ? rows.length - 1 : key === "ArrowDown" ? index + 1 : key === "ArrowUp" ? index - 1 : null;
        if (to === null) return;
        rows[to]?.focus();
      }
      event.preventDefault();
    };
    sync();
    const observer = new MutationObserver(records => {
      if (records.some(record => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes]
        .some(node => node instanceof HTMLElement && (node.matches("a, button, [data-sidebar-bot-row]") || node.querySelector(selector))))) sync();
    });
    observer.observe(list, { childList: true, subtree: true, attributeFilter: ["aria-current", "disabled", "role"] });
    list.addEventListener("keydown", navigate);
    list.addEventListener("focusin", focus);
    list.addEventListener("focusout", blur);
    return () => {
      observer.disconnect();
      list.removeEventListener("keydown", navigate);
      list.removeEventListener("focusin", focus);
      list.removeEventListener("focusout", blur);
      rows.forEach(row => tab(row, 0));
    };
  }, [root, selector, enabled]);
}

/** What a bot's folded list shows, and whether "Other threads" has anything behind it. */
function threadFold(bot: Bot, routineRuns: BotRowProps["routineRuns"]) {
  const tasks = (bot.tasks ?? [{ threadId: bot.threadId, title: t("task.newShort"), createdAt: 0 }]).filter((task) => !task.routineRunId);
  const projects = bot.projects ?? NO_FOLDERS;
  const { own } = partitionHelperThreads(tasks, bot.threadId, "", projects, bot.mainThreadId);
  const folded = orderedThreadList(visibleSidebarThreads(own, bot.threadId, "", projects, false, routineRuns, bot.mainThreadId, 0));
  return { folded, hidden: tasks.length - folded.length, any: tasks.length > folded.length || projects.length > 0 };
}

export function BotThreadList({ bot, selected, drafting, query, pendingQueued, routineRuns, transcriptGeneration, reveal, locale, dispatch, instances, activityLabel, hidden = false, others, pane = false,
  paneHidden = false, paneReadOnly = false, freshConversation = true, bulkRequest = 0, onBulkActiveChange, onEditFolder, searchMatches, focusAfterRenameGone }: BotRowProps & {
  paneHidden?: boolean;
  paneReadOnly?: boolean;
  freshConversation?: boolean;
  bulkRequest?: number;
  onBulkActiveChange?: (active: boolean) => void;
  onEditFolder?: (id: string) => void;
  activityLabel?: string;
  hidden?: boolean;
  pane?: boolean;
  searchMatches?: ReadonlySet<string>;
  focusAfterRenameGone?: () => void;
  /** "Other threads" opened from the bot's own row; without it the list draws its own toggle. */
  others?: [boolean, (open: boolean) => void];
}) {
  const now = useRelativeNow();
  const tasks = (bot.tasks ?? [{ threadId: bot.threadId, title: t("task.newShort"), createdAt: 0 }])
    .filter((task) => !task.routineRunId)
    .map((task) => ({ ...task, queued: Boolean(pendingQueued[task.threadId]?.length) }));
  const projects = bot.projects ?? NO_FOLDERS;
  const isCollapsed = useSidebarCollapsedFolders(bot.id), toggleFolder = (id: string) => setSidebarFolderCollapsed(bot.id, id, !isCollapsed(id));
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const editFolder = onEditFolder ?? setEditingProject;
  const [folderMenu, setFolderMenu] = useState<{ projectId: string; left: number; top: number } | null>(null);
  const [markingRead, setMarkingRead] = useState(false);
  const [readError, setReadError] = useState<{ projectId: string; message: string } | null>(null);
  const [readStatus, setReadStatus] = useState("");
  const [reordering, setReordering] = useState(false);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [reorderStatus, setReorderStatus] = useState("");
  const [folderDrop, setFolderDrop] = useState<{ id: string; place: "before" | "after" } | null>(null);
  const draggingFolder = useRef<string | null>(null);
  const ownOthers = useState(false);
  const [showAll, setShowAll] = others ?? ownOthers;
  const foldOthers = useRef(setShowAll);
  foldOthers.current = setShowAll;
  const [permissionRefresh, setPermissionRefresh] = useState<{ threadId: string; kind: "local-auto" } | null>(null);
  const targetId = pane ? bot.switchingTo ?? bot.threadId : bot.threadId;
  const target = tasks.find((task) => task.threadId === targetId);
  const currentId = selected && !searchMatches ? targetId : null;
  const folderId = pane && (target?.pinned || targetId === bot.mainThreadId) ? undefined : target?.projectId;
  const lastVisible = useRef<{ currentId: string | null; folderId?: string }>({ currentId: null });
  useLayoutEffect(() => {
    if (!paneHidden) lastVisible.current = { currentId, folderId };
  }, [paneHidden, currentId, folderId]);
  useOpenCurrentFolder(bot.id, paneHidden ? lastVisible.current.currentId : currentId, paneHidden ? lastVisible.current.folderId : folderId,
    paneHidden || searchMatches ? null : reveal, pane);
  useSnoozeExpiry(tasks);
  const bulk = useBulkSelect();
  const { team, side } = useTeamSide();
  const readOnly = paneReadOnly || threadReadOnly(bot, !pane && team ? side : null);
  const canEdit = !readOnly && !bulk.active;
  const handledBulk = useRef(0);
  useLayoutEffect(() => {
    if (!pane || bulkRequest <= handledBulk.current) return;
    handledBulk.current = bulkRequest;
    if (canEdit && tasks.length > 1) {
      setFolderMenu(null);
      bulk.start();
    }
  }, [pane, bulkRequest, canEdit, tasks.length, bulk.start]);
  useLayoutEffect(() => { onBulkActiveChange?.(bulk.active); }, [bulk.active, onBulkActiveChange]);
  const { own: ownTasks, helpers } = bulk.active ? { own: tasks, helpers: [] } : partitionHelperThreads(tasks, bot.threadId, query, projects, bot.mainThreadId);
  const forcedOpen = bulk.active || Boolean(query.trim());
  const folded = !forcedOpen && !showAll;
  const fold = threadFold(bot, routineRuns);
  const foldedTasks = fold.folded.map((task) => ({ ...task, queued: Boolean(pendingQueued[task.threadId]?.length) }));
  const otherThreads = !forcedOpen && fold.any;
  const visibleTasks = folded ? foldedTasks : orderedThreadList(searchMatches
    ? ownTasks.filter((task) => searchMatches.has(task.threadId))
    : visibleSidebarThreads(ownTasks, bot.threadId, query, projects, showAll || bulk.active, routineRuns, bot.mainThreadId));
  const mainTask = visibleTasks.find((task) => task.threadId === bot.mainThreadId);
  const searchOnly = Boolean(searchMatches);
  const latest = useRef(bot); latest.current = bot;
  const botId = bot.id;
  const actions = useMemo(() => ({
    onSelect: (task: { threadId: string }) => {
      const current = latest.current;
      if (selected && current.switchingTo === task.threadId) return;
      foldOthers.current(false);
      openTaskRow(dispatch, current, task.threadId);
      if (searchOnly && current.threadId === task.threadId && current.switchingTo === undefined) dispatch({ type: "revealThread", threadId: task.threadId });
    },
    ...threadRowActions(botId, dispatch),
    onRefreshPermissions: (task: { threadId: string }) => {
      const current = latest.current;
      const mode = approvalModeFor(current);
      const threadMode = approvalModeFor(currentTaskBot(current, task.threadId));
      if (mode === "auto" && current.computer === "local" && threadMode !== "auto") {
        setPermissionRefresh({ threadId: task.threadId, kind: "local-auto" });
        return;
      }
      dispatch({ type: "refreshTaskPermissions", botId, threadId: task.threadId });
    },
  }), [botId, dispatch, selected, searchOnly]);
  const listRoot = useRef<HTMLDivElement>(null);
  useRowNavigation(listRoot, PANE_ROW, pane);
  const threadDrag = useSidebarThreadDrag({ tasks: canEdit ? tasks : [], folderIds: projects.map((project) => project.id), pane,
    onMove: (task, projectId) => {
      actions.onMove(task, projectId);
      if (pane && projectId && isCollapsed(projectId) && !reducedMotion()) {
        listRoot.current?.querySelector<HTMLElement>(`[data-sidebar-folder-label="${CSS.escape(projectId)}"]`)
          ?.animate?.([{ backgroundColor: "var(--color-accent)" }, { backgroundColor: "transparent" }], 300);
      }
    },
  });
  const renderThread = (task: (typeof tasks)[number]) => {
    const thread = currentTaskBot(bot, task.threadId);
    return <SidebarConversationRow key={task.threadId} pane={pane} readOnly={readOnly} bot={bot} instances={instances} generation={transcriptGeneration?.[task.threadId] ?? 0} task={{ ...task, busy: thread.busy, activity: thread.activity, waitingForTeammates: thread.waitingForTeammates }} ownerId={bot.id} current={selected && !drafting && task.threadId === bot.threadId} main={task.threadId === bot.mainThreadId} folders={projects}
      activityLabel={task.threadId === bot.threadId ? activityLabel : undefined} now={stampClock(threadRecency(task), now)} locale={locale} {...actions} focusAfterRenameGone={focusAfterRenameGone}
      selectMode={bulk.active} checked={selection.has(task.threadId)} onToggleSelect={bulk.toggle} draggable={canEdit && !bulk.active && projects.length > 0 && task.threadId !== bot.mainThreadId} />;
  };
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const section = (members: typeof tasks, projectId = "", open = true) => {
    const active: typeof tasks = [], archived: typeof tasks = [], snoozed: typeof tasks = [];
    for (const task of members) {
      if (!open && !task.pinned) continue;
      const idle = pane && task.threadId !== bot.threadId && task.threadId !== targetId && !isWorking(task)
        && task.activity !== "waiting-on-you" && !task.waitingForTeammates && !task.queued;
      if (idle && isArchived(task)) { if (open) archived.push(task); }
      else if (idle && isSnoozed(task)) { if (open) snoozed.push(task); }
      else active.push(task);
    }
    const groups = ([["task.archived", archived], ["task.snoozed", snoozed]] as const)
      .filter(([, rows]) => rows.length)
      .map(([label, rows]) => {
        const id = `${projectId}:${label}`;
        return { id, label, rows, expanded: bulk.active || !!expandedGroups[id] };
      });
    return { active, groups, visible: groups.length ? [...active, ...groups.flatMap(group => group.expanded ? group.rows : [])] : active };
  };
  const renderGroups = ({ groups }: ReturnType<typeof section>) => groups.map(({ id, label, rows, expanded }) =>
    <div key={id} data-thread-group={id}>
      <button type="button" aria-expanded={expanded} disabled={bulk.active}
        onClick={() => setExpandedGroups(previous => ({ ...previous, [id]: !expanded }))}
        className={cn("flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2 text-start text-[12px] text-ink-secondary hover:bg-ink/[0.04]", SIMPLE_ROW_FOCUS)}>
        <ChevronRight aria-hidden size={12} className={expanded ? "rotate-90" : "rtl:-scale-x-100"} />
        {t(label)} <span className="tabular-nums text-ink-tertiary">{rows.length}</span>
      </button>
      {expanded && <div role="group" aria-label={t(label)} className="space-y-0.5">{rows.map(renderThread)}</div>}
    </div>);
  const ungrouped = section(visibleTasks.filter((task) => task !== mainTask && !projects.some((project) => project.id === task.projectId)));
  const folders = (folded ? [] : projects).map((project) => {
    const open = forcedOpen || !isCollapsed(project.id);
    const members = tasks.filter((task) => task.projectId === project.id && task.threadId !== bot.mainThreadId);
    return { project, open, members, ...section(visibleTasks.filter(task => task !== mainTask && task.projectId === project.id), project.id, open) };
  });
  const shownRows = (folded ? visibleTasks : [...(mainTask ? [mainTask] : []), ...folders.flatMap(({ visible }) => visible), ...ungrouped.visible])
    .map((task) => { const thread = currentTaskBot(bot, task.threadId); return { ...task, busy: thread.busy, activity: thread.activity }; });
  useRevealedThreadRow(paneHidden ? null : reveal, selected && !hidden && !paneHidden && shownRows.some((task) => task.threadId === targetId) ? targetId : null, listRoot);
  const selection = bulk.forRows(shownRows);
  const projectToEdit = projects.find((project) => project.id === editingProject);
  const projectIds = projects.map((project) => project.id);
  const saveOrder = (ids: string[], onSaved?: () => void) => {
    if (reordering || ids.every((id, index) => id === projectIds[index])) return;
    setReordering(true); setReorderError(null); setReorderStatus(t("folder.reordering"));
    dispatch({ type: "reorderProjects", botId: bot.id, projectIds: ids,
      onSaved: () => { setReordering(false); setReorderStatus(t("folder.reordered")); onSaved?.(); },
      onError: (message) => { setReordering(false); setReorderStatus(""); if (!pane) setReorderError(message); } });
  };
  const resetFolderDrag = () => { draggingFolder.current = null; setFolderDrop(null); };
  const readFolder = async (projectId: string, onSaved: () => void) => {
    if (markingRead) return;
    setMarkingRead(true); setReadError(null); setReadStatus(t("folder.markingRead"));
    try {
      await markFolderRead(bot, projectId, api, (updated) => dispatch({ type: "botPatched", bot: updated }));
      setReadStatus(t("folder.markedRead"));
      onSaved();
    } catch (error) {
      setReadError({ projectId, message: error instanceof Error ? error.message : String(error) });
      if (pane) onSaved();
      setReadStatus("");
    } finally { setMarkingRead(false); }
  };
  return (
    <div ref={listRoot} hidden={hidden} className={cn(!pane && "mb-2", "space-y-0.5")} role={pane ? undefined : "group"} aria-label={pane ? undefined : t("task.namedList", { name: bot.name })} {...threadDrag.zone}
      onDragOver={(event) => { if (event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) event.stopPropagation(); else threadDrag.over(event); }}
      onDrop={(event) => { if (event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) { event.preventDefault(); event.stopPropagation(); resetFolderDrag(); } else threadDrag.drop(event); }}>
      {!hidden && <>
      {pane && tasks.length === 0 && projects.length === 0 && <p className="px-2 py-1 text-[12px] leading-4 text-ink-tertiary">{t("task.empty")}</p>}
      {bulk.active && <BulkSelectFilters pane={pane} busy={bulk.busy} rows={shownRows} selected={selection} now={now} onChange={bulk.setSelected} onDone={bulk.finish} />}{mainTask && renderThread(mainTask)}
      {folded && visibleTasks.filter((task) => task !== mainTask).map(renderThread)}
      {otherThreads && !others && <button type="button" data-sidebar-other-threads="" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}
        className="flex min-h-8 w-full items-center gap-1.5 rounded-md py-1 pl-1.5 pr-3 text-left text-[12px] text-ink-secondary hover:bg-raised/30 hover:text-ink">
        <ChevronRight aria-hidden="true" size={12} className={cn("shrink-0 transition-transform", showAll && "rotate-90")} />
        <span className="truncate">{t("task.otherThreads")}</span>
        {fold.hidden > 0 && <span className="shrink-0 text-[12px] opacity-50">{fold.hidden}</span>}
      </button>}
      {folders.map((folder, index) => {
        const { project, open, visible, members: projectTasks } = folder;
        if (query && visible.length === 0 && !project.name.toLowerCase().includes(query.toLowerCase())) return null;
        const waiting = projectTasks.some((task) => task.activity === "waiting-on-you");
        const working = projectTasks.some(task => pane ? isWorking(task) : task.busy);
        const unread = projectTasks.some((task) => !isArchived(task) && task.unread);
        const status = waiting ? t("needsYou.title") : working ? t("chat.activity.working") : unread ? t("task.unreadMany") : "";
        const draggable = canEdit && !reordering;
        const dropClass = cn(threadDrag.into(project.id) && botRowDropClass("group", false),
          folderDrop?.id === project.id && draggingFolder.current !== project.id && (folderDrop.place === "before" ? "shadow-[0_-2px_var(--color-accent)]" : "shadow-[0_2px_var(--color-accent)]"));
        const place = (event: React.DragEvent<HTMLDivElement>) => {
          const header = pane ? event.currentTarget.firstElementChild! : event.currentTarget;
          const rect = header.getBoundingClientRect();
          return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
        };
        const reorder = {
          onDragOver(event: React.DragEvent<HTMLDivElement>) {
            if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return;
            event.stopPropagation();
            if (!draggingFolder.current || !draggable) { event.dataTransfer.dropEffect = "none"; return; }
            event.preventDefault(); event.dataTransfer.dropEffect = "move";
            setFolderDrop({ id: project.id, place: place(event) });
          },
          onDragLeave(event: React.DragEvent<HTMLDivElement>) {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFolderDrop(null);
          },
          onDrop(event: React.DragEvent<HTMLDivElement>) {
            if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return;
            event.preventDefault(); event.stopPropagation();
            const from = draggedFolder(event.dataTransfer.getData(FOLDER_DRAG_TYPE), bot.id, projectIds);
            if (from && draggable) saveOrder(placeFolder(projectIds, from, project.id, place(event)));
            resetFolderDrag();
          },
        };
        return <div key={project.id} data-sidebar-project={project.id} className={pane ? cn("rounded-lg", dropClass) : undefined} {...(pane && reorder)}>
          <div data-sidebar-folder-row={project.id} draggable={draggable} {...(!pane && reorder)}
            onContextMenu={(event) => {
              if (pane && bulk.active) return;
              event.preventDefault(); event.stopPropagation();
              setFolderMenu({ projectId: project.id, left: event.clientX, top: event.clientY });
            }}
            onDragStart={(event) => {
              if (!draggable) return;
              event.stopPropagation();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(FOLDER_DRAG_TYPE, JSON.stringify({ botId: bot.id, projectId: project.id }));
              draggingFolder.current = project.id;
            }}
            onDragEnd={(event) => { event.stopPropagation(); resetFolderDrag(); }}
            className={cn("group/folder flex items-center gap-0.5 text-ink-secondary", pane ? "rounded-lg hover:bg-ink/[0.04]" : "rounded-md pl-0.5 hover:bg-raised/30", !pane && dropClass)}>
            {!pane && <>
              <button type="button" disabled={searchOnly} aria-expanded={open} onClick={() => toggleFolder(project.id)} className="flex size-6 shrink-0 items-center justify-center rounded outline-none hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60" aria-label={t(open ? "task.collapseNamed" : "task.expandNamed", { name: project.name })}>
                <ChevronRight aria-hidden="true" size={11} className={cn("shrink-0 transition-transform", open && "rotate-90")} />
              </button>
              {readOnly ? <FolderIcon emoji={project.emoji} size={14} /> : <button type="button" aria-label={t("folder.iconNamed", { name: project.name })} title={t("folder.iconNamed", { name: project.name })} onClick={() => editFolder(project.id)} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-raised"><FolderIcon emoji={project.emoji} size={14} /></button>}
            </>}
            <button type="button" data-sidebar-folder-label={project.id} draggable={draggable} disabled={searchOnly || (pane && forcedOpen)} aria-expanded={open}
              aria-label={pane ? [t("folder.threadCount", { name: project.name, count: projectTasks.length }), status].filter(Boolean).join(" · ") : undefined} onClick={() => toggleFolder(project.id)}
              className={cn("flex min-h-8 min-w-0 flex-1 select-none items-center gap-1.5 py-1 text-[13px] font-semibold", draggable && "cursor-grab active:cursor-grabbing", pane ? cn("ps-2 text-start", SIMPLE_ROW_FOCUS) : "text-left", pane && !forcedOpen && "group/label")} title={project.name}>
              <span className="truncate">{project.name}</span>
              <span className={cn("shrink-0 text-[12px] font-normal", pane ? "text-ink-tertiary" : "opacity-50")}>{projectTasks.length}</span>
              {pane && <span className="flex size-6 shrink-0 items-center justify-center">
                <span className="flex group-hover/label:hidden group-focus-visible/label:hidden"><FolderIcon emoji={project.emoji} size={14} /></span>
                <ChevronRight aria-hidden="true" size={13} className={cn("hidden group-hover/label:block group-focus-visible/label:block", open ? "rotate-90" : "rtl:-scale-x-100")} />
              </span>}
              {!open && (waiting ? <span className={cn("text-[12px]", pane ? "text-ink" : "text-warning")}>{pane ? status : t("task.waiting")}</span> : working ? <Loader2 size={10} className="shrink-0 animate-spin text-success" /> : unread ? <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label={t("task.unreadMany")} /> : null)}
            </button>
            {canEdit && <button type="button" title={t("task.newIn", { name: project.name })} aria-label={t("task.newIn", { name: project.name })} onClick={() => dispatch({ type: "newTask", botId: bot.id, projectId: project.id })}
              className="flex size-6 items-center justify-center rounded opacity-0 hover:bg-raised hover:text-ink focus-visible:opacity-100 group-hover/folder:opacity-100 max-md:opacity-70 touch:opacity-70"><Plus size={12} /></button>}
            {(!pane || !bulk.active) && <FolderActions pane={pane} readOnly={readOnly} project={project} canMoveUp={index > 0} canMoveDown={index < projects.length - 1} canMarkRead={folderUnreadThreadIds(bot, project.id).length > 0} saving={reordering || markingRead}
              menu={folderMenu?.projectId === project.id ? folderMenu : null} onMenuChange={(menu) => setFolderMenu(menu ? { ...menu, projectId: project.id } : null)}
              onEdit={() => editFolder(project.id)} onMove={(direction, onSaved) => saveOrder(moveFolder(projectIds, project.id, direction), onSaved)}
              onMarkRead={(onSaved) => { void readFolder(project.id, onSaved); }} />}
          </div>
          {pane && readError?.projectId === project.id && <p role="alert" className="px-2 py-1 text-[12px] text-danger wrap-anywhere">{readError.message}</p>}
          {(open || visible.length > 0) && <div role="group" className={pane ? "ps-3 space-y-0.5" : undefined} aria-label={t("task.namedList", { name: project.name })}>
            {folder.active.map(renderThread)}{renderGroups(folder)}
            {projectTasks.length === 0 && <p className={cn("py-1 text-[12px] leading-4 text-ink-tertiary", pane ? "px-2" : "px-2.5")}>{t("task.empty")}</p>}
          </div>}
        </div>;
      })}
      {reorderError && <p role="alert" className="px-2.5 py-1 text-[12px] text-danger">{reorderError}</p>}
      <span role="status" className="sr-only">{reorderStatus}</span>
      {!pane && readError && <p role="alert" className="px-2.5 py-1 text-[12px] text-danger">{readError.message}</p>}
      <span role="status" className="sr-only">{readStatus}</span>
      {!folded && projects.length > 0 && (ungrouped.active.length > 0 || ungrouped.groups.length > 0) && <div className={cn("pb-1 pt-2 text-[12px] leading-4 text-ink-tertiary", pane ? "px-2" : "pl-6 pr-3")}>{t("task.list")}</div>}
      {!folded && ungrouped.active.map(renderThread)}{!pane && threadDrag.slot}
      {!folded && <HelperThreadGroup pane={pane} tasks={orderedThreadList(helpers)} renderThread={renderThread} />}
      {!folded && renderGroups(ungrouped)}{pane && threadDrag.slot}
      {!searchOnly && !readOnly && (!folded || !otherThreads) && <ThreadListFooter pane={pane} bulk={bulk} rows={shownRows} selected={selection} total={ownTasks.length} canSelect={!pane && tasks.length > 1}
        freshConversation={freshConversation} onDelete={(threadIds) => deleteThreadsInBulk({ botId: bot.id }, threadIds, dispatch)}
        onRetitle={(threadIds) => retitleThreadsInBulk(bot.id, threadIds)} onArchive={(ids) => archiveThreadsInBulk(bot.id, ids, dispatch)} />}
      <LocalComputerAutoWarning
        open={permissionRefresh?.kind === "local-auto"}
        onCancel={() => setPermissionRefresh(null)}
        onConfirm={() => {
          const threadId = permissionRefresh?.threadId;
          setPermissionRefresh(null);
          if (threadId) dispatch({ type: "refreshTaskPermissions", botId: bot.id, threadId, acknowledgeLocalAuto: true });
        }}
      />
      {canEdit && projectToEdit && <BotProjectDialog bot={bot} project={projectToEdit} onClose={() => setEditingProject(null)} />}
      </>}
    </div>
  );
}

export interface BotRowProps {
  bot: Bot;
  selected: boolean; drafting?: boolean;
  deleting: boolean;
  mascotMotion: AppState["mascotMotion"];
  reveal: AppState["revealThread"];
  pendingQueued: AppState["pendingQueued"]; routineRuns?: AppState["routineRuns"]; transcriptGeneration?: AppState["transcriptGeneration"];
  instances: InstanceInfo[];
  liveCall: AppState["liveCall"];
  locale: string;
  /** Paused by the person, by itself or with its department: it takes no new work. */ held?: boolean;
  density: SidebarDensity;
  compact?: boolean;
  runsInPane?: boolean;
  headPin?: boolean;
  menuOpen?: boolean;
  requestRename?: (botId: string) => void;
  query: string;
  dispatch: Dispatch<Action>;
  onMenu: (menu: MenuState) => void;
  renameRequest?: number;
  botDrag?: BotRowDrag;
  botDrop?: BotDropPlace | null;
  botDragging?: boolean; /** With the one list on: this page's place, for each row's device mark (place-rows.ts). */ placeHere?: BotHome | null;
}

export function botRowProps<State extends Pick<AppState, "activeView" | "selectedId" | "revealThread" | "deletingBots" | "mascotMotion" | "pendingQueued" | "routineRuns" | "instances" | "liveCall" | "config" | "newChat"> & Partial<Pick<AppState, "transcriptGeneration">>>(
  state: State,
  dispatch: Dispatch<Action>,
  bot: Bot,
  layout: Pick<BotRowProps, "density" | "compact" | "query" | "onMenu" | "renameRequest" | "botDrag" | "botDrop" | "botDragging" | "placeHere">,
): BotRowProps {
  const selected = state.activeView === "chat" && state.selectedId === bot.id && !hasWorkspaceSelection();
  const reveal = state.revealThread;
  return {
    ...layout,
    bot,
    selected, drafting: state.newChat?.botId === bot.id,
    deleting: state.deletingBots[bot.id] === true,
    mascotMotion: selected && state.mascotMotion?.botId === bot.id ? state.mascotMotion : null,
    reveal: reveal && (bot.threadId === reveal.threadId || bot.tasks?.some((task) => task.threadId === reveal.threadId)) ? reveal : null,
    pendingQueued: botPendingQueued(bot, state.pendingQueued), routineRuns: botRoutineRuns(bot, state.routineRuns), transcriptGeneration: state.transcriptGeneration,
    instances: state.instances,
    liveCall: state.liveCall,
    locale: activeLocale(),
    held: isBotHeld(state.config, bot.id),
    dispatch,
  };
}

export function useVisibleMessages(bot: Bot): Message[] {
  const { messages, activeLeafId } = bot;
  return useMemo(() => visibleMessages({ messages, activeLeafId }), [messages, activeLeafId]);
}

export const BotListItem = memo(function BotListItem(props: BotRowProps) {
  const advanced = useAdvancedMode();
  const { bot, selected: propSelected, deleting, mascotMotion, reveal, pendingQueued, instances, liveCall, density, query, dispatch, onMenu, renameRequest, botDrag: drag, botDrop: drop, botDragging: dragging } = props;
  const showThreads = useShowThreads(), extSelected = useHasWorkspaceSelection(), selected = propSelected && !extSelected;
  const liveMedia = useLiveMedia();
  const remoteClient = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true, placed = isPlacedBot(bot);
  const [renaming, setRenaming] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const edited = bot.projects?.find((project) => project.id === editingFolder);
  const [threadsOpen, setThreadsOpen] = useSearchDisclosure(`bot:${bot.id}`, showThreads ? query : "", searchMatchesThreads(query, bot.tasks, bot.projects));
  useEffect(() => { if (reveal && showThreads) setThreadsOpen(true); }, [reveal, showThreads]);
  const hasThreadList = !placed && ((bot.tasks?.filter((task) => !task.routineRunId).length ?? 1) > 1 || (bot.projects?.length ?? 0) > 0 || Boolean(query));
  const iconOnly = density === "icons", compact = Boolean(props.compact);
  const folded = iconOnly && compact, hiddenName = iconOnly && !compact;
  const { team, side } = useTeamSide();
  const canCreate = showThreads && !compact && !threadReadOnly(bot, team ? side : null);
  const editable = !compact || Boolean(props.requestRename);
  const renameShortcut = compact && !query && props.requestRename;
  const expanded = showThreads && !iconOnly && !compact && threadsOpen && hasThreadList;
  const others = useState(false), [othersOpen, setOthersOpen] = others;
  const fold = expanded && advanced && !query.trim() ? threadFold(bot, props.routineRuns) : null;
  useEffect(() => { if (hiddenName) setRenaming(false); }, [hiddenName]);
  const simpleRow = !advanced && !showThreads && density === "comfortable", fillOnLabel = useFillOnLabel(bot, props.drafting) && simpleRow, rowSelected = selected && !fillOnLabel;
  const simpleList = !advanced && !iconOnly;
  const railTile = iconOnly && !advanced;
  const avatarSize = iconOnly ? (railTile ? 36 : 44) : compact ? 28 : showThreads ? 32 : simpleRow ? 36 : 44;
  const visible = useVisibleMessages(bot);
  const last = lastNonReceipt(visible);
  const title = bot.title.trim();
  const details = [props.held ? t("pause.badge") : "", title, bot.chiefOfStaff ? t("sidebar.bot.chiefOfStaff") : ""].filter(Boolean);
  const rowClass = cn(
    "flex w-full items-center rounded-xl text-left transition-colors duration-150", SIMPLE_ROW_FOCUS,
    folded ? "relative scroll-mt-12 scroll-mb-6 flex-col gap-1 py-1.5" : iconOnly
      ? railTile ? "h-[54px] justify-center" : "justify-center px-1 py-1.5"
      : compact ? "relative min-h-9 scroll-mt-12 scroll-mb-6 gap-2.5 rounded-lg py-1 ps-2.5 pe-9" : simpleRow ? "gap-2.5 rounded-xl p-2 md:h-[54px] md:py-0"
        : cn(showThreads ? "gap-2 py-2" : "gap-3 py-2", showThreads ? "pl-6 pr-9 group-hover:pr-[5.75rem] group-focus-within:pr-[5.75rem] max-md:pr-9 touch:pr-[5.75rem]" : "pl-2.5 pr-9"),
    !iconOnly && "max-md:rounded-2xl max-md:py-2.5",
    compact ? rowSelected
      ? "bg-ink/[0.06] [--row:color-mix(in_srgb,var(--color-ink)_6%,var(--color-panel))]"
      : "hover:bg-ink/[0.04] [--row:var(--color-panel)] hover:[--row:color-mix(in_srgb,var(--color-ink)_4%,var(--color-panel))]"
      : rowSelected ? rowSelectedSurface : "hover:bg-ink/[0.06]",
    simpleRow && rowSurface(rowSelected),
  );
  const { waiting, working, failed, teammateWait, queued } = sidebarBotStatus(bot, pendingQueued, visible, compact);
  const { unread, noticing } = useBotUnread(bot); const beat = useMotionBeat(mascotMotion?.kind, mascotMotion?.nonce ?? 0);
  const onLiveCall = liveBadgeFor(bot.id, liveMedia, liveCall), placeMark = rowPlaceMark(bot, working, props.placeHere);
  const doing = working || waiting || teammateWait || (queued && !failed), dot = waiting ? "waiting" : working ? "working" : failed ? "failed" : unread ? "unread" : null;
  const status = waiting ? (iconOnly ? waitingPreview(visible) : t("sidebar.preview.waiting")) : working ? t("chat.activity.working") : failed ? t("sidebar.preview.failed") : teammateWait ? t("sidebar.preview.waitingOnTeammate") : queued ? t("task.queued") : "";
  const marks = [props.headPin && t("sidebar.section.pinned"), onLiveCall && t("call.live.badge"), status, unread && t("task.unread"), placeMark?.label];
  const tooltip = compact ? renaming ? undefined : [botTooltip(bot, instances), props.held && t("pause.badge"), ...marks].filter(Boolean).join(" · ")
    : simpleList ? botTooltip(bot, instances) : undefined;
  const body = (
    <>
      {compact && rowSelected && <span aria-hidden="true" className="pointer-events-none absolute start-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
      <span className={cn("relative flex shrink-0", simpleRow && "-m-[3px]")} title={compact ? tooltip : iconOnly || simpleList ? undefined : [bot.name, ...details].join(" · ")}>
        <BotAvatar
          bot={bot}
          state={stateForBot({ ...bot, messages: visible })}
          size={simpleRow ? avatarSize + 6 : avatarSize}
          motion={(beat && mascotMotion?.kind) || "none"}
          motionKey={mascotMotion?.nonce ?? 0}
          animated={beat || working || noticing}
        />
        {/* Bottom-left, clear of the status dots on the right and of the row's hover actions. */}
        {(iconOnly || !simpleList) && !compact && <BotModelBadge bot={bot} instances={instances} avatarSize={avatarSize} />}{iconOnly && placed && <BotPlaceBadge mark={placeMark} />}
        {simpleRow && <AvatarActivityDot activity={working ? "working" : failed ? "failed" : teammateWait ? "teammate" : queued && !waiting ? "queued" : null} />}
        {!simpleRow && working && (
          <span
            data-testid="working-dot"
            title={compact ? t("chat.activity.working") : undefined}
            className={cn(
              "absolute -right-0.5 -bottom-0.5 rounded-full bg-success",
              compact ? "size-2 ring-2 ring-[var(--row)]" : cn("border-2 border-panel", iconOnly ? "size-3" : "size-2.5"),
            )}
          />
        )}
        {!simpleRow && waiting && <span data-testid="waiting-dot" role="status" aria-label={t("sidebar.preview.waiting")} title={t("sidebar.preview.waiting")}
          className={cn("absolute -right-0.5 -bottom-0.5 flex items-center justify-center overflow-hidden rounded-full bg-warning font-black text-panel", compact ? "size-3.5 border border-[var(--row)] text-[10px] ring-2 ring-[var(--row)]" : cn("border-2 border-panel", iconOnly ? "size-5 text-[14px]" : "size-4 text-[12px]"))}><span aria-hidden="true">!</span></span>}
        {compact && unread && <span data-testid="unread-dot" title={t("task.unread")} className={cn("absolute -top-0.5 size-2 rounded-full bg-accent ring-2 ring-[var(--row)]", folded && onLiveCall ? "right-4" : "-right-0.5")} />}
        {!simpleRow && <AvatarCornerDot compact={compact} activity={failed ? "failed" : teammateWait ? "teammate" : queued && !waiting && !working ? "queued" : null} large={iconOnly} />}
        {bot.chiefOfStaff && (iconOnly || simpleRow) && (
          <span className="absolute -left-1 -top-1 flex rounded-full bg-raised p-[3px]">
            <Crown size={11} strokeWidth={2.25} className="shrink-0 text-accent" role="img" aria-label={t("sidebar.bot.chiefOfStaff")} data-testid="chief-crown">
              <title>{t("sidebar.bot.chiefOfStaff")}</title>
            </Crown>
          </span>
        )}
        {onLiveCall && iconOnly && (
          <span className="absolute -right-1 -top-1 flex rounded-full bg-panel p-0.5">
            <Phone className="size-3 shrink-0 text-success" role="img" aria-label={t("call.live.badge")} data-testid="live-call-badge">
              <title>{t("call.live.badge")}</title>
            </Phone>
          </span>
        )}
      </span>
      <div className={folded ? "w-full min-w-0 text-center" : cn("min-w-0 flex-1", iconOnly && "hidden")}>
        <div className={cn("flex items-baseline justify-between gap-2", simpleRow && "pe-7 group-hover:pe-[3.25rem] group-focus-within:pe-[3.25rem] touch:pe-[3.25rem] max-md:touch:pe-7")}>
          <span className={cn("flex min-w-0 grow items-center gap-1.5 truncate text-ink", folded ? "justify-center gap-0.5 text-[11px] leading-4" : "text-[14px] leading-5", (!compact || rowSelected) && "font-medium", compact && unread && "font-semibold")}>
            {!simpleList && !compact && bot.pinned && <Pin size={12} className="shrink-0 text-ink-secondary" />}
            {placed ? <span className="truncate" title={compact ? bot.name : tooltip}>{bot.name}</span> : <RenameTitle
              key={hiddenName ? "icons" : "expanded"}
              value={bot.name}
              compact={compact}
              editable={editable}
              editRequest={renameRequest}
              title={compact && editable && tooltip ? `${tooltip} · ${t("rename.doubleClick")}` : tooltip}
              onCommit={(name) => {
                if (remoteClient) {
                  void api(`/api/bots/${bot.id}/profile`, { method: "PATCH", body: JSON.stringify({ name }) })
                    .then(({ bot: updated }) => dispatch({ type: "botPatched", bot: updated }))
                    .catch((cause) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }));
                } else {
                  dispatch({ type: "updateBot", botId: bot.id, patch: { name } });
                }
              }}
              onEditingChange={setRenaming}
              className="truncate"
              inputClassName={cn("w-full rounded bg-inset px-1 py-0.5", "text-[14px] font-medium")}
            />}
            {((simpleList && bot.pinned) || props.headPin) && !renaming && <span className="flex shrink-0 max-md:hidden"><Pin size={12} aria-hidden="true" className="rotate-45 text-ink-tertiary" /><span className="sr-only">{t("sidebar.section.pinned")}</span></span>}
            {!iconOnly && !simpleList && bot.chiefOfStaff && !renaming && (
              <Crown size={13} strokeWidth={2.25} className="shrink-0 text-accent" role="img" aria-label={t("sidebar.bot.chiefOfStaff")} data-testid="chief-crown">
                <title>{t("sidebar.bot.chiefOfStaff")}</title>
              </Crown>
            )}
            {onLiveCall && !iconOnly && !renaming && (
              <Phone className="size-3 shrink-0 text-success" role="img" aria-label={t("call.live.badge")} data-testid="live-call-badge">
                <title>{t("call.live.badge")}</title>
              </Phone>
            )}
            {!iconOnly && !renaming && <BotPlaceMark mark={placeMark} />}{!simpleList && !compact && title && !renaming && <SidebarBotRole role={title} />}
          </span>
          {last && !renaming && !expanded && !compact && (
            <span className={cn(
              "shrink-0 text-[12px] tabular-nums text-ink-secondary transition-opacity",
              // Phones show the time on every row; elsewhere only the selected row, until its actions appear.
              selected && !simpleList ? "group-hover:opacity-0 group-focus-within:opacity-0 touch:opacity-0 max-md:touch:opacity-100" : "hidden max-md:inline",
            )}>
              {formatTime(last.at)}
            </span>
          )}
          {expanded && unread && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label={t("task.unreadMany")} />}
          {fold?.any && !renaming && <button type="button" data-sidebar-other-threads="" aria-expanded={othersOpen} aria-label={t("task.otherThreads")} title={t("task.otherThreads")}
            onClick={(event) => { event.stopPropagation(); setOthersOpen(!othersOpen); }} onKeyDown={(event) => event.stopPropagation()}
            className="flex h-5 shrink-0 items-center gap-0.5 self-center rounded px-1 text-[11px] tabular-nums text-ink-tertiary hover:bg-raised hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60">{fold.hidden > 0 && fold.hidden}<ChevronRight aria-hidden="true" size={11} className={cn("transition-transform", othersOpen && "rotate-90")} /></button>}
          {simpleRow && dot && <RowDot state={dot} />}
        </div>
        {((!expanded && !compact) || deleting) && <div className={cn("flex items-center justify-between gap-2", simpleList && !deleting && rowSecondLine(simpleRow && doing))}>
          {deleting ? (
            <span role="status" className="flex min-w-0 items-center gap-1.5 truncate text-[13px] leading-[18px] text-ink-secondary">
              <Loader2 size={12} className="shrink-0 animate-spin" />
              {t("sidebar.bot.deletingRow")}
            </span>
          ) : (
            <span className={cn("flex min-w-0 items-center gap-1.5 truncate text-[13px] leading-[18px]", waiting ? simpleRow ? "text-ink-secondary max-md:text-warning" : "font-semibold text-warning" : "text-ink-secondary")}>
              <RowMoveLine bot={bot}>{working ? (
                <SidebarWorkingStep bot={bot} last={last} subagentMessages={workingThreadId(bot) === bot.threadId ? visible : []} />
              ) : (
                <FadeLine>{waiting ? waitingPreview(visible) : teammateWait ? t("sidebar.preview.waitingOnTeammate") : queued && !failed ? t("task.queued") : failed ? lastLine(bot, visible, instances, advanced) : placed ? placedLine(bot, advanced) : botPreview(bot, visible, instances, advanced)}</FadeLine>
              )}</RowMoveLine>
            </span>
          )}
          {simpleRow && <BotEngineMark bot={bot} instances={instances} className="ms-auto opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100" />}
          {!simpleRow && unread && <span className="size-2 shrink-0 rounded-full bg-accent" aria-label={t("task.unreadMany")} />}
        </div>}
        {simpleRow && !doing && !deleting && title && <RowRole role={title} />}{simpleRow && <RowStatusText working={working} failed={failed} unread={unread} />}
      </div>
    </>
  );
  const onContextMenu = (event: React.MouseEvent) => {
    openBotContextMenu(onMenu, bot.id, event);
  };
  const onSelect = (event: React.MouseEvent) => {
    if (renaming) return;
    const insideRenameInput = event.target instanceof HTMLInputElement;
    if (botListItemPointerIntent(event.type, insideRenameInput) === "select") {
      openBotRow(dispatch, bot, showThreads, selected, compact);
    }
  };

  return (
    <>
    <div className={cn("group relative", railTile && "mx-auto w-[54px]", botRowDropClass(drop, dragging))} data-bot-drop={drop ?? undefined} {...(drag && !renaming ? drag.row(bot.id) : {})}
      title={railTile ? botTooltip(bot, instances) : iconOnly ? [bot.name, bot.title?.trim()].filter(Boolean).join(" · ") : undefined}><BotDropLine place={drop} />
      {/* Keep this wrapper mounted: replacing it remounts RenameTitle and leaves the row stuck in rename mode. */}
      <div
        role={renaming ? undefined : "button"}
        tabIndex={renaming ? undefined : 0}
        aria-label={
          !renaming && (iconOnly || compact)
            ? deleting
              ? t("sidebar.bot.deletingAria", { name: bot.name })
              : [bot.name, title, bot.chiefOfStaff && t("sidebar.bot.chiefOfStaff"), ...marks].filter(Boolean).join(" · ")
            : undefined
        }
        aria-busy={deleting || undefined} aria-keyshortcuts={[drag && "Alt+ArrowUp Alt+ArrowDown", renameShortcut && "F2"].filter(Boolean).join(" ") || undefined}
        aria-current={rowSelected && !expanded && !renaming ? "page" : undefined}
        data-sidebar-bot-row={bot.id} data-look="sidebar-bot"
        title={renaming ? undefined : tooltip}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (renaming || (compact && (event.target !== event.currentTarget || imeComposing(event.nativeEvent)))) return;
          if (renameShortcut && event.key === "F2") {
            event.preventDefault();
            renameShortcut(bot.id);
            return;
          }
          if (drag && stepKey(event)) { event.preventDefault(); drag.step(bot.id, stepKey(event)!); return; }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openBotRow(dispatch, bot, showThreads, selected, compact);
          }
        }}
        onContextMenu={onContextMenu}
        className={rowClass}
      >
        {body}
      </div>
      {showThreads && !iconOnly && !compact && hasThreadList && <button
        type="button"
        aria-label={t(threadsOpen ? "task.collapseNamed" : "task.expandNamed", { name: bot.name })}
        aria-expanded={threadsOpen}
        onClick={() => setThreadsOpen((open) => !open)}
        className="absolute left-0.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-ink-secondary outline-none hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60"
      ><ChevronRight aria-hidden="true" size={13} className={cn("transition-transform", threadsOpen && "rotate-90")} /></button>}
      {!renaming && iconOnly && !compact && unread && (
        <span className={cn("pointer-events-none absolute size-2 rounded-full border border-panel bg-accent", railTile ? "right-1 top-1" : "bottom-1.5 right-1.5")} />
      )}
      {!renaming && !deleting && !iconOnly && !placed && <>
        {canCreate && <button type="button" aria-label={t("task.newShort")} title={t("task.newShort")} onClick={() => { setThreadsOpen(true); dispatch({ type: "newTask", botId: bot.id }); }}
          className="pointer-events-none absolute right-[3.75rem] top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-ink-secondary opacity-0 hover:bg-raised hover:text-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-md:hidden touch:pointer-events-auto touch:opacity-70"><Plus size={16} /></button>}
        {canCreate && <button type="button" aria-label={t("folder.newNamed", { name: bot.name })} title={t("folder.new")} onClick={() => { setThreadsOpen(true); setCreatingProject(true); }}
          className="pointer-events-none absolute right-8 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-ink-secondary opacity-0 hover:bg-raised hover:text-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-md:hidden touch:pointer-events-auto touch:opacity-70"><FolderPlus size={16} /></button>}
        <button type="button" data-bot-actions={bot.id} aria-expanded={compact ? props.menuOpen : undefined} aria-label={t("sidebar.bot.actions", { name: bot.name })} title={t("sidebar.bot.actions", { name: bot.name })} aria-haspopup="menu" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onMenu({ botId: bot.id, x: rect.left, y: rect.bottom }); }}
          className={cn("absolute top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-ink-secondary hover:bg-raised hover:text-ink", simpleRow ? "end-[3px] size-6 rounded-lg max-md:top-1.5 max-md:translate-y-0" : compact ? cn("end-1", SIMPLE_ROW_FOCUS) : "right-1",
            (compact ? props.menuOpen : selected && !simpleRow) ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-md:pointer-events-auto max-md:opacity-70 touch:pointer-events-auto touch:opacity-70")}><MoreHorizontal size={16} /></button>
      </>}{!renaming && !deleting && simpleRow && !placed && <ThreadFoldChevron bot={bot} dispatch={dispatch} />}{placed && !iconOnly && <PlacedRowActions bot={bot} selected={selected} simpleRow={simpleRow} />}
      {deleting && iconOnly && (
        <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-card p-1 text-ink-secondary">
          <Loader2 size={12} className="animate-spin" />
        </span>
      )}
    </div>
    {(!iconOnly || folded) && <RowMoveNoteOf bot={bot} shown={!expanded && !compact} inset={folded ? 0 : simpleRow || compact ? avatarSize + 18 : showThreads ? avatarSize + 32 : avatarSize + 22} />}
    {advanced && !iconOnly && !compact && threadsOpen && hasThreadList && <BotThreadList {...props} hidden={!showThreads} others={others} onEditFolder={setEditingFolder}
      activityLabel={liveActivityLabel(sidebarMessage(last))}
      query={bot.name.toLowerCase().includes(query.toLowerCase()) || bot.title.toLowerCase().includes(query.toLowerCase()) ? "" : query} />}
    {simpleRow ? <SidebarThreadLabels bot={bot} selected={selected} drafting={props.drafting} rowThreadId={selected ? bot.threadId : botOpensTo(bot, showThreads)} pendingQueued={pendingQueued} dispatch={dispatch} />
      : !folded && !props.runsInPane && (advanced || (!iconOnly && (waiting || unread || bot.tasks?.some(runningRoutineRun)))) &&
        <SidebarBotActivity bot={bot} rowThreadId={selected ? bot.threadId : botOpensTo(bot, showThreads)} density={density} pendingQueued={pendingQueued} dispatch={dispatch} waitingOnly={!advanced} runsOnly={expanded || (compact && showThreads)} showingRun={!compact || (selected && !props.drafting)} />}
    {canCreate && edited && <BotProjectDialog bot={bot} project={edited} onClose={() => setEditingFolder(null)} />}
    {canCreate && creatingProject && <BotProjectDialog bot={bot} onClose={() => setCreatingProject(false)} />}
    </>
  );
}, sameBotRowProps);

export const Sidebar = memo(function Sidebar({ open, onClose, onOpened, collapseToIcons: autoFold = false, besidePanel = false, widthLimit, threadsPane = "unavailable" }: {
  open: boolean;
  onClose: () => void;
  onOpened?: () => void;
  collapseToIcons?: boolean; besidePanel?: boolean;
  widthLimit?: number;
  threadsPane?: "open" | "collapsed" | "unavailable";
}) {
  const state = useStoreSelector(sidebarState, sameFields), dispatch = useStoreDispatch();
  const cloudOwner = useCloudOwner(state.config?.cloudHome === true);
  const team = useTeamPeople();
  const endHowTo = useCallback(() => endCloudHowTo(dispatch), [dispatch]);
  const showThreads = useShowThreads();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const { capabilities } = useDesktopCapabilities();
  const phone = useMediaQuery(PHONE_LAYOUT, false);
  const importReturnRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const [confirm, setConfirm] = useState<{ kind: BotConfirmKind; bot: Bot } | null>(null);
  const cancelConfirm = useCallback(() => setConfirm(null), []);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renameRequest, setRenameRequest] = useState<{ botId: string; nonce: number } | null>(null);
  const requestRename = useCallback((botId: string) => setRenameRequest(current => ({ botId, nonce: (current?.nonce ?? 0) + 1 })), []);
  const [sectionPicker, setSectionPicker] = useState<MenuState | null>(null);
  const [newTeam, setNewTeam] = useState(false);
  const [teamMenu, setTeamMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const [teamSettings, setTeamSettings] = useState<string | null>(null);
  const teamSettingsAllowed = useOwnerOrAdmin(), canManageDepartment = useDepartmentManageCheck(), canOpenDepartment = useDepartmentOpenCheck();
  const teamMotion = useHeldMenuMotion(teamMenu);
  const teamMenuReturn = useRef<HTMLElement | null>(null);
  const closeTeamMenu = () => {
    (teamMenuReturn.current?.isConnected ? teamMenuReturn.current : sidebarRef.current)?.focus();
    setTeamMenu(null);
  };
  const openTeamMenu = (name: string, x: number, y: number, returnTo: HTMLElement) => {
    teamMenuReturn.current = returnTo;
    setTeamMenu({ name, x: Math.max(8, Math.min(x, window.innerWidth - 266)), y });
  };
  const [deletingTeam, setDeletingTeam] = useState<string | null>(null);
  const [teamDeletePending, setTeamDeletePending] = useState(false);
  const teamDeleteRunning = useRef(false);
  const [moveToTeam, setMoveToTeam] = useState<string | null>(null); const [peopleDepartment, setPeopleDepartment] = useState<string | null>(null); const [interDeptOpen, setInterDeptOpen] = useState(false);
  const [renameTeam, setRenameTeam] = useState<string | null>(null);
  const [shareTeam, setShareTeam] = useState<string | null>(null);
  const [roomMenu, setRoomMenu] = useState<{ groupId: string; x: number; y: number } | null>(null);
  const [roomSectionPicker, setRoomSectionPicker] = useState<{ groupId: string; x: number; y: number } | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);
  const deletingRoom = deletingRoomId ? state.groups.find((g) => g.id === deletingRoomId) : undefined;
  const [plusOpen, setPlusOpen] = useState(false), [plusPlaces, setPlusPlaces] = useState(false), closePlus = () => setPlusOpen(false), [newBotError, setNewBotError] = useState<string | null>(null), newBot = () => dispatch({ type: "newBot", onError: setNewBotError });
  const plusMotion = useMenuMotion(plusOpen);
  const advanced = useAdvancedMode();
  const attentionPinned = useAttentionPinned();
  const inboxSupport = useInboxSupport();
  const [newRoom, setNewRoom] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newFolderBotId, setNewFolderBotId] = useState<string | null>(null);
  const [newTaskFolderBotId, setNewTaskFolderBotId] = useState<string | null>(null);
  const newTaskFolderBot = state.bots.find((bot) => bot.id === newTaskFolderBotId);
  const [teamLibraryOpen, setTeamLibraryOpen] = useState(false);
  const [importUrl, setImportUrl] = useState<string | null>(null);
  const [archivedBotsOpen, setArchivedBotsOpen] = useState(false);
  const [teamFeedback, setTeamFeedback] = useState<ArchiveNotice | null>(null);
  const [query, setQuery] = useState("");
  const [temporary, setTemporary] = useState<"search" | "list" | null>(null);
  const searchOpen = temporary === "search", listOpen = temporary === "list";
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => searchInput.current?.focus(), []);
  // Simple on a desktop is the focus layout: the rail of bot faces, and the whole sidebar pulled in from the window's edge or kept open.
  const storedDensity = useSidebarDensity(), pull = useEdgePull(), focus = !advanced && !phone;
  const sidePanelOpen = state.computerOpen || state.inspectorOpen || besidePanel;
  const sizing = useSidebarWidth({ simple: !advanced, sidePanelOpen, sidebarRef, widthLimit });
  const collapseToIcons = autoFold && (!sizing.resizing || sizing.maxWidth < SIDEBAR_MIN_WIDTH);
  const density = phone ? "comfortable" : focus
    ? (pull.open.left || (pull.pinned.left && !collapseToIcons) ? "comfortable" : "icons")
    : temporary ? "comfortable" : collapseToIcons ? "icons" : storedDensity;
  const floating = advanced && !phone && (listOpen || (collapseToIcons && searchOpen));
  const simple = !advanced && density !== "icons";
  const simpleDesk = simple && !phone;
  const rail = !advanced && density === "icons";
  const pinnedCircles = usePinnedCircles(), sidebarWorkspaceMode = useSidebarWorkspaceMode(), showNativeBots = sidebarWorkspaceMode === "bots" || Boolean(query.trim()); useHasWorkspaceSelection();
  const compact = advanced && !phone && showThreads;
  const universalPins = useUniversalPins() && !compact;
  const [pinnedCircleThreadsCollapsed, setPinnedCircleThreadsCollapsed] = useState(true);

  const toggleList = advanced && !phone && sidebarWorkspaceMode !== "bots" && (density === "icons" || listOpen)
    ? () => setTemporary(listOpen ? null : "list") : undefined;
  const spaceForAgent = useMemo(createSidebarSpaceResolver, []);
  const externalOpened = useCallback(() => {
    if (listOpen) setTemporary(null);
    onOpened?.();
  }, [listOpen, onOpened]);
  useEffect(() => {
    if (density === "icons") setQuery("");
    if (listOpen && (!advanced || phone || sidebarWorkspaceMode === "bots")) setTemporary(null);
  }, [density, listOpen, advanced, phone, sidebarWorkspaceMode]);

  const toggleCollapsed = () => {
    if (focus) toggleEdgePin("left"); else setSidebarDensity(density === "icons" ? "comfortable" : "icons");
  };
  useEffect(() => {
    if ((collapseToIcons && !focus) || phone || listOpen) return;
    const onKey = (event: KeyboardEvent) => { if (isSidebarToggle(event)) { event.preventDefault(); toggleCollapsed(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapseToIcons, phone, density, focus, listOpen]);

  useEffect(() => {
    if (!open || confirm || deletingRoom) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose, confirm, deletingRoom]);

  const plusMenuRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(plusOpen, plusMenuRef, () => setPlusOpen(false));

  useEffect(() => {
    if (remoteClient) return;
    return window.ogb?.onPackageInstall?.((url) => setImportUrl(url));
  }, [remoteClient]);

  useEffect(() => {
    if (!teamFeedback) return;
    const timer = window.setTimeout(() => setTeamFeedback(null), 5000);
    return () => window.clearTimeout(timer);
  }, [teamFeedback]);

  const archiveBot = async ({ id }: Pick<Bot, "id">) => {
    const bot = currentArchivableBot(state.bots, id);
    if (bot) await archiveBotWithNotice(bot, { bots: state.bots, selectedId: state.selectedId, dispatch, showThreads, notify: setTeamFeedback });
  };
  // Archives from the bot panel report here too, with the same Undo.
  useEffect(() => onArchiveNotice(setTeamFeedback), []);

  const undoBotArchive = async (bot: { id: string; name: string }) => {
    setTeamFeedback(null);
    try {
      const response = await api(`/api/bots/${bot.id}`, {
        method: "PATCH",
        body: JSON.stringify({ hidden: false }),
      });
      dispatch({ type: "botPatched", bot: response.bot });
      openBot(dispatch, response.bot, showThreads);
      setTeamFeedback({ error: false, text: t("sidebar.archived.restored", { name: bot.name }) });
    } catch (cause) {
      setTeamFeedback({ error: true, text: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  // A framed window (WindowFrameBar) holds the traffic lights in its top bar, and the rail's button unless Simple's corner
  // holds it, beside the bot tiles. With the frame off on macOS, the traffic lights sit in the top row's corner.
  const framed = windowFramed(capabilities), corner = sidebarCorner({ framed, advanced, phone, icons: density === "icons" });
  const lights = capabilities.windowChrome === "mac-inset" && !framed;
  const draggableChrome = capabilities.windowChrome !== "native";
  // SAFETY: Electron's -webkit-app-region is not in React's CSSProperties type; the renderer accepts it as an inline
  // style.
  const windowDragStyle = draggableChrome
    ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
    : undefined;
  // SAFETY: interactive buttons must opt out of the draggable title-bar region.
  const windowNoDragStyle = draggableChrome
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  const q = query.trim().toLowerCase();
  const sections = useSidebarSections({ simple, rail, density, query: q, label: sectionLabel, sidebarRef, departments: useDepartmentOrder(state.sections, dispatch) });
  const botDrag = useSidebarBotDrag({ dispatch, announce: sections.announce, onNamed: sections.focusHeader, onRenamed: sections.renamed,
    onError: (text) => setTeamFeedback({ error: true, text }), onCancelled: () => sidebarRef.current?.focus() }), roomDrag = useSidebarRoomDrag({ dispatch, announce: sections.announce, enabled: (sections.interactive || density === "icons") && !phone && !q, groups: state.groups });

  const sideLists = useTeamSideLists(state), listedBots = sideLists.bots
    .filter((b) => !b.hidden && !isPlaceId(b.id)); // a My Cloud bot open in place is drawn as its own row of the one list
  const wideAdvanced = advanced && !phone && density !== "icons";
  const viewerEmail = useViewerEmail(), welcoming = useWelcomingBot();
  const railRows = compact && showNativeBots && !q;
  useRowNavigation(sidebarRef, RAIL_ROW, railRows);
  const lastPaneReveal = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (compact && state.revealThread) lastPaneReveal.current = state.revealThread.nonce;
  }, [compact, state.revealThread]);
  useLayoutEffect(() => {
    if (railRows && state.activeView === "chat" && sidebarRef.current) {
      return watchSidebarSelection(sidebarRef.current.querySelector<HTMLElement>(`${RAIL_ROW}[aria-current="page"]`));
    }
  }, [railRows, state.activeView, state.selectedId, density]);
  const titleMatches: { bot: Bot; matches?: Set<string>; openBot?: boolean }[] = [], matchingBots: Bot[] = [];
  for (const bot of listedBots) {
    const matchesBot = !q || bot.section?.toLowerCase().includes(q) || bot.name.toLowerCase().includes(q) ||
      (bot.title ?? "").toLowerCase().includes(q) || botPreview(bot, visibleMessages(bot), state.instances, advanced).toLowerCase().includes(q);
    if (q && (!showThreads || wideAdvanced) && bot.id !== welcoming && !someoneElsesDefaultBot(bot, viewerEmail)) {
      if (wideAdvanced) {
        const folders = new Set(bot.projects?.filter((project) => project.name.toLowerCase().includes(q)).map((project) => project.id));
        const matches = new Set(bot.tasks?.filter((task) => !task.routineRunId && (matchesTaskTitle(task.title, q) || (task.threadId !== bot.mainThreadId && task.projectId && folders.has(task.projectId)))).map((task) => task.threadId));
        if (matches.size || folders.size) {
          titleMatches.push({ bot, matches, openBot: matchesBot });
          continue;
        }
      } else if (searchMatchesThreads(q, bot.tasks)) titleMatches.push({ bot });
    }
    if (matchesBot || (!wideAdvanced && searchMatchesThreads(q, showThreads ? bot.tasks : undefined, bot.projects))) matchingBots.push(bot);
  }
  const visibleGroups = sideLists.groups.filter((g) => !q || g.section?.toLowerCase().includes(q) || groupDisplayName(g).toLowerCase().includes(q) || g.tasks?.some((task) => matchesTaskTitle(task.title, q)));
  const placed = useOtherPlaceBots(q), placeHere = useOneListHere(), oneList = useOneList(matchingBots, placed, state.sections ?? NO_SECTIONS, dispatch, state.hydrated === true), placeList = usePlaceList(placed, matchingBots.length, q, density === "icons", sections);
  const parts = partitionSidebarBots(botDrag.preview(oneList?.bots ?? matchingBots), { universalPins, viewerEmail, welcoming, searching: Boolean(q) });
  const saved = simpleDesk ? withPrimaryTile(parts, myDefaultBot(state.bots, viewerEmail)?.id) : { ...parts, primary: null };
  // Rows keep their place while the app is in use: unread, work and a wait on the person show as marks on the row, never
  // as a move to the top or into an Unread list. Only a pin, a drag, Alt+Up/Down or a move to a department moves a row.
  const floats = () => false;
  const { primary, unsectionedChief } = saved;
  const { pinnedBots, filed, unreadBots, unreadCount, sectionChiefs, sectionedBots, unsectionedBots, inPlace } = sidebarBotRows(saved, floats, false);
  /** A group's row; with `open`, the row of a default group nobody opened yet (DefaultGroupRow). */
  const groupRow = (group: Group, open?: Parameters<DefaultGroupRowDraw>[1]) => <GroupListItem key={group.id} group={group} viewerEmail={viewerEmail} density={density} query={q} onMenu={setRoomMenu} onOpen={open} onOpened={onOpened} />;
  const teamHub = (group: Group) => !group.dm && group.defaultKind === "team", searchPill = <SidebarSearchPill query={query} onQuery={setQuery} autoFocus={searchOpen} />;
  /** What is the team's (its people, group chats, a default group nobody opened yet, an empty department, a department's
   * bots to manage) is listed under "Team" alone: never under "Just me". */
  const onTeamSide = !sideLists.switchable || sideLists.side === "team", standIns = !q && !remoteClient && onTeamSide;
  const everyoneGroup = visibleGroups.find(teamHub), { botChats, sectionedRooms, unsectionedRooms } = partitionSidebarGroups(everyoneGroup ? visibleGroups.filter((group) => group !== everyoneGroup) : visibleGroups);

  const sectionNames = sectionsInUse([...(onTeamSide && !q ? oneList?.sections ?? state.sections ?? [] : []), ...botDrag.pending], [...filed, ...sectionedRooms]);
  const drops = botDrag.arrange({ enabled: (sections.interactive || density === "icons") && !phone, withinList: density === "icons", main: inPlace.unsectionedBots, sectioned: inPlace.sectionedBots, departments: sectionNames, bots: state.bots, taken: departmentNames(state), floats, route: oneList?.route });
  const headPins = (wideAdvanced || compact) && !universalPins && pinnedBots.length > 0 ? pinnedBots : null;
  const naturalSectionIds = [
    ...(pinnedBots.length > 0 && !universalPins && !simpleDesk && !headPins ? [PINNED_SECTION_ID] : []),
    ...(unsectionedRooms.length > 0 ? [CHANNELS_SECTION_ID] : []),
    ...(botChats.length > 0 ? [BOT_CHATS_SECTION_ID] : []),
    ...(unsectionedBots.length > 0 || drops.slot ? [BOTS_SECTION_ID] : []),
    ...sectionNames.map(userSectionId),
  ];
  const layout = sections.arrange(naturalSectionIds);
  const sectionIds = placeList && !placeList.ownShown ? [] : withUnreadSection(layout.sectionIds, unreadBots.length > 0);
  const showPinnedCircleThreads = !simpleDesk && !wideAdvanced && pinnedCircleThreadListVisible(pinnedCircles, density, pinnedBots.length);
  const tiles = simpleDesk && (primary !== null || pinnedBots.length > 0);
  const unpinDrop = useTileUnpinDrop(tiles && !phone && !remoteClient, dispatch);
  const { interactive: layoutInteractive, collapsed: sectionCollapsed, toggle: toggleSection } = sections;
  const archivedBots = state.bots.filter((bot) => bot.hidden && !bot.movedTo);
  const archivedEntry = remoteClient ? undefined : { count: archivedBots.length, open: () => setArchivedBotsOpen(true) };
  // This computer is where one is unless told otherwise, so only another place is named.
  const elsewhere = window.ogb?.remoteClient?.active === true || state.config?.cloudHome === true || state.cloudHowTo;
  const inboxInTopBar = density !== "icons" && !simple && !phone;
  const showAttention = (advanced && inboxSupport === "no") || (attentionPinned && density !== "icons");
  const attention = showAttention ? crossBotAttentionThreads(state.bots, state.pendingQueued, undefined, state.groups) : [];
  const inboxRunning = showAttention ? attentionHasRunningWork(attention) : hasCrossBotRunningWork(state.bots, state.pendingQueued, state.groups);
  const restoreBot = teamFeedback?.restoreBot, pendingUndo = teamFeedback?.undo ?? (restoreBot ? () => void undoBotArchive(restoreBot) : undefined);
  const botRow = (bot: Bot) => {
    const placed = isPlacedBot(bot);
    const row = botRowProps(state, placed ? otherPlaceDispatch(bot, dispatch) : dispatch, bot, {
      density, compact, query: q, onMenu: placed ? openPlacedMenu : setMenu, placeHere,
      renameRequest: renameRequest?.botId === bot.id ? renameRequest.nonce : 0, ...drops.row(bot.id),
    });
    if (threadsPane === "open" || (!q && (compact || row.reveal?.nonce === lastPaneReveal.current))) row.reveal = null;
    row.runsInPane = compact && row.selected && threadsPane === "open";
    row.headPin = railRows && Boolean(headPins?.includes(bot));
    row.menuOpen = railRows && menu?.botId === bot.id;
    if (compact && !placed && (team ? mayRename(bot, team) : !state.config?.team)) row.requestRename = requestRename;
    return row;
  };
  const circleDetails = wideAdvanced ? ({ bot, selected, drafting, pendingQueued, dispatch }: BotRowProps) => (
    <div key={bot.id} role="group" aria-label={bot.name} className="has-[>:only-child]:hidden">
      <div className="truncate px-2 py-1 text-[12px] text-ink-secondary">{bot.name}</div>
      <RowMoveNoteOf bot={bot} shown={false} inset={24} />
      <SidebarBotActivity bot={bot} rowThreadId={selected ? bot.threadId : botOpensTo(bot, showThreads)} density={density} pendingQueued={pendingQueued} dispatch={dispatch} runsOnly={showThreads} showingRun={selected && !drafting} />
    </div>
  ) : undefined;
  const headPinRoster = headPins && <PinnedBotRoster bots={headPins} density={density} circles={pinnedCircles && !compact} row={botRow} listItem={BotListItem} circleDetails={circleDetails} />;
  const plusItem = cn(MENU_ITEM, "text-ink hover:bg-menu-hover"), plusBot = state.activeView === "chat" ? state.bots.find((candidate) => candidate.id === state.selectedId) : undefined, plusRoom = state.activeView === "chat" ? state.groups.find((candidate) => candidate.id === state.selectedId && !candidate.dm) : undefined, plusRoomBusy = Boolean(plusRoom && !roomFeedShows(state.config, plusRoom) && (plusRoom.busyBotId || plusRoom.working));
  const plusControl = (
    <div ref={plusMenuRef} className="contents">
    <button
      ref={importReturnRef}
      onClick={() => setPlusOpen((o) => !o)}
      aria-label={remoteClient ? t("sidebar.new") : t("sidebar.newOrShare")}
      className={phone ? PHONE_TOP_BUTTON : simpleDesk ? SIMPLE_DESK_BUTTON : rail || simple ? SIMPLE_TOP_BUTTON : cn(
        "flex items-center justify-center text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        density === "icons" ? "size-[46px] shrink-0 rounded-xl" : "size-8 rounded-full",
      )}
      title={remoteClient ? t("sidebar.new") : t("sidebar.newOrShare")}
    >
      <Plus size={phone || (density === "icons" && !rail) ? 20 : 16} />
    </button>
    {plusMotion.shown && (
      <>
        <div role="menu" aria-label={remoteClient ? t("sidebar.new") : t("sidebar.newOrShare")} onKeyDown={navigateThreadMenu} data-choosing-place={plusPlaces || undefined} className={cn(
          "absolute z-40 w-max min-w-[200px] overflow-hidden", MENU_SHEET, plusPlaces && "[&>:not([data-new-bot-places])]:hidden",
          rail ? "start-full top-0 ms-4" : cn("top-full", advanced ? "mt-1" : "mt-1.5", density === "icons" ? "start-0" : "end-0 max-w-[calc(100vw_-_48px)] md:max-w-[calc(min(var(--sidebar-width),var(--sidebar-max))_-_48px)]"),
          plusMotion.className,
        )} {...plusMotion.exitProps}>
          {advanced && <button
            onClick={() => {
              setPlusOpen(false);
              setNewChatOpen(true);
            }}
            role="menuitem"
            className={plusItem}
          >
            <MessageSquarePlus size={16} className="text-ink-secondary" />
            {t("sidebar.newChat.title")}
          </button>}
          {!advanced && plusBot && !threadReadOnly(plusBot, sideLists.side) && <><button role="menuitem" className={plusItem} onClick={() => { setPlusOpen(false); dispatch({ type: "newTask", botId: plusBot.id }); }}><SquarePen size={16} className="shrink-0 text-ink-secondary" /><span className="min-w-0 truncate" title={plusBot.name}>{t("sidebar.newConversationWith", { name: plusBot.name })}</span></button><div role="separator" className={MENU_ITEM_SEPARATOR} /></>}{plusRoom && <><button role="menuitem" data-plus-room-thread={plusRoom.id} disabled={plusRoomBusy} title={plusRoomBusy ? t("task.newBusy") : undefined} className={cn(plusItem, "disabled:opacity-40")} onClick={() => { setPlusOpen(false); dispatch({ type: "newGroupTask", groupId: plusRoom.id }); }}><SquarePen size={16} className="shrink-0 text-ink-secondary" /><span className="min-w-0 truncate" title={groupDisplayName(plusRoom)}>{t("sidebar.newThreadIn", { name: groupDisplayName(plusRoom) })}</span></button><div role="separator" className={MENU_ITEM_SEPARATOR} /></>}
          {(teamSettingsAllowed !== false || state.config?.team) && <NewBotItems itemClass={plusItem} advanced={advanced} onClose={closePlus} onNewBot={newBot} onChoosing={setPlusPlaces} />}
          {!remoteClient && <button onClick={() => { setPlusOpen(false); openNewProjectSessionDialog({ kind: "agy" }); }} role="menuitem" className={plusItem}><FolderPlus size={16} className="text-ink-secondary" /><span className="flex-1">{t("externalAgents.plusMenu.newProjectSession")}</span></button>}
          <button
            onClick={() => {
              setPlusOpen(false);
              setNewRoom(true);
            }}
            role="menuitem"
            className={plusItem}
          >
            <Users size={16} className="text-ink-secondary" />{t("sidebar.newChannel.title")}
          </button>
          {!remoteClient && <InvitePeopleMenuItem itemClass={plusItem} onClose={() => setPlusOpen(false)} />}
          {!remoteClient && teamSettingsAllowed !== false && <button onClick={() => { setPlusOpen(false); setNewTeam(true); }} role="menuitem" className={plusItem}><FolderPlus size={16} className="text-ink-secondary" />{t("sidebar.addDepartment")}</button>}
          {!remoteClient && ((state.sections?.length ?? 0) >= 1 || state.departmentMeta.coordination.enabled) && <button onClick={() => { setPlusOpen(false); setInterDeptOpen(true); }} role="menuitem" className={plusItem}><Network size={16} className="shrink-0 text-ink-secondary" /><span className="min-w-0 truncate">{t("team.coordination.menu")}</span></button>}
          {!remoteClient && <>
          {teamSettingsAllowed !== false && <button
            onClick={() => { setPlusOpen(false); setTeamLibraryOpen(true); }}
            role="menuitem"
            className={plusItem}
          >
            <LayoutTemplate size={16} className="text-ink-secondary" />
            {t("sidebar.teamLibrary")}
          </button>}
          {teamSettingsAllowed !== false && <button onClick={() => { setPlusOpen(false); setImportUrl(""); }} role="menuitem" className={plusItem}><FolderInput size={16} className="text-ink-secondary" />{t("sidebar.import")}</button>}
          {advanced && !phone && archivedBots.length > 0 && (
            <button
              onClick={() => {
                setPlusOpen(false);
                setArchivedBotsOpen(true);
              }}
              role="menuitem"
              className={plusItem}
            >
              <Archive size={16} className="text-ink-secondary" />
              <span className="flex-1">{t("sidebar.archived.title")}</span>
              <span className="text-[12px] text-ink-secondary">{archivedBots.length}</span>
            </button>
          )}
          </>}
        </div>
      </>
    )}
    </div>
  );

  return (
    <aside
      ref={sidebarRef} data-look="sidebar" data-sidebar-root={!phone || open ? "" : undefined}
      tabIndex={-1}
      aria-label={t("sidebar.aria")}
      data-native-view-overlay
      data-sidebar
      // The rail is a handle: resting on it pulls the whole sidebar in, as the window's left edge does.
      onPointerEnter={rail && focus ? () => armEdge("left") : undefined} onPointerLeave={rail && focus ? () => disarmEdge("left") : undefined}
      onKeyDownCapture={(e) => {
        if (!(e.target instanceof Element) || e.target instanceof HTMLInputElement) return;
        if (compact && e.target.closest("[data-sidebar-bot-row]") && !e.target.matches("[data-sidebar-bot-row]")) return;
        if ((e.key === "Enter" || e.key === " ") && e.target.closest("[data-sidebar-bot-row], [data-sidebar-group-row], [data-sidebar-thread-row], [data-sidebar-inbox], [data-sidebar-hero], [data-sidebar-tile], [data-sidebar-activity-row], [data-sidebar-nav]")) clearWorkspaceSelection();
      }} onClick={(event) => {
        if (!(event.target instanceof Element) || event.target instanceof HTMLInputElement) return;
        if (event.target.closest("[data-sidebar-bot-row], [data-sidebar-group-row], [data-sidebar-thread-row], [data-sidebar-inbox], [data-sidebar-hero], [data-sidebar-tile], [data-sidebar-activity-row], [data-sidebar-nav]")) clearWorkspaceSelection();
        if (event.target.closest("[data-sidebar-bot-row], [data-sidebar-thread-row]")) onOpened?.();
      }}
      style={{ "--sidebar-width": `${sizing.width}px`, "--sidebar-max": sizing.cssMax } as CSSProperties}
      className={cn(
        "relative flex h-full shrink-0 flex-col border-e-[0.5px] border-edge bg-panel max-md:[--scroll-fade-surface:var(--color-app)]",
        sizing.resizing && !sizing.snapping ? "transition-none" : "transition-[width] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
        rail ? "w-[68px]" : density === "icons" || floating ? "w-[80px]" : "w-[280px] md:w-[var(--sidebar-width)]",
        "md:max-w-[var(--sidebar-max)]",
        // max-md: rather than an md: cancel: Tailwind v4 emits the native `translate`, and any value but `none` makes
        // this a containing block for its `fixed` descendants.
        "max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-full max-md:bg-app",
        "max-md:transition-transform max-md:duration-200",
        open ? "max-md:translate-x-0" : "max-md:-translate-x-full",
      )}
    >
      <GlassScrollFrame className={floating ? "absolute inset-y-0 start-0 z-40 w-[280px] bg-panel shadow-xl" : "flex-1"} fade><PlaceTint />
      <GlassBar edge="top" className="z-30">
      <div
        data-sidebar-top-row={corner ? "corner" : simpleDesk ? "simple" : true}
        className={cn(
          "flex items-center",
          density === "icons" ? "flex-col gap-1 px-2 pt-3.5 pb-1" : corner ? "relative h-12 ps-5 pe-3" : simpleDesk ? "relative h-[60px] px-4 py-3" : "relative pl-4 pr-2",
          density !== "icons" && !simpleDesk && !lights && "h-12 max-md:h-16",
        )}
        style={corner ? undefined : density !== "icons" && lights && !simpleDesk ? { ...windowDragStyle, height: MAC_TRAFFIC_LIGHT_CENTER_Y * 2 } : windowDragStyle}
      >
        {phone ? (
          <div className="shrink-0" style={windowNoDragStyle}><SidebarProfileMenu iconOnly circle /></div>
        ) : lights ? (
          // The traffic lights span 16-76px of the window; nothing clickable starts before 88px, with the window's rail
          // beside the page or not.
          <div aria-hidden="true" data-traffic-light-space className={density === "icons" ? "h-5 w-full" : "w-[72px] shrink-0 md:w-[calc(72px_-_var(--rail-beside,0px))]"} />
        ) : null}{!phone && !framed && <ChromeRailToggle advanced={advanced} icons={density === "icons"} style={windowNoDragStyle} />}
        {density !== "icons" && (simpleDesk ? <div data-sidebar-top-slot className={cn("me-2 min-w-0 flex-1", !framed && "ms-2.5")} style={windowNoDragStyle}>{!lights && searchPill}</div> : (
          <div data-sidebar-top-slot className={cn("@container/sidebar-top flex min-w-0 flex-1 items-center", simple && "justify-end")}>
            {!simple && !phone && <SidebarAtelierTopPill style={windowNoDragStyle} />}{inboxInTopBar && <div className="flex" style={windowNoDragStyle}><SidebarInboxRow icons={false} top large={false} running={inboxRunning} /><TodoEntry className={TOP_BAR_ICON} iconSize={16} onOpened={onOpened} /><KbEntry className={TOP_BAR_ICON} iconSize={16} onOpened={onOpened} /></div>}
            {!simple && <div data-sidebar-top-spacer className="min-w-0 flex-1 @min-[96px]/sidebar-top:min-w-6" />}
            <div data-sidebar-top-switcher className={simple ? "flex min-w-0 items-center" : "flex min-w-0 max-w-[140px] items-center"}>
              {!placeList?.coversRail && (simple || elsewhere) && <DesktopWorkspaceSwitcher inline pill={simple} cloudHome={state.config?.cloudHome === true} place={state.config?.team?.name} owner={cloudOwner} howTo={state.cloudHowTo} onMenuClosed={endHowTo} />}
            </div>
          </div>
        ))}
        {!rail && <div
          data-sidebar-top-buttons
          className={cn("relative flex shrink-0 items-center", density === "icons" ? "flex-col gap-1" : simpleDesk ? "gap-2" : simple ? "gap-1 pl-0.5" : "ml-0.5 gap-0.5")}
          style={windowNoDragStyle}
        >
          {focus && <KeepOpen edge="left" />}{simpleDesk && <SidebarInboxButton className={SIMPLE_DESK_BUTTON} iconSize={16} running={inboxRunning} />}{!inboxInTopBar && <TodoEntry className={phone ? PHONE_TOP_BUTTON : simpleDesk ? SIMPLE_DESK_BUTTON : density === "icons" ? "flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink" : SIMPLE_TOP_BUTTON} iconSize={density === "icons" ? 20 : 16} onOpened={onOpened} />}
          {density === "icons" && !phone && <SidebarAtelierTopPill compact style={windowNoDragStyle} />}
          {density === "icons" && <SidebarIconsSearch ref={searchButton} onClick={() => setTemporary("search")} />}
          {advanced && inboxSupport === "no" && <SidebarActiveThreads entries={attention} icons={density === "icons"} phone={phone} dispatch={dispatch} />}
          {plusControl}
        </div>}
      </div>

      {density === "icons" && !rail && !placeList?.coversRail && <DesktopWorkspaceSwitcher compact cloudHome={state.config?.cloudHome === true} place={state.config?.team?.name} owner={cloudOwner} howTo={state.cloudHowTo} onMenuClosed={endHowTo} />}
      <OrganizationIdentity compact={density === "icons"} />
      {phone || density === "icons" ? null : simple ? lights && <div className="px-4 pb-2">{searchPill}</div> : searchOpen && <div className="px-3 pt-0.5 pb-2">
        <div className={cn("flex h-8 items-center gap-2 rounded-full px-3 focus-within:ring-focus", ELEVATED_CONTROL)}>
          <Search size={15} className="shrink-0 text-ink-secondary" />
          <input
            ref={searchInput}
            value={query}
            autoFocus={searchOpen}
            onBlur={() => { if (searchOpen && !q) setTemporary(null); }}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setQuery("");
              if (!searchOpen) return;
              e.stopPropagation();
              flushSync(() => setTemporary(null));
              searchButton.current?.focus();
            }}
            placeholder={t("sidebar.search")}
            aria-label={t("sidebar.searchAria")}
            className="w-full bg-transparent text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none"
          />
        </div>
      </div>}
      {!q && <TeamSideSwitch compact={density === "icons"} listOnly={phone} />}{!q && !inboxInTopBar && !simpleDesk && !rail && <SidebarInboxRow icons={density === "icons"} large={!advanced} running={inboxRunning} onOpened={onOpened} />}
      {showNativeBots && universalPins && pinnedBots.length > 0 && !simpleDesk && (
        <SidebarPinnedArea resizable={pinnedCircles && density !== "icons" && !phone}>
          {density !== "icons" && !pinnedCircles && (
            <div className="px-2 pb-1 pt-1 text-[12px] font-medium leading-4 text-ink-secondary">
              {t("sidebar.section.pinned")}
            </div>
          )}
          <PinnedBotRoster
            bots={pinnedBots}
            circleDetails={circleDetails}
            density={density}
            circles={pinnedCircles}
            row={botRow}
            listItem={BotListItem}
          />
        </SidebarPinnedArea>
      )}

      {attentionPinned && density !== "icons" && (
        <SidebarAttentionPanel
          entries={attention}
          onUnpin={() => setAttentionPinned(false)}
          onJump={(entry) => attentionJump(dispatch, entry, state)}
          collapsed={sectionCollapsed(ATTENTION_SECTION_ID)}
          onToggle={layoutInteractive ? () => toggleSection(ATTENTION_SECTION_ID) : undefined}
        />
      )}

      {showNativeBots && tiles && <SidebarTileGrid primary={primary} pinned={pinnedBots} row={botRow} dispatch={dispatch} pinnable={!remoteClient} />}
      </GlassBar>

      {(!collapseToIcons || sizing.resizing) && !listOpen && !phone && <SidebarResizeHandle sizing={sizing} sidebarRef={sidebarRef} avatars={density === "icons"} avatarsWidth={rail ? 68 : 80}
        onAvatars={(avatars) => (focus ? setEdgePin("left", !avatars) : setSidebarDensity(avatars ? "icons" : "comfortable"))} style={windowNoDragStyle} />}

      <GlassScroller data-sidebar-list="" {...unpinDrop.props} data-unpin-drop={unpinDrop.over ? "" : undefined}
        className={cn("overscroll-y-none [scrollbar-width:none]", !rail && (simpleDesk ? "px-3" : "px-2"), unpinDrop.enabled && DROP_ZONE, unpinDrop.over && "bg-ink/[0.04]")}>
        <div className={cn("flex flex-col", simpleDesk ? cn("gap-0.5 pb-2", !tiles && "pt-2") : advanced ? "gap-0.5" : "gap-1 pb-2 pt-2")}>
          {titleMatches.map(({ bot, matches, openBot }) => {
            const row = botRow(bot);
            const heading = "truncate px-3 py-1 text-[12px] text-ink-secondary";
            return <div key={bot.id}>
              {openBot
                ? <button type="button" data-sidebar-result-bot={bot.id} data-sidebar-nav="" className={cn(heading, "w-full rounded-lg text-start hover:bg-raised hover:text-ink")}
                    onClick={() => openBotRow(dispatch, bot, showThreads, row.selected)}>{bot.name}</button>
                : <div data-sidebar-result-bot={matches ? bot.id : undefined} className={heading}>{bot.name}</div>}
              <BotThreadList {...row} searchMatches={matches} focusAfterRenameGone={matches ? focusSearch : undefined} />
              {matches && <SidebarBotActivity bot={bot} rowThreadId={bot.threadId} density={density} pendingQueued={row.pendingQueued} dispatch={dispatch} runsOnly showingRun={row.selected && !row.drafting} />}
            </div>;
          })}
          <SidebarWorkspaceModeBar density={density} query={query} listOnly={phone} toggleList={toggleList} />
          {!q && showNativeBots && <NeedsYouButton compact={density === "icons"} />}{!q && showNativeBots && onTeamSide && <SidebarPeople compact={density === "icons"} onOpened={onOpened} />}{showNativeBots && (everyoneGroup ? groupRow(everyoneGroup) : standIns && !state.groups.some(teamHub) && !state.departmentMeta.everyoneRemoved && <TeamHubDefaultRow bots={state.bots} sections={state.sections} draw={groupRow} onOpened={onOpened} />)}
          {showNativeBots && (unsectionedChief || headPins) && (!placeList || placeList.chiefAsBefore) && (phone && unsectionedChief ? (
            <PhoneHero bot={unsectionedChief} selected={botRow(unsectionedChief).selected} onOpen={() => openBotRow(dispatch, unsectionedChief, showThreads, botRow(unsectionedChief).selected)} onMenu={setMenu} />
          ) : (
            <div data-sidebar-head-bots="" className="mb-1.5 flex flex-col gap-0.5">
              {unsectionedChief && <BotListItem {...botRow(unsectionedChief)} />}{headPinRoster}
            </div>
          ))}
          {showNativeBots && placeList && <PlaceListTop list={placeList} simple={simple} dispatch={dispatch}>{unsectionedChief && <BotListItem {...botRow(unsectionedChief)} />}{headPinRoster}</PlaceListTop>}
          {showNativeBots && sectionIds.map((id, index) => {
            const sectionName = userSectionName(id), editable = oneList?.mirror ? null : sectionName;
            const managesBots = editable && state.bots.some(bot => !bot.hidden && bot.section?.trim() === sectionName);
            const departmentAction = editable ? t(managesBots ? "team.manageBotsIn" : "team.addBotsTo", { name: editable }) : undefined;
            const sectionChiefItems = sectionName
              ? sectionChiefs.filter((bot) => bot.section === sectionName)
              : [];
            const sectionGroupItems = (roomDrag.list(id === CHANNELS_SECTION_ID
                ? unsectionedRooms
                : id === BOT_CHATS_SECTION_ID
                  ? botChats
                  : sectionName
                    ? sectionedRooms.filter((group) => group.section === sectionName)
                    : [])); const departmentGroup = sectionName ? sectionGroupItems.find((group) => group.defaultKind === "department") : undefined;
            const sectionBotItems =
              id === PINNED_SECTION_ID
                ? pinnedBots
                : id === UNREAD_SECTION_ID
                  ? unreadBots
                  : id === BOTS_SECTION_ID
                  ? unsectionedBots
                  : sectionName
                    ? sectionedBots.filter((bot) => bot.section === sectionName)
                    : [];
            const headless = (simple || placeList?.grouped) && id === BOTS_SECTION_ID && index === 0;
            const collapsed = !headless && sectionCollapsed(id);
            const queued = collapsed ? [...sectionChiefItems, ...sectionBotItems].flatMap((bot) =>
              sidebarBotActivityTasks(bot, state.pendingQueued).filter((task) => task.queued).map((task) => `${bot.name}: ${task.title}`)) : [];
            const attention = collapsed
              ? sidebarSectionAttention(
                  [...sectionChiefItems, ...sectionBotItems],
                  sectionGroupItems,
                )
              : undefined;
            const carded = simpleDesk && sectionName !== null, tucked = simpleDesk && (carded || id === BOTS_SECTION_ID) && !collapsed && !drops.naming(sectionName) && teamMenu?.name !== sectionName && sectionChiefItems.length + sectionGroupItems.length + sectionBotItems.length > 0;
            return (
              <div
                key={id} data-sidebar-section-id={id} {...drops.zone(id, layout.zone(id))}
                {...(carded && { role: "group", "aria-label": sectionLabel(id), title: sectionLabel(id), "data-sidebar-card": "" })} style={departmentCardTint(carded && sectionName ? state.departmentMeta.colors?.[sectionName] : undefined)}
                className={cn(
                  "flex flex-col", advanced || simpleDesk ? "gap-0.5" : "gap-1",
                  density !== "icons" && index > 0 && !simple && (wideAdvanced ? "pt-1.5" : "pt-3"), simpleDesk && "group/card", carded && "my-[3px] rounded-2xl bg-ink/[0.04] p-1 [&>[data-sidebar-section-line]]:mt-0", carded && drops.into(sectionName) && "outline outline-2 -outline-offset-2 outline-accent/70",
                )}
              >
                {rail && index > 0 && <SidebarRailSeparator />}
                {layout.dropLine(id, "before")}
                {density !== "icons" && !headless && (
                  <SidebarSectionHeader
                    name={sectionLabel(id)}
                    line={simple} reserveMenu={simple && !remoteClient} tucked={tucked}
                    onMenu={!remoteClient && editable ? (button) => {
                      const rect = button.getBoundingClientRect();
                      openTeamMenu(editable, rect.right - 256, rect.bottom + 4, button);
                    } : undefined}
                    menuOpen={teamMenu !== null && teamMenu.name === sectionName}
                    onContextMenu={!remoteClient && layoutInteractive && editable ? (event) => {
                      event.preventDefault();
                      openTeamMenu(editable, event.clientX, event.clientY, event.currentTarget.querySelector<HTMLElement>("button") ?? event.currentTarget);
                    } : undefined}
                    collapsed={collapsed}
                    attention={attention}
                    onToggle={layoutInteractive ? () => toggleSection(id) : undefined}
                    {...layout.header(id)} {...(id === UNREAD_SECTION_ID && { ...(unreadCount > 0 && { count: unreadCount }), reorderable: false })} naming={drops.naming(sectionName)} dropInto={drops.into(sectionName)} department={sectionName !== null} color={sectionName ? state.departmentMeta.colors?.[sectionName] : undefined} quiet={(wideAdvanced || placeList?.grouped === true) && sectionName !== null}
                  />
                )}
                {collapsed && queued.length > 0 && <button type="button" onClick={() => toggleSection(id)}
                  title={`${t("task.queued")} · ${queued.join(", ")}`} aria-label={`${t("sidebar.section.expand", { name: sectionLabel(id) })} · ${t("task.queued")} · ${queued.join(", ")}`}
                  className="mx-3 mb-1 inline-flex h-7 items-center self-start rounded-full bg-raised/50 px-3 text-[13px] font-medium leading-4 text-ink-secondary hover:text-ink">{t("task.queued")} · {queued.length}</button>}
                {!collapsed && (
                  <>
                    {id === BOTS_SECTION_ID && drops.slot}{departmentGroup && departmentRoomShown(departmentGroup, state.selectedId) && roomDrag.wrap(departmentGroup.id, groupRow(departmentGroup))}
                    {sectionChiefItems.map((bot) => <BotListItem key={bot.id} {...botRow(bot)} />)}
                    {sectionGroupItems.map((group) => group !== departmentGroup && roomDrag.wrap(group.id, groupRow(group)))}
                    {id === PINNED_SECTION_ID ? (
                      <PinnedBotRoster
                        bots={sectionBotItems}
                        density={density}
                        circles={pinnedCircles}
                        row={botRow}
                        listItem={BotListItem}
                      />
                    ) : sectionBotItems.map((bot) => <BotListItem key={bot.id} {...botRow(bot)} />)}
                    {!remoteClient && onTeamSide && editable && canManageDepartment(editable) && (layoutInteractive || (advanced && density === "icons")) && !drops.naming(sectionName) && (!simple || sectionChiefItems.length + sectionGroupItems.length + sectionBotItems.length === 0) && (
                      <button onClick={() => void (oneList?.realize(editable) ?? Promise.resolve()).then(() => setMoveToTeam(editable), () => {})} aria-label={departmentAction} title={departmentAction}
                        className={cn("my-1 flex items-center gap-1.5 rounded-md py-1.5 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink", density === "icons" ? "justify-center" : "mx-3 px-2")}>
                        <Plus size={13} />{density !== "icons" && t(managesBots ? "team.manageBots" : "team.addBots")}
                      </button>
                    )}
                  </>
                )}
                {layout.dropLine(id, "after")}
              </div>
            );
          })}
          <SidebarExternalSessions density={density} query={query} mode={sidebarWorkspaceMode} spaceForAgent={spaceForAgent} onOpened={externalOpened} />
          <SidebarExternalAgents density={density} query={query} mode={sidebarWorkspaceMode} spaceForAgent={spaceForAgent} onOpened={externalOpened} />
          {showNativeBots && <>
            {placeList && <PlaceGroups list={placeList} simple={simple} dispatch={dispatch} row={botRow} Item={BotListItem} />}
            <OtherPlaceLine query={query} icons={density === "icons"} /><PlacedBotMenuHost />
            <MovedBotRows bots={state.bots} compact={density === "icons"} />
            <MovedToMyCloudRow bots={state.bots} compact={density === "icons"} />
            <MovedToPlaceRows bots={state.bots} compact={density === "icons"} />
          </>}
          {q && <SearchResults query={query} onLanded={() => { setQuery(""); setTemporary(null); onOpened?.(); }} />}
          {showNativeBots && showPinnedCircleThreads && (
            <PinnedCircleThreadSection
              bots={pinnedBots}
              collapsed={pinnedCircleThreadsCollapsed}
              onToggle={() => setPinnedCircleThreadsCollapsed((collapsed) => !collapsed)}
              row={botRow}
            />
          )}
        </div>
      </GlassScroller>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {sections.announcement}
      </p>

      <GlassBar edge="bottom">
      <LiveCallPill
        currentBotId={state.activeView === "chat" ? state.selectedId : null}
        onOpen={(botId, threadId) => openThread(dispatch, { botId, threadId }, state, showThreads)}
        iconOnly={density === "icons"}
      />

      {rail ? <SimpleRailFooter
        owner={cloudOwner}
        archived={archivedEntry}
      /> : phone ? <SidebarPhoneBar query={query} onQuery={setQuery} archived={archivedEntry} /> : <SidebarFooter density={density} simple={simpleDesk} owner={cloudOwner} archived={archivedEntry} toolsCollapsed={sectionCollapsed(TOOLS_SECTION_ID)} onToggleTools={() => toggleSection(TOOLS_SECTION_ID)} />}
      </GlassBar>
      </GlassScrollFrame>

      <BotContextMenu
          side={sideLists.side}
          menu={menu}
          onClose={() => setMenu(null)}
          onArchive={(bot) => void archiveBot(bot)}
          onDelete={(bot) => setConfirm({ kind: "delete", bot })}
          onMoveToSection={(botId) => {
            if (!menu) return;
            setSectionPicker({ botId, x: menu.x, y: menu.y });
          }}
          onNewFolder={setNewFolderBotId}
          onNewTaskFolder={setNewTaskFolderBotId}
          onRename={phone && unsectionedChief?.id === menu?.botId ? undefined : requestRename}
          onNewSection={density === "icons" ? undefined : (botId) => botDrag.startNew([botId])}
          tiles={simpleDesk ? { primary: primary?.id ?? null } : undefined}
        />
      {showThreads && newFolderBotId && state.bots.find((bot) => bot.id === newFolderBotId) && <BotProjectDialog bot={state.bots.find((bot) => bot.id === newFolderBotId)!} onClose={() => setNewFolderBotId(null)} />}
      {showThreads && newTaskFolderBot && <NewTaskFolderDialog bot={newTaskFolderBot} onClose={() => setNewTaskFolderBotId(null)} onReturnFocus={() => {
        sidebarRef.current?.querySelector<HTMLElement>(`[data-sidebar-bot-row="${CSS.escape(newTaskFolderBot.id)}"]`)?.focus();
      }} />}
      <ConfirmDialog {...botConfirmProps(confirm, state.bots, { archive: (bot) => { setConfirm(null); void archiveBot(bot); }, remove: (bot) => { setConfirm(null); dispatch({ type: "deleteBot", botId: bot.id }); } })}
        onCancel={cancelConfirm} returnFocusRef={sidebarRef} />
      <OwnerPickerHost />
      {newTeam && <TeamDialog onClose={() => setNewTeam(false)} />}
      {renameTeam && <TeamDialog section={renameTeam} rename onRenamed={(from, to) => { oneList?.renamed(from, to); sections.renamed(from, to); }} onClose={() => setRenameTeam(null)} />}
      {teamMotion.shown && teamMotion.value && createPortal(<div className={cn("fixed inset-0 z-40", teamMotion.closing && "pointer-events-none")} onMouseDown={closeTeamMenu}>
        <div role="menu" aria-label={teamMotion.value.name} style={{ left: teamMotion.value.x, top: teamMotion.value.y }}
          ref={(element) => { if (element) element.style.top = `${Math.max(8, Math.min(teamMotion.value!.y, window.innerHeight - element.offsetHeight - 8))}px`; }}
          className={cn("absolute w-[256px] text-ink", MENU_SHEET, teamMotion.className)} {...teamMotion.exitProps}
          onMouseDown={event => event.stopPropagation()} onKeyDown={event => {
            if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); closeTeamMenu(); return; }
            navigateThreadMenu(event);
          }}>
          <TeamMenuItems
            department={oneList?.virtual(teamMotion.value!.name) ? undefined : teamMotion.value!.name} onRead={closeTeamMenu} onGroupChat={!remoteClient && !oneList?.virtual(teamMotion.value!.name) && canOpenDepartment(teamMotion.value!.name) ? () => { closeTeamMenu(); void openDepartmentRoom(dispatch, teamMotion.value!.name, state.groups); onOpened?.(); } : undefined} onAddBots={canManageDepartment(teamMotion.value!.name) ? () => { closeTeamMenu(); const name = teamMotion.value!.name; void (oneList?.realize(name) ?? Promise.resolve()).then(() => setMoveToTeam(name), () => {}); } : undefined}
            onManagePeople={canManageDepartment(teamMotion.value!.name) && !oneList?.virtual(teamMotion.value!.name) ? () => { closeTeamMenu(); setPeopleDepartment(teamMotion.value!.name); } : undefined}
            onMoveUp={phone && sections.interactive ? () => { layout.header(userSectionId(teamMotion.value!.name)).onMove(-1); } : undefined}
            onMoveDown={phone && sections.interactive ? () => { layout.header(userSectionId(teamMotion.value!.name)).onMove(1); } : undefined}
            onRename={teamSettingsAllowed !== false ? () => { closeTeamMenu(); (advanced && !oneList?.virtual(teamMotion.value!.name) ? setRenameTeam : botDrag.startRename)(teamMotion.value!.name); } : undefined}
            onShare={teamSettingsAllowed !== false && !oneList?.virtual(teamMotion.value!.name) ? () => { closeTeamMenu(); setShareTeam(teamMotion.value!.name); } : undefined}
            onDelete={teamSettingsAllowed !== false ? () => { closeTeamMenu(); setDeletingTeam(teamMotion.value!.name); } : undefined}
            onSetForAll={teamSettingsAllowed === true && !oneList?.virtual(teamMotion.value!.name) ? () => { closeTeamMenu(); setTeamSettings(teamMotion.value!.name); } : undefined}
          />
        </div>
      </div>, document.body)}
      <ConfirmDialog open={deletingTeam !== null} title={t("team.deleteTitle", { name: deletingTeam ?? "" })}
        body={t("team.deleteKeepBotsSimple")} confirmLabel={t("team.delete")} returnFocusRef={sidebarRef}
        pending={teamDeletePending}
        onCancel={() => { if (!teamDeleteRunning.current) setDeletingTeam(null); }} onConfirm={() => {
          const name = deletingTeam;
          if (!name || teamDeleteRunning.current) return;
          teamDeleteRunning.current = true;
          setTeamDeletePending(true);
          const remove = () => api<{ sections: string[] }>(`/api/sidebar-sections?section=${encodeURIComponent(name)}`, { method: "DELETE" }); void (oneList ? oneList.deleteDepartment(name, remove) : remove())
            .then(({ sections }) => { dispatch({ type: "sectionDeleted", section: name, sections }); setDeletingTeam(null); })
            .catch(cause => setTeamFeedback({ error: true, text: cause instanceof Error ? cause.message : String(cause) }))
            .finally(() => { teamDeleteRunning.current = false; setTeamDeletePending(false); });
        }} />
      {moveToTeam && <TeamDialog section={moveToTeam} onClose={() => setMoveToTeam(null)} />}<SidebarDepartmentDialogs peopleDepartment={peopleDepartment} onClosePeople={() => setPeopleDepartment(null)} interDeptOpen={interDeptOpen} onCloseInterDept={() => setInterDeptOpen(false)} />
      {shareTeam !== null && <ShareTemplateDialog target={{ department: shareTeam }} onClose={() => setShareTeam(null)} />}
      {teamSettings !== null && <TeamSettingsDialog team={teamSettings} onClose={() => setTeamSettings(null)} />}
      <SectionPicker
          current={sectionPicker ? state.bots.find((b) => b.id === sectionPicker.botId)?.section : undefined}
          anchor={sectionPicker}
          onClose={() => setSectionPicker(null)}
          onAssign={(section) => { if (sectionPicker) moveBotsToSection(dispatch, [sectionPicker.botId], section); }}
        />
      <RoomContextMenu
          menu={roomMenu}
          onClose={() => setRoomMenu(null)}
          onMoveToSection={(groupId) => {
            if (!roomMenu) return;
            setRoomSectionPicker({ groupId, x: roomMenu.x, y: roomMenu.y });
          }}
          onDelete={(groupId) => {
            sidebarRef.current?.focus();
            setDeletingRoomId(groupId);
          }}
        />
      <ConfirmDialog
        open={deletingRoom !== undefined}
        {...roomDeleteCopy(deletingRoom ?? { name: "" })}
        icon={<Trash2 size={18} />}
        returnFocusRef={sidebarRef}
        onCancel={() => setDeletingRoomId(null)}
        onConfirm={() => {
          // Read the room from live state: it may have been removed while the dialog was open.
          const groupId = deletingRoom?.id;
          setDeletingRoomId(null);
          if (groupId) dispatch({ type: "deleteGroup", groupId });
        }}
      />
      <SectionPicker
          current={roomSectionPicker ? state.groups.find((g) => g.id === roomSectionPicker.groupId)?.section : undefined}
          anchor={roomSectionPicker}
          onClose={() => setRoomSectionPicker(null)}
          onAssign={(section) => {
            if (!roomSectionPicker) return;
            dispatch({ type: "patchGroup", groupId: roomSectionPicker.groupId, patch: { section } });
          }}
        />
      {newRoom && <NewRoomPanel onClose={() => setNewRoom(false)} />}
      {/* Portaled: below md the sidebar's translate makes it the containing block for fixed children. */}
      {newChatOpen && createPortal(
        <SidebarNewChatPanel
          anchor={sidebarRef.current}
          style={windowNoDragStyle}
          onClose={() => setNewChatOpen(false)}
        />,
        document.body,
      )}
      {!remoteClient && archivedBotsOpen && (
        <ArchivedBotsPanel
          bots={archivedBots}
          onClose={() => setArchivedBotsOpen(false)}
          onRestored={(message) => setTeamFeedback({ error: false, text: message })}
        />
      )}
      {!remoteClient && teamLibraryOpen && (
        <TeamLibraryPanel
          returnFocusRef={importReturnRef}
          onClose={() => setTeamLibraryOpen(false)}
          onImported={(result) => {
            setTeamLibraryOpen(false);
            setTeamFeedback({
              error: false,
              text:
                (result.members === 0 && result.presets
                  ? t("sidebar.presetsImported", { count: result.presets })
                  : result.members === 1
                  ? t("sidebar.teamImportedOne")
                  : t("sidebar.teamImportedMany", { count: result.members })) +
                (result.connections ? ` · ${t("sidebar.connectionsToFinish", { count: result.connections })}` : ""),
            });
          }}
        />
      )}
      {!remoteClient && importUrl !== null && <ImportDialog initialUrl={importUrl || undefined} onClose={() => setImportUrl(null)}
        onAdded={(line) => { setImportUrl(null); setTeamFeedback({ error: false, text: line }); }} />}
      {teamFeedback &&
        createPortal(
          <div
            role="status"
            className={cn(
              "fixed bottom-4 left-[calc(var(--rail-beside,0px)_+_1rem)] z-[60] max-w-[300px] rounded-xl border px-3.5 py-2.5 text-[13px] shadow-xl",
              teamFeedback.error
                ? "border-danger/30 bg-card text-danger"
                : "border-hairline/50 bg-card text-ink",
            )}
          >
            <div className="flex items-center gap-3">
              <span>{teamFeedback.text}</span>
              {pendingUndo && (
                <button
                  onClick={() => { setTeamFeedback(null); void pendingUndo(); }}
                  className="rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-raised"
                >
                  {teamFeedback.undoLabel ?? t("common.undo")}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
      {newBotError && createPortal(<NoticeToast text={newBotError} onDone={() => setNewBotError(null)} />, document.body)}
    </aside>
  );
});
