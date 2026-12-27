import { useMemo, type CSSProperties } from "react";
import { Bot, Building2, ChevronDown, Folder, PanelLeftClose, PanelLeftOpen, PanelsTopLeft } from "lucide-react";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  agentMark, agentsMark, clearWorkspaceSelection, closeAgentAtelier, coordinatorOf,
  filterWorkspaceSidebarAgents, hasWorkspaceSelection, isProjectTabAgent, openAgentAtelier,
  openWorkspaceSpace, resolveSpaceForAgent, selectExternalAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, useAgentAtelierOpen, useExternalAgentsStore,
  useSidebarWorkspaceMode, type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { botMark, roomMark, topMark, type Mark } from "@/lib/sidebar-attention";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { NO_SPACE } from "@/lib/workspace-place";
import { CornerMark, StatusMark } from "@/components/StatusMark";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { groupSessionsIntoProjects, useSavedSessionProjects } from "@/lib/session-projects";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

/**
 * Top-left Primary Optical Anchor Pill (`智能体工坊`) reclaiming the unused left titlebar dead space
 * on Desktop/Web while providing 1-click access to the full-bleed AI Town (`/?atelier=1`).
 */
export function SidebarAtelierTopPill({
  compact = false,
  style,
}: {
  compact?: boolean;
  style?: CSSProperties;
}) {
  const atelierOpen = useAgentAtelierOpen();
  const { agents } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const mark = useMemo(() => (agentsMark(agents) === "needs" ? "needs" as const : null), [agents]);

  const handleOpen = () => {
    if (atelierOpen) {
      closeAgentAtelier();
      return;
    }
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    openAgentAtelier();
  };

  if (compact) {
    return (
      <button
        type="button"
        data-sidebar-atelier-pill="compact"
        style={style}
        onClick={handleOpen}
        aria-label={t("externalAgents.atelier.openAria")}
        title={t("sidebar.nav.agentAtelier")}
        className={cn(
          "relative flex size-[42px] shrink-0 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:bg-raised hover:text-ink",
          SIMPLE_ROW_FOCUS,
          atelierOpen && "bg-raised text-ink",
        )}
      >
        <Building2 size={18} aria-hidden="true" />
        <CornerMark mark={mark} />
      </button>
    );
  }

  return (
    <button
      type="button"
      data-sidebar-atelier-pill="inline"
      style={style}
      onClick={handleOpen}
      aria-label={t("externalAgents.atelier.openAria")}
      title={t("sidebar.nav.agentAtelier")}
      aria-pressed={atelierOpen}
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink",
        SIMPLE_ROW_FOCUS,
        atelierOpen && "bg-ink/[0.08] text-ink",
      )}
    >
      <Building2 size={16} aria-hidden="true" />
      <CornerMark mark={mark} />
    </button>
  );
}

/**
 * Sticky F-Pattern 3-Mode Switcher (`机器人 | 项目 | 空间`).
 * Each tab's mark is embedded directly in the mode tabs without redundant banner chrome.
 */
