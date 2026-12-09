import { useEffect, useMemo, useRef, useState } from "react";
import { Bot as BotIcon, Check, ChevronsDownUp, ChevronsUpDown, Folder, FolderOpen, FolderPlus, Network, Plug, Plus, X } from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { groupSessionsIntoProjects } from "@/components/herdr/ExternalSessionsSideDock";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  compactSidebarRowTitle,
  compareExternalAgents,
  formatRelativeAge,
  isProjectTabAgent,
  openNewProjectSessionDialog,
  projectFolderForAgent,
  selectWorkspaceSpace,
  shortenAgentHomePath,
  updateExternalDesktopProviders,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import { addSessionProject, folderLeafName, hideSessionProject, useSavedSessionProjects } from "@/lib/session-projects";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { ExternalAgentProject, ExternalAgentRecord, ExternalAgentSpawnResult, ExternalDesktopProvidersConfig } from "../../../shared/external-agents";

/** Antigravity lists five conversations per project, then "显示其余 N 项". */
const AGY_ROWS_PER_PROJECT = 5;

export interface SidebarExternalSessionsProps {
  density: SidebarDensity;
  query: string;
  mode: SidebarWorkspaceMode;
  onOpened?: () => void;
  agentsOverride?: readonly ExternalAgentRecord[];
  providersOverride?: ExternalDesktopProvidersConfig;
  agyProjectsOverride?: readonly ExternalAgentProject[];
}

