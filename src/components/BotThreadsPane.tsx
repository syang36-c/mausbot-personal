import { useState } from "react";
import { FolderPlus, Plus } from "lucide-react";
import type { Bot } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { BotProjectDialog } from "./BotProjects";
import { BotThreadList, botRowProps } from "./Sidebar";
import { sidebarState } from "./sidebar-state";

const noMenu = () => {};
// The pane always lists every thread: opening one must not fold the rest away as the sidebar row does.
const ALL_THREADS: [boolean, (open: boolean) => void] = [true, () => {}];

/** Desktop Advanced's middle column: the open bot's threads and folders, where the sidebar lists only its bots. */
export function BotThreadsPane({ bot }: { bot: Bot }) {
  const state = useStoreSelector(sidebarState, sameFields), dispatch = useStoreDispatch();
  const [creatingFolder, setCreatingFolder] = useState(false);
  const row = botRowProps(state, dispatch, bot, { density: "comfortable", query: "", onMenu: noMenu });
  const button = "flex size-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-raised hover:text-ink focus-visible:ring-1 focus-visible:ring-accent/60";
  return (
    <aside data-bot-threads-pane="" aria-label={t("task.namedList", { name: bot.name })} className="flex w-64 shrink-0 flex-col border-e border-hairline">
      <div className="flex h-14 shrink-0 items-center gap-1 ps-4 pe-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{bot.name}</span>
        <button type="button" aria-label={t("task.newShort")} title={t("task.newShort")} onClick={() => dispatch({ type: "newTask", botId: bot.id })} className={button}><Plus size={16} /></button>
        <button type="button" aria-label={t("folder.newNamed", { name: bot.name })} title={t("folder.new")} onClick={() => setCreatingFolder(true)} className={button}><FolderPlus size={16} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 [scrollbar-width:thin]">
        <BotThreadList {...row} others={ALL_THREADS} />
      </div>
      {creatingFolder && <BotProjectDialog bot={bot} onClose={() => setCreatingFolder(false)} />}
    </aside>
  );
}
