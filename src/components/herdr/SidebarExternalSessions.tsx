import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot as BotIcon,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderOpen,
  Network,
  Plug,
  Plus,
} from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import {
  groupAgyConversationsByProject,
  groupSessionsByProjectFolder,
  type ProjectSessionFolderGroup,
} from "@/components/herdr/ExternalSessionsSideDock";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  compactSidebarRowTitle,
  compareExternalAgents,
  formatRelativeAge,
  openNewProjectSessionDialog,
  projectFolderForAgent,
  resolveSpaceForAgent,
  selectWorkspaceSpace,
  statusLabelForAgent,
  updateExternalDesktopProviders,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { ExternalAgentProject, ExternalAgentRecord, ExternalDesktopProvidersConfig } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

type SessionSourceFilter = "agy" | "codex" | "claude";

/** Antigravity lists five conversations per project, then "显示其余 N 项". */
const AGY_ROWS_PER_PROJECT = 5;

function compactTokenLabel(tokens: number | undefined): string | null {
  if (typeof tokens !== "number" || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k tok` : `${tokens} tok`;
}

function machineBadgeLabel(agent: ExternalAgentRecord): string {
  return agent.source === "agy-desktop" ? "AGY" : agent.machine === "wsl" ? "WSL" : "Windows";
}

export interface SidebarExternalSessionsProps {
  density: SidebarDensity;
  query: string;
  mode: SidebarWorkspaceMode;
  onOpened?: () => void;
  agentsOverride?: readonly ExternalAgentRecord[];
  spacesOverride?: readonly HerdrSpace[];
  providersOverride?: ExternalDesktopProvidersConfig;
  agyProjectsOverride?: readonly ExternalAgentProject[];
}

export function SidebarExternalSessions({
  density,
  query,
  mode,
  onOpened,
  agentsOverride,
  spacesOverride,
  providersOverride,
  agyProjectsOverride,
}: SidebarExternalSessionsProps) {
  const advanced = useAdvancedMode();
  const storeSnapshot = useExternalAgentsStore();
  const agents = agentsOverride ?? storeSnapshot.agents;
  const spaces = spacesOverride ?? storeSnapshot.spaces;
  const providers = providersOverride ?? storeSnapshot.providers;
  const agyProjects = agyProjectsOverride ?? storeSnapshot.agyProjects;
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const [sourceFilter, setSourceFilter] = useState<SessionSourceFilter>("agy");
  const [expandedBySource, setExpandedBySource] = useState<Record<string, Record<string, boolean>>>({});
  const [showAllIn, setShowAllIn] = useState<ReadonlySet<string>>(() => new Set());
  const [providersMenuOpen, setProvidersMenuOpen] = useState(false);
  const [savingProvider, setSavingProvider] = useState<keyof ExternalDesktopProvidersConfig | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!providersMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setProvidersMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProvidersMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [providersMenuOpen]);

  const normalizedQuery = query.trim().toLowerCase();
  const isSearchMode = Boolean(normalizedQuery);
  const visible = mode === "sessions" || isSearchMode;

  const agyConversations = useMemo(
    () => (providers.agyDesktop ? agents.filter((a) => a.source === "agy-desktop").sort(compareExternalAgents) : []),
    [agents, providers.agyDesktop],
  );
  const codexConversations = useMemo(
    () => (providers.codexDesktop ? agents.filter((a) => a.source === "codex-standalone").sort(compareExternalAgents) : []),
    [agents, providers.codexDesktop],
  );
  const claudeConversations = useMemo(
    () => (providers.claudeDesktop ? agents.filter((a) => a.source === "claude-standalone").sort(compareExternalAgents) : []),
    [agents, providers.claudeDesktop],
  );

  const enabledSources = useMemo(() => {
    const items: Array<{ id: SessionSourceFilter; label: string; program: string; count: number }> = [];
    if (providers.agyDesktop) items.push({ id: "agy", label: "AGY", program: "agy", count: agyConversations.length });
    if (providers.codexDesktop) items.push({ id: "codex", label: "Codex", program: "codex", count: codexConversations.length });
    if (providers.claudeDesktop) items.push({ id: "claude", label: "Claude", program: "claude", count: claudeConversations.length });
    return items;
  }, [agyConversations.length, claudeConversations.length, codexConversations.length, providers.agyDesktop, providers.claudeDesktop, providers.codexDesktop]);

  const activeSource: SessionSourceFilter = enabledSources.some((s) => s.id === sourceFilter)
    ? sourceFilter
    : (enabledSources[0]?.id ?? "agy");

  const folderSourceAgents = useMemo(() => {
    if (isSearchMode) {
      return [...agyConversations, ...codexConversations, ...claudeConversations].filter((agent) => {
        const folder = resolveSpaceForAgent(agent, spaces)?.name || projectFolderForAgent(agent) || "";
        return `${agent.title} ${folder} ${agent.cwd ?? ""} ${agent.program}`.toLowerCase().includes(normalizedQuery);
      });
    }
    if (activeSource === "codex") return codexConversations;
    if (activeSource === "claude") return claudeConversations;
    return agyConversations;
  }, [activeSource, agyConversations, claudeConversations, codexConversations, isSearchMode, normalizedQuery, spaces]);

  const mirrorsAgy = activeSource === "agy" && !isSearchMode;
  const folderGroups = useMemo(
    () => mirrorsAgy
      ? groupAgyConversationsByProject(folderSourceAgents, agyProjects)
      : groupSessionsByProjectFolder(folderSourceAgents, spaces),
    [mirrorsAgy, folderSourceAgents, agyProjects, spaces],
  );

  if (!visible) return null;
  if (isSearchMode && folderGroups.length === 0) return null;

  const handleOpenAgent = (agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    if (agent.source === "herdr") {
      const sp = resolveSpaceForAgent(agent, spaces);
      selectWorkspaceSpace(sp?.id ?? null, agent.id);
    } else {
      selectWorkspaceSpace(null, agent.id);
    }
    onOpened?.();
  };

  if (density === "icons") {
    const connectedAll = [...agyConversations, ...codexConversations, ...claudeConversations];
    const activelyRunning = connectedAll.filter((a) => a.attention === "blocked" || a.attention === "working");
    const iconItems = (activelyRunning.length > 0 ? activelyRunning : connectedAll).slice(0, 6);
    return (
      <div className="flex flex-col items-center gap-1.5 pt-2">
        {iconItems.map((agent) => {
          const active = isChatView && selectedAgentId === agent.id;
          return (
            <button
              key={agent.id}
              type="button"
              title={agent.title}
              aria-label={agent.title}
              onClick={() => handleOpenAgent(agent)}
              className={cn(
                "relative flex size-9 items-center justify-center rounded-xl transition-colors",
                SIMPLE_ROW_FOCUS,
                active ? rowSelectedSurface : "hover:bg-raised",
              )}
            >
              <AgentBrandIcon program={agent.program} source={agent.source} size={17} />
              {(agent.attention === "working" || agent.attention === "blocked") && (
                <span className={cn("absolute end-1 top-1 size-2 rounded-full", agent.attention === "blocked" ? "bg-warning" : "bg-success")} />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const isFolderExpanded = (group: ProjectSessionFolderGroup): boolean => {
    if (isSearchMode) return true;
    return expandedBySource[activeSource]?.[group.key] ?? mirrorsAgy;
  };

  const anyExpanded = folderGroups.some((g) => isFolderExpanded(g));
  const handleToggleFolder = (key: string, currentlyExpanded: boolean) => {
    setExpandedBySource((prev) => ({
      ...prev,
      [activeSource]: { ...prev[activeSource], [key]: !currentlyExpanded },
    }));
  };
  const handleToggleAllFolders = () => {
    const nextState = !anyExpanded;
    const nextMap: Record<string, boolean> = {};
    for (const group of folderGroups) nextMap[group.key] = nextState;
    setExpandedBySource((prev) => ({ ...prev, [activeSource]: nextMap }));
  };

  const handleToggleProvider = async (key: keyof ExternalDesktopProvidersConfig) => {
    setSavingProvider(key);
    try {
      const nextVal = !providers[key];
      await updateExternalDesktopProviders({ [key]: nextVal });
      if (nextVal) {
        if (key === "codexDesktop") setSourceFilter("codex");
        if (key === "claudeDesktop") setSourceFilter("claude");
        if (key === "agyDesktop") setSourceFilter("agy");
      }
    } finally {
      setSavingProvider(null);
    }
  };

  const extraConnectedCount = Number(providers.codexDesktop) + Number(providers.claudeDesktop);
  const showMultiSourcePills = enabledSources.length > 1;
  const launchKind: "agy" | "codex" | "claude" = activeSource === "codex" ? "codex" : activeSource === "claude" ? "claude" : "agy";

  const providerRows: ReadonlyArray<{
    key: keyof ExternalDesktopProvidersConfig;
    title: string;
    subtitle: string;
    program: string;
    source: ExternalAgentRecord["source"];
  }> = [
    { key: "agyDesktop", title: "Antigravity (AGY)", subtitle: "桌面端对话与子代理任务", program: "agy", source: "agy-desktop" },
    { key: "codexDesktop", title: "Codex Desktop", subtitle: "手动接入本地 Codex 历史会话", program: "codex", source: "codex-standalone" },
    { key: "claudeDesktop", title: "Claude Code", subtitle: "手动接入本地 Claude 独立会话", program: "claude", source: "claude-standalone" },
  ];

  return (
    <div data-sidebar-external-sessions="" className="flex flex-col gap-1.5 pt-0.5">
      {!isSearchMode && (
        <div ref={popoverRef} className="relative flex items-center justify-between gap-1 px-1">
          {showMultiSourcePills ? (
            <div role="tablist" aria-label="已接入桌面端会话" className="flex min-w-0 flex-1 items-center gap-0.5 rounded-lg border border-hairline/65 bg-raised/55 p-0.5">
              {enabledSources.map((src) => {
                const selected = activeSource === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setSourceFilter(src.id)}
                    className={cn(
                      "flex h-6.5 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[12px] transition-colors motion-reduce:transition-none",
                      SIMPLE_ROW_FOCUS,
                      selected ? "bg-card font-semibold text-ink shadow-2xs" : "font-medium text-ink-secondary hover:text-ink",
                    )}
                  >
                    <span>{src.label}</span>
                    {src.count > 0 && (
                      <span className={cn("text-[11px] tabular-nums", selected ? "text-ink-secondary" : "text-ink-tertiary")}>
                        {src.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            mirrorsAgy ? (
              <div className="min-w-0 flex-1 truncate ps-2 text-[12.5px] font-medium text-ink-tertiary">项目</div>
            ) : (
            <div className="flex min-w-0 flex-1 items-center gap-1.5 ps-1.5 text-[12.5px]">
              <AgentBrandIcon program={enabledSources[0]?.program ?? "agy"} source="agy-desktop" size={14} className="shrink-0" />
              <span className="truncate font-semibold text-ink">{enabledSources[0]?.label ?? "AGY"}</span>
              {(enabledSources[0]?.count ?? 0) > 0 && (
                <span className="text-[11.5px] font-normal text-ink-tertiary tabular-nums">
                  {enabledSources[0]!.count}
                </span>
              )}
            </div>
            )
          )}

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="external-providers-trigger"
              aria-expanded={providersMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setProvidersMenuOpen((prev) => !prev)}
              title="手动接入外部桌面端"
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[12px] font-medium transition-colors motion-reduce:transition-none",
                SIMPLE_ROW_FOCUS,
                providersMenuOpen
                  ? "border-accent/40 bg-card text-ink"
                  : "border-hairline/70 bg-raised/55 text-ink-secondary hover:bg-card hover:text-ink",
              )}
            >
              <Plug size={12} aria-hidden="true" />
              <span>接入</span>
              {extraConnectedCount > 0 && (
                <span className="text-[11px] text-accent-text tabular-nums">{extraConnectedCount + Number(providers.agyDesktop)}</span>
              )}
            </button>

            {folderGroups.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllFolders}
                title={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
                aria-label={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
                className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:text-ink", mirrorsAgy ? "hover:bg-raised" : "border border-hairline/70 bg-raised/55 hover:bg-card", SIMPLE_ROW_FOCUS)}
              >
                {anyExpanded ? <ChevronsDownUp size={13} aria-hidden="true" /> : <ChevronsUpDown size={13} aria-hidden="true" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => openNewProjectSessionDialog({ kind: launchKind })}
              title="新建项目会话"
              aria-label="新建项目会话"
              className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:text-ink", mirrorsAgy ? "hover:bg-raised" : "border border-hairline/70 bg-raised/55 hover:bg-card", SIMPLE_ROW_FOCUS)}
            >
              <Plus size={14} aria-hidden="true" />
            </button>
          </div>

          {providersMenuOpen && (
            <div
              role="dialog"
              aria-label="接入桌面端会话"
              data-testid="external-providers-popover"
              className="absolute inset-x-1 top-8.5 z-30 flex flex-col gap-1 rounded-xl border border-edge bg-card p-2 text-ink shadow-lg"
            >
              <div className="px-1.5 pt-0.5 pb-1 text-[11.5px] font-medium text-ink-secondary">
                选择要接入侧边栏的桌面端来源
              </div>
              {providerRows.map((row) => {
                const enabled = providers[row.key];
                const busy = savingProvider === row.key;
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-provider-option={row.key}
                    aria-pressed={enabled}
                    disabled={busy}
                    onClick={() => void handleToggleProvider(row.key)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start transition-colors hover:bg-raised disabled:opacity-50",
                      SIMPLE_ROW_FOCUS,
                    )}
                  >
                    <AgentBrandIcon program={row.program} source={row.source} size={15} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium leading-4 text-ink">{row.title}</div>
                      <div className="truncate text-[11px] leading-4 text-ink-tertiary">{row.subtitle}</div>
                    </div>
                    <span
                      className={cn(
                        "inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium",
                        enabled ? "bg-accent/15 text-accent-text" : "bg-inset text-ink-tertiary",
                      )}
                    >
                      {enabled && <Check size={11} aria-hidden="true" />}
                      <span>{enabled ? "已接入" : "点击接入"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-0.5">
        {isSearchMode && (
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">
            外部会话
          </div>
        )}
        {folderGroups.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12.5px] text-ink-tertiary">
            {enabledSources.length === 0 ? "点击右上角「接入」选择要连接的桌面端" : "暂无发现的外部会话"}
          </div>
        ) : (
          folderGroups.map((group) => {
            const expanded = isFolderExpanded(group);
            return (
              <section key={group.key} className="flex flex-col">
                <div className="group/folder relative flex h-8.5 items-center">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => handleToggleFolder(group.key, expanded)}
                    className={cn(
                      "flex h-8.5 min-w-0 flex-1 items-center rounded-lg ps-2 pe-8 text-start transition-colors",
                      mirrorsAgy ? "gap-2 text-ink-secondary hover:text-ink" : "gap-1.5 hover:bg-raised",
                      SIMPLE_ROW_FOCUS,
                    )}
                  >
                    {!mirrorsAgy && (
                      <ChevronRight
                        size={12}
                        aria-hidden="true"
                        className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", expanded && "rotate-90 rtl:-rotate-90")}
                      />
                    )}
                    {expanded ? (
                      <FolderOpen size={mirrorsAgy ? 16 : 14} aria-hidden="true" className="shrink-0" />
                    ) : (
                      <Folder size={mirrorsAgy ? 16 : 14} aria-hidden="true" className="shrink-0" />
                    )}
                    <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px]", mirrorsAgy ? "font-normal" : "font-medium text-ink")}>
                      {group.folderName}
                    </span>
                    {group.status.hasActiveRing && (
                      <AgentStatusRing attention={group.status.attention} unreadDone={group.status.unreadDone} size={12} className="shrink-0" />
                    )}
                    {!mirrorsAgy && (
                      <span className="rounded-full bg-raised px-1.5 py-0.5 text-[11px] font-medium leading-3.5 text-ink-tertiary tabular-nums">
                        {group.agents.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openNewProjectSessionDialog({ kind: launchKind, cwd: group.cwd, machine: group.machine, name: group.folderName });
                    }}
                    title={`在 ${group.folderName} 中新建会话`}
                    aria-label={`在 ${group.folderName} 中新建会话`}
                    className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                  >
                    <Plus size={13} aria-hidden="true" />
                  </button>
                </div>

                {expanded && (
                  <div className={cn("mt-0.5 mb-1 flex flex-col gap-0.5", mirrorsAgy ? "ps-[22px]" : "ms-2.5 border-s border-hairline ps-1.5")}>
                    {group.agents.length === 0 && (
                      <div className={cn("flex h-8 items-center ps-2 text-[12.5px] text-ink-tertiary", mirrorsAgy && "ps-2.5 opacity-60")}>暂无对话</div>
                    )}
                    {(mirrorsAgy && !showAllIn.has(group.key) ? group.agents.slice(0, AGY_ROWS_PER_PROJECT) : group.agents).map((agent) => {
                      const active = isChatView && selectedAgentId === agent.id;
                      const subParts = [
                        activeSource !== "agy" || isSearchMode ? machineBadgeLabel(agent) : null,
                        statusLabelForAgent(agent.attention),
                        formatRelativeAge(agent.updatedAt),
                        advanced ? compactTokenLabel(agent.tokensUsed) : null,
                      ].filter(Boolean);
                      const bindCwd = agent.cwd ?? group.cwd;
                      const isUnreadDone = Boolean(agent.unreadDone) || agent.attention === "done";
                      const showRing = agent.attention === "working" || agent.attention === "blocked" || agent.attention === "error" || isUnreadDone;

                      return (
                        <div key={agent.id} className="group/row relative flex items-center">
                          <button
                            type="button"
                            onClick={() => handleOpenAgent(agent)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg ps-2 pe-8 text-start transition-colors",
                              mirrorsAgy ? "min-h-8 rounded-[7px] py-1 ps-2.5" : "min-h-10 py-1.5",
                              SIMPLE_ROW_FOCUS,
                              active ? (mirrorsAgy ? "bg-card shadow-2xs ring-1 ring-inset ring-edge" : rowSelectedSurface) : "hover:bg-raised",
                            )}
                          >
                            {mirrorsAgy ? (
                              <>
                                {agent.hasSwarm && <Network size={14} aria-label="蜂群" className="shrink-0 text-accent-text" />}
                                <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px] leading-[18px]", active || isUnreadDone ? "font-semibold text-ink" : "font-normal text-ink-secondary group-hover/row:text-ink")}>
                                  {compactSidebarRowTitle(agent, group.folderName)}
                                </span>
                                {showRing ? (
                                  <AgentStatusRing attention={agent.attention} unreadDone={isUnreadDone} size={12} className="shrink-0" />
                                ) : (
                                  <span className="shrink-0 text-[11.5px] text-ink-tertiary tabular-nums">{formatRelativeAge(agent.updatedAt)}</span>
                                )}
                              </>
                            ) : (
                              <>
                                <AgentBrandIcon program={agent.program} source={agent.source} size={15} className="shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div dir="auto" className={cn("truncate text-[13px] leading-[18px]", active || isUnreadDone ? "font-semibold text-ink" : "font-medium text-ink")}>
                                    {compactSidebarRowTitle(agent, group.folderName)}
                                  </div>
                                  <div className="truncate text-[11.5px] leading-4 text-ink-secondary tabular-nums">
                                    {subParts.join(" · ")}
                                  </div>
                                </div>
                                {showRing && <AgentStatusRing attention={agent.attention} unreadDone={isUnreadDone} size={12} className="shrink-0" />}
                              </>
                            )}
                          </button>
                          {bindCwd && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openNewProjectSessionDialog({ kind: "bot", cwd: bindCwd, machine: agent.machine ?? group.machine, name: group.folderName });
                              }}
                              title="绑定为项目机器人"
                              aria-label="绑定为项目机器人"
                              className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                            >
                              <BotIcon size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {mirrorsAgy && group.agents.length > AGY_ROWS_PER_PROJECT && (
                      <button
                        type="button"
                        onClick={() => setShowAllIn((prev) => { const next = new Set(prev); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}
                        className={cn("flex h-8 items-center rounded-[7px] ps-2.5 text-start text-[13px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary", SIMPLE_ROW_FOCUS)}
                      >
                        {showAllIn.has(group.key) ? "显示更少" : `显示其余 ${group.agents.length - AGY_ROWS_PER_PROJECT} 项`}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
