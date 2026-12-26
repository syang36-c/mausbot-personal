import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bot as BotIcon, Check, ChevronsDownUp, ChevronsUpDown, EyeOff, Folder, FolderOpen, FolderPlus, MoreVertical, Network, Pencil, Plug, Plus, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import { StatusMark } from "@/components/StatusMark";
import { canRevealOnHostClient } from "@/components/herdr/HerdrSideInspector";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { stampClock, threadShortAge } from "@/components/SidebarThreadRow";
import { SIMPLE_ROW_FOCUS, watchSidebarSelection } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import { agentMark, agentsMark,
  compactSidebarRowTitle,
  compareExternalAgents,
  isProjectTabAgent,
  resolveSpaceForAgent,
  openNewProjectSessionDialog,
  projectFolderForAgent,
  closeExternalAgent,
  renameExternalAgent,
  selectWorkspaceSpace,
  shortenAgentHomePath,
  updateExternalDesktopProviders,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import { addSessionProject, groupSessionsIntoProjects, folderLeafName, hideSessionProject, useSavedSessionProjects } from "@/lib/session-projects";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { t } from "@/lib/i18n";
import { useSharedClock } from "@/lib/shared-clock";
import { useActiveLocale } from "@/lib/use-active-locale";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { ExternalAgentProject, ExternalAgentRecord, ExternalAgentSpawnResult, ExternalDesktopProvidersConfig } from "../../../shared/external-agents";

interface RowMenuItem { label: string; icon: ReactNode; danger?: boolean; onSelect: () => void }
type ProjectMenu = { x: number; y: number } & ({ agentId: string } | { items: (RowMenuItem | "divider")[] });

function menuPosition(e: React.MouseEvent<HTMLButtonElement>) {
  e.stopPropagation();
  const rect = e.currentTarget.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom + 4 };
}

