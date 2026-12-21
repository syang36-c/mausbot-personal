import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FolderPlus, ListChecks, MoreHorizontal, SquarePen } from "lucide-react";
import type { Bot } from "@/state/store";
import { isNewChatThread } from "@/state/new-chat";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { botForSide } from "@/state/team-side";
import { t } from "@/lib/i18n";
import { localizedTaskTitle } from "@/lib/task-title";
import { liveActivityLabel, sidebarMessage } from "@/lib/live-activity";
import { stateForBot } from "@/lib/mascot";
import { lastNonReceipt } from "@/lib/receipts";
import { sidebarBotAttention } from "@/lib/sidebar-attention";
import { THREADS_PANE_MIN } from "@/lib/sidebar-preferences";
import { BotAvatar } from "./Avatar";
import { BotProjectDialog } from "./BotProjects";
import { useCaptionChrome } from "./DesktopCapabilities";
import { shortcutLabel } from "./ShortcutHint";
import { BotThreadList, botRowProps, useVisibleMessages } from "./Sidebar";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { SIMPLE_ROW_FOCUS } from "./SidebarSimpleTop";
import { useConversationSide } from "./TeamSideSwitch";
import { sidebarState } from "./sidebar-state";

const noMenu = () => {};
const ALL_THREADS: [boolean, (open: boolean) => void] = [true, () => {}];
const button = `flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink ${SIMPLE_ROW_FOCUS}`;

type PaneProps = {
  bot: Bot;
  hidden?: boolean;
  threadsPaneToggle?: ReactNode;
  width?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
  positions?: Map<string, { top: number; nonce: number }>;
};

export function BotThreadsPane({ bot, ...props }: PaneProps) {
  const target = bot.switchingTo ?? bot.threadId;
  const side = useConversationSide(bot, target);
  const shown = side && (isNewChatThread(target) ? "me" : side);
  const readOnly = shown === "team" || bot.yourAccess === "view";
  const scope = `${bot.id}:${shown ?? ""}`;
  const filtered = shown ? botForSide(bot, shown) : bot;
  const freshConversation = !shown || bot.tasks?.filter(task => !task.routineRunId).length === filtered.tasks?.filter(task => !task.routineRunId).length;
  return <ThreadPane key={`${scope}:${readOnly}`} {...props} scope={scope} bot={filtered} readOnly={readOnly} freshConversation={freshConversation} />;
}

