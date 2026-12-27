import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FolderOpen, Server, X } from "lucide-react";
import { createPortal } from "react-dom";
import { ModelFields } from "@/components/herdr/ModelDialog";
import { Select } from "@/components/Select";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import {
  normalizeWorkspaceMachineBucket,
  upsertWorkspaceSpace, saveWorkspaceSpaceTabs,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import { api } from "@/state/store";
import type {
  ExternalAgentMachineInfo,
  ExternalAgentRecord,
  ExternalAgentSpawnResult,
  TerminalModelChoice,
} from "../../../shared/external-agents";
import { COORDINATOR_ENGINES, type HerdrLeafPane, type HerdrSpace, type HerdrTab } from "../../../shared/herdr-workspace-types";

interface TemplateSummary {
  name: string;
  command?: string;
  cwd?: string;
  space?: string;
}

export interface SpawnDialogPresets {
  machine?: string;
  cwd?: string;
  space?: string;
  program?: string;
  addMachine?: boolean;
}

const sameFolder = (a: string, b: string) => a.replace(/[\\/]+$/, "") === b.replace(/[\\/]+$/, "");

export function findSpawnTargetSpace(spaces: readonly HerdrSpace[], machine: string, name: string, cwd: string): HerdrSpace | undefined {
  const bucket = normalizeWorkspaceMachineBucket(machine);
  const onMachine = spaces.filter((s) => normalizeWorkspaceMachineBucket(s.machine) === bucket);
  const named = (s: HerdrSpace) => s.name === name || s.rawName === name;
  if (name) {
    return onMachine.find((s) => named(s) && Boolean(cwd && s.cwd) && sameFolder(s.cwd, cwd))
      ?? onMachine.find((s) => s.id === name || named(s));
  }
  if (cwd) return onMachine.find((s) => Boolean(s.cwd) && sameFolder(s.cwd, cwd));
  return onMachine.find((s) => s.name === "~" || s.cwd === "~");
}

export function SpawnExternalAgentDialog({
  presets,
  machines,
  spaces = [],
  onClose,
  onCompleted,
}: {
  presets: SpawnDialogPresets;
  machines: readonly ExternalAgentMachineInfo[];
  spaces?: readonly HerdrSpace[];
  onClose: () => void;
  onCompleted: (result: { agent?: ExternalAgentRecord; space?: HerdrSpace }) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const [spawnMachine, setSpawnMachine] = useState<string>(presets.machine ?? "wsl");
  // Default to "shell" (Screenshot 10: 默认应该新建所在位置的终端，而不是cc等)
  const [spawnChoice, setSpawnChoice] = useState<string>(presets.program ?? "shell");
  const [spawnCwd, setSpawnCwd] = useState(presets.cwd ?? "");
  const [spawnSpace, setSpawnSpace] = useState(presets.space ?? "");
  const [spawnModel, setSpawnModel] = useState<TerminalModelChoice>({});
  const [spawnTask, setSpawnTask] = useState("");
  const [spawnKeep, setSpawnKeep] = useState(true);
  const [spawning, setSpawning] = useState(false);
  const [spawnError, setSpawnError] = useState<string | null>(null);

  const [localMachines, setLocalMachines] = useState<ExternalAgentMachineInfo[]>([...machines]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [showAddMachine, setShowAddMachine] = useState(Boolean(presets.addMachine));
  const [newMachineName, setNewMachineName] = useState("");
  const [newMachineVia, setNewMachineVia] = useState("");
  const [connectingMachine, setConnectingMachine] = useState(false);

  useModalDialog(dialogRef, () => {
    if (!spawning && !connectingMachine) onClose();
  });

  useEffect(() => {
    let cancelled = false;
    void api<{ machines?: ExternalAgentMachineInfo[] }>("/api/external-agents/machines", { background: true })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.machines)) setLocalMachines(res.machines);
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
      { value: "win32", label: t("externalAgents.herdr.thisComputer") },
    ];
    const seen = new Set(["wsl", "win32", "local"]);
    for (const m of localMachines) {
      const name = String(m.name ?? "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      base.push({
        value: name,
        label: m.state && m.state !== "connected" ? `${name} (${m.state})` : name,
      });
    }
    return base;
  }, [localMachines]);

  const handleConnectMachine = async () => {
    const name = newMachineName.trim();
    const via = newMachineVia.trim();
    if (!name || connectingMachine) return;
    setConnectingMachine(true);
    setSpawnError(null);
    try {
      await api("/api/external-agents/machines", {
        method: "POST",
        body: JSON.stringify(via ? { action: "add", name, via } : { action: "connect", name }),
      });
      const res = await api<{ machines?: ExternalAgentMachineInfo[] }>("/api/external-agents/machines", {
        background: true,
      }).catch(() => null);
      if (Array.isArray(res?.machines)) setLocalMachines(res.machines);
      // Opened only to add a machine: done, and the sidebar lists it.
      if (presets.addMachine) {
        await onCompleted({});
        return;
      }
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

  const handlePickFolder = async () => {
    const picked = await pickProjectFolder(spawnMachine, spawnCwd);
    if (!picked) return;
    setSpawnMachine(picked.machine);
    setSpawnCwd(picked.cwd);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (spawning) return;
    setSpawning(true);
    setSpawnError(null);
    try {
      const isTemplate = spawnChoice.startsWith("tpl:");
      const templateName = isTemplate ? spawnChoice.slice(4) : undefined;
      const program = isTemplate ? "shell" : spawnChoice;
      const trimmedSpace = spawnSpace.trim();
      const trimmedCwd = spawnCwd.trim();

      const existingSpace = findSpawnTargetSpace(spaces, spawnMachine, trimmedSpace, trimmedCwd);

      // Launched from the spaces tab, a program always lands in a space: the one named or holding the folder, else a new one.
      if (!existingSpace && !templateName) {
        const res = (await api("/api/external-agents/spaces", {
          method: "POST",
          body: JSON.stringify({
            machine: spawnMachine,
            ...(trimmedSpace ? { name: trimmedSpace } : {}),
            ...(trimmedCwd ? { cwd: trimmedCwd } : {}),
            program,
            ...spawnModel,
            ...(spawnTask.trim() ? { task: spawnTask.trim() } : {}),
          }),
        })) as { space?: HerdrSpace };
        if (res?.space) upsertWorkspaceSpace(res.space);
        await onCompleted({ space: res?.space });
        return;
      }

      const created = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          source: "herdr",
          ...(spawnMachine === "wsl" || spawnMachine === "win32"
            ? { machine: spawnMachine }
            : { machine: "wsl", on: spawnMachine }),
          program,
          ...spawnModel,
          ...(templateName ? { template: templateName } : {}),
          ...(trimmedCwd || (existingSpace?.cwd && existingSpace.cwd !== "~") ? { cwd: trimmedCwd || existingSpace?.cwd } : {}),
          ...(existingSpace?.id ? { space: existingSpace.id } : trimmedSpace ? { space: trimmedSpace } : {}),
          ...(spawnTask.trim() ? { task: spawnTask.trim() } : {}),
          keep: spawnKeep,
        }),
      })) as ExternalAgentSpawnResult;

      if (existingSpace && created?.agent?.source === "herdr") {
        const newLeaf: HerdrLeafPane = {
          kind: "leaf",
          id: `pane-${Date.now().toString(36)}`,
          terminalId: created.agent.terminalId,
          agentId: created.agent.id,
          viewMode: "terminal",
        };
        const newTab: HerdrTab = {
          id: `tab-${Date.now().toString(36)}`,
          title: created.agent.title || program,
          named: false,
          root: newLeaf,
        };
        const space = await saveWorkspaceSpaceTabs(existingSpace, [...existingSpace.tabs, newTab], newTab.id);
        await onCompleted({ agent: created.agent, space });
        return;
      }

      await onCompleted({ agent: created?.agent });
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
        onSubmit={(e) => void handleSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label={t("externalAgents.spawn.title")}
        className="ui-modal max-h-full w-full max-w-[400px] overflow-y-auto p-5 outline-none"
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
          <div role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
            {spawnError}
          </div>
        )}

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              <span className="font-medium">{t("externalAgents.spawn.machine")}</span>
              <Select
                size="sm"
                className="w-full"
                value={spawnMachine}
                onChange={(e) => { setSpawnMachine(e.target.value); setSpawnModel({}); }}
              >
                {machineOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </label>

            <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">
              <span className="font-medium">{t("externalAgents.spawn.template")}</span>
              <Select
                size="sm"
                className="w-full"
                value={spawnChoice}
                onChange={(e) => {
                  const next = e.target.value;
                  setSpawnChoice(next);
                  setSpawnModel({});
                  if (next.startsWith("tpl:")) {
                    const found = templates.find((item) => item.name === next.slice(4));
                    if (found?.cwd && !spawnCwd) setSpawnCwd(found.cwd);
                    if (found?.space && !spawnSpace) setSpawnSpace(found.space);
                  }
                }}
              >
                <option value="shell">Shell</option>
                <option value="claude">Claude Code</option>
                <option value="codex">Codex</option>
                <option value="gemini">Gemini CLI</option>
                <option value="agy">Antigravity</option>
                {templates.map((tpl) => (
                  <option key={`tpl:${tpl.name}`} value={`tpl:${tpl.name}`}>
                    {tpl.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {(COORDINATOR_ENGINES as readonly string[]).includes(spawnChoice) && <ModelFields machine={spawnMachine} program={spawnChoice} value={spawnModel} unset={t("model.effort.default")} onChange={setSpawnModel} />}

          <div>
            <button
              type="button"
              onClick={() => setShowAddMachine((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] text-ink-secondary hover:text-ink"
            >
              <Server size={12} aria-hidden="true" />
              <span>{t("externalAgents.spawn.addMachineToggle")}</span>
            </button>
            {showAddMachine && (
              <div className="mt-2 space-y-2 rounded-lg border border-hairline bg-raised/50 p-2.5">
                <input
                  type="text"
                  dir="auto"
                  value={newMachineName}
                  onChange={(e) => setNewMachineName(e.target.value)}
                  placeholder={t("externalAgents.spawn.machineName")}
                  className="ui-field h-8 text-[12px]"
                />
                <input
                  type="text"
                  dir="auto"
                  value={newMachineVia}
                  onChange={(e) => setNewMachineVia(e.target.value)}
                  placeholder={t("externalAgents.spawn.machineViaPlaceholder")}
                  className="ui-field h-8 font-mono text-[11px]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!newMachineName.trim() || connectingMachine}
                    onClick={() => void handleConnectMachine()}
                    className="rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {t("externalAgents.spawn.machineConnectBtn")}
                  </button>
                </div>
              </div>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
              {t("externalAgents.spawn.cwd")}
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                dir="auto"
                value={spawnCwd}
                onChange={(e) => setSpawnCwd(e.target.value)}
                placeholder={t("externalAgents.spawn.cwdPlaceholder")}
                className="ui-field h-9 min-w-0 flex-1 font-mono text-[12px]"
              />
              {canPickProjectFolder() && (spawnMachine === "wsl" || spawnMachine === "win32") && (
                <button type="button" onClick={() => void handlePickFolder()} className="ui-button ui-button-outline h-9 shrink-0 gap-1.5 px-2.5 text-[12px]">
                  <FolderOpen size={13} aria-hidden="true" />
                  <span>{t("externalAgents.chooseFolder")}</span>
                </button>
              )}
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
              {t("externalAgents.spawn.space")}
            </span>
            <input
              type="text"
              dir="auto"
              value={spawnSpace}
              onChange={(e) => setSpawnSpace(e.target.value)}
              placeholder={t("externalAgents.spawn.spacePlaceholder")}
              className="ui-field h-9 text-[13px]"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
              {t("externalAgents.spawn.task")}
            </span>
            <textarea
              rows={2}
              dir="auto"
              value={spawnTask}
              onChange={(e) => setSpawnTask(e.target.value)}
              placeholder={t("externalAgents.spawn.taskPlaceholder")}
              className="ui-field min-h-[58px] resize-y py-2 text-[13px]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-hairline/70 bg-raised/40 px-3 py-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-ink">{t("externalAgents.keepToggle")}</div>
              <div className="text-[11px] text-ink-tertiary">{t("externalAgents.keepHint")}</div>
            </div>
            <input
              type="checkbox"
              checked={spawnKeep}
              onChange={(e) => setSpawnKeep(e.target.checked)}
              className="size-4 accent-ink"
            />
          </label>
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={spawning}
            onClick={onClose}
            className="ui-button ui-button-outline h-8 px-3 text-[13px]"
          >
            {t("externalAgents.spawn.cancel")}
          </button>
          <button
            type="submit"
            disabled={spawning}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-ink px-3.5 text-[13px] font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {spawning ? t("externalAgents.spawn.starting") : t("externalAgents.spawn.submit")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
