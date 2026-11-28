import { useMemo, useRef, useState, type FormEvent } from "react";
import { Cpu, Plus, Sparkles, Terminal, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import {
  compareExternalAgents,
  formatAgentDisplay,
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
  type ExternalAgentMachine,
  type ExternalAgentRecord,
  type ExternalAgentSpawnProgram,
  type ExternalAgentSpawnResult,
} from "../../shared/external-agents";
import { Select } from "./Select";
import { rowSelectedSurface, rowSurface } from "./SidebarRowMarkers";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { SIMPLE_ROW_FOCUS } from "./SidebarSimpleTop";

const MAX_DEFAULT_ACTIVE = 8;

function AgentProgramIcon({ program, source }: { program: string; source: string }) {
  const lower = program.toLowerCase();
  if (source === "agy-desktop" || lower === "agy" || lower === "antigravity") {
    return <Sparkles size={16} aria-hidden="true" />;
  }
  if (lower === "claude" || lower === "claude-code" || lower === "codex") {
    return <Cpu size={16} aria-hidden="true" />;
  }
  return <Terminal size={16} aria-hidden="true" />;
}

function AgentCornerDot({ agent }: { agent: ExternalAgentRecord }) {
  if (agent.attention === "blocked") {
    return (
      <span
        aria-hidden="true"
        className="absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-panel bg-warning"
      />
    );
  }
  if (agent.attention === "working") {
    return (
      <span
        aria-hidden="true"
        className="absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-panel bg-success"
      />
    );
  }
  if (agent.unreadDone) {
    return (
      <span
        aria-hidden="true"
        className="absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-panel bg-accent"
      />
    );
  }
  return null;
}

function SpawnExternalAgentDialog({
  onClose,
  onSpawned,
}: {
  onClose: () => void;
  onSpawned: (agent?: ExternalAgentRecord) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const [spawnMachine, setSpawnMachine] = useState<ExternalAgentMachine>("wsl");
  const [spawnProgram, setSpawnProgram] = useState<ExternalAgentSpawnProgram>("claude");
  const [spawnCwd, setSpawnCwd] = useState("");
  const [spawnSpace, setSpawnSpace] = useState("");
  const [spawnTask, setSpawnTask] = useState("");
  const [spawning, setSpawning] = useState(false);
  const [spawnError, setSpawnError] = useState<string | null>(null);

  useModalDialog(dialogRef, () => {
    if (!spawning) onClose();
  });

  const handleSpawnSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (spawning) return;
    setSpawning(true);
    setSpawnError(null);
    try {
      const created = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          machine: spawnMachine,
          program: spawnProgram,
          ...(spawnCwd.trim() ? { cwd: spawnCwd.trim() } : {}),
          ...(spawnSpace.trim() ? { space: spawnSpace.trim(), name: spawnSpace.trim() } : {}),
          ...(spawnTask.trim() ? { task: spawnTask.trim() } : {}),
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
        if (e.target === e.currentTarget && !spawning) onClose();
      }}
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={(e) => void handleSpawnSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label={t("externalAgents.spawn.title")}
        className="ui-modal w-full max-w-[380px] p-5 outline-none"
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
              onChange={(e) => setSpawnMachine(e.target.value as ExternalAgentMachine)}
            >
              <option value="wsl">{t("externalAgents.filter.wsl")}</option>
              <option value="win32">{t("externalAgents.filter.win32")}</option>
            </Select>
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
            <span>{t("externalAgents.spawn.program")}</span>
            <Select
              size="sm"
              className="w-full"
              value={spawnProgram}
              onChange={(e) => setSpawnProgram(e.target.value as ExternalAgentSpawnProgram)}
            >
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="agy">Antigravity</option>
              <option value="shell">Shell</option>
            </Select>
          </label>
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
  const [showInactive, setShowInactive] = useState(false);
  const [spawnOpen, setSpawnOpen] = useState(false);

  const q = query.trim().toLowerCase();

  const { primaryList, inactiveList, sectionAttention } = useMemo(() => {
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
    return { primaryList: live, inactiveList: rest, sectionAttention: att };
  }, [agents, q, advanced, activeSelectedId]);

  if (density === "icons" || !available) return null;
  if (q && primaryList.length === 0 && inactiveList.length === 0) return null;

  const simpleRow = !advanced && density === "comfortable";
  const visibleRows = q || showInactive ? [...primaryList, ...inactiveList] : primaryList;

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

  return (
    <div
      data-sidebar-section-id="external-agents"
      className={cn("flex flex-col pt-2", advanced ? "gap-0.5" : "gap-1")}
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
        <>
          {visibleRows.map((agent) => {
            const display = formatAgentDisplay(agent, advanced);
            const isSelected = activeSelectedId === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                data-sidebar-external-agent={agent.id}
                aria-current={isSelected ? "page" : undefined}
                onClick={() => openAgentInCenter(agent)}
                className={cn(
                  "flex w-full items-center rounded-xl text-start transition-colors duration-150",
                  SIMPLE_ROW_FOCUS,
                  simpleRow
                    ? "gap-2.5 rounded-xl p-2 md:h-[54px] md:py-0"
                    : "gap-3 py-2 ps-2.5 pe-3",
                  "max-md:rounded-2xl max-md:py-2.5",
                  isSelected ? rowSelectedSurface : "hover:bg-ink/[0.06]",
                  simpleRow && rowSurface(isSelected),
                )}
              >
                <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-control/80 text-ink-secondary">
                  <AgentProgramIcon program={agent.program} source={agent.source} />
                  <AgentCornerDot agent={agent} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium leading-5 text-ink">
                    {display.title}
                  </span>
                  <span className="block truncate text-[13px] leading-[18px] text-ink-secondary">
                    {display.subtitle}
                  </span>
                </span>
              </button>
            );
          })}

          {!q && inactiveList.length > 0 && (
            <button
              type="button"
              onClick={() => setShowInactive((v) => !v)}
              className="mx-2 mt-0.5 inline-flex h-7 items-center self-start rounded-lg px-2 text-[12px] font-medium leading-4 tabular-nums text-ink-secondary hover:bg-ink/[0.05] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              {showInactive
                ? t("externalAgents.sidebar.showLess")
                : t("externalAgents.sidebar.showMore", { count: inactiveList.length })}
            </button>
          )}
        </>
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
