import { useLayoutEffect, useRef, useState } from "react";
import { FolderPlus, Plus } from "lucide-react";
import type { Bot } from "@/state/store";
import { isNewChatThread } from "@/state/new-chat";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { liveActivityLabel, sidebarMessage } from "@/lib/live-activity";
import { lastNonReceipt } from "@/lib/receipts";
import { BotProjectDialog } from "./BotProjects";
import { BotThreadList, botRowProps, useVisibleMessages } from "./Sidebar";
import { sidebarState } from "./sidebar-state";

export const THREADS_PANE_WIDTH = 256;
const noMenu = () => {};
// The pane always lists every thread: opening one must not fold the rest away as the sidebar row does.
const ALL_THREADS: [boolean, (open: boolean) => void] = [true, () => {}];

/** Desktop Advanced's middle column: the open bot's threads and folders, where the sidebar lists only its bots. */
export function BotThreadsPane({ bot, hidden = false }: { bot: Bot; hidden?: boolean }) {
  const state = useStoreSelector(sidebarState, sameFields), dispatch = useStoreDispatch();
  const visible = useVisibleMessages(bot);
  const stored = isNewChatThread(bot.threadId) && state.bots.find((candidate) => candidate.id === bot.id);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const createdFolder = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (hidden || !createdFolder.current) return;
    const label = list.current?.querySelector(`[data-sidebar-folder-label="${CSS.escape(createdFolder.current)}"]`);
    if (!label) return;
    label.scrollIntoView({ block: "nearest" });
    createdFolder.current = null;
  }, [bot.projects, creatingFolder, hidden]);
  const row = botRowProps(state, dispatch, stored ? { ...bot, modelSelection: stored.modelSelection } : bot, { density: "comfortable", query: "", onMenu: noMenu });
  const button = "flex size-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-raised hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60";
  return (
    <aside hidden={hidden} data-bot-threads-pane="" aria-label={t("task.namedList", { name: bot.name })} style={{ width: THREADS_PANE_WIDTH }} className="flex shrink-0 flex-col border-e-[0.5px] border-edge">
      <div className="flex h-16 shrink-0 items-center gap-1 ps-4 pe-2 [html[data-chat-tabs-frame=advanced]_&]:h-[42px] [html[data-chat-tabs-frame=advanced]_&]:pt-1.5">
        <h2 title={bot.name} className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-ink">{bot.name}</h2>
        <button type="button" aria-label={t("task.newShort")} title={t("task.newShort")} onClick={() => dispatch({ type: "newTask", botId: bot.id })} className={button}><Plus size={16} /></button>
        <button type="button" aria-label={t("folder.newNamed", { name: bot.name })} title={t("folder.new")} onClick={() => setCreatingFolder(true)} className={button}><FolderPlus size={16} /></button>
      </div>
      <div ref={list} data-bot-threads-scroll="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-width:thin]">
        <BotThreadList {...row} reveal={hidden ? null : row.reveal} activityLabel={liveActivityLabel(sidebarMessage(lastNonReceipt(visible)))} others={ALL_THREADS} pane />
      </div>
      {creatingFolder && <BotProjectDialog bot={bot} onCreated={(project) => { createdFolder.current = project.id; }} onClose={() => setCreatingFolder(false)} />}
    </aside>
  );
}
