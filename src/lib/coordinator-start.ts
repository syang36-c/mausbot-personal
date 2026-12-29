import { agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { upsertWorkspaceSpace } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { TerminalModelChoice } from "../../shared/external-agents";
import { COORDINATOR_ENGINES, type CoordinatorEngine, type HerdrSpace } from "../../shared/herdr-workspace-types";

const ENGINE_KEY = "omb.sidebar.coordinatorEngine";

/** What a coordinator can run on, the AI picked last first, each under the name it is offered by: as the space's first, or in the place of the one it has. */
export function coordinatorChoices(replacing = false): { engine: CoordinatorEngine; label: string }[] {
  let last: string | null = null;
  try { last = localStorage.getItem(ENGINE_KEY); } catch { /* ignore */ }
  return [...COORDINATOR_ENGINES].sort((a, b) => Number(b === last) - Number(a === last))
    .map((engine) => ({ engine, label: `${t(replacing ? "externalAgents.handover.title" : "externalAgents.coordinator.name")} · ${agentBrandLabel(engine, "herdr")}` }));
}

/** The terminal a space just opened, which its folder's older ones must not hide. */
export function openedTerminal(space: HerdrSpace | undefined): string | null {
  const root = space?.tabs.find((tab) => tab.id === space.activeTabId)?.root;
  return root?.kind === "leaf" ? root.agentId ?? null : null;
}

/** Opens a coordinator in a folder's space, which is made when the folder has none. */
export async function startCoordinator(place: { id?: string; machine: string; cwd?: string }, engine: CoordinatorEngine, choice: TerminalModelChoice): Promise<HerdrSpace | undefined> {
  try { localStorage.setItem(ENGINE_KEY, engine); } catch { /* ignore */ }
  const { space } = await api<{ space?: HerdrSpace }>("/api/external-agents/spaces", {
    method: "POST", body: JSON.stringify({ machine: place.machine, ...(place.id ? { spaceId: place.id } : {}), ...(place.cwd ? { cwd: place.cwd } : {}), coordinator: engine, ...choice }),
  });
  if (space) upsertWorkspaceSpace(space);
  return space;
}
