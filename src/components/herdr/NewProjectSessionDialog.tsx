import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Bot as BotIcon, FolderGit2, FolderOpen, Sparkles, Terminal, X } from "lucide-react";
import { createPortal } from "react-dom";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import { Select } from "@/components/Select";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { BotCreationDraft } from "@/lib/bot-creation-draft";
import { cn } from "@/lib/cn";
import { createConfiguredBot } from "@/lib/create-configured-bot";
import {
  clearWorkspaceSelection,
  discoverKnownProjects,
  selectExternalAgent,
  selectWorkspaceSpace,
  setBotsSubFilter,
  setSidebarWorkspaceMode,
  upsertWorkspaceSpace,
  useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import {
  announceNewBot,
  freeName,
  startingTemplate,
  type BotDefaultsAnswer,
} from "@/lib/new-bot";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBot } from "@/state/thread-navigation";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type {
  ExternalAgentRecord,
  ExternalAgentSpawnResult,
} from "../../../shared/external-agents";
import type {
  HerdrLeafPane,
  HerdrProjectContextResponse,
  HerdrSpace,
  HerdrTab,
} from "../../../shared/herdr-workspace-types";

export type ProjectLaunchKind = "bot" | "agy" | "codex" | "claude" | "shell";

export interface NewProjectSessionDialogProps {
  initialKind?: ProjectLaunchKind;
  initialCwd?: string;
  initialMachine?: string;
  initialName?: string;
  onClose: () => void;
  onOpened?: () => void;
}

