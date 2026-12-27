import { api } from "@/state/api";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import {
  collectHerdrLeafPanes, findHerdrPane, minimizeHerdrPane, removeHerdrPane, splitHerdrPane, updateHerdrSplitRatio,
  type HerdrLeafPane, type HerdrPaneNode, type HerdrSpace, type HerdrTab, type HerdrWorkspaceSnapshot,
} from "../../shared/herdr-workspace-types";

/** An id in the form the server gives it back, so that a change made while the last one is being saved finds what that one added. */
export const newLayoutId = (space: Pick<HerdrSpace, "id"> | null, kind: "tab" | "pane" | "split"): string =>
  `${space?.id.slice(0, space.id.lastIndexOf("/") + 1) ?? ""}${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const newTerminalPane = (space: HerdrSpace | null, agent: ExternalAgentRecord): HerdrLeafPane =>
  ({ kind: "leaf", id: newLayoutId(space, "pane"), terminalId: agent.terminalId, agentId: agent.id, viewMode: "terminal" });

export const newTerminalTab = (space: HerdrSpace | null, agent: ExternalAgentRecord): HerdrTab =>
  ({ id: newLayoutId(space, "tab"), title: agent.title || agent.program, named: false, root: newTerminalPane(space, agent) });

const ZOOM_KEY = "openmausbot.paneZoom.v1";

/** Which pane each tab shows alone, in this window and the next time it opens. */
export function readZoomedPanes(): Readonly<Record<string, string>> {
  try { return JSON.parse(localStorage.getItem(ZOOM_KEY) ?? "{}") ?? {}; } catch { return {}; }
}

export function keepZoomedPanes(zoomed: Readonly<Record<string, string>>): void {
  try { localStorage.setItem(ZOOM_KEY, JSON.stringify(zoomed)); } catch { /* shown so until the window closes */ }
}

/** The tabs' structure alone: what else a saved layout is read back with, such as titles, no layout change touches. */
const structure = (tabs: readonly HerdrTab[]): string => JSON.stringify(tabs.map(({ id, root }) => [id, root]),
  (key, value) => key === "viewMode" || key === "agentId" ? undefined : key === "ratio" ? value.toFixed(6) : value);

function replayTabs(before: HerdrTab[], after: HerdrTab[], current: HerdrTab[]): HerdrTab[] {
  const tabs = current.flatMap(tab => {
    const base = before.find(t => t.id === tab.id);
    if (!base) return [tab];
    const next = after.find(t => t.id === tab.id);
    let root: HerdrPaneNode | null = tab.root;
    for (const leaf of collectHerdrLeafPanes(base.root)) {
      if (root && (!next || !findHerdrPane(next.root, leaf.id))) root = removeHerdrPane(root, leaf.id);
    }
    if (!root) return [];
    for (const { id, minimized } of next ? collectHerdrLeafPanes(next.root) : []) {
      const old = findHerdrPane(base.root, id);
      if (old?.kind === "leaf" && old.minimized !== minimized) [{ root }] = minimizeHerdrPane([{ ...tab, root }], id, Boolean(minimized)) as [HerdrTab];
    }
    function replay(node: HerdrPaneNode) {
      if (!root || node.kind === "leaf") return;
      const old = findHerdrPane(base!.root, node.id);
      if (old?.kind === "split" && old.ratio !== node.ratio) root = updateHerdrSplitRatio(root, node.id, node.ratio);
      for (const [leaf, beside, before] of [[node.first, node.second, true], [node.second, node.first, false]] as const) {
        if (leaf.kind !== "leaf" || findHerdrPane(base!.root, leaf.id) || findHerdrPane(root, leaf.id)) continue;
        const anchor = findHerdrPane(root, beside.id) ?? collectHerdrLeafPanes(root).at(-1)!;
        root = splitHerdrPane(root, anchor.id, node.direction, leaf, node.id, before);
      }
      replay(node.first);
      replay(node.second);
    }
    if (next) replay(next.root);
    return [{ ...tab, root }];
  });
  return [...tabs, ...after.filter(t => !before.some(b => b.id === t.id) && !current.some(c => c.id === t.id))];
}

export async function saveHerdrLayout(space: HerdrSpace, tabs: HerdrTab[], activeTabId?: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await api<{ space: HerdrSpace }>(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
        method: "PUT", body: JSON.stringify({ version: space.version, tabs, activeTabId }), background: true,
      });
      return result.space;
    } catch (err) {
      if ((err as { status?: number }).status !== 409 || attempt >= 2) throw err;
      const latest = await api<HerdrWorkspaceSnapshot>("/api/external-agents/spaces", { background: true });
      const current = latest.spaces.find(s => s.id === space.id);
      if (!current) throw err;
      if (structure(current.tabs) !== structure(space.tabs)) tabs = replayTabs(space.tabs, tabs, current.tabs);
      space = current;
    }
  }
}
