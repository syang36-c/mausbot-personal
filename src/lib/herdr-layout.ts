import { api } from "@/state/api";
import {
  collectHerdrLeafPanes, findHerdrPane, removeHerdrPane, splitHerdrPane, updateHerdrSplitRatio,
  type HerdrPaneNode, type HerdrSpace, type HerdrTab, type HerdrWorkspaceSnapshot,
} from "../../shared/herdr-workspace-types";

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
      tabs = replayTabs(space.tabs, tabs, current.tabs);
      space = current;
    }
  }
}
