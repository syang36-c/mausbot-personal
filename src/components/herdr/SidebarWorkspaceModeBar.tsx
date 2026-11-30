import { useMemo, type CSSProperties } from "react";
import { Building2, ChevronRight } from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { NewProjectSessionDialog } from "@/components/herdr/NewProjectSessionDialog";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus, clearWorkspaceSelection, closeAgentAtelier, closeNewProjectSessionDialog,
  filterWorkspaceSidebarAgents, hasWorkspaceSelection, openAgentAtelier, openExternalDock,
  resolveSpaceForAgent, selectExternalAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, useAgentAtelierOpen, useExternalAgentsStore,
  useProjectSessionDialogRequest, useSidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { activeLocale, t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/**
 * Top-left Primary Optical Anchor Pill (`🏛 智能体工坊`) reclaiming the unused left titlebar dead space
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
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-hairline/75 bg-raised/65 px-2.5 text-[12.5px] font-medium text-ink-secondary transition-colors duration-[120ms] hover:bg-card hover:text-ink active:bg-ink/[0.08] motion-reduce:transition-none",
        SIMPLE_ROW_FOCUS,
        atelierOpen && "border-accent/40 bg-card text-ink",
      )}
    >
      <Building2 size={13.5} className="shrink-0 text-ink-secondary" aria-hidden="true" />
      <span className="truncate">{t("sidebar.nav.agentAtelier")}</span>
      {activeCount > 0 && (
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            hasBlocked ? "bg-warning" : "bg-success animate-pulse motion-reduce:animate-none",
          )}
        />
      )}
    </button>
  );
}

/**
 * Sticky F-Pattern 3-Mode Switcher (`机器人 | 会话 | 工作区`) + Scalable 1-Row Live Summary Capsule +
 * Project Session Dialog host. Consolidates all navigation onto the Left Rail (Fitts's Law + Hick's Law).
 */
export function SidebarWorkspaceModeBar({
  density,
  query,
  onOpened,
}: {
  density: SidebarDensity;
  query: string;
  onOpened?: () => void;
}) {
  const mode = useSidebarWorkspaceMode();
  const projectDialogReq = useProjectSessionDialogRequest();
  const { agents, spaces, available } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(() => filterWorkspaceSidebarAgents(agents, spaces, null), [agents, spaces]);
  const activelyRunning = useMemo(() => agents.filter((a) => a.attention === "working" || a.attention === "blocked"), [agents]);
  const blockedCount = useMemo(() => activelyRunning.filter((a) => a.attention === "blocked").length, [activelyRunning]);
  const externalSessions = useMemo(
    () => agents.filter((a) => a.source === "agy-desktop" || a.source === "codex-standalone" || a.source === "claude-standalone"),
    [agents],
  );

  const sessionsStatus = useMemo(() => aggregateAgentsStatus(externalSessions), [externalSessions]);
  const overallWorkspaceStatus = useMemo(() => aggregateAgentsStatus(openWorkspaceAgents), [openWorkspaceAgents]);
  const workspaceCount = spaces.length || openWorkspaceAgents.length;

  const ensureChat = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const handleSelectBots = () => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectSessions = () => {
    closeAgentAtelier();
    ensureChat();
    setSidebarWorkspaceMode("sessions");
  };

  const handleSelectWorkspace = () => {
    closeAgentAtelier();
    ensureChat();
    setSidebarWorkspaceMode("workspace");
    if (!hasWorkspaceSelection()) {
      const firstWorking = activelyRunning.find((a) => a.source === "herdr");
      if (firstWorking) {
        const sp = resolveSpaceForAgent(firstWorking, spaces);
        if (sp) selectWorkspaceSpace(sp.id, firstWorking.id);
        else selectExternalAgent(firstWorking.id);
      } else if (spaces[0]) {
        const match = openWorkspaceAgents.find((a) => resolveSpaceForAgent(a, spaces)?.id === spaces[0]!.id);
        selectWorkspaceSpace(spaces[0]!.id, match?.id ?? null);
      } else if (openWorkspaceAgents[0]) {
        selectExternalAgent(openWorkspaceAgents[0].id);
      }
    }
  };

  const showModeBar = density !== "icons" && !query.trim() && (available || mode !== "bots");
  const workingCount = activelyRunning.length - blockedCount;
  const capsuleLabel =
    blockedCount > 0 && workingCount > 0
      ? t("externalAgents.capsule.blockedAndWorking", { blocked: blockedCount, working: workingCount })
      : blockedCount > 0
        ? t("externalAgents.capsule.blockedOnly", { blocked: blockedCount })
        : t("externalAgents.capsule.running", { count: activelyRunning.length });

  return (
    <>
      {showModeBar && (
        <div className="sticky top-0 z-20 -mx-1 mb-1 bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
          {activelyRunning.length > 0 && (
            <button
              type="button"
              data-running-summary-capsule=""
              onClick={() => { ensureChat(); openExternalDock("running"); onOpened?.(); }}
              className={cn(
                "mb-1.5 flex h-8.5 w-full items-center gap-2 rounded-lg border px-2.5 text-start transition-colors",
                SIMPLE_ROW_FOCUS,
                blockedCount > 0 ? "border-warning/35 bg-warning/10 hover:bg-warning/15" : "border-hairline/80 bg-raised/65 hover:bg-card",
              )}
            >
              <AgentStatusRing attention={blockedCount > 0 ? "blocked" : "working"} size={13} className="shrink-0" />
              <span dir="auto" className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink tabular-nums">
                {capsuleLabel}
              </span>
              <span className="flex shrink-0 items-center -space-x-1" aria-hidden="true">
                {activelyRunning.slice(0, 3).map((agent) => (
                  <span key={agent.id} className="flex size-4.5 items-center justify-center rounded-full bg-card ring-1 ring-panel">
                    <AgentBrandIcon program={agent.program} source={agent.source} size={12} />
                  </span>
                ))}
              </span>
              <ChevronRight size={13} className="shrink-0 text-ink-tertiary rtl:rotate-180" aria-hidden="true" />
            </button>
          )}

          <div role="tablist" aria-label={t("externalAgents.mode.aria")} className="grid grid-cols-3 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5">
            <button
              type="button" role="tab" aria-selected={mode === "bots"} onClick={handleSelectBots}
              className={cn("flex h-7.5 items-center justify-center rounded-[6px] px-1.5 text-[12.5px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "bots" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.bots")}</span>
            </button>

            <button
              type="button" role="tab" aria-selected={mode === "sessions"} onClick={handleSelectSessions}
              className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[12.5px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "sessions" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{activeLocale().toLowerCase().startsWith("zh") ? "会话" : t("externalAgents.group.default")}</span>
              {sessionsStatus.attention === "blocked" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              ) : sessionsStatus.attention === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              ) : externalSessions.length > 0 ? (
                <span className="text-[11px] font-normal text-ink-tertiary tabular-nums">{externalSessions.length}</span>
              ) : null}
            </button>

            <button
              type="button" role="tab" aria-selected={mode === "workspace"} onClick={handleSelectWorkspace}
              className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[12.5px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "workspace" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.workspace")}</span>
              {overallWorkspaceStatus.attention === "blocked" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              ) : overallWorkspaceStatus.attention === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              ) : workspaceCount > 0 ? (
                <span className="text-[11px] font-normal text-ink-tertiary tabular-nums">{workspaceCount}</span>
              ) : null}
            </button>
          </div>
        </div>
      )}

      {projectDialogReq && (
        <NewProjectSessionDialog
          initialKind={projectDialogReq.kind ?? "bot"} initialCwd={projectDialogReq.cwd}
          initialMachine={projectDialogReq.machine} initialName={projectDialogReq.name}
          onClose={closeNewProjectSessionDialog} onOpened={onOpened}
        />
      )}
    </>
  );
}