export function NewProjectSessionDialog({
  initialKind = "bot",
  initialCwd,
  initialMachine,
  initialName,
  onClose,
  onOpened,
}: NewProjectSessionDialogProps) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const dispatch = useStoreDispatch();
  const bots = useStoreSelector((s) => s.bots);
  const showThreads = useShowThreads();
  const { agents, spaces, refresh } = useExternalAgentsStore();

  const knownProjects = useMemo(
    () => discoverKnownProjects(spaces, agents),
    [spaces, agents],
  );

  const initialMatch = useMemo(() => {
    if (initialCwd) {
      const found = knownProjects.find((p) => p.cwd === initialCwd);
      if (found) return found.key;
      return "__custom__";
    }
    return knownProjects[0]?.key ?? "__custom__";
  }, [initialCwd, knownProjects]);

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(initialMatch);
  const [customMachine, setCustomMachine] = useState<string>(initialMachine ?? "wsl");
  const [customCwd, setCustomCwd] = useState<string>(initialCwd ?? "");
  const [launchKind, setLaunchKind] = useState<ProjectLaunchKind>(initialKind);
  const [botName, setBotName] = useState<string>(initialName ?? "");
  const [botNameTouched, setBotNameTouched] = useState<boolean>(Boolean(initialName));
  const [inheritSkills, setInheritSkills] = useState<boolean>(true);
  const [inheritContext, setInheritContext] = useState<boolean>(true);
  const [initialTask, setInitialTask] = useState<string>("");

  const [projectCtx, setProjectCtx] = useState<HerdrProjectContextResponse | null>(null);
  const [loadingCtx, setLoadingCtx] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useModalDialog(dialogRef, () => {
    if (!submitting) onClose();
  });

  const activeProject = useMemo(() => {
    if (selectedProjectKey !== "__custom__") {
      const found = knownProjects.find((p) => p.key === selectedProjectKey);
      if (found) return { machine: found.machine, cwd: found.cwd, name: found.name };
    }
    const trimmed = customCwd.trim();
    const leaf = trimmed.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "Project";
    return { machine: customMachine, cwd: trimmed, name: leaf };
  }, [selectedProjectKey, knownProjects, customMachine, customCwd]);

  useEffect(() => {
    if (!botNameTouched && activeProject.name) {
      setBotName(freeName(activeProject.name, bots));
    }
  }, [activeProject.name, botNameTouched, bots]);

  useEffect(() => {
    const cwd = activeProject.cwd.trim();
    if (!cwd || cwd === "~") {
      setProjectCtx(null);
      return;
    }
    let cancelled = false;
    setLoadingCtx(true);
    const q = new URLSearchParams({ cwd, machine: activeProject.machine });
    void api<HerdrProjectContextResponse>(
      `/api/external-agents/project-context?${q.toString()}`,
      { background: true },
    )
      .then((res) => {
        if (!cancelled && res) setProjectCtx(res);
      })
      .catch(() => {
        if (!cancelled) setProjectCtx(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCtx(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject.cwd, activeProject.machine]);

  const handlePickFolder = async () => {
    const picked = await pickProjectFolder(customMachine);
    if (!picked) return;
    setCustomMachine(picked.machine);
    setCustomCwd(picked.cwd);
    setSelectedProjectKey("__custom__");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cwd = activeProject.cwd.trim();
    if (!cwd && launchKind === "bot") {
      setError(t("externalAgents.projectDialog.cwdRequired"));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (launchKind === "bot") {
        const defaultsAns = await api<BotDefaultsAnswer>("/api/bot-defaults");
        const template = startingTemplate(defaultsAns, true);
        const finalName = freeName((botName.trim() || activeProject.name || "Project Bot"), bots);
        template.profile.name = finalName;
        template.profile.computer = "local";
        template.profile.cwd = projectCtx?.winPath || cwd;
        template.profile.title = activeProject.name;
        if (template.profile.approvalMode === "auto") {
          template.profile.approvalMode = "ask";
        }
        if (inheritContext && projectCtx?.instructionText) {
          const existingMem = template.memory["MEMORY.md"]?.trim() || "";
          const header = `# Project Workspace: ${activeProject.name}\n- Directory: \`${projectCtx.winPath || cwd}\` (${activeProject.machine})\n\n${projectCtx.instructionText}`;
          template.memory["MEMORY.md"] = existingMem ? `${existingMem}\n\n${header}` : header;
        }
        if (inheritSkills && projectCtx?.skills.length) {
          const existingNames = new Set(template.skills.map((s) => s.name.toLowerCase()));
          for (const sk of projectCtx.skills) {
            if (existingNames.has(sk.name.toLowerCase())) continue;
            existingNames.add(sk.name.toLowerCase());
            template.skills.push({
              name: sk.name,
              description: sk.description,
              source: "project",
              text: sk.text,
              enabled: true,
              warnings: [],
            });
          }
        }
        const draft = new BotCreationDraft(template, () => {}, api);
        const created = await createConfiguredBot(draft, api);
        clearWorkspaceSelection();
        setSidebarWorkspaceMode("bots");
        setBotsSubFilter("bots");
        dispatch({ type: "showChat" });
        announceNewBot(dispatch, created.bot, created.warnings, {
          showThreads,
          source: "template",
          paused: created.paused,
        });
        openBot(dispatch, created.bot, showThreads);
        onClose();
        onOpened?.();
        return;
      }

      if (launchKind === "agy") {
        const spawned = (await api("/api/external-agents/spawn", {
          method: "POST",
          body: JSON.stringify({
            source: "agy-desktop",
            machine: activeProject.machine === "win32" ? "win32" : "wsl",
            program: "agy",
            ...(cwd ? { cwd } : {}),
            ...(initialTask.trim() ? { task: initialTask.trim() } : {}),
          }),
        })) as ExternalAgentSpawnResult;
        await refresh();
        dispatch({ type: "showChat" });
        if (spawned?.agent?.id) {
          selectExternalAgent(spawned.agent.id);
        }
        onClose();
        onOpened?.();
        return;
      }

      // Codex / Claude / Shell inside a Herdr Workspace Space
      const existingSpace = spaces.find(
        (s) =>
          s.machine === activeProject.machine &&
          Boolean(cwd) &&
          s.cwd.replace(/[\\/]+$/, "") === cwd.replace(/[\\/]+$/, ""),
      );

      if (!existingSpace) {
        const spaceRes = (await api("/api/external-agents/spaces", {
          method: "POST",
          body: JSON.stringify({
            machine: activeProject.machine,
            ...(activeProject.name ? { name: activeProject.name } : {}),
            ...(cwd ? { cwd } : {}),
            program: launchKind,
            ...(initialTask.trim() ? { task: initialTask.trim() } : {}),
          }),
        })) as { space?: HerdrSpace };
        if (spaceRes?.space) {
          upsertWorkspaceSpace(spaceRes.space);
          await refresh();
          dispatch({ type: "showChat" });
          selectWorkspaceSpace(spaceRes.space.id, null);
        }
        onClose();
        onOpened?.();
        return;
      }

      const spawned = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          machine: activeProject.machine === "win32" ? "win32" : "wsl",
          program: launchKind,
          cwd: existingSpace.cwd || cwd,
          space: existingSpace.id,
          ...(initialTask.trim() ? { task: initialTask.trim() } : {}),
          keep: true,
        }),
      })) as ExternalAgentSpawnResult;

      const agent: ExternalAgentRecord | undefined = spawned?.agent;
      if (agent) {
        const newLeaf: HerdrLeafPane = {
          kind: "leaf",
          id: `pane-${Date.now().toString(36)}`,
          terminalId: agent.terminalId,
          agentId: agent.id,
          viewMode: "terminal",
        };
        const newTab: HerdrTab = {
          id: `tab-${Date.now().toString(36)}`,
          title: agent.title || launchKind,
          root: newLeaf,
        };
        const nextTabs = [...existingSpace.tabs, newTab];
        const optimistic: HerdrSpace = { ...existingSpace, tabs: nextTabs, activeTabId: newTab.id };
        upsertWorkspaceSpace(optimistic);
        void api(`/api/external-agents/spaces/${encodeURIComponent(existingSpace.id)}`, {
          method: "PUT",
          body: JSON.stringify({ tabs: nextTabs, activeTabId: newTab.id }),
          background: true,
        }).catch(() => {});
        await refresh();
        dispatch({ type: "showChat" });
        selectWorkspaceSpace(existingSpace.id, agent.id);
      }
      onClose();
      onOpened?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const kindCards: ReadonlyArray<{ id: ProjectLaunchKind; label: string; program?: string; source?: string }> = [
    { id: "bot", label: t("externalAgents.projectDialog.kindBot") },
    { id: "agy", label: "Antigravity", program: "agy", source: "agy-desktop" },
    { id: "codex", label: "Codex", program: "codex", source: "codex-standalone" },
    { id: "claude", label: "Claude Code", program: "claude", source: "claude-standalone" },
    { id: "shell", label: "Shell", program: "shell", source: "herdr" },
  ];

  return createPortal(
    <div
      className="ui-scrim fixed inset-0 z-[75] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={(e) => void handleSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label={t("externalAgents.projectDialog.title")}
        className="ui-modal w-full max-w-[460px] p-5 outline-none"
      >
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderGit2 size={17} className="text-ink-secondary" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold leading-5 text-ink">
              {t("externalAgents.projectDialog.title")}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t("externalAgents.spawn.cancel")}
            className="ui-icon-button size-7 min-h-0 rounded-md p-1"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
            {error}
          </div>
        )}

        <div className="space-y-3.5">
          {/* 1. Launch Target Type */}
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">
              {t("externalAgents.projectDialog.chooseTarget")}
            </span>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {kindCards.map((card) => {
                const selected = launchKind === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setLaunchKind(card.id)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[12px] font-medium transition-colors",
                      selected
                        ? "border-ink bg-raised text-ink shadow-2xs"
                        : "border-hairline bg-card text-ink-secondary hover:bg-raised/60 hover:text-ink",
                    )}
                  >
                    {card.id === "bot" ? (
                      <BotIcon size={15} aria-hidden="true" />
                    ) : card.id === "shell" ? (
                      <Terminal size={15} aria-hidden="true" />
                    ) : (
                      <AgentBrandIcon program={card.program} source={card.source} size={15} />
                    )}
                    <span className="w-full truncate text-center">{card.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Discovered Project Location Picker */}
          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
              {t("externalAgents.projectDialog.location")}
            </span>
            <div className="flex gap-2">
              <Select
                size="sm"
                className="min-w-0 flex-1"
                value={selectedProjectKey}
                onChange={(e) => setSelectedProjectKey(e.target.value)}
              >
                {knownProjects.map((proj) => (
                  <option key={proj.key} value={proj.key}>
                    {proj.name} ({proj.machine} · {proj.cwd})
                  </option>
                ))}
                <option value="__custom__">{t("externalAgents.projectDialog.customLocation")}</option>
              </Select>
              {canPickProjectFolder() && (
                <button type="button" onClick={() => void handlePickFolder()} className="ui-button ui-button-outline h-8 shrink-0 gap-1.5 px-2.5 text-[12px]">
                  <FolderOpen size={13} aria-hidden="true" />
                  <span>{t("externalAgents.chooseFolder")}</span>
                </button>
              )}
            </div>
          </label>

          {selectedProjectKey === "__custom__" && (
            <div className="grid grid-cols-[110px_1fr] gap-2">
              <Select
                size="sm"
                className="w-full"
                value={customMachine}
                onChange={(e) => setCustomMachine(e.target.value)}
              >
                <option value="wsl">WSL</option>
                <option value="win32">{t("externalAgents.herdr.thisComputer")}</option>
              </Select>
              <input
                type="text"
                dir="auto"
                value={customCwd}
                onChange={(e) => setCustomCwd(e.target.value)}
                placeholder="/home/yangshuo/project/..."
                className="ui-field h-8 font-mono text-[12px]"
              />
            </div>
          )}

          {/* 3. Discovered Skills & Context Preview */}
          {(loadingCtx || projectCtx) && (
            <div className="rounded-lg border border-hairline/80 bg-raised/40 p-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  <Sparkles size={13} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.projectDialog.discoveredAssets")}</span>
                </span>
                {loadingCtx && <span className="text-[11px] text-ink-tertiary">{t("externalAgents.loading")}</span>}
              </div>

              {projectCtx && (
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {projectCtx.contextFiles.map((f) => (
                      <span key={f} className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary border border-hairline/60">
                        {f}
                      </span>
                    ))}
                    {projectCtx.hasMcpJson && (
                      <span className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary border border-hairline/60">
                        .mcp.json
                      </span>
                    )}
                    {projectCtx.skills.slice(0, 8).map((sk) => (
                      <span key={sk.name} className="rounded bg-card px-1.5 py-0.5 text-[11px] text-ink border border-hairline/60">
                        ⚡ {sk.name}
                      </span>
                    ))}
                    {projectCtx.skills.length > 8 && (
                      <span className="px-1 py-0.5 text-[11px] text-ink-tertiary">
                        +{projectCtx.skills.length - 8} skills
                      </span>
                    )}
                    {projectCtx.contextFiles.length === 0 && projectCtx.skills.length === 0 && (
                      <span className="text-[11px] text-ink-tertiary">
                        {t("externalAgents.projectDialog.noAssetsFound")}
                      </span>
                    )}
                  </div>

                  {launchKind === "bot" && (projectCtx.contextFiles.length > 0 || projectCtx.skills.length > 0) && (
                    <div className="flex flex-wrap gap-3 pt-0.5 text-[12px] text-ink-secondary">
                      {projectCtx.contextFiles.length > 0 && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={inheritContext}
                            onChange={(e) => setInheritContext(e.target.checked)}
                            className="size-3.5 accent-ink"
                          />
                          <span>{t("externalAgents.projectDialog.inheritContext")}</span>
                        </label>
                      )}
                      {projectCtx.skills.length > 0 && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={inheritSkills}
                            onChange={(e) => setInheritSkills(e.target.checked)}
                            className="size-3.5 accent-ink"
                          />
                          <span>
                            {t("externalAgents.projectDialog.inheritSkills", { count: projectCtx.skills.length })}
                          </span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {launchKind === "bot" ? (
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
                {t("externalAgents.projectDialog.botName")}
              </span>
              <input
                type="text"
                dir="auto"
                value={botName}
                onChange={(e) => {
                  setBotNameTouched(true);
                  setBotName(e.target.value);
                }}
                placeholder={activeProject.name || "StoraGent"}
                className="ui-field h-9 text-[13px]"
              />
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-secondary">
                {t("externalAgents.spawn.task")}
              </span>
              <textarea
                rows={2}
                dir="auto"
                value={initialTask}
                onChange={(e) => setInitialTask(e.target.value)}
                placeholder={t("externalAgents.spawn.taskPlaceholder")}
                className="ui-field min-h-[58px] resize-y py-2 text-[13px]"
              />
            </label>
          )}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="ui-button ui-button-outline h-8 px-3 text-[13px]"
          >
            {t("externalAgents.spawn.cancel")}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-ink px-3.5 text-[13px] font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting
              ? t("externalAgents.spawn.starting")
              : launchKind === "bot"
                ? t("externalAgents.projectDialog.createBotBtn")
                : t("externalAgents.spawn.submit")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
