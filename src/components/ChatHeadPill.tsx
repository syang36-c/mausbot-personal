import { MAIN_THREAD_TITLE, SHARED_CHAT_TITLE } from "../../shared/wire";
import { isNewChatThread } from "@/state/new-chat";
import { localizedTaskTitle } from "@/lib/task-title";
import { Archive, Check, ChevronDown, ChevronRight, LoaderCircle, Lock, Pencil, Pin, PinOff, SquarePen, UserRound, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { cn } from "@/lib/cn";
import { isPlaceId } from "@/lib/place-chat";
import { t } from "@/lib/i18n";
import { useSharedClock } from "@/lib/shared-clock";
import type { Bot } from "@/state/store"; import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { awayFromMainThread } from "@/state/thread-navigation";
import { readAheadIntent } from "@/state/use-thread-prefetch";
import { useComposerFocused } from "@/lib/composer-focus";
import { BotSettingsDialog, preloadOverNetwork } from "./lazy-screens";
import { BotAvatar } from "./Avatar";
import { ELEVATED_FLOAT, ELEVATED_HOVER, ELEVATED_OPEN, ELEVATED_TINT } from "./elevated";
import { attentionRowStatus, sidebarBotActivityTasks } from "./SidebarBotActivity";
import { BOT_PANEL_ID } from "./bot-panel/side-panel";
import { sharedChatAudience } from "./TeamPrivateChatsLine";
import { ShortcutHint } from "./ShortcutHint";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { threadRecency, threadRowActions, threadUpdatedLabel } from "./SidebarThreadRow";
import { openTabId, pendingTabId, stripTabs, tabTitle, threadTabs, type ThreadTab } from "./thread-tabs";
import { UndoToast, useUndoToast } from "./UndoToast";
import { MemoryLimitMark } from "./MemoryLimitMark";
import { RenameTitle } from "./RenameTitle";
import { threadReadOnly } from "./TeamSideSwitch";
import type { TeamSide } from "@/state/team-side";
import { markOf, topMark } from "@/lib/sidebar-attention";
import { isWorking } from "./SidebarThreadRow";
import { StatusMark } from "./StatusMark";

/** The factory title a new conversation starts with. */
const UNTITLED = "New thread";
const COMPOSER_GLANCE = { x: 0, y: 0.36 } as const;
/** The face's own disc, so it reads as the button it is. */
const DISC = "flex shrink-0 rounded-full bg-ink/[0.06] p-0.5 shadow-[0_0_0_0.5px_var(--color-edge)] transition-colors duration-(--motion-pill-hover) ease-out motion-reduce:transition-none";
const NAVIGATION_KEYS = new Set(["Tab", "Enter", " ", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

export type ChatHeadPrivacy = { kind: "private" } | { kind: "ownHelper" } | { kind: "shared"; team: string; onlyPeopleAdded?: boolean; department?: string; plusPeople?: boolean; sharedWith?: string } | null;

const PRIVACY_ICONS = { private: Lock, ownHelper: UserRound, shared: Users } as const;

function privacyLabelOf(privacy: ChatHeadPrivacy): string | null {
  switch (privacy?.kind) {
    case "private": return t("team.privateHeader");
    case "ownHelper": return t("team.ownHelperHeader");
    case "shared": return sharedChatAudience(privacy.team, privacy.onlyPeopleAdded, privacy.sharedWith, privacy.department, privacy.plusPeople);
    default: return null;
  }
}

function ThreadMark({ tab }: { tab: ThreadTab }) {
  if (tab.needs || tab.working) return <StatusMark mark={markOf(tab)} />;
  if (tab.pinned) return <span className="flex"><Pin size={12} role="img" aria-label={t("task.pinned")} className="text-ink-tertiary" /></span>;
  return null;
}

/**
 * Whether the pill was last used with a pointer, which hides its focus ring until a key moves or presses something.
 * Chrome (158) matches :focus-visible on a scripted focus that follows an element showing its ring, and on any key,
 * Shift or a letter included, pressed while an element has focus: without this, the pill focused again after a pick
 * would show the ring to someone who only clicked.
 */
function usePointerUse() {
  const [pointer, setPointer] = useState(false);
  useEffect(() => {
    if (!pointer) return;
    const key = (event: KeyboardEvent) => { if (NAVIGATION_KEYS.has(event.key)) setPointer(false); };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [pointer]);
  return { pointer, onPointerDown: () => setPointer(true) };
}

/** The open thread's row in the pill's open menu. */
function openThreadRow(pill: HTMLElement | null) {
  const id = pill?.querySelector('[aria-haspopup="menu"]')?.getAttribute("aria-controls");
  const menu = id ? document.getElementById(id) : null;
  const row = menu?.querySelector<HTMLElement>('[aria-checked="true"]');
  return menu && row ? { menu, row } : null;
}

/** Kept in view on opening; a keyboard opening lands on it rather than the menu's first row. */
function landOnOpenThread(pill: HTMLElement | null) {
  const open = openThreadRow(pill);
  if (!open) return;
  open.row.scrollIntoView?.({ block: "nearest" });
  if (open.menu.contains(document.activeElement)) open.row.focus({ preventScroll: true });
}

/**
 * The chat header's pill, the same in Simple and Advanced, on a desktop and a phone: the bot's face on a disc of its
 * own, which opens and closes the bot panel, and beside it the bot's name with a chevron, which opens a menu of the
 * bot's conversations, Archive for the open side one, a new one and the bot panel again. Away from the bot's main
 * conversation it names the one on screen; while the bot works it says so. A dot says another of the bot's
 * conversations needs a look; a red mark says its memory is past the limit it loads; a team chat says who can read it
 * with one quiet glyph.
 *
 * Without `switcher` (a forked conversation's panel) there is nothing to switch to: the same pill, with no chevron, is
 * one button that opens the bot panel.
 */
export function ChatHeadPill({ bot, avatar, privacy, onToggle, switcher = false, memoryAlert = null, activityDot = true, desktopAdvanced = false, side = null }: {
  bot: Bot;
  side?: TeamSide | null;
  switcher?: boolean;
  avatar: Pick<ComponentProps<typeof BotAvatar>, "state" | "motion" | "motionKey" | "animated">;
  privacy: ChatHeadPrivacy;
  onToggle: () => void;
  memoryAlert?: string | null;
  /** False where the header shows the bot's other conversations at work below it (Advanced and a remote client). */
  activityDot?: boolean;
  desktopAdvanced?: boolean;
}) {
  const open = useStoreSelector((state) => state.settingsOpen), pendingQueued = useStoreSelector((state) => state.pendingQueued);
  const composerFocused = useComposerFocused(bot.threadId);
  const glance = composerFocused && !bot.busy ? COMPOSER_GLANCE : undefined;
  const activity = new Map(sidebarBotActivityTasks(bot, pendingQueued).map((task) => [task.threadId, task]));
  const elsewhere = activityDot ? topMark([...activity.values()].filter((task) => task.threadId !== bot.threadId).map((task) => markOf({ needs: task.activity === "waiting-on-you" || Boolean(task.unread), working: isWorking(task) }))) : null;
  const privacyLabel = privacyLabelOf(privacy);
  const PrivacyIcon = privacy ? PRIVACY_ICONS[privacy.kind] : Users;
  const active = desktopAdvanced ? bot.threadId : openTabId(bot);
  const pending = desktopAdvanced ? pendingTabId(bot) : bot.switchingTo;
  const title = bot.tasks?.find((task) => task.threadId === bot.threadId)?.title;
  // Simple mode calls an untitled conversation what it is, never a "thread".
  // A forked conversation's panel names the conversation in its own title, so its pill names only the bot.
  const onMain = side && bot.mainThreadId ? bot.threadId === bot.mainThreadId : !awayFromMainThread(bot, false);
  const factoryMain = onMain && (!title || title === MAIN_THREAD_TITLE || title === SHARED_CHAT_TITLE || title === UNTITLED);
  const conversation = !switcher ? null : desktopAdvanced
    ? isNewChatThread(bot.threadId) ? t("task.newShort") : factoryMain ? null : localizedTaskTitle(title || UNTITLED)
    : onMain ? (privacy?.kind === "shared" ? t("task.sharedChat") : null)
    : !title || title === UNTITLED ? t("task.untitledChat") : localizedTaskTitle(title);
  const profileLabel = t("chat.openProfileAria", { name: bot.name });
  const working = bot.busy ? t("chat.activity.working") : null;
  const elsewhereLabel = elsewhere && t("task.otherActivity", { count: activity.size - Number(activity.has(bot.threadId)) });
  const tabs = useMemo(() => (switcher ? desktopAdvanced ? stripTabs(bot, true) : threadTabs(bot) : []), [desktopAdvanced, switcher, bot.id, bot.threadId, bot.switchingTo, bot.mainThreadId, bot.tasks, bot.busy]);
  const dispatch = useStoreDispatch();
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const readOnly = threadReadOnly(bot, side);
  if (renaming && (renaming !== active || pending || readOnly)) setRenaming(null);
  const pill = useRef<HTMLDivElement>(null);
  const now = useSharedClock(30_000, menuOpen);
  const { pointer, onPointerDown } = usePointerUse();
  // Over a network the idle sweep starts 5 s after load, and a chip tap before it reaches the panel froze while the
  // chunk came. The chip is the panel's main way in, so its chunk comes as soon as the chip shows.
  useEffect(() => preloadOverNetwork(BotSettingsDialog), []);
  // Held here, not in the menu: archiving the second-last thread folds the menu away, and Undo must outlive it.
  const [toast, setToast] = useUndoToast();
  const archive = (tab: ThreadTab) => {
    const { threadId } = tab;
    const back = tabs.find(tab => tab.threadId === bot.mainThreadId && tab.threadId !== threadId)?.threadId
      ?? tabs.find((tab) => !tab.draft && tab.threadId !== threadId)?.threadId;
    if (back) dispatch({ type: "switchTask", botId: bot.id, threadId: back });
    dispatch({ type: "updateTask", botId: bot.id, threadId, patch: { archivedAt: Date.now() } });
    setToast({ text: desktopAdvanced ? t("task.archivedTitle", { title: tabTitle(tab) }) : t("task.archived"), undo: () => {
      dispatch({ type: "updateTask", botId: bot.id, threadId, patch: { archivedAt: null } });
      dispatch({ type: "switchTask", botId: bot.id, threadId });
    } });
  };

  const face = <BotAvatar bot={bot} size={28} {...avatar} glance={glance} />;
  // At its narrowest the pill keeps the face, three letters of the name and the chevron: the disc (39px with its margin),
  // the menu button's padding (4px and 12px), the gap and the chevron (8px and 14px) make the 77px.
  // What the pill says after the face, in the order it gives way on a narrow header: "working" first, then the
  // conversation's name, the bot's name last. The two that give way first start from no width (the conversation from
  // 3rem) and grow into the room the name leaves, the conversation before "working"; tooltips keep both names.
  const details = (
    <>
      <span dir="auto" title={bot.name} className="min-w-[3ch] max-w-[200px] truncate text-[14px] font-medium leading-5">{bot.name}</span>
      {conversation && (
        <>
          <ChevronRight data-chathead-divider="" size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
          <span className="flex min-w-0 max-w-max grow-[999] basis-12">
            <span data-chathead-conversation dir="auto" title={conversation} className="min-w-0 max-w-[180px] truncate text-[14px] font-medium leading-5 text-ink-secondary">{conversation}</span>
          </span>
        </>
      )}
      {desktopAdvanced && pending === active && <span role="status" className="shrink-0">
        <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span className="sr-only">{t("chat.switchingThread")}</span>
      </span>}
      {working && <span data-chathead-working className="min-w-0 max-w-max grow basis-0 truncate text-[14px] leading-5 lowercase text-ink-secondary">· {working}</span>}
      {memoryAlert && <MemoryLimitMark label={memoryAlert} />}
      {privacyLabel && (
        <span data-chathead-privacy={privacy?.kind} title={privacyLabel} className="flex shrink-0 text-ink-tertiary">
          <PrivacyIcon size={13} aria-hidden="true" />
          <span className="sr-only">{privacyLabel}</span>
        </span>
      )}
      {elsewhere && <span data-chathead-elsewhere="" className="flex"><StatusMark mark={elsewhere} label="" /></span>}
    </>
  );
  const toastView = <UndoToast toast={toast} onDone={() => setToast(null)} />;

  if (!switcher) {
    return (
      <button type="button" data-chathead-pill data-tour="bot-pill" onClick={onToggle} title={memoryAlert ?? t("chat.openBotPanel")}
        aria-label={[profileLabel, conversation, working, privacyLabel, memoryAlert, elsewhereLabel].filter(Boolean).join(", ")}
        aria-expanded={open} aria-controls={open ? BOT_PANEL_ID : undefined}
        className={cn("group flex h-[39px] min-w-[calc(55px+3ch)] max-w-full items-center rounded-full ps-[3.5px] pe-3 text-[14px] text-ink/85 hover:text-ink", ELEVATED_FLOAT, ELEVATED_HOVER)}>
        <span data-chathead-avatar className={cn(DISC, "group-hover:bg-ink/[0.13] group-aria-expanded:bg-ink/[0.13]")}>{face}</span>
        <span className="flex min-w-0 items-center gap-2 ps-[7.5px]">{details}</span>
      </button>
    );
  }

  const current = tabs.find((tab) => tab.threadId === active);
  const tasks = new Map(bot.tasks?.map((task) => [task.threadId, task]));
  const itemFor = (tab: ThreadTab): SidebarMenuItem => {
    const selected = tab.threadId === active;
    const switching = desktopAdvanced && tab.threadId === pending;
    const task = tab.draft ? undefined : tasks.get(tab.threadId);
    const at = task ? threadRecency(task) : 0;
    const activeTask = activity.get(tab.threadId);
    const status = activeTask && attentionRowStatus(activeTask);
    return {
      key: `thread:${tab.threadId}`, label: tabTitle(tab), title: tabTitle(tab), checked: selected,
      value: switching ? t("chat.switchingThread") : at ? threadUpdatedLabel(at, now) : undefined,
      trailing: <span className="flex items-center gap-2">
        {switching ? <LoaderCircle size={12} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : status ? <status.Icon size={14} role="img" aria-label={status.label} className={status.colorClass} /> : <ThreadMark tab={tab} />}
        {selected && <Check size={16} aria-hidden="true" />}
      </span>,
      onSelect: () => { if (!selected || (desktopAdvanced && pending)) dispatch({ type: "switchTask", botId: bot.id, threadId: tab.threadId }); },
      rowIntent: readAheadIntent(bot.id, tab.threadId),
    };
  };
  const folders = new Map(bot.projects?.map((folder) => [folder.id, { name: folder.name, items: [] as SidebarMenuItem[] }]));
  const unfiled: SidebarMenuItem[] = [];
  for (const tab of tabs) {
    const projectId = desktopAdvanced && tab.threadId === bot.mainThreadId ? undefined : tasks.get(tab.threadId)?.projectId;
    const folder = projectId && folders.get(projectId);
    (folder ? folder.items : unfiled).push(itemFor(tab));
  }
  // Conversations outside any folder lead under one heading; a folder is named only once a conversation here is in it,
  // so a bot without folders keeps its plain list.
  if (unfiled[0]) unfiled[0].heading = t("botPanel.conversations.title");
  const items: SidebarMenuItem[] = [...unfiled];
  for (const folder of folders.values()) {
    if (!folder.items.length) continue;
    folder.items[0]!.heading = folder.name;
    items.push(...folder.items);
  }
  const editable = !readOnly && current && !current.draft && !pending ? current : undefined;
  const renamable = desktopAdvanced && editable?.renamable ? editable : undefined;
  if (renamable) {
    items.push({ key: "rename-thread", separatorBefore: true, label: t("task.renameTitle"), icon: <Pencil size={16} />,
      onSelect: () => { setMenuOpen(false); setRenaming(renamable.threadId); } });
  }
  const pinnable = editable && !isPlaceId(bot.id) && tasks.has(active) ? editable : undefined;
  if (pinnable) {
    items.push({ key: "pin-thread", separatorBefore: !renamable, label: t(pinnable.pinned ? "chat.unpinThread" : "chat.pinThread"),
      icon: pinnable.pinned ? <PinOff size={16} /> : <Pin size={16} />, onSelect: () => threadRowActions(bot.id, dispatch).onPin(pinnable, !pinnable.pinned) });
  }
  const archivable = editable?.closable ? editable : undefined;
  if (archivable) {
    items.push({ key: "archive-thread", separatorBefore: !renamable && !pinnable, label: t("task.archive"), icon: <Archive size={16} />, onSelect: () => archive(archivable) });
  }
  if (!readOnly) {
    items.push({ key: "new-thread", separatorBefore: !archivable && !pinnable && !renamable, label: t("botPanel.conversations.new"), icon: <SquarePen size={16} />,
      trailing: <ShortcutHint id="new-thread" />, onSelect: () => dispatch({ type: "newTask", botId: bot.id }) });
  }
  items.push({ key: "about", separatorBefore: true, label: t("chat.aboutBot", { name: bot.name }), chevron: true, onSelect: onToggle });

  const onOpenChange = (next: boolean) => {
    setMenuOpen(next);
    if (next) requestAnimationFrame(() => landOnOpenThread(pill.current));
  };
  // A menu opened with the mouse leaves focus on the pill: an arrow then steps into it, at the open conversation.
  const intoMenu = (event: ReactKeyboardEvent) => {
    if (!menuOpen || (event.key !== "ArrowDown" && event.key !== "ArrowUp") || (event.target as HTMLElement).getAttribute("aria-haspopup") !== "menu") return;
    const row = openThreadRow(pill.current)?.row;
    if (!row) return;
    event.preventDefault();
    row.focus();
  };

  return (
    <>
      <div ref={pill} data-chathead-pill data-tour="bot-pill" data-pointer-used={pointer ? "" : undefined} onPointerDown={onPointerDown} onKeyDown={intoMenu}
        className={cn("flex h-[39px] min-w-[calc(77px+3ch)] max-w-full items-center rounded-full text-[14px] [&>div]:flex [&>div]:min-w-0", ELEVATED_FLOAT, menuOpen ? ELEVATED_OPEN : ELEVATED_TINT)}>
        {/* Two buttons in one pill: the face opens the bot panel, the rest of the pill opens its conversations. The guided
            tour's "open its panel" step lights the whole pill, face included, rather than the menu button alone. */}
        <button type="button" data-chathead-avatar onClick={onToggle} title={memoryAlert ?? t("chat.openBotPanel")} aria-label={[profileLabel, memoryAlert].filter(Boolean).join(", ")}
          aria-expanded={open} aria-controls={open ? BOT_PANEL_ID : undefined}
          className={cn("m-[3.5px]", DISC, "hover:bg-ink/[0.13] focus-visible:outline-2 focus-visible:outline-focus aria-expanded:bg-ink/[0.13]")}>
          {face}
        </button>
        {renamable && renaming === active ? (
          <RenameTitle thread value={tabTitle(renamable)} startEditing
            onCommit={(title) => dispatch({ type: "renameTask", botId: bot.id, threadId: active, title })}
            onEditingChange={() => setRenaming(null)}
            inputClassName="h-8 w-[200px] max-w-full rounded-e-full ps-1 pe-3 text-[14px] font-medium ring-2 ring-focus" />
        ) : (
          <SidebarPopoverMenu items={items} ariaLabel={t("botPanel.conversations.title")} triggerTitle={desktopAdvanced ? conversation ?? bot.name : memoryAlert ?? undefined} onOpenChange={onOpenChange}
            triggerLabel={[t("chat.showConversations", { name: bot.name }), conversation, privacyLabel, memoryAlert, elsewhereLabel].filter(Boolean).join(", ")}
            triggerClassName="flex h-[39px] min-w-0 max-w-full items-center gap-2 rounded-e-full ps-1 pe-3 text-ink/85 hover:text-ink focus-visible:-outline-offset-2"
            renderTrigger={({ open: shown }) => (
              <>
                {details}
                <ChevronDown size={14} aria-hidden="true" className={cn("shrink-0 text-ink-secondary transition-[rotate] duration-[120ms] ease-out motion-reduce:transition-none", shown && "rotate-180")} />
              </>
            )} />
        )}
      </div>
      {toastView}
    </>
  );
}
