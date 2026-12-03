import type { HerdrGitChange, HerdrGitChangeStatus } from "../../shared/herdr-workspace-types.ts";

const MERGE_PAIRS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const INDEX_LETTERS: Record<string, HerdrGitChangeStatus> = { M: "M", A: "A", D: "D", R: "R", C: "C", T: "T" };
const WORKING_TREE_LETTERS: Record<string, HerdrGitChangeStatus> = { M: "M", D: "D", A: "A", R: "R", T: "T" };

/**
 * Groups `git status --porcelain=v1 -z` records the way VS Code's git extension does (1.10x
 * `repository.ts`): a conflict goes to Merge Changes, an index letter to Staged Changes, a
 * worktree letter or an untracked file to Changes. A partly staged file is in both groups.
 */
export function parseGitPorcelainZ(stdout: string, limit = Number.POSITIVE_INFINITY): { changes: HerdrGitChange[]; truncated: boolean } {
  const fields = stdout.split("\0");
  const changes: HerdrGitChange[] = [];
  let records = 0;
  for (let i = 0; i < fields.length; i++) {
    const rec = fields[i]!;
    if (rec.length < 4) continue;
    const x = rec[0]!, y = rec[1]!, path = rec.slice(3);
    const originalPath = x === "R" || x === "C" || y === "R" || y === "C" ? fields[++i] : undefined;
    if (records >= limit) return { changes, truncated: true };
    records++;
    if (x === "?" && y === "?") {
      changes.push({ path, group: "workingTree", status: "U" });
      continue;
    }
    if (x === "!" && y === "!") continue;
    if (MERGE_PAIRS.has(x + y)) {
      changes.push({ path, group: "merge", status: "!" });
      continue;
    }
    const indexStatus = INDEX_LETTERS[x];
    if (indexStatus) changes.push({ path, group: "index", status: indexStatus, ...(originalPath ? { originalPath } : {}) });
    const worktreeStatus = WORKING_TREE_LETTERS[y];
    if (worktreeStatus) changes.push({ path, group: "workingTree", status: worktreeStatus });
  }
  return { changes, truncated: false };
}

/** The one letter the file tree shows for a path, as VS Code's explorer decoration picks it. */
export function treeStatusForChanges(changes: readonly HerdrGitChange[]): Map<string, HerdrGitChangeStatus> {
  const marks = new Map<string, HerdrGitChangeStatus>();
  for (const change of changes) {
    if (change.group === "merge" || change.group === "workingTree" || !marks.has(change.path)) marks.set(change.path, change.status);
  }
  return marks;
}
