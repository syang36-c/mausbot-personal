import { useEffect, useMemo, useState, type FormEvent, type MouseEvent } from "react";
import {
  ChevronRight,
  FolderOpen,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Server,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import {
  AgentBrandIcon,
  AgentStatusRing,
  SpaceBadge,
  resolveSpaceColorVar,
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
  aggregateAgentsStatus,
  canMoveAgentToSpace,
  compactSidebarRowTitle,
  compareExternalAgents,
  filterWorkspaceSidebarAgents,
  formatAgentDisplay,
  formatRelativeAge,
  groupWorkspaceAgentsByStatus,
  isInWorkspaceSpace,
  moveAgentToSpace,
  normalizeWorkspaceMachineBucket,
  projectFolderForAgent,
  refreshWorkspaceSpaces,
  removeExternalAgentOptimistically,
  removeWorkspaceSpace,
  resolveSpaceForAgent,
  saveWorkspaceSpaceTabs,
  selectExternalAgent,
  selectWorkspaceSpace,
  upsertWorkspaceSpace,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  useSelectedWorkspaceSpaceId,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { draggedHerdrPane, endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type {
  ExternalAgentRecord,
  ExternalAgentSpawnResult,
} from "../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  detachHerdrAgentPane,
  type HerdrLeafPane,
  type HerdrSpace,
  type HerdrTab,
} from "../../shared/herdr-workspace-types";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "./SidebarSimpleTop";

export { SidebarAtelierTopPill, SidebarWorkspaceModeBar } from "@/components/herdr/SidebarWorkspaceModeBar";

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

/**
 * Herdr Workspace Sidebar (`[工作区]` mode):
 * 1. Top Section: `Spaces` persistent terminal workspaces (`🖥 这台电脑`, `⊞ wsl`, SSH) — rock-solid spatial landmarks (zero layout shift).
 * 2. Bottom Section: Status-grouped `Agents` (`工作中` at top, `空闲` below); plain shells stay in their spaces.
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
  const { agents, spaces, machines, herdrConnected, available, refresh } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const selectedSpaceId = useSelectedWorkspaceSpaceId();

  const [spawnPresets, setSpawnPresets] = useState<SpawnDialogPresets | null>(null);
  const [idleCollapsed, setIdleCollapsed] = useState(false);
  // Sub-agents stay folded under their parent until the person opens them.
  const [openSubagents, setOpenSubagents] = useState<ReadonlySet<string>>(new Set());
  const [closingAgentId, setClosingAgentId] = useState<string | null>(null);
  const [spaceMenu, setSpaceMenu] = useState<{ space: HerdrSpace; x: number; y: number } | null>(null);
  const [renamingSpaceId, setRenamingSpaceId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const [paneDropSpaceId, setPaneDropSpaceId] = useState<string | null>(null);
  const [deletingSpace, setDeletingSpace] = useState<HerdrSpace | null>(null);
  const [, setClockTick] = useState(0);

  const q = query.trim().toLowerCase();
  const isSearchMode = Boolean(q);
  const visibleInSidebar = mode === "workspace" || isSearchMode;

  useEffect(() => {
    if (!available || !visibleInSidebar) return;
    const timer = setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [available, visibleInSidebar]);

  useEffect(() => {
    if (!spaceMenu) return;
    const close = () => setSpaceMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [spaceMenu]);

  const openWorkspaceAgents = useMemo(() => {
    const filtered = isSearchMode
      ? agents.filter((a) => {
          // A terminal in no space belongs to the projects tab, which lists its own matches.
          if (a.attention === "finished" || !isInWorkspaceSpace(a, spaces)) return false;
          const hay = `${a.title} ${a.space ?? ""} ${a.cwd ?? ""} ${a.workspace ?? ""} ${a.program} ${a.statusMessage ?? ""}`.toLowerCase();
          return hay.includes(q);
        })
      : filterWorkspaceSidebarAgents(agents, spaces);
    return [...filtered].sort(compareExternalAgents);
  }, [agents, spaces, isSearchMode, q]);

  const statusBuckets = useMemo(
    () => groupWorkspaceAgentsByStatus(openWorkspaceAgents),
    [openWorkspaceAgents],
  );

  const filteredSpaces = useMemo(() => {
    if (!q) return spaces;
    return spaces.filter((s) => `${s.name} ${s.cwd} ${s.machine} ${s.branch ?? ""}`.toLowerCase().includes(q));
  }, [spaces, q]);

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

  if (!visibleInSidebar) return null;
  if (!available && !isSearchMode) return null;
  if (isSearchMode && filteredSpaces.length === 0 && openWorkspaceAgents.length === 0) return null;

  const iconOnly = density === "icons";

  const ensureChatView = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const openSpace = (space: HerdrSpace) => {
    ensureChatView();
    const firstMatch = openWorkspaceAgents.find(
      (a) => resolveSpaceForAgent(a, spaces)?.id === space.id,
    );
    selectWorkspaceSpace(space.id, firstMatch?.id ?? null);
    onOpened?.();
  };

  /** A machine's + asks only for the folder and opens a shell space there; without a picker here, in its home. */
  const startSpace = async (machine: string) => {
    const picked = canPickProjectFolder() ? await pickProjectFolder(machine) : { machine, cwd: "" };
    if (!picked) return;
    try {
      const res = await api<{ space?: HerdrSpace }>("/api/external-agents/spaces", {
        method: "POST",
        body: JSON.stringify({ machine: picked.machine, ...(picked.cwd ? { cwd: picked.cwd } : {}), program: "shell" }),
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
    const matchedSpace = agent.source === "herdr" ? resolveSpaceForAgent(agent, spaces) : undefined;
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
    removeExternalAgentOptimistically(agent.id);
    try {
      const ownerSpace = resolveSpaceForAgent(agent, spaces);
      const detached = ownerSpace ? detachHerdrAgentPane(ownerSpace.tabs, agent.id, agent.terminalId) : null;
      if (ownerSpace && detached) void saveWorkspaceSpaceTabs(ownerSpace, detached.tabs).catch(() => {});
      await api(`/api/external-agents/${encodeURIComponent(agent.id)}/close`, {
        method: "POST",
        body: "{}",
      });
      await refresh();
    } catch {
      // ignore close race
    } finally {
      setClosingAgentId(null);
    }
  };

  const showError = (cause: unknown) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) });

  const handleSpawnShellInSpace = async (space: HerdrSpace) => {
    setSpaceMenu(null);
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
        const nextTabs = [...space.tabs, newTab];
        const optimistic: HerdrSpace = { ...space, tabs: nextTabs, activeTabId: newTab.id };
        upsertWorkspaceSpace(optimistic);
        void api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
          method: "PUT",
          body: JSON.stringify({ tabs: nextTabs, activeTabId: newTab.id }),
          background: true,
        }).catch(() => {});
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
    setSpaceMenu(null);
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
    for (const tab of space.tabs) {
      for (const leaf of collectHerdrLeafPanes(tab.root)) {
        if (leaf.agentId) removeExternalAgentOptimistically(leaf.agentId);
        if (leaf.terminalId) removeExternalAgentOptimistically(`herdr:${leaf.terminalId.replace(/\//g, ":")}`);
      }
    }
    removeWorkspaceSpace(space.id);
    try {
      await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}?closeTerminals=true`, {
        method: "DELETE",
      });
    } catch (cause) {
      showError(cause);
    }
    // Either way the list is the server's again: a space that did not go comes back.
    await refresh();
    await refreshWorkspaceSpaces();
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

  const renderSpaceRow = (space: HerdrSpace) => {
    const active = isChatView && selectedSpaceId === space.id;
    const spaceAgents = openWorkspaceAgents.filter(
      (a) => resolveSpaceForAgent(a, spaces)?.id === space.id,
    );
    const spaceStatus = aggregateAgentsStatus(spaceAgents);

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
      <div
        key={space.id}
        className={cn(
          "group relative flex items-center",
          paneDropSpaceId === space.id && "rounded-[8px] bg-accent/10 outline outline-2 -outline-offset-2 outline-accent/70",
        )}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setSpaceMenu({ space, x: e.clientX, y: e.clientY });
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
          onClick={() => openSpace(space)}
          title={space.cwd}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex min-h-8 w-full items-center gap-2 rounded-lg ps-5 pe-8 py-1 text-start text-[14px] leading-[18px] transition-colors",
            SIMPLE_ROW_FOCUS,
            active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
          )}
        >
          <SpaceBadge name={space.name} color={space.color} size="sm" />
          <span dir="auto" className={cn("min-w-0 flex-1 truncate", active && "font-medium text-ink")}>
            {space.name}
          </span>
          {space.detached && (
            <span className="shrink-0 text-[11px] text-ink-tertiary">{t("externalAgents.herdr.detached")}</span>
          )}
          {spaceStatus.hasActiveRing && (
            <AgentStatusRing
              attention={spaceStatus.attention}
              unreadDone={spaceStatus.unreadDone}
              size={13}
              className="shrink-0"
            />
          )}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setSpaceMenu({ space, x: rect.left, y: rect.bottom + 4 });
          }}
          title={t("externalAgents.spaceMenu.more")}
          aria-label={`${space.name} · ${t("externalAgents.spaceMenu.more")}`}
          className="absolute end-1.5 flex size-5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
        >
          <MoreHorizontal size={13} aria-hidden="true" />
        </button>
      </div>
    );
  };

  const renderAgentRow = (agent: ExternalAgentRecord) => {
    const active = isChatView && selectedAgentId === agent.id;
    const info = formatAgentDisplay(agent, advanced);
    const age = formatRelativeAge(agent.updatedAt);
    const matchedSpace = resolveSpaceForAgent(agent, spaces);
    const contextLabel = matchedSpace?.name || projectFolderForAgent(agent);
    const title = compactSidebarRowTitle(agent, contextLabel);
    const machineText =
      agent.source === "agy-desktop"
        ? "agy"
        : normalizeWorkspaceMachineBucket(agent.machine) === "win32"
          ? t("externalAgents.herdr.thisComputer")
          : normalizeWorkspaceMachineBucket(agent.machine) === "wsl" ? "WSL" : String(agent.machine);
    const isUnreadDone = Boolean(agent.unreadDone) || agent.attention === "done";
    const statusHint = agent.attention === "blocked"
      ? t("externalAgents.status.blocked")
      : isUnreadDone
        ? t("externalAgents.status.done")
        : null;
    const trailing = [statusHint, age].filter(Boolean).join(" · ");
    const canClose = agent.source === "herdr" && Boolean(agent.terminalId);
    const subagents = agent.subtasks ?? [];
    const subagentsOpen = openSubagents.has(agent.id);

    return (
      <div key={agent.id} className="flex flex-col">
      <div className="group relative flex items-center">
        <button
          type="button"
          draggable={canClose}
          onDragStart={(e) => startHerdrPaneDrag(e, agent)}
          onDragEnd={() => { endHerdrPaneDrag(); setPaneDropSpaceId(null); }}
          data-sidebar-external-agent={agent.id}
          aria-current={active ? "page" : undefined}
          onClick={() => openAgent(agent)}
          title={`${info.title}${info.subtitle ? ` — ${info.subtitle}` : ""}`}
          className={cn(
            "flex min-h-10 w-full items-center gap-2.5 rounded-lg py-1.5 ps-3 text-start transition-colors",
            canClose ? "pe-11" : "pe-2.5",
            SIMPLE_ROW_FOCUS,
            active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
          )}
        >
          <AgentBrandIcon program={agent.program} source={agent.source} size={16} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div dir="auto" className={cn("truncate text-[13px] leading-[18px]", active || isUnreadDone ? "font-semibold text-ink" : "font-medium text-ink")}>
              {title}
            </div>
            <div className="truncate text-[12px] leading-4 text-ink-tertiary tabular-nums">
              {contextLabel ? <span data-agent-folder="" className={cn("font-semibold", !matchedSpace && "text-accent-text")} style={matchedSpace ? { color: resolveSpaceColorVar(matchedSpace.name, matchedSpace.color) } : undefined}>{contextLabel}</span> : null}
              {contextLabel && (machineText || trailing) ? " · " : null}
              {machineText}
              {machineText && trailing ? " · " : null}
              {trailing}
            </div>
          </div>
          <AgentStatusRing attention={agent.attention} unreadDone={isUnreadDone} size={13} className="shrink-0" />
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
        {subagents.length > 0 && (
          <div className="ps-9 pe-2.5">
            <button
              type="button"
              aria-expanded={subagentsOpen}
              onClick={() => setOpenSubagents((prev) => {
                const next = new Set(prev);
                if (!next.delete(agent.id)) next.add(agent.id);
                return next;
              })}
              className={cn("flex h-5 items-center gap-1 rounded text-[11px] text-ink-tertiary hover:text-ink-secondary", SIMPLE_ROW_FOCUS)}
            >
              <ChevronRight size={10} className={cn("shrink-0 transition-transform", subagentsOpen && "rotate-90")} aria-hidden="true" />
              {t("externalAgents.subagents", { count: subagents.length })}
            </button>
            {subagentsOpen && subagents.map((sub) => {
              const child = agents.find((a) => a.terminalId === sub.id);
              const line = (
                <>
                  {child ? <AgentBrandIcon program={child.program} source={child.source} size={12} className="shrink-0" /> : <span className="size-3 shrink-0" aria-hidden="true" />}
                  <span dir="auto" className="min-w-0 flex-1 truncate">{sub.title || sub.id}</span>
                  <AgentStatusRing attention={child?.attention ?? (sub.state === "working" ? "working" : "idle")} size={10} className="shrink-0" />
                </>
              );
              return child ? (
                <button key={sub.id} type="button" onClick={() => openAgent(child)} className={cn("flex h-6 w-full items-center gap-1.5 rounded px-1 text-start text-[12px] text-ink-secondary hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS)}>
                  {line}
                </button>
              ) : (
                <div key={sub.id} className="flex h-6 items-center gap-1.5 px-1 text-[12px] text-ink-tertiary">{line}</div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2 pt-1" data-herdr-sidebar="">
      {/* SECTION 1 (TOP): SPACES (Persistent Terminal Workspaces by Machine — zero vertical shift when agents change) */}
      {!isSearchMode && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="flex h-6 items-center justify-between px-2.5">
            <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
              {t("externalAgents.herdr.spaces")}
            </span>
            <button
              type="button"
              onClick={() => void startSpace("wsl")}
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
                onClick={() => void startSpace("win32")}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`${t("externalAgents.herdr.thisComputer")} · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              <span
                className={cn("size-1.5 shrink-0 rounded-full", machineSections.winConnected ? "bg-success" : "bg-ink-tertiary/50")}
                aria-hidden="true"
              />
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
                onClick={() => void startSpace("wsl")}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`WSL · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-4.5 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              <span
                className={cn("size-1.5 shrink-0 rounded-full", machineSections.wslConnected ? "bg-success" : "bg-ink-tertiary/50")}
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
                  onClick={() => void startSpace(remote.name)}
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

          {/* + 添加机器 */}
          <button
            type="button"
            onClick={() => setSpawnPresets({ machine: "wsl", program: "shell", addMachine: true })}
            className="mt-0.5 flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-start text-[12px] text-ink-tertiary transition-colors hover:bg-raised hover:text-ink-secondary"
          >
            <Plus size={12} aria-hidden="true" />
            <span>{t("externalAgents.herdr.addMachine")}</span>
          </button>
        </section>
      )}

      {isSearchMode && filteredSpaces.length > 0 && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">{t("externalAgents.herdr.spaces")}</div>
          {filteredSpaces.map(renderSpaceRow)}
        </section>
      )}

      {!isSearchMode && <div className="mx-2 border-t border-hairline/50" />}

      {/* SECTION 2 (BOTTOM): STATUS-GROUPED AGENTS (工作中 -> 空闲) */}
      {(!isSearchMode || openWorkspaceAgents.length > 0) && <section aria-label={t("externalAgents.herdr.agents")} className="flex flex-col gap-0.5">
        <div className="flex h-6 items-center justify-between px-2.5">
          <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
            {t("externalAgents.herdr.agents")}
          </span>
          <button
            type="button"
            onClick={() => setSpawnPresets({ machine: "wsl", program: "shell" })}
            title={t("externalAgents.startToggle")}
            aria-label={t("externalAgents.startToggle")}
            className="flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
          >
            <Plus size={12} aria-hidden="true" />
          </button>
        </div>

        {statusBuckets.working.length === 0 && statusBuckets.idle.length === 0 && (
          <div className="px-3 py-2 text-[12px] text-ink-tertiary">
            {t("externalAgents.emptyTitle")}
          </div>
        )}

        {(statusBuckets.working.length > 0 || statusBuckets.idle.length > 0) && (
          <div
            className="flex flex-col gap-0.5"
          >
            {statusBuckets.working.length > 0 && (
              <div className="flex flex-col gap-0.5">
                <div className="flex h-6 items-center justify-between px-2.5 text-[12px] font-medium text-ink-secondary">
                  <span className="flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                    <span>{t("externalAgents.statusGroup.working")}</span>
                  </span>
                  <span className="text-[12px] text-ink-tertiary tabular-nums">{statusBuckets.working.length}</span>
                </div>
                {statusBuckets.working.map(renderAgentRow)}
              </div>
            )}

            {statusBuckets.idle.length > 0 && (() => {
              const idleHasAttention = statusBuckets.idle.some(
                (a) => Boolean(a.unreadDone) || a.attention === "done" || a.attention === "blocked",
              );
              const isCollapsed = idleCollapsed && !idleHasAttention;
              return (
                <div className="mt-0.5 flex flex-col gap-0.5">
                  <button
                    type="button"
                    onClick={() => setIdleCollapsed((v) => !v)}
                    aria-expanded={!isCollapsed}
                    className="flex h-6 items-center gap-1 rounded-md px-2 text-start text-[12px] font-medium text-ink-secondary transition-colors hover:bg-raised/70 hover:text-ink"
                  >
                    <ChevronRight
                      size={12}
                      aria-hidden="true"
                      className={cn("shrink-0 text-ink-tertiary transition-transform duration-150", !isCollapsed && "rotate-90")}
                    />
                    <span className="min-w-0 flex-1 truncate">{t("externalAgents.statusGroup.idle")}</span>
                    {idleHasAttention && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />}
                    <span className="text-[12px] text-ink-tertiary tabular-nums">{statusBuckets.idle.length}</span>
                  </button>
                  {!isCollapsed && statusBuckets.idle.map(renderAgentRow)}
                </div>
              );
            })()}
          </div>
        )}
      </section>}

      <ConfirmDialog
        open={Boolean(deletingSpace)}
        tone="danger"
        title={t("externalAgents.spaceMenu.deleteTitle", { name: deletingSpace?.name ?? "" })}
        body={t("externalAgents.spaceMenu.deleteBody", {
          count: deletingSpace ? deletingSpace.tabs.reduce((n, tab) => n + collectHerdrLeafPanes(tab.root).length, 0) : 0,
        })}
        confirmLabel={t("externalAgents.spaceMenu.delete")}
        onCancel={() => setDeletingSpace(null)}
        onConfirm={() => { if (deletingSpace) void handleDeleteSpace(deletingSpace); }}
      />

      {/* Space Right-Click / More Actions Menu */}
      {spaceMenu &&
        createPortal(
          <div
            role="menu"
            aria-label={spaceMenu.space.name}
            style={{
              left: Math.min(spaceMenu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 210),
              top: Math.min(spaceMenu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 170),
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[80] min-w-[196px] rounded-xl border border-edge bg-card p-1 text-[13px] text-ink shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleSpawnShellInSpace(spaceMenu.space)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-raised"
            >
              <Terminal size={13} className="text-ink-secondary" aria-hidden="true" />
              <span>{t("externalAgents.spaceMenu.newTerminal")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const sp = spaceMenu.space;
                setSpaceMenu(null);
                setRenameDraft(sp.name);
                setRenamingSpaceId(sp.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-raised"
            >
              <Pencil size={13} className="text-ink-secondary" aria-hidden="true" />
              <span>{t("externalAgents.spaceMenu.rename")}</span>
            </button>
            {canRevealOnHostClient() && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleRevealSpace(spaceMenu.space)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-raised"
              >
                <FolderOpen size={13} className="text-ink-secondary" aria-hidden="true" />
                <span>{t("externalAgents.spaceMenu.reveal")}</span>
              </button>
            )}
            <div className="my-1 border-t border-hairline/60" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setDeletingSpace(spaceMenu.space);
                setSpaceMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-danger hover:bg-danger/10"
            >
              <Trash2 size={13} aria-hidden="true" />
              <span>{t("externalAgents.spaceMenu.delete")}</span>
            </button>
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
