import { useState } from "react";
import { AlertCircle } from "lucide-react";
import { openedTerminal, startCoordinator } from "@/lib/coordinator-start";
import { resolveSpaceForAgent, selectWorkspaceSpace, useExternalAgentsStore } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { moveTerminalDraft } from "@/lib/terminal-composer";
import { externalAgentMachineName, type ExternalAgentRecord } from "../../../shared/external-agents";
import { COORDINATOR_ENGINES, type CoordinatorEngine } from "../../../shared/herdr-workspace-types";
import { agentBrandLabel } from "./AgentBrandIcon";

/** Says that a coordinator's AI has ended, and starts another in its place with what is still in the message box. */
export function CoordinatorDown({ agent, cwd }: { agent: ExternalAgentRecord; cwd: string }) {
  const { agents, spaces, refresh } = useExternalAgentsStore();
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const restart = async (coordinator: CoordinatorEngine) => {
    setStarting(true);
    setFailed(null);
    try {
      const spaceId = resolveSpaceForAgent(agent, spaces)?.id ?? agent.space;
      const space = await startCoordinator({ ...(spaceId ? { id: spaceId } : {}), machine: externalAgentMachineName(agent), cwd }, coordinator, agent.coordinatorEngine ? { model: agent.chosenModel?.model, effort: agent.chosenModel?.effort } : {});
      if (!space) return;
      const started = openedTerminal(space);
      if (started) moveTerminalDraft(agent.id, started);
      await refresh();
      selectWorkspaceSpace(space.id, started);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  };

  if (agents.some((each) => each.successorOf === agent.id)) return null;
  const engines = agent.coordinatorEngine ? [agent.coordinatorEngine] : COORDINATOR_ENGINES;
  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-edge bg-warning/10 px-4 py-2.5 text-[13px] leading-[18px] text-ink">
      <AlertCircle size={16} className="shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-48 flex-1 break-words">
        <p>{t(agent.program === "shell" ? "externalAgents.coordinator.down.shell" : "externalAgents.coordinator.down.exited")}</p>
        {failed && <p className="text-danger">{failed}</p>}
      </div>
      {engines.map((engine) => (
        <button key={engine} type="button" disabled={starting} onClick={() => void restart(engine)} className="ui-button ui-button-sm ui-button-pill ui-button-primary">
          {engines.length === 1 ? t("externalAgents.coordinator.down.restart") : t("externalAgents.coordinator.down.restartWith", { name: agentBrandLabel(engine) })}
        </button>
      ))}
    </div>
  );
}
