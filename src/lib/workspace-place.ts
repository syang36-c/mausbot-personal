/** The space and terminal open in the main area, kept so that the app opens there again. */
export interface WorkspacePlace { spaceId: string | null; agentId: string | null }

/** Open in place of a space while there is none. */
export const NO_SPACE = "none";
/** Asks the sidebar for its menu of new spaces; `detail` is where to put it. */
export const NEW_SPACE_MENU = "omb:new-space-menu";

const KEY = "omb.sidebar.workspacePlace";
const id = (value: unknown) => (typeof value === "string" && value ? value : null);

export function readWorkspacePlace(): WorkspacePlace {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { spaceId: id(kept?.spaceId), agentId: id(kept?.agentId) };
  } catch {
    return { spaceId: null, agentId: null };
  }
}

export function keepWorkspacePlace(place: WorkspacePlace): void {
  try {
    const next = JSON.stringify(place);
    if (localStorage.getItem(KEY) !== next) localStorage.setItem(KEY, next);
  } catch { /* the app then opens on its bots */ }
}

export type SidebarWorkspaceMode = "bots" | "sessions" | "workspace";
const MODE_KEY = "omb.sidebar.workspaceMode";

export function readSidebarMode(): SidebarWorkspaceMode {
  try {
    const kept = localStorage.getItem(MODE_KEY);
    if (kept === "workspace" || kept === "sessions") return kept;
  } catch { /* starts on the bots */ }
  return "bots";
}

export function keepSidebarMode(mode: SidebarWorkspaceMode): void {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* the app then opens on its bots */ }
}