export function SidebarExternalSessions({
  density,
  query,
  mode,
  onOpened,
  agentsOverride,
  providersOverride,
  agyProjectsOverride,
}: SidebarExternalSessionsProps) {
  const storeSnapshot = useExternalAgentsStore();
  const { refresh } = storeSnapshot;
  const agents = agentsOverride ?? storeSnapshot.agents;
  const spaces = storeSnapshot.spaces;
  const providers = providersOverride ?? storeSnapshot.providers;
  const agyProjects = agyProjectsOverride ?? storeSnapshot.agyProjects;
  const savedProjects = useSavedSessionProjects();
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [showAllIn, setShowAllIn] = useState<ReadonlySet<string>>(() => new Set());
  const [providersMenuOpen, setProvidersMenuOpen] = useState(false);
  const [savingProvider, setSavingProvider] = useState<keyof ExternalDesktopProvidersConfig | null>(null);
  const [removed, setRemoved] = useState<{ name: string; undo: () => void } | null>(null);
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

  const shown = useMemo(() => agents.filter((agent) => isProjectTabAgent(agent, spaces, providers)), [agents, providers, spaces]);
  const matching = useMemo(() => !isSearchMode ? shown : shown.filter((agent) => {
    return `${agent.title} ${projectFolderForAgent(agent) ?? ""} ${agent.cwd ?? ""} ${agent.program}`.toLowerCase().includes(normalizedQuery);
  }), [isSearchMode, normalizedQuery, shown]);
  const projects = useMemo(() => {
    const grouped = groupSessionsIntoProjects(matching, providers.agyDesktop ? agyProjects : [], savedProjects);
    return isSearchMode ? grouped.filter((p) => p.agents.length > 0) : grouped;
  }, [agyProjects, isSearchMode, matching, providers.agyDesktop, savedProjects]);

  if (!visible) return null;
  if (isSearchMode && projects.length === 0) return null;

  const handleOpenAgent = (agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    selectWorkspaceSpace(null, agent.id);
    onOpened?.();
  };

  if (density === "icons") {
    const connectedAll = [...shown].sort(compareExternalAgents);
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

  const isFolderExpanded = (key: string): boolean => isSearchMode || !collapsed.has(key);
  const seenNames = new Set<string>();
  const sharedNames = new Set<string>();
  for (const p of projects) {
    const name = p.folderName.toLowerCase();
    if (seenNames.has(name)) sharedNames.add(name);
    seenNames.add(name);
  }
  const anyExpanded = projects.some((p) => isFolderExpanded(p.key));
  const handleToggleFolder = (key: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const handleToggleAllFolders = () => setCollapsed(anyExpanded ? new Set(projects.map((p) => p.key)) : new Set());

  const handleToggleProvider = async (key: keyof ExternalDesktopProvidersConfig) => {
    setSavingProvider(key);
    try {
      await updateExternalDesktopProviders({ [key]: !providers[key] });
    } catch (cause) {
      dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setSavingProvider(null);
    }
  };

  /** The project's "+": a terminal in its folder, opened at once. */
  const handleStartTerminal = async (cwd: string | undefined, machine: string | undefined) => {
    try {
      const spawned = await api<ExternalAgentSpawnResult>("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({ machine: machine === "win32" ? "win32" : "wsl", program: "shell", ...(cwd ? { cwd } : {}), keep: true }),
      });
      await refresh();
      if (spawned?.agent) handleOpenAgent(spawned.agent);
    } catch (cause) {
      dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  const handleAddProject = async () => {
    if (!canPickProjectFolder()) {
      openNewProjectSessionDialog();
      return;
    }
    const picked = await pickProjectFolder("wsl");
    if (picked) addSessionProject({ name: folderLeafName(picked.cwd), cwd: picked.cwd, machine: picked.machine });
  };

  const connectedCount = Number(providers.agyDesktop) + Number(providers.codexDesktop) + Number(providers.claudeDesktop);

  const providerRows: ReadonlyArray<{
    key: keyof ExternalDesktopProvidersConfig;
    title: string;
    subtitle: string;
    program: string;
    source: ExternalAgentRecord["source"];
  }> = [
    {
      key: "agyDesktop", title: "Antigravity (AGY)",
      subtitle: providers.agyDesktop && !storeSnapshot.agyConnected ? "未检测到正在运行的 Antigravity 桌面端" : "桌面端对话与子代理任务",
      program: "agy", source: "agy-desktop",
    },
    { key: "codexDesktop", title: "Codex Desktop", subtitle: "手动接入本地 Codex 历史会话", program: "codex", source: "codex-standalone" },
    { key: "claudeDesktop", title: "Claude Code", subtitle: "手动接入本地 Claude 独立会话", program: "claude", source: "claude-standalone" },
  ];

  const headerButton = cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS);
  const sectionLabel = "min-w-0 flex-1 truncate ps-2 text-[13px] font-medium text-ink-tertiary";

  const renderRow = (agent: ExternalAgentRecord, folderName: string | null, cwd: string | undefined, machine: string | undefined) => {
    const active = isChatView && selectedAgentId === agent.id;
    const isUnreadDone = Boolean(agent.unreadDone) || agent.attention === "done";
    const showRing = agent.attention === "working" || agent.attention === "blocked" || agent.attention === "error" || isUnreadDone;
    const bindCwd = agent.cwd ?? cwd;
    return (
      <div key={agent.id} className="group/row relative flex items-center">
        <button
          type="button"
          onClick={() => handleOpenAgent(agent)}
          className={cn(
            "flex min-h-8 w-full items-center gap-2 rounded-[7px] py-1 ps-2.5 pe-8 text-start transition-colors",
            SIMPLE_ROW_FOCUS,
            active ? "bg-card shadow-2xs ring-1 ring-inset ring-edge" : "hover:bg-raised",
          )}
        >
          <AgentBrandIcon program={agent.program} source={agent.source} size={14} className="shrink-0" />
          {agent.hasSwarm && <Network size={14} aria-label="蜂群" className="shrink-0 text-accent-text" />}
          <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px] leading-[18px]", active || isUnreadDone ? "font-semibold text-ink" : "font-normal text-ink-secondary group-hover/row:text-ink")}>
            {compactSidebarRowTitle(agent, folderName)}
          </span>
          {showRing ? (
            <AgentStatusRing attention={agent.attention} unreadDone={isUnreadDone} size={12} className="shrink-0" />
          ) : (
            <span className="shrink-0 text-[12px] text-ink-tertiary tabular-nums">{formatRelativeAge(agent.updatedAt)}</span>
          )}
        </button>
        {bindCwd && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openNewProjectSessionDialog({ kind: "bot", cwd: bindCwd, machine: agent.machine ?? machine, ...(folderName ? { name: folderName } : {}) });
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
  };

  return (
    <div data-sidebar-external-sessions="" className="flex flex-col gap-1.5 pt-0.5">
      {!isSearchMode && (
        <div ref={popoverRef} className="relative flex items-center justify-between gap-1 px-1">
          <div className={sectionLabel}>项目</div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="external-providers-trigger"
              aria-expanded={providersMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setProvidersMenuOpen((prev) => !prev)}
              title="接入桌面端的会话"
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[12px] font-medium transition-colors motion-reduce:transition-none",
                SIMPLE_ROW_FOCUS,
                providersMenuOpen ? "border-accent/40 bg-card text-ink" : "border-hairline/70 bg-raised/55 text-ink-secondary hover:bg-card hover:text-ink",
              )}
            >
              <Plug size={12} aria-hidden="true" />
              <span>接入</span>
              {connectedCount > 0 && <span className="text-[11px] text-accent-text tabular-nums">{connectedCount}</span>}
            </button>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllFolders}
                title={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
                aria-label={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
                className={headerButton}
              >
                {anyExpanded ? <ChevronsDownUp size={13} aria-hidden="true" /> : <ChevronsUpDown size={13} aria-hidden="true" />}
              </button>
            )}
            <button type="button" onClick={() => void handleAddProject()} title="添加项目" aria-label="添加项目" className={headerButton}>
              <FolderPlus size={14} aria-hidden="true" />
            </button>
          </div>

          {providersMenuOpen && (
            <div
              role="dialog"
              aria-label="接入桌面端会话"
              data-testid="external-providers-popover"
              className="absolute inset-x-1 top-8.5 z-30 flex flex-col gap-1 rounded-xl border border-edge bg-card p-2 text-ink shadow-lg"
            >
              <div className="px-1.5 pt-0.5 pb-1 text-[12px] font-medium text-ink-secondary">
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
                    className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start transition-colors hover:bg-raised disabled:opacity-50", SIMPLE_ROW_FOCUS)}
                  >
                    <AgentBrandIcon program={row.program} source={row.source} size={15} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium leading-4 text-ink">{row.title}</div>
                      <div className="truncate text-[11px] leading-4 text-ink-tertiary">{row.subtitle}</div>
                    </div>
                    <span className={cn("inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium", enabled ? "bg-accent/15 text-accent-text" : "bg-inset text-ink-tertiary")}>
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
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">项目</div>
        )}
        {removed && !isSearchMode && (
          <div role="status" className="mx-1 mb-1 flex items-center gap-2 rounded-lg bg-raised/70 px-2.5 py-1.5 text-[12px] text-ink-secondary">
            <span dir="auto" className="min-w-0 flex-1 truncate">已从列表移除「{removed.name}」</span>
            <button
              type="button"
              onClick={() => { removed.undo(); setRemoved(null); }}
              className={cn("shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-text hover:bg-card", SIMPLE_ROW_FOCUS)}
            >
              撤销
            </button>
            <button type="button" onClick={() => setRemoved(null)} aria-label="关闭" className={cn("shrink-0 rounded-md p-0.5 text-ink-tertiary hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}>
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        )}
        {projects.length === 0 && !isSearchMode && (
          <div className="px-3 py-3 text-[13px] text-ink-tertiary">暂无项目：添加一个文件夹，或在文件夹里开始会话</div>
        )}
        {projects.map((group) => {
          const expanded = isFolderExpanded(group.key);
          return (
            <section key={group.key} className="flex flex-col">
              <div className="group/folder relative flex h-8.5 items-center">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => handleToggleFolder(group.key)}
                  className={cn("flex h-8.5 min-w-0 flex-1 items-center gap-2 rounded-lg ps-2 pe-15 text-start text-ink-secondary transition-colors hover:text-ink", SIMPLE_ROW_FOCUS)}
                >
                  {expanded ? <FolderOpen size={16} aria-hidden="true" className="shrink-0" /> : <Folder size={16} aria-hidden="true" className="shrink-0" />}
                  <span dir="auto" className="min-w-0 truncate text-[13px] font-normal">{group.folderName}</span>
                  {/* Two folders of the same name: say where each one is. */}
                  <span dir="auto" className="min-w-0 flex-1 truncate text-[11px] text-ink-tertiary">
                    {group.cwd && sharedNames.has(group.folderName.toLowerCase()) ? `${group.machine === "win32" ? "Windows" : "WSL"} · ${shortenAgentHomePath(group.cwd) ?? group.cwd}` : ""}
                  </span>
                  {group.status.hasActiveRing && (
                    <AgentStatusRing attention={group.status.attention} unreadDone={group.status.unreadDone} size={12} className="shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleStartTerminal(group.cwd, group.machine);
                  }}
                  title={`在 ${group.folderName} 中新建终端`}
                  aria-label={`在 ${group.folderName} 中新建终端`}
                  className="absolute end-7.5 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Plus size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRemoved({ name: group.folderName, undo: hideSessionProject(group.key) });
                  }}
                  title={`从列表移除 ${group.folderName}`}
                  aria-label={`从列表移除 ${group.folderName}`}
                  className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>

              {expanded && (
                <div className="mt-0.5 mb-1 flex flex-col gap-0.5 ps-[22px]">
                  {group.agents.length === 0 && (
                    <div className="flex h-8 items-center ps-2.5 text-[13px] text-ink-tertiary opacity-60">暂无对话</div>
                  )}
                  {(showAllIn.has(group.key) ? group.agents : group.agents.slice(0, AGY_ROWS_PER_PROJECT)).map((agent) => renderRow(agent, group.folderName, group.cwd, group.machine))}
                  {group.agents.length > AGY_ROWS_PER_PROJECT && (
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
        })}
      </div>
    </div>
  );
}
