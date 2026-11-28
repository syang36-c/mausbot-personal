import { useMemo } from "react";
import { ChevronRight, PanelRight } from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { NewProjectSessionDialog } from "@/components/herdr/NewProjectSessionDialog";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus, clearWorkspaceSelection, closeAgentAtelier, closeNewProjectSessionDialog,
  filterWorkspaceSidebarAgents, hasWorkspaceSelection, openExternalDock,
  resolveSpaceForAgent, selectExternalAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, useExternalAgentsStore, useExternalDockOpen,
  useProjectSessionDialogRequest, useSidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { useMediaQuery } from "@/lib/use-media-query";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/**
 * Sticky F-Pattern Mode Switcher (`机器人 | 工作区`) + Scalable 1-Row Live Summary Capsule +
 * Right-Dock Entry Button (when dock is closed or viewport < 1200px) + Project Session Dialog host.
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
  const externalDockOpen = useExternalDockOpen();
  const desktopDockFits = useMediaQuery("(min-width: 1200px)", true);
  const projectDialogReq = useProjectSessionDialogRequest();
  const { agents, spaces, available } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(() => filterWorkspaceSidebarAgents(agents, spaces, null), [agents, spaces]);
  const activelyRunning = useMemo(() => agents.filter((a) => a.attention === "working" || a.attention === "blocked"), [agents]);
  const blockedCount = useMemo(() => activelyRunning.filter((a) => a.attention === "blocked").length, [activelyRunning]);
  const totalExternalSessions = useMemo(
    () => agents.filter((a) => a.source === "agy-desktop" || a.source === "codex-standalone" || a.source === "claude-standalone").length,
    [agents],
  );

  const overallStatus = aggregateAgentsStatus(openWorkspaceAgents);
  const workspaceCount = openWorkspaceAgents.length || spaces.length;

  const ensureChat = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const handleSelectBots = () => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectWorkspace = () => {
    closeAgentAtelier();
    ensureChat();
    setSidebarWorkspaceMode("workspace");
    if (!hasWorkspaceSelection()) {
      const firstWorking = activelyRunning[0];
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

  const showModeBar = density !== "icons" && !query.trim() && (available || mode === "workspace");
  const workingCount = activelyRunning.length - blockedCount;
  const capsuleLabel =
    blockedCount > 0 && workingCount > 0
      ? t("externalAgents.capsule.blockedAndWorking", { blocked: blockedCount, working: workingCount })
      : blockedCount > 0
        ? t("externalAgents.capsule.blockedOnly", { blocked: blockedCount })
        : t("externalAgents.capsule.running", { count: activelyRunning.length });
  const showDockEntryButton = mode === "bots" && totalExternalSessions > 0 && (!externalDockOpen || !desktopDockFits);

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

          <div role="tablist" aria-label={t("externalAgents.mode.aria")} className="grid grid-cols-2 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5">
            <button
              type="button" role="tab" aria-selected={mode === "bots"} onClick={handleSelectBots}
              className={cn("flex h-8 items-center justify-center rounded-[6px] px-2 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "bots" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.bots")}</span>
            </button>

            <button
              type="button" role="tab" aria-selected={mode === "workspace"} onClick={handleSelectWorkspace}
              className={cn("flex h-8 items-center justify-center gap-1.5 rounded-[6px] px-2 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "workspace" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.workspace")}</span>
              {overallStatus.attention === "blocked" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              ) : overallStatus.attention === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              ) : workspaceCount > 0 ? (
                <span className="rounded-full bg-raised px-1.5 text-[11px] font-medium leading-4 text-ink-tertiary tabular-nums">{workspaceCount}</span>
              ) : null}
            </button>
          </div>

          {showDockEntryButton && (
            <button
              type="button"
              data-open-external-dock-entry=""
              onClick={() => { ensureChat(); openExternalDock(); onOpened?.(); }}
              className={cn("mt-1.5 flex h-9 w-full items-center gap-2 rounded-lg border border-hairline/70 bg-raised/55 px-2.5 text-start text-[13px] font-medium text-ink-secondary transition-colors hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}
            >
              <PanelRight size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate tabular-nums">{t("externalAgents.dock.openEntry", { count: totalExternalSessions })}</span>
              <ChevronRight size={14} className="shrink-0 text-ink-tertiary rtl:rotate-180" aria-hidden="true" />
            </button>
          )}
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