function ThreadPane({ bot, hidden = false, threadsPaneToggle, width = THREADS_PANE_MIN, maxWidth = width, onWidthChange, positions, scope, readOnly, freshConversation }: PaneProps & { scope: string; readOnly: boolean; freshConversation: boolean }) {
  const state = useStoreSelector(sidebarState, sameFields), dispatch = useStoreDispatch();
  const failure = useStoreSelector(s => s.threadSwitchError?.botId === bot.id ? s.threadSwitchError : null);
  const failed = failure && bot.tasks?.find(task => task.threadId === failure.threadId);
  const { dragProps, noDragStyle } = useCaptionChrome();
  const visible = useVisibleMessages(bot);
  const stored = isNewChatThread(bot.threadId) && state.bots.find(candidate => candidate.id === bot.id);
  const profile = stored ? { ...bot, modelSelection: stored.modelSelection, approvalMode: stored.approvalMode, autoApprove: stored.autoApprove } : bot;
  const row = botRowProps(state, dispatch, profile, { density: "comfortable", query: "", onMenu: noMenu });
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [bulkRequest, setBulkRequest] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const pane = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const createdFolder = useRef<string | null>(null);
  const [previous] = useState(() => positions?.get(scope));
  const reveal = hidden || row.reveal?.nonce === previous?.nonce ? null : row.reveal;
  const nonce = useRef(previous?.nonce ?? -1);
  useLayoutEffect(() => {
    const scroller = list.current!;
    if (previous) scroller.scrollTop = previous.top;
    return () => { positions?.set(scope, { top: scroller.scrollTop, nonce: nonce.current }); };
  }, [positions, scope, previous]);
  useLayoutEffect(() => {
    if (reveal) nonce.current = reveal.nonce;
  }, [reveal]);
  useLayoutEffect(() => {
    pane.current!.dispatchEvent(new Event(hidden ? "threadspanehide" : "threadspaneshow"));
  }, [hidden]);
  useLayoutEffect(() => {
    if (hidden || !createdFolder.current) return;
    const label = list.current?.querySelector(`[data-sidebar-folder-label="${CSS.escape(createdFolder.current)}"]`);
    if (!label) return;
    label.scrollIntoView({ block: "nearest" });
    createdFolder.current = null;
  }, [bot.projects, creatingFolder, hidden]);

  const { waiting, working } = sidebarBotAttention(bot, true);
  const status = waiting ? t("sidebar.preview.waiting") : working ? t("chat.activity.working") : null;
  const newThread = t("task.newPaneThread", { name: bot.name });
  const items: SidebarMenuItem[] = [
    { key: "folder", label: t("folder.newNamed", { name: bot.name }), icon: <FolderPlus size={16} />, onSelect: () => setCreatingFolder(true) },
  ];
  if (!selecting && (bot.tasks?.filter(task => !task.routineRunId).length ?? 0) > 1) {
    items.push({ key: "select", label: t("task.bulk.select"), icon: <ListChecks size={16} />, onSelect: () => setBulkRequest(n => n + 1) });
  }
  const draftFolder = bot.projects?.find(project => project.id === state.newChat?.projectId);
  const drag = useRef<{ pointer: number; x: number; width: number; direction: number } | null>(null);
  const clamp = (value: number) => Math.max(THREADS_PANE_MIN, Math.min(maxWidth, Math.round(value)));
  const direction = () => getComputedStyle(pane.current!).direction === "rtl" ? -1 : 1;
  const resetDrag = () => {
    drag.current = null;
    pane.current!.style.width = `${width}px`;
    pane.current!.querySelector('[role="separator"][aria-controls="bot-threads-pane"]')?.setAttribute("aria-valuenow", String(width));
  };
  useLayoutEffect(() => { if (drag.current) resetDrag(); }, [width, maxWidth, hidden]);

  return (
    <aside ref={pane} id="bot-threads-pane" hidden={hidden} data-bot-threads-pane={bot.id} aria-label={t("task.paneNamed", { name: bot.name })}
      style={{ width }} className="relative flex shrink-0 flex-col border-e-[0.5px] border-edge bg-panel">
      <div className="shrink-0 px-2">
        <div {...dragProps} className="flex h-16 items-center gap-1 [html[data-chat-tabs-frame=advanced]_&]:h-[42px] [html[data-chat-tabs-frame=advanced]_&]:pt-1.5">
          {threadsPaneToggle}
          <span aria-hidden className="shrink-0"><BotAvatar bot={bot} state={stateForBot({ ...bot, messages: visible })} size={24} /></span>
          <h2 dir="auto" title={bot.name} className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-ink">{bot.name}</h2>
          {status && <span role="img" aria-label={status} title={status} className={waiting
            ? "flex size-3.5 shrink-0 items-center justify-center rounded-full bg-warning text-[10px] font-black text-panel"
            : "size-2 shrink-0 rounded-full bg-success"}>{waiting && "!"}</span>}
          {!readOnly && <>
            <button type="button" aria-label={newThread} title={`${newThread} (${shortcutLabel("new-thread")})`}
              aria-keyshortcuts="Meta+T Control+T Meta+Shift+N Control+Shift+N" disabled={selecting}
              onClick={() => dispatch({ type: "newTask", botId: bot.id })} className={`${button} text-ink disabled:opacity-50`}><SquarePen size={16} aria-hidden /></button>
            <div data-bot-threads-more="" style={noDragStyle}>
              <SidebarPopoverMenu align="end" width={216} items={items} ariaLabel={t("chat.more")} triggerTitle={t("chat.more")}
                triggerClassName={button} renderTrigger={() => <MoreHorizontal size={16} aria-hidden />} />
            </div>
          </>}
        </div>
      </div>
      {failure && <div role="alert" className="px-4 py-2 text-[12px] wrap-anywhere">
        {failed ? localizedTaskTitle(failed.title) : t("task.openFailed")} · {failure.message}
        <button type="button" className="ms-2 text-accent hover:underline" onClick={() => {
          const { message: _, ...target } = failure;
          dispatch({ type: "switchTask", ...target });
        }}>{t("chat.retry")}</button>
      </div>}
      {row.drafting && <div className="mx-2 h-8 shrink-0 truncate px-2 text-[12px] leading-8 text-ink-secondary">{t("task.newShort")} · {draftFolder?.name ?? t("folder.none")}</div>}
      <div ref={list} data-bot-threads-scroll="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-width:thin]">
        <BotThreadList {...row} reveal={reveal} activityLabel={liveActivityLabel(sidebarMessage(lastNonReceipt(visible)))} others={ALL_THREADS}
          pane paneHidden={hidden} paneReadOnly={readOnly} freshConversation={freshConversation} bulkRequest={bulkRequest} onBulkActiveChange={setSelecting} />
      </div>
      {creatingFolder && <BotProjectDialog bot={bot} onCreated={project => { createdFolder.current = project.id; }} onClose={() => setCreatingFolder(false)} />}
      {!hidden && onWidthChange && maxWidth > THREADS_PANE_MIN && <div role="separator" tabIndex={0} aria-orientation="vertical"
        aria-controls="bot-threads-pane" aria-label={t("task.resizeThreadsPane")} title={t("task.resizeThreadsPane")}
        aria-valuemin={THREADS_PANE_MIN} aria-valuemax={maxWidth} aria-valuenow={width} style={noDragStyle}
        className="group absolute inset-y-0 -end-1.5 z-30 flex w-3 touch-none cursor-col-resize justify-center focus-visible:outline-none"
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, x: event.clientX, width, direction: direction() };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.pointer !== event.pointerId) return;
          start.width = clamp(width + start.direction * (event.clientX - start.x));
          pane.current!.style.width = `${start.width}px`;
          event.currentTarget.setAttribute("aria-valuenow", String(start.width));
        }}
        onPointerUp={event => {
          const start = drag.current;
          if (start?.pointer !== event.pointerId) return;
          drag.current = null;
          if (width !== start.width) onWidthChange(start.width);
        }}
        onPointerCancel={event => { if (drag.current?.pointer === event.pointerId) resetDrag(); }}
        onLostPointerCapture={event => { if (drag.current?.pointer === event.pointerId) resetDrag(); }}
        onKeyDown={event => {
          if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          const next = clamp(width + direction() * (event.key === "ArrowLeft" ? -16 : 16));
          if (next !== width) onWidthChange(next);
        }}>
        <span className="w-0.5 group-hover:bg-accent group-focus-visible:bg-accent group-active:bg-accent" />
      </div>}
    </aside>
  );
}
