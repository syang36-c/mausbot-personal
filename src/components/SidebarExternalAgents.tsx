import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { ChevronRight, Monitor, Plus, Server, Trash2, X } from "lucide-react";
import {
  AgentBrandIcon,
  AgentStatusRing,
  SpaceBadge,
} from "@/components/herdr/AgentBrandIcon";
import {
  SpawnExternalAgentDialog,
  type SpawnDialogPresets,
} from "@/components/herdr/SpawnExternalAgentDialog";
import { cn } from "@/lib/cn";
import {
  clearWorkspaceSelection,
  compactSidebarRowTitle,
  compareExternalAgents,
  formatAgentDisplay,
  formatRelativeAge,
  hasWorkspaceSelection,
  projectFolderForAgent,
  selectExternalAgent,
  selectWorkspaceSpace,
  setSidebarWorkspaceMode,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  useSelectedWorkspaceSpaceId,
  useSidebarWorkspaceMode,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import {
  isLiveExternalAgent,
  type ExternalAgentRecord,
} from "../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  type HerdrSpace,
} from "../../shared/herdr-workspace-types";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "./SidebarSimpleTop";

function WslGridMark({ className }: { className?: string }) {
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="2" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="8.8" y="2" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="2" y="8.8" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="8.8" y="8.8" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

function normalizeMachineBucket(machine: string | undefined): string {
  const raw = String(machine ?? "").trim().toLowerCase();
  if (!raw || raw === "local" || raw === "win32") return "win32";
  if (raw === "wsl") return "wsl";
  return String(machine ?? "").trim();
}

function agentMatchesSpace(agent: ExternalAgentRecord, space: HerdrSpace): boolean {
  for (const tab of space.tabs) {
    for (const leaf of collectHerdrLeafPanes(tab.root)) {
      if (leaf.agentId === agent.id) return true;
      if (agent.terminalId && leaf.terminalId === agent.terminalId) return true;
    }
  }
  const agentBucket = normalizeMachineBucket(agent.machine);
  const spaceBucket = normalizeMachineBucket(space.machine);
  if (agentBucket !== spaceBucket) return false;
  if (agent.space && (agent.space === space.name || agent.space === space.rawName)) return true;
  if (agent.cwd && space.cwd && agent.cwd.replace(/[\\/]+$/, "") === space.cwd.replace(/[\\/]+$/, "")) {
    return true;
  }
  return false;
}

/**
 * F-Pattern 2-tab mode switcher (`机器人 | 工作区`) placed directly below pinned Chief `MausBot`.
 */
export function SidebarWorkspaceModeBar({
  density,
  query,
}: {
  density: SidebarDensity;
  query: string;
}) {
  const mode = useSidebarWorkspaceMode();
  const { agents, spaces, available } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  if (density === "icons" || query.trim()) return null;
  if (!available && mode === "bots") return null;

  const liveAgents = agents.filter((a) => isLiveExternalAgent(a));
  const hasBlocked = liveAgents.some((a) => a.attention === "blocked");
  const hasWorking = liveAgents.some((a) => a.attention === "working");
  const workspaceCount = liveAgents.length || spaces.length;

  const handleSelectBots = () => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectWorkspace = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    setSidebarWorkspaceMode("workspace");
    if (!hasWorkspaceSelection()) {
      const firstSpace = spaces[0];
      if (firstSpace) {
        const match = liveAgents.find((a) => agentMatchesSpace(a, firstSpace));
        selectWorkspaceSpace(firstSpace.id, match?.id ?? null);
      } else if (liveAgents[0] ?? agents[0]) {
        selectExternalAgent((liveAgents[0] ?? agents[0])!.id);
      }
    }
  };

  return (
    <div className="sticky top-0 z-20 -mx-1 mb-1 bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
      <div
        role="tablist"
        aria-label={t("externalAgents.mode.aria")}
        className="grid grid-cols-2 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "bots"}
          onClick={handleSelectBots}
          className={cn(
            "flex h-7 items-center justify-center rounded-[6px] px-2 text-[12px] font-medium transition-colors",
            SIMPLE_ROW_FOCUS,
            mode === "bots"
              ? "bg-card text-ink shadow-2xs"
              : "text-ink-secondary hover:text-ink",
          )}
        >
          <span className="truncate">{t("externalAgents.mode.bots")}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === "workspace"}
          onClick={handleSelectWorkspace}
          className={cn(
            "flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium transition-colors",
            SIMPLE_ROW_FOCUS,
            mode === "workspace"
              ? "bg-card text-ink shadow-2xs"
              : "text-ink-secondary hover:text-ink",
          )}
        >
          <span className="truncate">{t("externalAgents.mode.workspace")}</span>
          {hasBlocked ? (
            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          ) : hasWorking ? (
            <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          ) : workspaceCount > 0 ? (
            <span className="rounded-full bg-raised px-1.5 text-[10px] font-medium leading-4 text-ink-tertiary tabular-nums">
              {workspaceCount}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

/**
 * Herdr 2-Section Workspace Sidebar (`Spaces` grouped by Machine + `Agents` grouped by Space).
 */
export function SidebarExternalAgents({
  density,
  query,
  mode = "bots",
  onOpened,
}: {
  density: SidebarDensity;
  query: string;
  mode?: SidebarWorkspaceMode;
  onOpened?: () => void;
}) {
  const advanced = useAdvancedMode();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");
  const { agents, spaces, machines, herdrConnected, agyConnected, available, refresh } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const selectedSpaceId = useSelectedWorkspaceSpaceId();

  const [spawnPresets, setSpawnPresets] = useState<SpawnDialogPresets | null>(null);
  const [collapsedAgentGroups, setCollapsedAgentGroups] = useState<Record<string, boolean>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [closingAgentId, setClosingAgentId] = useState<string | null>(null);
  const [pruning, setPruning] = useState(false);
  const [, setClockTick] = useState(0);

  const q = query.trim().toLowerCase();
  const isSearchMode = Boolean(q);
  const visibleInSidebar = mode === "workspace" || isSearchMode;

  useEffect(() => {
    if (!available || !visibleInSidebar) return;
    const timer = setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [available, visibleInSidebar]);

  const sortedAgents = useMemo(() => {
    const base = [...agents].sort(compareExternalAgents);
    if (!q) return base;
    return base.filter((a) => {
      const hay = `${a.title} ${a.space ?? ""} ${a.cwd ?? ""} ${a.workspace ?? ""} ${a.program} ${a.statusMessage ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [agents, q]);

  const filteredSpaces = useMemo(() => {
    if (!q) return spaces;
    return spaces.filter((s) => `${s.name} ${s.cwd} ${s.machine} ${s.branch ?? ""}`.toLowerCase().includes(q));
  }, [spaces, q]);

  const machineSections = useMemo(() => {
    const winSpaces = filteredSpaces.filter((s) => normalizeMachineBucket(s.machine) === "win32");
    const wslSpaces = filteredSpaces.filter((s) => normalizeMachineBucket(s.machine) === "wsl");
    const remoteMap = new Map<string, { name: string; connected: boolean; spaces: HerdrSpace[] }>();

    for (const m of machines) {
      const name = String(m.name ?? "").trim();
      const bucket = normalizeMachineBucket(name);
      if (!name || bucket === "win32" || bucket === "wsl") continue;
      remoteMap.set(name, { name, connected: m.state === "connected", spaces: [] });
    }
    for (const s of filteredSpaces) {
      const bucket = normalizeMachineBucket(s.machine);
      if (bucket === "win32" || bucket === "wsl") continue;
      const entry = remoteMap.get(bucket) ?? { name: bucket, connected: true, spaces: [] };
      entry.spaces.push(s);
      remoteMap.set(bucket, entry);
    }
    return { winSpaces, wslSpaces, remotes: [...remoteMap.values()] };
  }, [filteredSpaces, machines]);

  const agyWorkspaceItems = useMemo(() => {
    const map = new Map<string, { key: string; name: string; leadAgent: ExternalAgentRecord; count: number }>();
    for (const a of sortedAgents) {
      if (a.source !== "agy-desktop") continue;
      const folder = projectFolderForAgent(a) || a.workspace?.trim() || "Antigravity";
      const existing = map.get(folder);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(folder, { key: folder, name: folder, leadAgent: a, count: 1 });
      }
    }
    return [...map.values()];
  }, [sortedAgents]);

  const { liveGroups, finishedAgents } = useMemo(() => {
    const live = sortedAgents.filter((a) => isLiveExternalAgent(a) || a.id === selectedAgentId);
    const finished = sortedAgents.filter((a) => !isLiveExternalAgent(a) && a.id !== selectedAgentId);

    const grouped = new Map<string, { key: string; label: string; agents: ExternalAgentRecord[] }>();
    for (const agent of live) {
      const matchedSpace = spaces.find((s) => agentMatchesSpace(agent, s));
      const label =
        matchedSpace?.name ||
        projectFolderForAgent(agent) ||
        (agent.source === "agy-desktop" ? t("externalAgents.herdr.agyDesktop") : t("externalAgents.sidebar.scratchGroup"));
      const key = matchedSpace ? `space:${matchedSpace.id}` : `group:${label}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.agents.push(agent);
      } else {
        grouped.set(key, { key, label, agents: [agent] });
      }
    }
    return { liveGroups: [...grouped.values()], finishedAgents: finished };
  }, [sortedAgents, spaces, selectedAgentId]);

  if (!visibleInSidebar) return null;
  if (!available && !isSearchMode) return null;
  if (isSearchMode && filteredSpaces.length === 0 && sortedAgents.length === 0) return null;

  const iconOnly = density === "icons";

  const ensureChatView = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const openSpace = (space: HerdrSpace) => {
    ensureChatView();
    const firstMatch = sortedAgents.find((a) => isLiveExternalAgent(a) && agentMatchesSpace(a, space));
    selectWorkspaceSpace(space.id, firstMatch?.id ?? null);
    onOpened?.();
  };

  const openAgent = (agent: ExternalAgentRecord) => {
    ensureChatView();
    if (agent.unreadDone) {
      const seenPayload = typeof agent.turn === "number" ? { seenTurn: agent.turn } : {};
      void api(`/api/external-agents/${encodeURIComponent(agent.id)}/seen`, {
        method: "POST",
        body: JSON.stringify(seenPayload),
        background: true,
      }).catch(() => {});
    }
    const matchedSpace = agent.source === "herdr" ? spaces.find((s) => agentMatchesSpace(agent, s)) : undefined;
    if (matchedSpace) {
      selectWorkspaceSpace(matchedSpace.id, agent.id);
    } else {
      selectWorkspaceSpace(null, agent.id);
    }
    onOpened?.();
  };

  const handleCloseTerminal = async (e: MouseEvent, agent: ExternalAgentRecord) => {
    e.stopPropagation();
    if (closingAgentId) return;
    setClosingAgentId(agent.id);
    try {
      await api(`/api/external-agents/${encodeURIComponent(agent.id)}/close`, {
        method: "POST",
        body: "{}",
      });
      if (selectedAgentId === agent.id) selectExternalAgent(null);
      await refresh();
    } catch {
      // ignore transient close race
    } finally {
      setClosingAgentId(null);
    }
  };

  const handlePruneFinished = async () => {
    if (pruning) return;
    setPruning(true);
    try {
      await api("/api/external-agents/prune", { method: "POST", body: "{}" });
      await refresh();
    } catch {
      // ignore
    } finally {
      setPruning(false);
    }
  };

  if (iconOnly) {
    return (
      <div className="flex flex-col items-center gap-1.5 pt-2">
        {spaces.slice(0, 6).map((space) => {
          const active = isChatView && selectedSpaceId === space.id;
          return (
            <button
              key={space.id}
              type="button"
              title={`${space.name} · ${space.cwd}`}
              aria-label={space.name}
              onClick={() => openSpace(space)}
              className={cn(
                "flex size-9 items-center justify-center rounded-xl transition-colors",
                SIMPLE_ROW_FOCUS,
                active ? rowSelectedSurface : "hover:bg-raised",
              )}
            >
              <SpaceBadge name={space.name} color={space.color} size="md" />
            </button>
          );
        })}
      </div>
    );
  }

  const prunableCount = finishedAgents.filter((a) => a.source === "herdr").length;

  const renderSpaceRow = (space: HerdrSpace) => {
    const active = isChatView && selectedSpaceId === space.id;
    return (
      <button
        key={space.id}
        type="button"
        onClick={() => openSpace(space)}
        title={space.cwd}
        aria-current={active ? "page" : undefined}
        className={cn(
          "group flex min-h-7 w-full items-center gap-2 rounded-lg ps-5 pe-2.5 py-1 text-start text-[13px] transition-colors",
          SIMPLE_ROW_FOCUS,
          active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
        )}
      >
        <SpaceBadge name={space.name} color={space.color} size="sm" />
        <span dir="auto" className={cn("min-w-0 flex-1 truncate", active && "font-medium text-ink")}>
          {space.name}
        </span>
        {space.detached && (
          <span className="shrink-0 text-[10px] text-ink-tertiary">detached</span>
        )}
      </button>
    );
  };

  const renderAgentRow = (agent: ExternalAgentRecord) => {
    const active = isChatView && selectedAgentId === agent.id;
    const info = formatAgentDisplay(agent, advanced);
    const title = compactSidebarRowTitle(agent, info.title);
    const age = formatRelativeAge(agent.updatedAt);
    const machineText =
      agent.source === "agy-desktop"
        ? "agy"
        : normalizeMachineBucket(agent.machine) === "win32"
          ? "local"
          : String(agent.machine || "wsl");
    const canClose = agent.source === "herdr" && Boolean(agent.terminalId);

    return (
      <div key={agent.id} className="group relative flex items-center">
        <button
          type="button"
          data-sidebar-external-agent={agent.id}
          aria-current={active ? "page" : undefined}
          onClick={() => openAgent(agent)}
          title={`${info.title}${info.subtitle ? ` — ${info.subtitle}` : ""}`}
          className={cn(
            "flex min-h-9 w-full items-center gap-2 rounded-lg py-1 ps-4 text-start transition-colors",
            canClose ? "pe-11" : "pe-2.5",
            SIMPLE_ROW_FOCUS,
            active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
          )}
        >
          <AgentBrandIcon program={agent.program} source={agent.source} size={15} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div dir="auto" className={cn("truncate text-[12.5px] leading-4", active ? "font-medium text-ink" : "text-ink")}>
              {title}
            </div>
            <div className="truncate text-[10.5px] leading-3.5 text-ink-tertiary tabular-nums">
              {age ? `${machineText} · ${age}` : machineText}
            </div>
          </div>
          <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={13} className="shrink-0" />
        </button>

        {canClose && (
          <button
            type="button"
            disabled={closingAgentId === agent.id}
            onClick={(e) => void handleCloseTerminal(e, agent)}
            title={t("externalAgents.closeTerminal")}
            aria-label={t("externalAgents.closeTerminal")}
            className="absolute end-6 flex size-5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
          >
            <X size={11} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2 pt-1" data-herdr-sidebar="">
      {/* SECTION 1: SPACES */}
      {!isSearchMode && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="flex h-6 items-center justify-between px-2.5">
            <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
              {t("externalAgents.herdr.spaces")}
            </span>
            <div className="flex items-center gap-0.5">
              {prunableCount > 0 && (
                <button
                  type="button"
                  disabled={pruning}
                  onClick={() => void handlePruneFinished()}
                  title={t("externalAgents.pruneFinished", { count: prunableCount })}
                  aria-label={t("externalAgents.pruneFinished", { count: prunableCount })}
                  className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
                >
                  <Trash2 size={11} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSpawnPresets({ machine: "wsl", createSpaceOnly: true })}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={t("externalAgents.herdr.newSpace")}
                className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
              >
                <Plus size={12} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Machine: 这台电脑 (win32) */}
          <div className="flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
              <Monitor size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">{t("externalAgents.herdr.thisComputer")}</span>
              <button
                type="button"
                onClick={() => setSpawnPresets({ machine: "win32", createSpaceOnly: true })}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`${t("externalAgents.herdr.thisComputer")} · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              <span
                className={cn("size-1.5 shrink-0 rounded-full", herdrConnected ? "bg-success" : "bg-ink-tertiary/50")}
                aria-hidden="true"
              />
            </div>
            {machineSections.winSpaces.map(renderSpaceRow)}
          </div>

          {/* Machine: wsl */}
          <div className="mt-0.5 flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
              <WslGridMark className="shrink-0 text-ink-tertiary" />
              <span className="min-w-0 flex-1 truncate font-medium">wsl</span>
              <button
                type="button"
                onClick={() => setSpawnPresets({ machine: "wsl", createSpaceOnly: true })}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`wsl · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              <span
                className={cn("size-1.5 shrink-0 rounded-full", herdrConnected ? "bg-success" : "bg-ink-tertiary/50")}
                aria-hidden="true"
              />
            </div>
            {machineSections.wslSpaces.map(renderSpaceRow)}
          </div>

          {/* Remote SSH Machines */}
          {machineSections.remotes.map((remote) => (
            <div key={remote.name} className="mt-0.5 flex flex-col gap-0.5">
              <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
                <Server size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{remote.name}</span>
                <button
                  type="button"
                  onClick={() => setSpawnPresets({ machine: remote.name, createSpaceOnly: true })}
                  title={t("externalAgents.herdr.newSpace")}
                  aria-label={`${remote.name} · ${t("externalAgents.herdr.newSpace")}`}
                  className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Plus size={11} aria-hidden="true" />
                </button>
                <span
                  className={cn("size-1.5 shrink-0 rounded-full", remote.connected ? "bg-success" : "bg-ink-tertiary/50")}
                  aria-hidden="true"
                />
              </div>
              {remote.spaces.map(renderSpaceRow)}
            </div>
          ))}

          {/* Antigravity Desktop Workspaces */}
          {(agyConnected || agyWorkspaceItems.length > 0) && (
            <div className="mt-0.5 flex flex-col gap-0.5">
              <div className="flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
                <AgentBrandIcon source="agy-desktop" size={12} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate font-medium">{t("externalAgents.herdr.agyDesktop")}</span>
                <span className={cn("size-1.5 shrink-0 rounded-full", agyConnected ? "bg-success" : "bg-ink-tertiary/50")} aria-hidden="true" />
              </div>
              {agyWorkspaceItems.map((ws) => {
                const active = isChatView && selectedAgentId === ws.leadAgent.id && !selectedSpaceId;
                return (
                  <button
                    key={ws.key}
                    type="button"
                    onClick={() => openAgent(ws.leadAgent)}
                    className={cn(
                      "flex min-h-7 w-full items-center gap-2 rounded-lg ps-5 pe-2.5 py-1 text-start text-[13px] transition-colors",
                      SIMPLE_ROW_FOCUS,
                      active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
                    )}
                  >
                    <SpaceBadge name={ws.name} size="sm" />
                    <span dir="auto" className="min-w-0 flex-1 truncate">{ws.name}</span>
                    <span className="text-[10px] text-ink-tertiary tabular-nums">{ws.count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* + 添加机器 */}
          <button
            type="button"
            onClick={() => setSpawnPresets({ machine: "wsl", addMachine: true })}
            className="mt-0.5 flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-start text-[12px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary"
          >
            <Plus size={12} aria-hidden="true" />
            <span>{t("externalAgents.herdr.addMachine")}</span>
          </button>
        </section>
      )}

      {!isSearchMode && <div className="mx-2 border-t border-hairline/50" />}

      {/* SECTION 2: AGENTS */}
      <section aria-label={t("externalAgents.herdr.agents")} className="flex flex-col gap-0.5">
        <div className="flex h-6 items-center justify-between px-2.5">
          <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
            {t("externalAgents.herdr.agents")}
          </span>
          <button
            type="button"
            onClick={() => setSpawnPresets({ machine: "wsl" })}
            title={t("externalAgents.startToggle")}
            aria-label={t("externalAgents.startToggle")}
            className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
          >
            <Plus size={12} aria-hidden="true" />
          </button>
        </div>

        {liveGroups.length === 0 && (
          <div className="px-3 py-3 text-[12px] text-ink-tertiary">
            {t("externalAgents.emptyTitle")}
          </div>
        )}

        {liveGroups.map((group) => {
          const isCollapsed = Boolean(collapsedAgentGroups[group.key]);
          return (
            <div key={group.key} className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() =>
                  setCollapsedAgentGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                }
                aria-expanded={!isCollapsed}
                className="flex h-6 items-center gap-1 rounded-md px-2 text-start text-[11px] font-medium text-ink-secondary transition-colors hover:bg-raised/70 hover:text-ink"
              >
                <ChevronRight
                  size={11}
                  aria-hidden="true"
                  className={cn("shrink-0 text-ink-tertiary transition-transform duration-150", !isCollapsed && "rotate-90")}
                />
                <span dir="auto" className="min-w-0 flex-1 truncate">{group.label}</span>
                <span className="text-[10px] text-ink-tertiary tabular-nums">{group.agents.length}</span>
              </button>
              {!isCollapsed && group.agents.map(renderAgentRow)}
            </div>
          );
        })}

        {finishedAgents.length > 0 && (
          <div className="mt-1 flex flex-col gap-0.5">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              className="flex items-center gap-1 rounded-md px-2.5 py-1 text-start text-[11px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary"
            >
              <ChevronRight
                size={11}
                aria-hidden="true"
                className={cn("shrink-0 transition-transform duration-150", showHistory && "rotate-90")}
              />
              <span>
                {showHistory
                  ? t("externalAgents.sidebar.showLess")
                  : t("externalAgents.sidebar.showMore", { count: finishedAgents.length })}
              </span>
            </button>
            {showHistory && finishedAgents.map(renderAgentRow)}
          </div>
        )}
      </section>

      {spawnPresets && (
        <SpawnExternalAgentDialog
          presets={spawnPresets}
          machines={machines}
          onClose={() => setSpawnPresets(null)}
          onCompleted={async ({ agent, space }) => {
            setSpawnPresets(null);
            await refresh();
            ensureChatView();
            if (space) {
              selectWorkspaceSpace(space.id, null);
            } else if (agent?.id) {
              selectExternalAgent(agent.id);
            }
            onOpened?.();
          }}
        />
      )}
    </div>
  );
}