/** A row's "⋮" menu, as Antigravity's sidebar has one: it closes on a pick, a click outside or Escape. */
function RowMenu({ x, y, items, onClose }: { x: number; y: number; items: (RowMenuItem | "divider")[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("mousedown", onClose);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onClose);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return createPortal(
    <div
      role="menu"
      style={{ left: Math.min(x, window.innerWidth - 210), top: Math.min(y, window.innerHeight - 40 * items.length) }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-[80] min-w-[196px] rounded-xl border border-edge bg-card p-1 text-[13px] text-ink shadow-lg"
    >
      {items.map((item, i) => item === "divider" ? <div key={`d${i}`} className="my-1 border-t border-hairline/60" /> : (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={() => { onClose(); item.onSelect(); }}
          className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start", item.danger ? "text-danger hover:bg-danger/10" : "hover:bg-raised")}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** Antigravity lists five conversations per project, then "显示其余 N 项". */
const AGY_ROWS_PER_PROJECT = 5;

export interface SidebarExternalSessionsProps {
  density: SidebarDensity;
  query: string;
  mode: SidebarWorkspaceMode;
  spaceForAgent?: typeof resolveSpaceForAgent;
  onOpened?: () => void;
  agentsOverride?: readonly ExternalAgentRecord[];
  providersOverride?: ExternalDesktopProvidersConfig;
  agyProjectsOverride?: readonly ExternalAgentProject[];
}

export function AgentAge({ updatedAt }: { updatedAt: string }) {
  const at = Date.parse(updatedAt);
  return threadShortAge(at, stampClock(at, useSharedClock(30_000)));
}

function useProjectState() {
  return {
    collapsed: useState<ReadonlySet<string>>(() => new Set()),
    showAllIn: useState<ReadonlySet<string>>(() => new Set()),
    providersMenuOpen: useState(false),
    savingProvider: useState<keyof ExternalDesktopProvidersConfig | null>(null),
    removed: useState<{ name: string; undo: () => void } | null>(null),
    menu: useState<ProjectMenu | null>(null),
    renaming: useState<{ id: string; draft: string } | null>(null),
    closingBusy: useState<ExternalAgentRecord | null>(null),
  };
}

export const SidebarExternalSessions = memo(function SidebarExternalSessions(props: SidebarExternalSessionsProps) {
  const ui = useProjectState();
  if (props.mode !== "sessions" && !props.query.trim()) return null;
  return <ProjectList {...props} ui={ui} />;
});

function ProjectList({
  density,
  query,
  spaceForAgent = resolveSpaceForAgent,
  ui,
  onOpened,
  agentsOverride,
  providersOverride,
  agyProjectsOverride,
}: SidebarExternalSessionsProps & { ui: ReturnType<typeof useProjectState> }) {
  const locale = useActiveLocale();
  const storeSnapshot = useExternalAgentsStore();
  const { refresh } = storeSnapshot;
  const agents = agentsOverride ?? storeSnapshot.agents;
  // An override stands in for the store's read, so the store's loading and failure say nothing about it.
  const loading = !agentsOverride && storeSnapshot.loading;
  const loadFailed = !agentsOverride && storeSnapshot.loadFailed;
  const spaces = storeSnapshot.spaces;
  const providers = providersOverride ?? storeSnapshot.providers;
  const agyProjects = agyProjectsOverride ?? storeSnapshot.agyProjects;
  const savedProjects = useSavedSessionProjects();
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const {
    collapsed: [collapsed, setCollapsed],
    showAllIn: [showAllIn, setShowAllIn],
    providersMenuOpen: [providersMenuOpen, setProvidersMenuOpen],
    savingProvider: [savingProvider, setSavingProvider],
    removed: [removed, setRemoved],
    menu: [menu, setMenu],
    renaming: [renaming, setRenaming],
    closingBusy: [closingBusy, setClosingBusy],
  } = ui;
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

  const shown = useMemo(() => agents.filter((agent) => agent.source === "herdr"
    ? !spaceForAgent(agent, spaces)
    : isProjectTabAgent(agent, spaces, providers)), [agents, providers, spaces, spaceForAgent]);
  const matching = useMemo(() => !isSearchMode ? shown : shown.filter((agent) => {
    return `${agent.title} ${projectFolderForAgent(agent) ?? ""} ${agent.cwd ?? ""} ${agent.program}`.toLowerCase().includes(normalizedQuery);
  }), [isSearchMode, normalizedQuery, shown]);
  const projects = useMemo(() => {
    const grouped = groupSessionsIntoProjects(matching, providers.agyDesktop ? agyProjects : [], savedProjects);
    return isSearchMode ? grouped.filter((p) => p.agents.length > 0) : grouped;
  }, [agyProjects, isSearchMode, matching, providers.agyDesktop, savedProjects]);

  const handleOpenAgent = useCallback((agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    selectWorkspaceSpace(null, agent.id);
    onOpened?.();
  }, [dispatch, isChatView, onOpened]);

  const showError = useCallback((cause: unknown) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }), [dispatch]);

  const closeTerminal = useCallback(async (agent: ExternalAgentRecord) => {
    setClosingBusy(null);
    try {
      await closeExternalAgent(agent.id);
    } catch (cause) {
      showError(cause);
    }
    await refresh();
  }, [refresh, setClosingBusy, showError]);
  /** Closing a terminal whose agent is still at work asks first: its work in progress would be lost. */
  const requestClose = useCallback((agent: ExternalAgentRecord) => {
    if (agent.attention === "working" || agent.attention === "blocked") setClosingBusy(agent);
    else void closeTerminal(agent);
  }, [closeTerminal, setClosingBusy]);

  const commitRename = useCallback(async (agent: ExternalAgentRecord, draft: string) => {
    setRenaming(null);
    await renameExternalAgent(agent, draft).catch(showError);
  }, [setRenaming, showError]);

  if (isSearchMode && projects.length === 0) return null;

  if (density === "icons") {
    return (
      <div className="flex flex-col items-center gap-1.5 pt-2">
        {[...matching].sort(compareExternalAgents).map((agent) => (
          <ProjectIcon key={agent.id} agent={agent} active={isChatView && selectedAgentId === agent.id} handleOpenAgent={handleOpenAgent} />
        ))}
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
      subtitle: providers.agyDesktop && !storeSnapshot.agyConnected ? t("externalAgents.sessions.agyNotRunning") : t("externalAgents.sessions.agySubtitle"),
      program: "agy", source: "agy-desktop",
    },
    { key: "codexDesktop", title: "Codex Desktop", subtitle: t("externalAgents.sessions.codexSubtitle"), program: "codex", source: "codex-standalone" },
    { key: "claudeDesktop", title: "Claude Code", subtitle: t("externalAgents.sessions.claudeSubtitle"), program: "claude", source: "claude-standalone" },
  ];

  const headerButton = cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS);
  const sectionLabel = "min-w-0 flex-1 truncate ps-2 text-[13px] font-medium text-ink-tertiary";

  return (
    <div data-sidebar-external-sessions="" className="flex flex-col gap-1.5 pt-0.5">
      {!isSearchMode && (
        <div ref={popoverRef} className="relative flex items-center justify-between gap-1 px-1">
          <div className={sectionLabel}>{t("externalAgents.sessions.projects")}</div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="external-providers-trigger"
              aria-expanded={providersMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setProvidersMenuOpen((prev) => !prev)}
              title={t("externalAgents.sessions.connectTitle")}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[12px] font-medium transition-colors motion-reduce:transition-none",
                SIMPLE_ROW_FOCUS,
                providersMenuOpen ? "border-accent/40 bg-card text-ink" : "border-hairline/70 bg-raised/55 text-ink-secondary hover:bg-card hover:text-ink",
              )}
            >
              <Plug size={12} aria-hidden="true" />
              <span>{t("externalAgents.sessions.connect")}</span>
              {connectedCount > 0 && <span className="text-[11px] text-accent-text tabular-nums">{connectedCount}</span>}
            </button>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllFolders}
                title={anyExpanded ? t("externalAgents.sessions.collapseAll") : t("externalAgents.sessions.expandAll")}
                aria-label={anyExpanded ? t("externalAgents.sessions.collapseAll") : t("externalAgents.sessions.expandAll")}
                className={headerButton}
              >
                {anyExpanded ? <ChevronsDownUp size={13} aria-hidden="true" /> : <ChevronsUpDown size={13} aria-hidden="true" />}
              </button>
            )}
            <button type="button" onClick={() => void handleAddProject()} title={t("externalAgents.sessions.addProject")} aria-label={t("externalAgents.sessions.addProject")} className={headerButton}>
              <FolderPlus size={14} aria-hidden="true" />
            </button>
          </div>

          {providersMenuOpen && (
            <div
              role="dialog"
              aria-label={t("externalAgents.sessions.connectAria")}
              data-testid="external-providers-popover"
              className="absolute inset-x-1 top-8.5 z-30 flex flex-col gap-1 rounded-xl border border-edge bg-card p-2 text-ink shadow-lg"
            >
              <div className="px-1.5 pt-0.5 pb-1 text-[12px] font-medium text-ink-secondary">
                {t("externalAgents.sessions.connectPrompt")}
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
                      <span>{enabled ? t("externalAgents.sessions.connected") : t("externalAgents.sessions.clickToConnect")}</span>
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
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">{t("externalAgents.sessions.projects")}</div>
        )}
        {removed && !isSearchMode && (
          <div role="status" className="mx-1 mb-1 flex items-center gap-2 rounded-lg bg-raised/70 px-2.5 py-1.5 text-[12px] text-ink-secondary">
            <span dir="auto" className="min-w-0 flex-1 truncate">{t("externalAgents.sessions.removedNamed", { name: removed.name })}</span>
            <button
              type="button"
              onClick={() => { removed.undo(); setRemoved(null); }}
              className={cn("shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-text hover:bg-card", SIMPLE_ROW_FOCUS)}
            >
              {t("common.undo")}
            </button>
            <button type="button" onClick={() => setRemoved(null)} aria-label={t("common.close")} className={cn("shrink-0 rounded-md p-0.5 text-ink-tertiary hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}>
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        )}
        {projects.length === 0 && !isSearchMode && (
          <div className="px-3 py-3 text-[13px] text-ink-tertiary">{t("externalAgents.sessions.noProjects")}</div>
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
                  <StatusMark mark={agentsMark(group.agents)} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleStartTerminal(group.cwd, group.machine);
                  }}
                  title={t("externalAgents.sessions.newTerminalIn", { name: group.folderName })}
                  aria-label={t("externalAgents.sessions.newTerminalIn", { name: group.folderName })}
                  className="absolute end-7.5 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Plus size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={(e) => setMenu({ ...menuPosition(e), items: [
                    ...(group.cwd && canRevealOnHostClient() ? [{
                      label: t("externalAgents.spaceMenu.reveal"), icon: <FolderOpen size={13} className="text-ink-secondary" aria-hidden="true" />,
                      onSelect: () => void api("/api/external-agents/fs/reveal", { method: "POST", body: JSON.stringify({ machine: group.machine ?? "wsl", cwd: group.cwd, path: "" }) }).catch(showError),
                    }] : []),
                    ...(group.cwd ? [{
                      label: t("externalAgents.sessions.newProjectBot"), icon: <BotIcon size={13} className="text-ink-secondary" aria-hidden="true" />,
                      onSelect: () => openNewProjectSessionDialog({ kind: "bot", cwd: group.cwd, machine: group.machine, name: group.folderName }),
                    }] : []),
                    "divider",
                    { label: t("externalAgents.sessions.removeFromList"), icon: <EyeOff size={13} aria-hidden="true" />, danger: true, onSelect: () => setRemoved({ name: group.folderName, undo: hideSessionProject(group.key) }) },
                  ] })}
                  title={t("externalAgents.sessions.more")}
                  aria-label={t("externalAgents.sessions.moreNamed", { name: group.folderName })}
                  aria-haspopup="menu"
                  className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <MoreVertical size={13} aria-hidden="true" />
                </button>
              </div>

              {expanded && (
                <div className="mt-0.5 mb-1 flex flex-col gap-0.5 ps-[22px]">
                  {group.agents.length === 0 && (
                    loading ? (
                      <div role="status" className="flex h-8 items-center ps-2.5 text-[13px] text-ink-tertiary">{t("externalAgents.sessions.loading")}</div>
                    ) : loadFailed ? (
                      <div role="alert" className="flex h-8 items-center gap-2 ps-2.5 text-[13px] text-ink-secondary">
                        <span className="min-w-0 truncate">{t("externalAgents.sessions.loadFailed")}</span>
                        <button type="button" onClick={() => void refresh()} className={cn("shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-text hover:bg-card", SIMPLE_ROW_FOCUS)}>{t("common.tryAgain")}</button>
                      </div>
                    ) : (
                      <div className="flex h-8 items-center ps-2.5 text-[13px] text-ink-secondary">{t("externalAgents.sessions.noConversations")}</div>
                    )
                  )}
                  {(showAllIn.has(group.key) ? group.agents : group.agents.slice(0, AGY_ROWS_PER_PROJECT)).map((agent) => (
                    <ProjectAgentRow key={agent.id} agent={agent} active={isChatView && selectedAgentId === agent.id}
                      folderName={group.folderName} cwd={group.cwd} machine={group.machine} locale={locale}
                      draft={renaming?.id === agent.id ? renaming.draft : undefined} setRenaming={setRenaming}
                      menu={menu && "agentId" in menu && menu.agentId === agent.id ? menu : null} setMenu={setMenu}
                      handleOpenAgent={handleOpenAgent} requestClose={requestClose} commitRename={commitRename} />
                  ))}
                  {group.agents.length > AGY_ROWS_PER_PROJECT && (
                    <button
                      type="button"
                      onClick={() => setShowAllIn((prev) => { const next = new Set(prev); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}
                      className={cn("flex h-8 items-center rounded-[7px] ps-2.5 text-start text-[13px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary", SIMPLE_ROW_FOCUS)}
                    >
                      {showAllIn.has(group.key) ? t("externalAgents.sidebar.showLess") : t("externalAgents.sidebar.showMore", { count: group.agents.length - AGY_ROWS_PER_PROJECT })}
                    </button>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {menu && "items" in menu && <RowMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      <ConfirmDialog
        open={Boolean(closingBusy)}
        tone="danger"
        title={t("externalAgents.pane.closeBusyTitle")}
        body={t("externalAgents.pane.closeBusyBody", { names: closingBusy ? compactSidebarRowTitle(closingBusy, null) : "" })}
        confirmLabel={t("externalAgents.closeTerminal")}
        onCancel={() => setClosingBusy(null)}
        onConfirm={() => { if (closingBusy) void closeTerminal(closingBusy); }}
      />
    </div>
  );
}

/** A terminal's row while its name is edited: Enter or leaving the field saves it, Escape keeps the old one. */
export function AgentRenameRow({ agent, draft, setRenaming, commitRename, className }: {
  agent: ExternalAgentRecord;
  draft: string;
  setRenaming: (value: { id: string; draft: string } | null) => void;
  commitRename: (agent: ExternalAgentRecord, draft: string) => void;
  className: string;
}) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); commitRename(agent, draft); }} className={cn("flex min-h-8 items-center gap-2 pe-1", className)}>
      <AgentBrandIcon program={agent.program} source={agent.source} size={14} className="shrink-0" />
      <input
        type="text"
        dir="auto"
        autoFocus
        aria-label={t("externalAgents.editTitle")}
        value={draft}
        onChange={(e) => setRenaming({ id: agent.id, draft: e.target.value })}
        onBlur={() => commitRename(agent, draft)}
        onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); }}
        className="ui-field h-7 min-w-0 flex-1 px-1.5 text-[13px]"
      />
    </form>
  );
}

