import { memo, useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from "react";
import {
  ChevronRight,
  FolderOpen,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Server,
  Signpost,
  Terminal,
  Trash2,
} from "lucide-react";
import { createPortal } from "react-dom";
import {
  AgentBrandIcon,
  agentBrandLabel,
  SpaceBadge,
} from "@/components/herdr/AgentBrandIcon";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { canRevealOnHostClient } from "@/components/herdr/HerdrSideInspector";
import {
  SpawnExternalAgentDialog,
  type SpawnDialogPresets,
} from "@/components/herdr/SpawnExternalAgentDialog";
import { cn } from "@/lib/cn";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import {
  agentMark,
  agentsMark,
  canMoveAgentToSpace,
  compactSidebarRowTitle,
  compareExternalAgents,
  formatAgentDisplay,
  isExternalAgentTombstoned,
  moveAgentToSpace,
  normalizeWorkspaceMachineBucket,
  refreshWorkspaceSpaces,
  closeExternalAgent,
  removeWorkspaceSpace,
  resolveSpaceForAgent,
  revealWorkspaceAgent,
  saveWorkspaceSpaceTabs,
  selectExternalAgent,
  selectWorkspaceSpace,
  upsertWorkspaceSpace,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  useSelectedWorkspaceSpaceId,
  visibleSpaceSessions,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { draggedHerdrPane, endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import { useActiveLocale } from "@/lib/use-active-locale";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import {
  COORDINATOR_BRIEF,
  type ExternalAgentRecord,
  type ExternalAgentSpawnResult,
} from "../../shared/external-agents";
import {
  COORDINATOR_ENGINES,
  herdrSpaceTerminals,
  detachHerdrAgentPane,
  type CoordinatorEngine,
  type HerdrLeafPane,
  type HerdrSpace,
  type HerdrTab,
} from "../../shared/herdr-workspace-types";
import { AgentAge } from "./herdr/SidebarExternalSessions";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS, watchSidebarSelection } from "./SidebarSimpleTop";
import { StatusMark } from "./StatusMark";

export { SidebarAtelierTopPill, SidebarWorkspaceModeBar } from "@/components/herdr/SidebarWorkspaceModeBar";
export { SidebarExternalSessions } from "@/components/herdr/SidebarExternalSessions";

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

const SESSIONS_PER_SPACE = 5;
const COLLAPSED_SPACES_STORAGE_KEY = "omb.sidebar.collapsedSpaces";

const COORDINATOR_STORAGE_KEY = "omb.sidebar.coordinatorEngine";

/** The AIs a coordinator can run on, the one picked last first. */
function coordinatorEngines(): CoordinatorEngine[] {
  let last: string | null = null;
  try { last = localStorage.getItem(COORDINATOR_STORAGE_KEY); } catch { /* ignore */ }
  return [...COORDINATOR_ENGINES].sort((a, b) => Number(b === last) - Number(a === last));
}

type SidebarMenu =
  | { kind: "newSpace"; machine: string; x: number; y: number }
  | { kind: "space"; space: HerdrSpace; x: number; y: number }
  | { kind: "agent"; agentId: string; x: number; y: number };

function readCollapsedSpaces(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSED_SPACES_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function createSidebarSpaceResolver(): typeof resolveSpaceForAgent {
  const byAgent = new WeakMap<ExternalAgentRecord, { spaces: readonly HerdrSpace[]; space: HerdrSpace | undefined }>();
  return (agent, spaces) => {
    const known = byAgent.get(agent);
    if (known?.spaces === spaces) return known.space;
    const space = resolveSpaceForAgent(agent, spaces);
    byAgent.set(agent, { spaces, space });
    return space;
  };
}

interface WorkspaceProps {
  density: SidebarDensity;
  query: string;
  mode?: SidebarWorkspaceMode;
  onOpened?: () => void;
  spaceForAgent?: typeof resolveSpaceForAgent;
}

function useWorkspaceState() {
  return {
    spawnPresets: useState<SpawnDialogPresets | null>(null),
    closingAgentId: useState<string | null>(null),
    closingBusy: useState<ExternalAgentRecord | null>(null),
    menu: useState<SidebarMenu | null>(null),
    collapsedSpaceIds: useState(readCollapsedSpaces),
    showAllSpaceIds: useState<ReadonlySet<string>>(() => new Set()),
    renamingSpaceId: useState<string | null>(null),
    renameDraft: useState<string>(""),
    paneDropSpaceId: useState<string | null>(null),
    deletingSpace: useState<HerdrSpace | null>(null),
  };
}

export const SidebarExternalAgents = memo(function SidebarExternalAgents(props: WorkspaceProps) {
  const ui = useWorkspaceState();
  if (props.mode !== "workspace" && !props.query.trim()) return null;
  return <WorkspaceList {...props} ui={ui} />;
});

function WorkspaceList({ density, query, onOpened, spaceForAgent = resolveSpaceForAgent, ui }: WorkspaceProps & { ui: ReturnType<typeof useWorkspaceState> }) {
  const locale = useActiveLocale();
  const advanced = useAdvancedMode();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");
  const { agents, spaces, machines, herdrConnected, available, refresh } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const selectedSpaceId = useSelectedWorkspaceSpaceId();

  const {
    spawnPresets: [spawnPresets, setSpawnPresets],
    closingAgentId: [closingAgentId, setClosingAgentId],
    closingBusy: [closingBusy, setClosingBusy],
    menu: [menu, setMenu],
    collapsedSpaceIds: [collapsedSpaceIds, setCollapsedSpaceIds],
    showAllSpaceIds: [showAllSpaceIds, setShowAllSpaceIds],
    renamingSpaceId: [renamingSpaceId, setRenamingSpaceId],
    renameDraft: [renameDraft, setRenameDraft],
    paneDropSpaceId: [paneDropSpaceId, setPaneDropSpaceId],
    deletingSpace: [deletingSpace, setDeletingSpace],
  } = ui;

  const q = query.trim().toLowerCase();
  const isSearchMode = Boolean(q);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const sessionsBySpace = useMemo(() => {
    // A terminal in no space belongs to the projects tab, and a plain shell is a terminal, not a session.
    const listed = agents.filter((a) => a.source === "herdr" && a.attention !== "finished" && (a.program !== "shell" || a.coordinator)
      && !isExternalAgentTombstoned(a.id));
    const bySpace = new Map<string, ExternalAgentRecord[]>();
    for (const agent of listed.sort(compareExternalAgents)) {
      const space = spaceForAgent(agent, spaces);
      if (!space) continue;
      const sessions = bySpace.get(space.id);
      if (sessions) sessions.push(agent);
      else bySpace.set(space.id, [agent]);
    }
    return bySpace;
  }, [agents, spaces, spaceForAgent]);

  const searchSessionsBySpace = useMemo(() => {
    const matches = new Map<string, ExternalAgentRecord[]>();
    if (!q) return matches;
    for (const space of spaces) {
      const sessions = sessionsBySpace.get(space.id) ?? [];
      const spaceMatches = `${space.name} ${space.cwd} ${space.machine} ${space.branch ?? ""}`.toLowerCase().includes(q);
      const hits = spaceMatches ? sessions : sessions.filter((a) =>
        `${a.title} ${a.cwd ?? ""} ${a.workspace ?? ""} ${a.program} ${a.statusMessage ?? ""}`.toLowerCase().includes(q));
      if (spaceMatches || hits.length > 0) matches.set(space.id, hits);
    }
    return matches;
  }, [spaces, sessionsBySpace, q]);

  const filteredSpaces = useMemo(
    () => (q ? spaces.filter((s) => searchSessionsBySpace.has(s.id)) : spaces),
    [spaces, searchSessionsBySpace, q],
  );

  const machineSections = useMemo(() => {
    const winSpaces = filteredSpaces.filter((s) => normalizeWorkspaceMachineBucket(s.machine) === "win32");
    const wslSpaces = filteredSpaces.filter((s) => normalizeWorkspaceMachineBucket(s.machine) === "wsl");
    const remoteMap = new Map<string, { name: string; connected: boolean; spaces: HerdrSpace[] }>();

    for (const m of machines) {
      const name = String(m.name ?? "").trim();
      const bucket = normalizeWorkspaceMachineBucket(name);
      if (!name || bucket === "win32" || bucket === "wsl") continue;
      remoteMap.set(name, { name, connected: m.state === "connected", spaces: [] });
    }
    for (const s of filteredSpaces) {
      const bucket = normalizeWorkspaceMachineBucket(s.machine);
      if (bucket === "win32" || bucket === "wsl") continue;
      const entry = remoteMap.get(bucket) ?? { name: bucket, connected: true, spaces: [] };
      entry.spaces.push(s);
      remoteMap.set(bucket, entry);
    }
    // This computer's terminals run in the herdr the app is connected to; WSL is a machine of that herdr's own.
    const wslConnected = machines.some((m) => normalizeWorkspaceMachineBucket(m.name) === "wsl" && m.state === "connected");
    return { winSpaces, wslSpaces, winConnected: herdrConnected, wslConnected, remotes: [...remoteMap.values()] };
  }, [filteredSpaces, machines, herdrConnected]);

  const ensureChatView = useCallback(() => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  }, [dispatch, isChatView]);

  const openAgent = useCallback((agent: ExternalAgentRecord, spaceId: string) => {
    ensureChatView();
    if (agent.unreadDone) {
      const seenPayload = typeof agent.turn === "number" ? { seenTurn: agent.turn } : {};
      void api(`/api/external-agents/${encodeURIComponent(agent.id)}/seen`, {
        method: "POST",
        body: JSON.stringify(seenPayload),
        background: true,
      }).catch(() => {});
    }
    revealWorkspaceAgent(spaceId, agent.id);
    onOpened?.();
  }, [ensureChatView, onOpened]);

  if (!available && !isSearchMode) return null;
  if (isSearchMode && filteredSpaces.length === 0) return null;

  const iconOnly = density === "icons";
  const menuAgent = menu?.kind === "agent" ? agents.find((a) => a.id === menu.agentId) ?? null : null;

  const openSpace = (space: HerdrSpace) => {
    ensureChatView();
    selectWorkspaceSpace(space.id, null);
    onOpened?.();
  };

  const toggleSpaceCollapsed = (spaceId: string) => {
    setCollapsedSpaceIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(spaceId)) next.add(spaceId);
      try {
        localStorage.setItem(COLLAPSED_SPACES_STORAGE_KEY, JSON.stringify([...next]));
      } catch { /* ignore */ }
      return next;
    });
  };

  const toggleShowAll = (spaceId: string) => {
    setShowAllSpaceIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(spaceId)) next.add(spaceId);
      return next;
    });
  };

  /** Opens a space in the folder picked, or in the machine's home without a picker here, with its coordinator or a plain terminal. */
  const startSpace = async (machine: string, coordinator?: CoordinatorEngine) => {
    setMenu(null);
    const picked = canPickProjectFolder() ? await pickProjectFolder(machine) : { machine, cwd: "" };
    if (!picked) return;
    try {
      const res = await api<{ space?: HerdrSpace }>("/api/external-agents/spaces", {
        method: "POST",
        body: JSON.stringify({ machine: picked.machine, ...(picked.cwd ? { cwd: picked.cwd } : {}), ...(coordinator ? { coordinator } : { program: "shell" }) }),
      });
      if (res?.space) upsertWorkspaceSpace(res.space);
      await refresh();
      ensureChatView();
      if (res?.space) selectWorkspaceSpace(res.space.id, null);
      onOpened?.();
    } catch (cause) {
      dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  /** Windows itself has no coordinator templates, so its + opens a terminal at once. */
  const askNewSpace = (e: MouseEvent<HTMLElement>, machine: string) => {
    if (machine === "win32") return void startSpace(machine);
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ kind: "newSpace", machine, x: rect.left, y: rect.bottom + 4 });
  };

  const addCoordinator = async (space: HerdrSpace, coordinator: CoordinatorEngine) => {
    setMenu(null);
    try {
      const res = await api<{ space?: HerdrSpace }>("/api/external-agents/spaces", {
        method: "POST",
        body: JSON.stringify({ machine: space.machine, cwd: space.cwd, coordinator }),
      });
      if (res?.space) upsertWorkspaceSpace(res.space);
      await refresh();
      ensureChatView();
      selectWorkspaceSpace(res?.space?.id ?? space.id, null);
      onOpened?.();
    } catch (cause) {
      showError(cause);
    }
  };

  const pickCoordinator = (coordinator: CoordinatorEngine) => {
    try { localStorage.setItem(COORDINATOR_STORAGE_KEY, coordinator); } catch { /* ignore */ }
    if (menu?.kind === "newSpace") void startSpace(menu.machine, coordinator);
    else if (menu?.kind === "space") void addCoordinator(menu.space, coordinator);
  };

  const setCoordinator = async (agent: ExternalAgentRecord, on: boolean) => {
    setMenu(null);
    const label = (id: string, role: string) => api(`/api/external-agents/${encodeURIComponent(id)}/label`, {
      method: "POST", body: JSON.stringify({ labels: { "herdr.role": role } }),
    });
    try {
      await label(agent.id, on ? "coordinator" : "");
      if (on) {
        try {
          await api(`/api/external-agents/${encodeURIComponent(agent.id)}/send`, { method: "POST", body: JSON.stringify({ text: COORDINATOR_BRIEF }) });
        } catch (cause) {
          await label(agent.id, "");
          throw cause;
        }
        const space = spaceForAgent(agent, spaces);
        const former = (space && sessionsBySpace.get(space.id) || []).filter((a) => a.coordinator && a.id !== agent.id);
        await Promise.all(former.map((a) => label(a.id, "")));
      }
    } catch (cause) {
      showError(cause);
    }
    await refresh();
  };

  const requestCloseTerminal = (agent: ExternalAgentRecord) => {
    setMenu(null);
    if (agent.attention === "working" || agent.attention === "blocked") setClosingBusy(agent);
    else void handleCloseTerminal(agent);
  };

  const handleCloseTerminal = async (agent: ExternalAgentRecord) => {
    if (closingAgentId) return;
    setClosingAgentId(agent.id);
    try {
      const ownerSpace = spaceForAgent(agent, spaces);
      const detached = ownerSpace ? detachHerdrAgentPane(ownerSpace.tabs, agent.id, agent.terminalId) : null;
      await closeExternalAgent(agent.id);
      if (ownerSpace && detached) await saveWorkspaceSpaceTabs(ownerSpace, detached.tabs);
      await refresh();
    } catch (cause) {
      showError(cause);
    } finally {
      setClosingAgentId(null);
    }
  };

  const showError = (cause: unknown) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) });

  const handleSpawnShellInSpace = async (space: HerdrSpace) => {
    setMenu(null);
    try {
      const created = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          ...(space.machine === "wsl" || space.machine === "win32"
            ? { machine: space.machine }
            : { machine: "wsl", on: space.machine }),
          program: "shell",
          ...(space.cwd && space.cwd !== "~" ? { cwd: space.cwd } : {}),
          space: space.id,
          keep: true,
        }),
      })) as ExternalAgentSpawnResult;
      if (created?.agent) {
        const newLeaf: HerdrLeafPane = {
          kind: "leaf",
          id: `pane-${Date.now().toString(36)}`,
          terminalId: created.agent.terminalId,
          agentId: created.agent.id,
          viewMode: "terminal",
        };
        const newTab: HerdrTab = {
          id: `tab-${Date.now().toString(36)}`,
          title: created.agent.title || "Shell",
          root: newLeaf,
        };
        await saveWorkspaceSpaceTabs(space, [...space.tabs, newTab], newTab.id);
        await refresh();
        ensureChatView();
        selectWorkspaceSpace(space.id, created.agent.id);
        onOpened?.();
      }
    } catch (cause) {
      showError(cause);
    }
  };

  const handleCommitSpaceRename = async (space: HerdrSpace, e?: FormEvent) => {
    e?.preventDefault();
    const nextName = renameDraft.trim();
    setRenamingSpaceId(null);
    if (!nextName || nextName === space.name) return;
    upsertWorkspaceSpace({ ...space, name: nextName, rawName: nextName });
    try {
      const res = (await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
        method: "PUT",
        body: JSON.stringify({ name: nextName }),
      })) as { space?: HerdrSpace };
      if (res?.space) upsertWorkspaceSpace(res.space);
      await refresh();
    } catch (cause) {
      upsertWorkspaceSpace(space);
      showError(cause);
    }
  };

  const handleRevealSpace = async (space: HerdrSpace) => {
    setMenu(null);
    try {
      await api("/api/external-agents/fs/reveal", {
        method: "POST",
        body: JSON.stringify({ machine: space.machine, cwd: space.cwd || "~", path: "" }),
      });
    } catch (cause) {
      showError(cause);
    }
  };

  const handleDeleteSpace = async (space: HerdrSpace) => {
    setDeletingSpace(null);
    try {
      await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}?closeTerminals=true`, {
        method: "DELETE",
      });
      removeWorkspaceSpace(space.id);
    } catch (cause) {
      showError(cause);
    }
    // Either way the list is the server's again: a space that did not go comes back.
    await refresh();
    await refreshWorkspaceSpaces();
  };

  const renderSpaceRow = (space: HerdrSpace) => {
    const active = isChatView && selectedSpaceId === space.id;
    const sessions = (isSearchMode ? searchSessionsBySpace.get(space.id) : sessionsBySpace.get(space.id)) ?? [];
    const foldable = sessions.length > 0 && !isSearchMode;
    const expanded = !foldable || !collapsedSpaceIds.has(space.id);
    const spaceMark = agentsMark(sessions);
    const defaultShown = isSearchMode
      ? sessions
      : visibleSpaceSessions(sessions, isChatView ? selectedAgentId : null, SESSIONS_PER_SPACE);
    const showAll = showAllSpaceIds.has(space.id);
    const shown = showAll ? sessions : defaultShown;
    const hiddenCount = sessions.length - shown.length;
    const canToggleShowAll = defaultShown.length < sessions.length;

    if (renamingSpaceId === space.id) {
      return (
        <form
          key={space.id}
          onSubmit={(e) => void handleCommitSpaceRename(space, e)}
          className="flex items-center gap-1.5 ps-5 pe-2 py-0.5"
        >
          <SpaceBadge name={renameDraft || space.name} color={space.color} size="sm" />
          <input
            type="text"
            dir="auto"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => void handleCommitSpaceRename(space)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenamingSpaceId(null);
            }}
            className="ui-field h-6 flex-1 px-1.5 text-[13px]"
          />
        </form>
      );
    }

    return (
      <div key={space.id} data-sidebar-space-group={space.id} className="flex flex-col gap-0.5">
        <div
          className={cn(
            "group relative flex items-center",
            paneDropSpaceId === space.id && "rounded-[8px] bg-accent/10 outline outline-2 -outline-offset-2 outline-accent/70",
          )}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ kind: "space", space, x: e.clientX, y: e.clientY });
          }}
          onDragOver={(e) => {
            const agent = draggedHerdrPane(e);
            if (!agent || !canMoveAgentToSpace(agent, space, spaces)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            setPaneDropSpaceId(space.id);
          }}
          onDragLeave={(e) => {
            if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setPaneDropSpaceId(null);
          }}
          onDrop={(e) => {
            const agent = draggedHerdrPane(e);
            if (!agent) return;
            e.preventDefault();
            e.stopPropagation();
            setPaneDropSpaceId(null);
            endHerdrPaneDrag();
            void moveAgentToSpace(agent, space).catch(() => void refreshWorkspaceSpaces());
          }}
        >
          <button
            type="button"
            data-sidebar-space-id={space.id}
            ref={active && !(expanded && shown.some(agent => agent.id === selectedAgentId)) ? watchSidebarSelection : undefined}
            onClick={() => (foldable ? toggleSpaceCollapsed(space.id) : openSpace(space))}
            title={space.cwd}
            aria-expanded={foldable ? expanded : undefined}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-8 w-full scroll-mt-12 items-center gap-2 rounded-lg ps-5 pe-14 py-1 text-start text-[14px] leading-[18px] transition-colors",
              SIMPLE_ROW_FOCUS,
              active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
            )}
          >
            {foldable && (
              <ChevronRight
                size={12}
                aria-hidden="true"
                className={cn("absolute start-1.5 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", expanded && "rotate-90")}
              />
            )}
            <SpaceBadge name={space.name} color={space.color} size="sm" />
            <span dir="auto" className={cn("min-w-0 flex-1 truncate", active && "font-medium text-ink")}>
              {space.name}
            </span>
            {space.detached && (
              <span className="shrink-0 text-[11px] text-ink-tertiary">{t("externalAgents.herdr.detached")}</span>
            )}
            {!expanded && <StatusMark mark={spaceMark} size={13} />}
          </button>

          <div className="absolute end-1.5 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu({ kind: "space", space, x: rect.left, y: rect.bottom + 4 });
              }}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === "space" && menu.space.id === space.id}
              title={t("externalAgents.spaceMenu.more")}
              aria-label={`${space.name} · ${t("externalAgents.spaceMenu.more")}`}
              className="flex size-5 items-center justify-center rounded text-ink-tertiary hover:bg-card hover:text-ink"
            >
              <MoreHorizontal size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSpawnPresets({ machine: space.machine, cwd: space.cwd, space: space.name });
              }}
              title={t("externalAgents.startToggle")}
              aria-label={`${space.name} · ${t("externalAgents.startToggle")}`}
              className="flex size-5 items-center justify-center rounded text-ink-tertiary hover:bg-card hover:text-ink"
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </div>
        </div>

        {expanded && shown.map((agent) => (
          <SpaceAgentRow key={agent.id} agent={agent} spaceId={space.id} spaceName={space.name}
            active={isChatView && selectedAgentId === agent.id} advanced={advanced} locale={locale}
            menuOpen={menu?.kind === "agent" && menu.agentId === agent.id}
            openAgent={openAgent} setMenu={setMenu} setPaneDropSpaceId={setPaneDropSpaceId} />
        ))}
        {expanded && canToggleShowAll && (
          <button
            type="button"
            onClick={() => toggleShowAll(space.id)}
            className={cn("flex h-7 items-center rounded-lg ps-11 pe-2 text-start text-[12px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary", SIMPLE_ROW_FOCUS)}
          >
            {hiddenCount > 0
              ? t("externalAgents.sidebar.showMore", { count: hiddenCount })
              : t("externalAgents.sidebar.showLess")}
          </button>
        )}
      </div>
    );
  };

  const addMachine = (
    <button
      type="button"
      onClick={() => setSpawnPresets({ machine: "wsl", program: "shell", addMachine: true })}
      title={t("externalAgents.herdr.addMachine")} aria-label={t("externalAgents.herdr.addMachine")}
      className={cn("flex items-center gap-1.5 rounded-lg text-[12px] text-ink-tertiary hover:bg-raised hover:text-ink-secondary",
        iconOnly ? "h-9 justify-center" : "mt-0.5 h-7 px-2.5")}
    >
      <Plus size={iconOnly ? 17 : 12} aria-hidden="true" />
      {!iconOnly && <span>{t("externalAgents.herdr.addMachine")}</span>}
    </button>
  );

  return (
    <div className="flex flex-col gap-2 pt-1" data-herdr-sidebar="">
      {iconOnly ? (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-1">
          {filteredSpaces.map(space => {
            const active = isChatView && selectedSpaceId === space.id;
            const mark = agentsMark(sessionsBySpace.get(space.id) ?? []);
            return (
              <button key={space.id} type="button" data-sidebar-space-id={space.id}
                ref={active ? watchSidebarSelection : undefined} aria-current={active ? "page" : undefined}
                title={`${space.name} · ${space.machine} · ${space.cwd}`} aria-label={space.name}
                onClick={() => openSpace(space)}
                className={cn("flex scroll-mt-12 scroll-mb-6 flex-col items-center gap-1 rounded-xl py-1", SIMPLE_ROW_FOCUS, active ? rowSelectedSurface : "hover:bg-raised")}>
                <span className="flex items-center gap-1">
                  <SpaceBadge name={space.name} color={space.color} size="md" />
                  <StatusMark mark={mark} />
                </span>
                <span className="w-full truncate text-[11px] leading-4">{space.name}</span>
              </button>
            );
          })}
          {!isSearchMode && addMachine}
        </section>
      ) : !isSearchMode && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="flex h-6 items-center justify-between px-2.5">
            <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
              {t("externalAgents.herdr.spaces")}
            </span>
            <button
              type="button"
              onClick={(e) => askNewSpace(e, "wsl")}
              aria-haspopup="menu"
              title={t("externalAgents.herdr.newSpace")}
              aria-label={t("externalAgents.herdr.newSpace")}
              className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </div>

          {/* Machine: 这台电脑 (win32) */}
          <div className="flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
              <Monitor size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">{t("externalAgents.herdr.thisComputer")}</span>
              <button
                type="button"
                onClick={(e) => askNewSpace(e, "win32")}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`${t("externalAgents.herdr.thisComputer")} · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              {!machineSections.winConnected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
            </div>
            {machineSections.winSpaces.map(renderSpaceRow)}
          </div>

          {/* Machine: wsl */}
          <div className="mt-0.5 flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary">
              <WslGridMark className="shrink-0 text-ink-tertiary" />
              <span className="min-w-0 flex-1 truncate font-medium">WSL</span>
              <button
                type="button"
                onClick={(e) => askNewSpace(e, "wsl")}
              aria-haspopup="menu"
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`WSL · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              {!machineSections.wslConnected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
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
                  onClick={(e) => askNewSpace(e, remote.name)}
                  aria-haspopup="menu"
                  title={t("externalAgents.herdr.newSpace")}
                  aria-label={`${remote.name} · ${t("externalAgents.herdr.newSpace")}`}
                  className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Plus size={11} aria-hidden="true" />
                </button>
                {!remote.connected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
              </div>
              {remote.spaces.map(renderSpaceRow)}
            </div>
          ))}
          {addMachine}
        </section>
      )}

      {!iconOnly && isSearchMode && filteredSpaces.length > 0 && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">{t("externalAgents.herdr.spaces")}</div>
          {filteredSpaces.map(renderSpaceRow)}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(deletingSpace)}
        tone="danger"
        title={t("externalAgents.spaceMenu.deleteTitle", { name: deletingSpace?.name ?? "" })}
        body={t("externalAgents.spaceMenu.deleteBody", {
          count: deletingSpace ? herdrSpaceTerminals(deletingSpace.id, deletingSpace.machine, spaces, agents).size : 0,
        })}
        confirmLabel={t("externalAgents.spaceMenu.delete")}
        onCancel={() => setDeletingSpace(null)}
        onConfirm={() => { if (deletingSpace) void handleDeleteSpace(deletingSpace); }}
      />

      <ConfirmDialog
        open={Boolean(closingBusy)}
        tone="danger"
        title={t("externalAgents.pane.closeBusyTitle")}
        body={t("externalAgents.pane.closeBusyBody", { names: closingBusy ? compactSidebarRowTitle(closingBusy, null) : "" })}
        confirmLabel={t("externalAgents.closeTerminal")}
        onCancel={() => setClosingBusy(null)}
        onConfirm={() => {
          if (closingBusy) void handleCloseTerminal(closingBusy);
          setClosingBusy(null);
        }}
      />

      {menu && (menu.kind !== "agent" || menuAgent) &&
        createPortal(
          <div
            role="menu"
            aria-label={menu.kind === "newSpace" ? t("externalAgents.herdr.newSpace") : menu.kind === "space" ? menu.space.name : compactSidebarRowTitle(menuAgent!, null)}
            style={{
              left: Math.min(menu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 210),
              top: Math.min(menu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - (menu.kind === "space" ? 290 : 190)),
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[80] min-w-[196px] rounded-xl border border-edge bg-card p-1 text-[13px] text-ink shadow-lg"
          >
            {menu.kind === "newSpace" ? (
              <>
                <CoordinatorChoices autoFocus onPick={pickCoordinator} />
                <div className="my-1 border-t border-hairline/60" />
                <button type="button" role="menuitem" onClick={() => void startSpace(menu.machine)} className={MENU_BUTTON}>
                  <Terminal size={14} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.coordinator.without")}</span>
                </button>
              </>
            ) : menu.kind === "agent" ? menuAgent && (
              <>
                {normalizeWorkspaceMachineBucket(menuAgent.machine) !== "win32" && (
                  <>
                    <button type="button" role="menuitem" autoFocus onClick={() => void setCoordinator(menuAgent, !menuAgent.coordinator)} className={MENU_BUTTON}>
                      <Signpost size={13} className="text-ink-secondary" aria-hidden="true" />
                      <span>{t(menuAgent.coordinator ? "externalAgents.coordinator.unset" : "externalAgents.coordinator.set")}</span>
                    </button>
                    <div className="my-1 border-t border-hairline/60" />
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={closingAgentId === menuAgent.id}
                  onClick={() => requestCloseTerminal(menuAgent)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-danger hover:bg-danger/10"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{t("externalAgents.closeTerminal")}</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" role="menuitem" autoFocus onClick={() => void handleSpawnShellInSpace(menu.space)} className={MENU_BUTTON}>
                  <Terminal size={13} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.newTerminal")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const sp = menu.space;
                    setMenu(null);
                    setRenameDraft(sp.name);
                    setRenamingSpaceId(sp.id);
                  }}
                  className={MENU_BUTTON}
                >
                  <Pencil size={13} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.rename")}</span>
                </button>
                {canRevealOnHostClient() && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleRevealSpace(menu.space)}
                    className={MENU_BUTTON}
                  >
                    <FolderOpen size={13} className="text-ink-secondary" aria-hidden="true" />
                    <span>{t("externalAgents.spaceMenu.reveal")}</span>
                  </button>
                )}
                {menu.space.machine !== "win32" && !sessionsBySpace.get(menu.space.id)?.some((a) => a.coordinator) && (
                  <>
                    <div className="my-1 border-t border-hairline/60" />
                    <CoordinatorChoices onPick={pickCoordinator} />
                  </>
                )}
                <div className="my-1 border-t border-hairline/60" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDeletingSpace(menu.space);
                    setMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-danger hover:bg-danger/10"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.delete")}</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}

      {spawnPresets && (
        <SpawnExternalAgentDialog
          presets={spawnPresets}
          machines={machines}
          spaces={spaces}
          onClose={() => setSpawnPresets(null)}
          onCompleted={async ({ agent, space }) => {
            setSpawnPresets(null);
            await refresh();
            ensureChatView();
            if (space) {
              selectWorkspaceSpace(space.id, agent?.id ?? null);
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

const MENU_BUTTON = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-raised";

function CoordinatorChoices({ autoFocus = false, onPick }: { autoFocus?: boolean; onPick: (engine: CoordinatorEngine) => void }) {
  return (
    <div role="group" aria-label={t("externalAgents.coordinator.name")}>
      <div className="px-2.5 pb-1 pt-1.5 text-[12px] font-medium leading-4 text-ink-tertiary">{t("externalAgents.coordinator.name")}</div>
      {coordinatorEngines().map((engine, index) => (
        <button key={engine} type="button" role="menuitem" autoFocus={autoFocus && index === 0} onClick={() => onPick(engine)} className={MENU_BUTTON}>
          <AgentBrandIcon program={engine} source="herdr" size={14} />
          <span>{agentBrandLabel(engine, "herdr")}</span>
        </button>
      ))}
    </div>
  );
}

const SpaceAgentRow = memo(function SpaceAgentRow({ agent, spaceId, spaceName, active, advanced, menuOpen, openAgent, setMenu, setPaneDropSpaceId }: {
  agent: ExternalAgentRecord;
  spaceId: string;
  spaceName: string;
  active: boolean;
  advanced: boolean;
  locale: string;
  menuOpen: boolean;
  openAgent: (agent: ExternalAgentRecord, spaceId: string) => void;
  setMenu: (menu: SidebarMenu) => void;
  setPaneDropSpaceId: (id: string | null) => void;
}) {
  const title = compactSidebarRowTitle(agent, spaceName);
  const info = formatAgentDisplay(agent, advanced);
  const mark = agentMark(agent);
  const canClose = agent.source === "herdr" && Boolean(agent.terminalId);

  return (
    <div className="group relative flex items-center">
      <button
        type="button"
        draggable={canClose}
        onDragStart={(e) => startHerdrPaneDrag(e, agent)}
        onDragEnd={() => { endHerdrPaneDrag(); setPaneDropSpaceId(null); }}
        data-sidebar-external-agent={agent.id}
        ref={active ? watchSidebarSelection : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => openAgent(agent, spaceId)}
        title={`${info.title}${info.subtitle ? ` — ${info.subtitle}` : ""}`}
        className={cn(
          "flex min-h-8 w-full scroll-mt-12 items-center gap-2 rounded-lg py-1 ps-11 pe-2.5 text-start transition-colors",
          canClose && "touch:pe-8",
          SIMPLE_ROW_FOCUS,
          active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
        )}
      >
        <AgentBrandIcon program={agent.program} source={agent.source} size={14} className="shrink-0" />
        <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px] leading-[18px]", active ? "font-semibold text-ink" : agent.coordinator ? "font-medium text-ink" : "text-ink/90")}>
          {title}
        </span>
        <StatusMark mark={mark} size={13} label={mark ? t(`externalAgents.status.${agent.attention}`) : undefined} />
        <span className={cn("shrink-0 text-[12px] text-ink-tertiary tabular-nums", canClose && "group-hover:invisible group-focus-within:invisible touch:visible")}>
          <AgentAge updatedAt={agent.updatedAt} />
        </span>
      </button>

      {canClose && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ kind: "agent", agentId: agent.id, x: rect.left, y: rect.bottom + 4 });
          }}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={t("sidebar.bot.more")}
          aria-label={`${title} · ${t("sidebar.bot.more")}`}
          className="absolute end-1.5 flex size-5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
        >
          <MoreHorizontal size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
});
