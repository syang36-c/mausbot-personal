import { useMemo, type CSSProperties } from "react";
import { Bot, Building2, ChevronDown, Folder, PanelLeftClose, PanelLeftOpen, PanelsTopLeft } from "lucide-react";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus, clearWorkspaceSelection, closeAgentAtelier,
  filterWorkspaceSidebarAgents, hasWorkspaceSelection, isProjectTabAgent, openAgentAtelier,
  resolveSpaceForAgent, selectExternalAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, useAgentAtelierOpen, useExternalAgentsStore,
  useSidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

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

  const activeCount = useMemo(
    () => agents.filter((a) => a.attention === "working" || a.attention === "blocked").length,
    [agents],
  );
  const hasBlocked = useMemo(
    () => agents.some((a) => a.attention === "blocked"),
    [agents],
  );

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
        {activeCount > 0 && (
          <span
            aria-hidden="true"
            className={cn("absolute end-1.5 top-1.5 size-2 rounded-full", hasBlocked ? "bg-warning" : "bg-success")}
          />
        )}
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
      {activeCount > 0 && (
        <span
          aria-hidden="true"
          className={cn("absolute end-1 top-1 size-2 rounded-full border border-panel", hasBlocked ? "bg-warning" : "bg-success")}
        />
      )}
    </button>
  );
}

/**
 * Sticky F-Pattern 3-Mode Switcher (`机器人 | 项目 | 空间`).
 * Live status dots and counts are embedded directly in the mode tabs without redundant banner chrome.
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
  const { agents, spaces, available, providers } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(() => filterWorkspaceSidebarAgents(agents, spaces), [agents, spaces]);
  const externalSessions = useMemo(() => agents.filter((a) => isProjectTabAgent(a, spaces, providers)), [agents, spaces, providers]);

  const sessionsStatus = useMemo(() => aggregateAgentsStatus(externalSessions), [externalSessions]);
  const overallWorkspaceStatus = useMemo(() => aggregateAgentsStatus(openWorkspaceAgents), [openWorkspaceAgents]);
  const workspaceCount = spaces.length || openWorkspaceAgents.length;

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
      const firstWorking = openWorkspaceAgents.find((a) => a.attention === "working" || a.attention === "blocked");
      const sp = firstWorking && resolveSpaceForAgent(firstWorking, spaces);
      if (firstWorking && sp) {
        selectWorkspaceSpace(sp.id, firstWorking.id);
      } else if (spaces[0]) {
        const match = openWorkspaceAgents.find((a) => resolveSpaceForAgent(a, spaces)?.id === spaces[0]!.id);
        selectWorkspaceSpace(spaces[0]!.id, match?.id ?? null);
      } else if (openWorkspaceAgents[0]) {
        selectExternalAgent(openWorkspaceAgents[0].id);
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
    <div className="sticky top-0 z-20 -mx-1 mb-1 flex items-center bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
      <div role="tablist" aria-label={t("externalAgents.mode.aria")} className="grid min-w-0 flex-1 grid-cols-3 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5">
        <button
          type="button" role="tab" aria-selected={mode === "bots"} onClick={handleSelectBots}
          className={cn("flex h-7.5 items-center justify-center rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "bots" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.bots")}</span>
        </button>

        <button
          type="button" role="tab" aria-selected={mode === "sessions"} onClick={handleSelectSessions}
          className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "sessions" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.projects")}</span>
          {sessionsStatus.attention === "blocked" ? (
            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          ) : sessionsStatus.attention === "working" ? (
            <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          ) : sessionsStatus.unreadDone || sessionsStatus.attention === "done" ? (
            <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
          ) : externalSessions.length > 0 ? (
            <span className="text-[11px] font-normal text-ink-tertiary tabular-nums">{externalSessions.length}</span>
          ) : null}
        </button>

        <button
          type="button" role="tab" aria-selected={mode === "workspace"} onClick={handleSelectWorkspace}
          className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "workspace" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
        >
          <span className="truncate">{t("externalAgents.mode.workspace")}</span>
          {overallWorkspaceStatus.attention === "blocked" ? (
            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          ) : overallWorkspaceStatus.attention === "done" ? (
            <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
          ) : overallWorkspaceStatus.attention === "working" ? null : workspaceCount > 0 ? (
            <span className="text-[11px] font-normal text-ink-tertiary tabular-nums">{workspaceCount}</span>
          ) : null}
        </button>
      </div>
      {toggle}
    </div>
  );
}
