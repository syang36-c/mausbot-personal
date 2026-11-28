import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ChevronRight, Folder, Plus, Server, Terminal, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import {
  compactSidebarRowTitle,
  compareExternalAgents,
  formatAgentDisplay,
  formatRelativeAge,
  projectFolderForAgent,
  selectExternalAgent,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarSectionAttention } from "@/lib/sidebar-attention";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import {
  isLiveExternalAgent,
  type ExternalAgentRecord,
  type ExternalAgentSpawnResult,
} from "../../shared/external-agents";
import { Select } from "./Select";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { SIMPLE_ROW_FOCUS } from "./SidebarSimpleTop";

const MAX_DEFAULT_ACTIVE = 12;

interface MachineSummary {
  name: string;
  state?: string;
  local?: boolean;
}

interface TemplateSummary {
  name: string;
  command?: string;
  cwd?: string;
  space?: string;
}

function RowLeadMark({ agent }: { agent: ExternalAgentRecord }) {
  if (agent.attention === "blocked") {
    return (
      <span className="flex w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="size-1.5 rounded-full bg-warning" />
      </span>
    );
  }
  if (agent.attention === "working") {
    return (
      <span className="flex w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="size-1.5 rounded-full bg-success animate-pulse motion-reduce:animate-none" />
      </span>
    );
  }
  if (agent.unreadDone) {
    return (
      <span className="flex w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="size-1.5 rounded-full bg-accent" />
      </span>
    );
  }
  if (agent.terminalId) {
    return (
      <span className="flex w-3.5 shrink-0 items-center justify-center text-ink-tertiary" aria-hidden="true">
        <Terminal size={12} />
      </span>
    );
  }
  return <span className="w-3.5 shrink-0" aria-hidden="true" />;
}