interface ProjectRowProps {
  agent: ExternalAgentRecord;
  active: boolean;
  handleOpenAgent: (agent: ExternalAgentRecord) => void;
}

const ProjectIcon = memo(function ProjectIcon({ agent, active, handleOpenAgent }: ProjectRowProps) {
  return (
    <button
      type="button"
      title={agent.title}
      ref={active ? watchSidebarSelection : undefined}
      aria-current={active ? "page" : undefined}
      aria-label={agent.title}
      onClick={() => handleOpenAgent(agent)}
      className={cn(
        "flex w-full scroll-mt-12 scroll-mb-6 flex-col items-center gap-1 rounded-xl py-1 transition-colors",
        SIMPLE_ROW_FOCUS,
        active ? rowSelectedSurface : "hover:bg-raised",
      )}
    >
      <span className="flex items-center gap-1">
        <AgentBrandIcon program={agent.program} source={agent.source} size={17} />
        <StatusMark mark={agentMark(agent)} />
      </span>
      <span className="w-full truncate text-[11px] leading-4">{agent.title}</span>
    </button>
  );
});

const ProjectAgentRow = memo(function ProjectAgentRow({ agent, active, handleOpenAgent, folderName, cwd, machine, draft, setRenaming, requestClose, commitRename, menu, setMenu }: ProjectRowProps & {
  folderName: string;
  cwd?: string;
  machine?: string;
  locale: string;
  draft?: string;
  setRenaming: (value: { id: string; draft: string } | null) => void;
  requestClose: (agent: ExternalAgentRecord) => void;
  commitRename: (agent: ExternalAgentRecord, draft: string) => void;
  menu: ProjectMenu | null;
  setMenu: (menu: ProjectMenu | null) => void;
}) {
  const mark = agentMark(agent);
  const bindCwd = agent.cwd ?? cwd;
  const ownTerminal = agent.source === "herdr" && Boolean(agent.terminalId);
  const title = compactSidebarRowTitle(agent, folderName);
  if (draft !== undefined) return <AgentRenameRow agent={agent} draft={draft} setRenaming={setRenaming} commitRename={commitRename} className="ps-2.5" />;
  const items: (RowMenuItem | "divider")[] = [
    ...(ownTerminal ? [{ label: t("externalAgents.sessions.rename"), icon: <Pencil size={13} className="text-ink-secondary" aria-hidden="true" />, onSelect: () => setRenaming({ id: agent.id, draft: agent.title }) }] : []),
    ...(bindCwd ? [{
      label: t("externalAgents.sessions.bindBot"), icon: <BotIcon size={13} className="text-ink-secondary" aria-hidden="true" />,
      onSelect: () => openNewProjectSessionDialog({ kind: "bot", cwd: bindCwd, machine: agent.machine ?? machine, ...(folderName ? { name: folderName } : {}) }),
    }] : []),
    ...(ownTerminal ? ["divider" as const, { label: t("externalAgents.closeTerminal"), icon: <Trash2 size={13} aria-hidden="true" />, danger: true, onSelect: () => requestClose(agent) }] : []),
  ];
  const hoverButton = "flex size-6 items-center justify-center rounded-md text-ink-tertiary hover:bg-card hover:text-ink";
  return (
    <div className="group/row relative flex items-center">
      <button
        type="button"
        onClick={() => handleOpenAgent(agent)}
        className={cn(
          "flex min-h-8 w-full items-center gap-2 rounded-[7px] py-1 ps-2.5 pe-2.5 text-start transition-colors",
          SIMPLE_ROW_FOCUS,
          active ? "bg-card shadow-2xs ring-1 ring-inset ring-edge" : "hover:bg-raised",
        )}
      >
        <AgentBrandIcon program={agent.program} source={agent.source} size={14} className="shrink-0" />
        {agent.hasSwarm && <Network size={14} aria-label={t("externalAgents.sessions.swarm")} className="shrink-0 text-accent-text" />}
        <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px] leading-[18px]", active ? "font-semibold text-ink" : "font-normal text-ink-secondary group-hover/row:text-ink")}>
          {title}
        </span>
        {/* On hover the row's own actions take the place of its status, as in Antigravity. */}
        <span className={cn("shrink-0", items.length > 0 && "group-hover/row:invisible group-focus-within/row:invisible")}>
          {mark ? (
            <StatusMark mark={mark} />
          ) : (
            <span className="text-[12px] text-ink-tertiary tabular-nums"><AgentAge updatedAt={agent.updatedAt} /></span>
          )}
        </span>
      </button>
      {items.length > 0 && (
        <div className="absolute end-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 touch:opacity-100">
          {ownTerminal && (
            <button type="button" onClick={(e) => { e.stopPropagation(); requestClose(agent); }} title={t("externalAgents.closeTerminal")} aria-label={t("externalAgents.sessions.closeNamed", { name: title })} className={hoverButton}>
              <X size={13} aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={(e) => setMenu({ ...menuPosition(e), agentId: agent.id })} title={t("externalAgents.sessions.more")} aria-label={t("externalAgents.sessions.moreNamed", { name: title })} aria-haspopup="menu" className={hoverButton}>
            <MoreVertical size={13} aria-hidden="true" />
          </button>
          {menu && <RowMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
        </div>
      )}
    </div>
  );
});