export function SidebarWorkspaceModeBar({
  density,
  query,
  listOnly,
  toggleList,
}: {
  density: SidebarDensity;
  query: string;
  listOnly?: boolean;
  toggleList?: () => void;
}) {
  const mode = useSidebarWorkspaceMode();
  const { agents, spaces, available, providers, agyProjects } = useExternalAgentsStore();
  const savedProjects = useSavedSessionProjects();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(() => filterWorkspaceSidebarAgents(agents, spaces), [agents, spaces]);
  // A project taken off the list no longer speaks for the tab.
  const externalSessions = useMemo(() => groupSessionsIntoProjects(agents.filter((a) => isProjectTabAgent(a, spaces, providers)), providers.agyDesktop ? agyProjects : [], savedProjects).flatMap((project) => project.agents),
    [agents, spaces, providers, agyProjects, savedProjects]);

  const marks: Record<SidebarWorkspaceMode, Mark> = {
    bots: useStoreSelector((state) => topMark([...state.bots.filter((bot) => !bot.hidden).map((bot) => botMark(bot)), ...state.groups.filter((group) => !group.dm).map((group) => roomMark(group, state.bots))])),
    sessions: useMemo(() => agentsMark(externalSessions), [externalSessions]),
    workspace: useMemo(() => agentsMark(openWorkspaceAgents), [openWorkspaceAgents]),
  };

  const ensureChat = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const handleSelectBots = () => {
    if (!listOnly) clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectSessions = () => {
    setSidebarWorkspaceMode("sessions");
    if (listOnly) return;
    closeAgentAtelier();
    ensureChat();
  };

  const handleSelectWorkspace = () => {
    setSidebarWorkspaceMode("workspace");
    if (listOnly) return;
    closeAgentAtelier();
    ensureChat();
    if (!hasWorkspaceSelection()) {
      const spaceOf = (a: ExternalAgentRecord) => resolveSpaceForAgent(a, spaces)?.id;
      const listed = openWorkspaceAgents.filter((a) => {
        const lead = coordinatorOf(a, agents);
        return !lead || spaceOf(lead) !== spaceOf(a);
      });
      const firstWorking = openWorkspaceAgents.find((a) => agentMark(a) === "needs") ?? listed.find((a) => agentMark(a) === "working");
      const sp = firstWorking && resolveSpaceForAgent(firstWorking, spaces);
      if (firstWorking && sp) {
        selectWorkspaceSpace(sp.id, firstWorking.id);
      } else if (spaces[0]) {
        openWorkspaceSpace(spaces[0].id);
      } else if (openWorkspaceAgents[0]) {
        selectExternalAgent(openWorkspaceAgents[0].id);
      } else {
        selectWorkspaceSpace(NO_SPACE, null);
      }
    }
  };

  if (query.trim() || (!available && mode === "bots")) return null;
  const folded = density === "icons";
  const toggleName = t(folded ? "sidebar.section.expand" : "sidebar.section.collapse", {
    name: t(mode === "sessions" ? "externalAgents.mode.projects" : "externalAgents.mode.workspace"),
  });
  const Toggle = folded ? PanelLeftOpen : PanelLeftClose;
  const toggle = toggleList && (
    <button type="button" data-sidebar-expand-list="" aria-label={toggleName} title={toggleName} aria-expanded={!folded} onClick={toggleList}
      className={cn("flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS)}>
      <Toggle aria-hidden size={15} className="rtl:-scale-x-100" />
    </button>
  );
  if (folded) {
    const modes = {
      bots: { name: t("externalAgents.mode.bots"), Icon: Bot, choose: handleSelectBots },
      sessions: { name: t("externalAgents.mode.projects"), Icon: Folder, choose: handleSelectSessions },
      workspace: { name: t("externalAgents.mode.workspace"), Icon: PanelsTopLeft, choose: handleSelectWorkspace },
    };
    const { name, Icon } = modes[mode];
    return (
      <div className="sticky top-0 z-20 mb-1 flex items-center gap-0.5 bg-panel">
        <label title={name} className="relative flex h-9 min-w-0 flex-1 items-center justify-center rounded-lg bg-raised text-ink hover:bg-card focus-within:ring-2 focus-within:ring-focus">
          <Icon aria-hidden size={17} /><ChevronDown aria-hidden size={12} />
          <CornerMark mark={topMark(Object.values(marks))} className="[--row:var(--color-raised)]" />
          <select value={mode} aria-label={t("externalAgents.mode.aria") + " · " + name}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={event => modes[event.currentTarget.value as keyof typeof modes].choose()}>
            {Object.entries(modes).map(([value, option]) => <option key={value} value={value}>{option.name}</option>)}
          </select>
        </label>
        {toggle}
      </div>
    );
  }

  return (
    <div className="touch-room sticky top-0 z-20 -mx-1 mb-1 flex items-center bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
      <div role="tablist" aria-label={t("externalAgents.mode.aria")} className="grid min-w-0 flex-1 grid-cols-3 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5">
        <button
          type="button" role="tab" aria-selected={mode === "bots"} onClick={handleSelectBots}
          className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "bots" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.bots")}</span>
          <StatusMark mark={marks.bots} />
        </button>

        <button
          type="button" role="tab" aria-selected={mode === "sessions"} onClick={handleSelectSessions}
          className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "sessions" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.projects")}</span>
          <StatusMark mark={marks.sessions} />
        </button>

        <button
          type="button" role="tab" aria-selected={mode === "workspace"} onClick={handleSelectWorkspace}
          className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "workspace" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.workspace")}</span>
          <StatusMark mark={marks.workspace} />
        </button>
      </div>
      {toggle}
    </div>
  );
}
