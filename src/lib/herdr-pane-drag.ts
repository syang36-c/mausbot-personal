import type { DragEvent } from "react";
import type { ExternalAgentRecord } from "../../shared/external-agents";

export const HERDR_PANE_DRAG_TYPE = "application/x-openmausbot-herdr-pane";

let dragged: ExternalAgentRecord | null = null;

export function startHerdrPaneDrag(event: DragEvent, agent: ExternalAgentRecord): void {
  event.stopPropagation();
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(HERDR_PANE_DRAG_TYPE, agent.id);
  dragged = agent;
}

export function endHerdrPaneDrag(): void { dragged = null; }

/** The agent whose pane is being dragged; a drop target needs it before the drop, when the drag's data cannot be read. */
export function draggedHerdrPane(event: DragEvent): ExternalAgentRecord | null {
  return event.dataTransfer.types.includes(HERDR_PANE_DRAG_TYPE) ? dragged : null;
}