function SpawnExternalAgentDialog({
  onClose,
  onSpawned,
}: {
  onClose: () => void;
  onSpawned: (agent?: ExternalAgentRecord) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const [spawnMachine, setSpawnMachine] = useState<string>("wsl");
  const [spawnChoice, setSpawnChoice] = useState<string>("claude");
  const [spawnCwd, setSpawnCwd] = useState("");
  const [spawnSpace, setSpawnSpace] = useState("");
  const [spawnTask, setSpawnTask] = useState("");
  const [spawnKeep, setSpawnKeep] = useState(true);
  const [spawning, setSpawning] = useState(false);
  const [spawnError, setSpawnError] = useState<string | null>(null);

  const [machines, setMachines] = useState<MachineSummary[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [showAddMachine, setShowAddMachine] = useState(false);
  const [newMachineName, setNewMachineName] = useState("");
  const [newMachineVia, setNewMachineVia] = useState("");
  const [connectingMachine, setConnectingMachine] = useState(false);

  useModalDialog(dialogRef, () => {
    if (!spawning && !connectingMachine) onClose();
  });

  useEffect(() => {
    let cancelled = false;
    void api<{ machines?: MachineSummary[] }>("/api/external-agents/machines", { background: true })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.machines)) setMachines(res.machines);
      })
      .catch(() => {});
    void api<{ templates?: TemplateSummary[] }>("/api/external-agents/templates", { background: true })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.templates)) setTemplates(res.templates);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const machineOptions = useMemo(() => {
    const base = [
      { value: "wsl", label: t("externalAgents.filter.wsl") },
      { value: "win32", label: t("externalAgents.filter.win32") },
    ];
    const seen = new Set(["wsl", "win32", "local"]);
    for (const m of machines) {
      const name = String(m.name ?? "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      base.push({
        value: name,
        label: m.state && m.state !== "connected" ? `${name} (${m.state})` : name,
      });
    }
    return base;
  }, [machines]);

  const handleConnectMachine = async () => {
    const name = newMachineName.trim();
    const via = newMachineVia.trim();
    if (!name || connectingMachine) return;
    setConnectingMachine(true);
    setSpawnError(null);
    try {
      await api("/api/external-agents/machines", {
        method: "POST",
        body: JSON.stringify(
          via ? { action: "add", name, via } : { action: "connect", name },
        ),
      });
      const res = await api<{ machines?: MachineSummary[] }>("/api/external-agents/machines", {
        background: true,
      }).catch(() => null);
      if (Array.isArray(res?.machines)) setMachines(res.machines);
      setSpawnMachine(name);
      setShowAddMachine(false);
      setNewMachineName("");
      setNewMachineVia("");
    } catch (err) {
      setSpawnError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectingMachine(false);
    }
  };

  const handleSpawnSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (spawning) return;
    setSpawning(true);
    setSpawnError(null);
    try {
      const isTemplate = spawnChoice.startsWith("tpl:");
      const templateName = isTemplate ? spawnChoice.slice(4) : undefined;
      const program = isTemplate ? "shell" : spawnChoice;
      const created = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          ...(spawnMachine === "wsl" || spawnMachine === "win32" ? { machine: spawnMachine } : { machine: "wsl", on: spawnMachine }),
          program,
          ...(templateName ? { template: templateName } : {}),
          ...(spawnCwd.trim() ? { cwd: spawnCwd.trim() } : {}),
          ...(spawnSpace.trim() ? { space: spawnSpace.trim() } : {}),
          ...(spawnTask.trim() ? { task: spawnTask.trim() } : {}),
          keep: spawnKeep,
        }),
      })) as ExternalAgentSpawnResult;
      await onSpawned(created?.agent);
    } catch (err) {
      setSpawnError(err instanceof Error ? err.message : String(err));
      setSpawning(false);
    }
  };

  return createPortal(
    <div
      className="ui-scrim fixed inset-0 z-[70] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !spawning && !connectingMachine) onClose();
      }}
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={(e) => void handleSpawnSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label={t("externalAgents.spawn.title")}
        className="ui-modal w-full max-w-[400px] p-5 outline-none"
      >
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold leading-5 text-ink">
            {t("externalAgents.spawn.title")}
          </h2>
          <button
            type="button"
            disabled={spawning}
            onClick={onClose}
            aria-label={t("externalAgents.spawn.cancel")}
            className="ui-icon-button size-7 min-h-0 rounded-md p-1"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {spawnError && (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger"
          >
            {spawnError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
            <span>{t("externalAgents.spawn.machine")}</span>
            <Select
              size="sm"
              className="w-full"
              value={spawnMachine}
              onChange={(e) => setSpawnMachine(e.target.value)}
            >
              {machineOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
            <span>{t("externalAgents.spawn.template")}</span>
            <Select
              size="sm"
              className="w-full"
              value={spawnChoice}
              onChange={(e) => {
                const next = e.target.value;
                setSpawnChoice(next);
                if (next.startsWith("tpl:")) {
                  const found = templates.find((item) => item.name === next.slice(4));
                  if (found?.cwd && !spawnCwd) setSpawnCwd(found.cwd);
                  if (found?.space && !spawnSpace) setSpawnSpace(found.space);
                }
              }}
            >
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="agy">Antigravity</option>
              <option value="shell">Shell</option>
              {templates.map((tpl) => (
                <option key={`tpl:${tpl.name}`} value={`tpl:${tpl.name}`}>
                  {tpl.name}
                </option>
              ))}
            </Select>
          </label>
        </div>

        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowAddMachine((v) => !v)}
            className="inline-flex items-center gap-1 text-[12px] text-ink-secondary hover:text-ink"
          >
            <Server size={12} aria-hidden="true" />
            <span>{t("externalAgents.spawn.addMachineToggle")}</span>
          </button>
          {showAddMachine && (
            <div className="mt-2 flex flex-col gap-2 rounded-lg border border-hairline/60 bg-inset p-2.5">
              <input
                type="text"
                dir="auto"
                value={newMachineName}
                onChange={(e) => setNewMachineName(e.target.value)}
                placeholder={t("externalAgents.spawn.machineName")}
                className="h-7 rounded-md border border-hairline/50 bg-app px-2 text-[12px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  dir="auto"
                  value={newMachineVia}
                  onChange={(e) => setNewMachineVia(e.target.value)}
                  placeholder={t("externalAgents.spawn.machineViaPlaceholder")}
                  className="h-7 min-w-0 flex-1 rounded-md border border-hairline/50 bg-app px-2 text-[12px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
                <button
                  type="button"
                  disabled={!newMachineName.trim() || connectingMachine}
                  onClick={() => void handleConnectMachine()}
                  className="ui-button ui-button-sm shrink-0"
                >
                  {t("externalAgents.spawn.machineConnectBtn")}
                </button>
              </div>
            </div>
          )}
        </div>

        <label className="mt-3 flex flex-col gap-1 text-[12px] text-ink-secondary">
          <span>{t("externalAgents.spawn.cwd")}</span>
          <input
            type="text"
            dir="auto"
            value={spawnCwd}
            onChange={(e) => setSpawnCwd(e.target.value)}
            placeholder={t("externalAgents.spawn.cwdPlaceholder")}
            className="h-8 rounded-lg border border-hairline/40 bg-inset px-2.5 text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
        </label>

        <label className="mt-3 flex flex-col gap-1 text-[12px] text-ink-secondary">
          <span>{t("externalAgents.spawn.space")}</span>
          <input
            type="text"
            dir="auto"
            value={spawnSpace}
            onChange={(e) => setSpawnSpace(e.target.value)}
            placeholder={t("externalAgents.spawn.spacePlaceholder")}
            className="h-8 rounded-lg border border-hairline/40 bg-inset px-2.5 text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
        </label>

        <label className="mt-3 flex flex-col gap-1 text-[12px] text-ink-secondary">
          <span>{t("externalAgents.spawn.task")}</span>
          <textarea
            rows={2}
            dir="auto"
            value={spawnTask}
            onChange={(e) => setSpawnTask(e.target.value)}
            placeholder={t("externalAgents.spawn.taskPlaceholder")}
            className="rounded-lg border border-hairline/40 bg-inset px-2.5 py-1.5 text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
        </label>

        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-[12px] text-ink-secondary select-none">
          <input
            type="checkbox"
            checked={spawnKeep}
            onChange={(e) => setSpawnKeep(e.target.checked)}
            className="size-3.5 rounded border-hairline accent-ink"
          />
          <span>{t("externalAgents.keepHint")}</span>
        </label>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={spawning}
            onClick={onClose}
            className="ui-button"
          >
            {t("externalAgents.spawn.cancel")}
          </button>
          <button
            type="submit"
            disabled={spawning}
            className="ui-button ui-button-primary"
          >
            {spawning
              ? t("externalAgents.spawn.starting")
              : t("externalAgents.spawn.submit")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

interface ProjectFolderGroup {
  key: string;
  name: string;
  isScratch: boolean;
  items: ExternalAgentRecord[];
  hasBlocked: boolean;
  hasWorking: boolean;
}

export function SidebarExternalAgents({
  density,
  query,
  onOpened,
}: {
  density: SidebarDensity;
  query: string;
  onOpened?: () => void;
}) {
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");
  const advanced = useAdvancedMode();
  const { agents, available, refresh } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const activeSelectedId = isChatView ? selectedAgentId : null;

  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [showInactive, setShowInactive] = useState(false);
  const [spawnOpen, setSpawnOpen] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [pruning, setPruning] = useState(false);

  const q = query.trim().toLowerCase();

  const { primaryList, inactiveList, sectionAttention, finishedHerdrCount } = useMemo(() => {
    const sorted = [...agents].sort(compareExternalAgents);
    const matching = q
      ? sorted.filter((agent) => {
          const disp = formatAgentDisplay(agent, advanced);
          return (
            disp.title.toLowerCase().includes(q) ||
            disp.subtitle.toLowerCase().includes(q) ||
            (agent.cwd ?? "").toLowerCase().includes(q) ||
            agent.program.toLowerCase().includes(q)
          );
        })
      : sorted;

    const live: ExternalAgentRecord[] = [];
    const rest: ExternalAgentRecord[] = [];
    for (const item of matching) {
      const isCurrent = activeSelectedId === item.id;
      if ((isLiveExternalAgent(item) && live.length < MAX_DEFAULT_ACTIVE) || isCurrent) {
        live.push(item);
      } else {
        rest.push(item);
      }
    }

    const att: SidebarSectionAttention = {
      waiting: live.filter((a) => a.attention === "blocked").length,
      unread: live.filter((a) => Boolean(a.unreadDone)).length,
      working: live.filter((a) => a.attention === "working").length,
    };
    const finHerdr = agents.filter(
      (a) => a.source === "herdr" && a.attention === "finished",
    ).length;
    return {
      primaryList: live,
      inactiveList: rest,
      sectionAttention: att,
      finishedHerdrCount: finHerdr,
    };
  }, [agents, q, advanced, activeSelectedId]);

  const visibleRows = useMemo(
    () => (q || showInactive ? [...primaryList, ...inactiveList] : primaryList),
    [q, showInactive, primaryList, inactiveList],
  );

  const scratchLabel = t("externalAgents.sidebar.scratchGroup");
  const folderGroups = useMemo<ProjectFolderGroup[]>(() => {
    const map = new Map<string, ProjectFolderGroup>();
    const scratchAliases = new Set([
      scratchLabel.trim().toLowerCase(),
      "一次性会话",
      "一次性工作階段",
      "one-off sessions",
      "scratch",
    ]);
    for (const agent of visibleRows) {
      const folder = projectFolderForAgent(agent);
      const isScratch = !folder || scratchAliases.has(folder.trim().toLowerCase());
      const key = isScratch ? "__scratch__" : `proj:${folder.trim().toLowerCase()}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          name: isScratch ? scratchLabel : folder!.trim(),
          isScratch,
          items: [],
          hasBlocked: false,
          hasWorking: false,
        };
        map.set(key, group);
      }
      group.items.push(agent);
      if (agent.attention === "blocked") group.hasBlocked = true;
      if (agent.attention === "working") group.hasWorking = true;
    }
    return Array.from(map.values());
  }, [visibleRows, scratchLabel]);

  if (density === "icons" || !available) return null;
  if (q && primaryList.length === 0 && inactiveList.length === 0) return null;

  const openAgentInCenter = (agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    selectExternalAgent(agent.id);
    if (agent.unreadDone) {
      void api(`/api/external-agents/${encodeURIComponent(agent.id)}/seen`, {
        method: "POST",
        body: JSON.stringify({ seenTurn: agent.turn }),
      }).catch(() => {});
    }
    onOpened?.();
  };

  const handleCloseRow = async (e: MouseEvent, agent: ExternalAgentRecord) => {
    e.stopPropagation();
    if (closingId) return;
    setClosingId(agent.id);
    try {
      await api(`/api/external-agents/${encodeURIComponent(agent.id)}/close`, {
        method: "POST",
        body: "{}",
      });
      if (selectedAgentId === agent.id) selectExternalAgent(null);
      await refresh();
    } catch {
      // Ignore transient close errors; next poll reconciles
    } finally {
      setClosingId(null);
    }
  };

  const handlePruneFinished = async () => {
    if (pruning) return;
    setPruning(true);
    try {
      await api("/api/external-agents/prune", { method: "POST", body: "{}" });
      await refresh();
    } catch {
      // Ignore transient prune errors
    } finally {
      setPruning(false);
    }
  };

  return (
    <div
      data-sidebar-section-id="external-agents"
      className="flex flex-col gap-0.5 pt-2"
    >
      <div className="flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          <SidebarSectionHeader
            name={t("externalAgents.sidebar.section")}
            line={!advanced}
            collapsed={collapsed}
            attention={collapsed ? sectionAttention : undefined}
            onToggle={() => setCollapsed((c) => !c)}
            reorderable={false}
            dragging={false}
          />
        </div>
        {finishedHerdrCount > 0 && (
          <button
            type="button"
            disabled={pruning}
            onClick={() => void handlePruneFinished()}
            aria-label={t("externalAgents.pruneFinished", { count: finishedHerdrCount })}
            title={t("externalAgents.pruneFinished", { count: finishedHerdrCount })}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-tertiary hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-40"
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setSpawnOpen(true)}
          aria-label={t("externalAgents.startToggle")}
          title={t("externalAgents.startToggle")}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      {!collapsed && (
        <div className="flex flex-col gap-1">
          {folderGroups.map((group) => {
            const isGroupClosed = Boolean(collapsedGroups[group.key]) && !q;
            return (
              <div key={group.key} className="flex flex-col gap-0.5">
                <button
                  type="button"
                  aria-expanded={!isGroupClosed}
                  onClick={() =>
                    setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                  }
                  className="group/folder flex h-7 w-full items-center gap-1.5 rounded-lg px-2 text-start text-[12px] font-medium leading-4 text-ink-secondary transition-colors duration-120 hover:bg-ink/[0.04] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                >
                  <Folder size={13} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
                  <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  {isGroupClosed && (group.hasBlocked || group.hasWorking) && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        group.hasBlocked ? "bg-warning" : "bg-success",
                      )}
                    />
                  )}
                  <ChevronRight
                    size={12}
                    aria-hidden="true"
                    className={cn(
                      "shrink-0 text-ink-tertiary opacity-0 transition-all duration-120 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100 motion-reduce:transition-none rtl:-scale-x-100",
                      !isGroupClosed && "rotate-90 rtl:-rotate-90",
                    )}
                  />
                </button>

                {!isGroupClosed &&
                  group.items.map((agent) => {
                    const isSelected = activeSelectedId === agent.id;
                    const rowTitle = compactSidebarRowTitle(
                      agent,
                      group.isScratch ? null : group.name,
                    );
                    const ageLabel = formatRelativeAge(agent.updatedAt);
                    const canClose = agent.source === "herdr";
                    return (
                      <div key={agent.id} className="group relative flex items-center">
                        <button
                          type="button"
                          data-sidebar-external-agent={agent.id}
                          aria-current={isSelected ? "page" : undefined}
                          onClick={() => openAgentInCenter(agent)}
                          className={cn(
                            "flex h-8 w-full min-w-0 items-center gap-2 rounded-lg ps-4 pe-2 text-start transition-colors duration-120 motion-reduce:transition-none",
                            SIMPLE_ROW_FOCUS,
                            canClose && "group-hover:pe-7 group-focus-within:pe-7 touch:pe-7",
                            isSelected ? rowSelectedSurface : "hover:bg-ink/[0.06]",
                          )}
                        >
                          <RowLeadMark agent={agent} />
                          <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-ink">
                            {rowTitle}
                          </span>
                          {ageLabel && (
                            <span
                              className={cn(
                                "shrink-0 text-[11px] leading-4 tabular-nums text-ink-tertiary",
                                canClose &&
                                  "group-hover:opacity-0 group-focus-within:opacity-0 touch:opacity-0",
                              )}
                            >
                              {ageLabel}
                            </span>
                          )}
                        </button>
                        {canClose && (
                          <button
                            type="button"
                            disabled={closingId === agent.id}
                            aria-label={t("externalAgents.closeTerminal")}
                            title={t("externalAgents.closeTerminal")}
                            onClick={(e) => void handleCloseRow(e, agent)}
                            className="absolute end-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity duration-120 hover:bg-ink/[0.08] hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus touch:opacity-100 disabled:opacity-30 motion-reduce:transition-none"
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            );
          })}

          {!q && (inactiveList.length > 0 || finishedHerdrCount > 0) && (
            <div className="mx-2 mt-0.5 flex flex-wrap items-center gap-2">
              {inactiveList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowInactive((v) => !v)}
                  className="inline-flex h-6 items-center rounded-md px-1.5 text-[12px] leading-4 tabular-nums text-ink-tertiary hover:bg-ink/[0.05] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {showInactive
                    ? t("externalAgents.sidebar.showLess")
                    : t("externalAgents.sidebar.showMore", { count: inactiveList.length })}
                </button>
              )}
              {showInactive && finishedHerdrCount > 0 && (
                <button
                  type="button"
                  disabled={pruning}
                  onClick={() => void handlePruneFinished()}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] leading-4 tabular-nums text-ink-tertiary hover:bg-ink/[0.05] hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-40"
                >
                  <Trash2 size={11} aria-hidden="true" />
                  <span>{t("externalAgents.pruneFinished", { count: finishedHerdrCount })}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {spawnOpen && typeof document !== "undefined" && (
        <SpawnExternalAgentDialog
          onClose={() => setSpawnOpen(false)}
          onSpawned={async (agent) => {
            setSpawnOpen(false);
            await refresh();
            if (agent) openAgentInCenter(agent);
          }}
        />
      )}
    </div>
  );
}
