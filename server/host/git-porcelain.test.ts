import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseGitPorcelainZ, treeStatusForChanges } from "./git-porcelain.ts";

describe("parseGitPorcelainZ", () => {
  it("groups records as VS Code's Source Control view does", () => {
    const out = ["MM both.ts", "A  added.ts", " D gone.ts", "?? new.ts", "UU clash.ts", "R  new-name.ts", "old-name.ts", " R moved.ts", "was.ts", "!! ignored.log", ""].join("\0");
    expect(parseGitPorcelainZ(out).changes).toEqual([
      { path: "both.ts", group: "index", status: "M" },
      { path: "both.ts", group: "workingTree", status: "M" },
      { path: "added.ts", group: "index", status: "A" },
      { path: "gone.ts", group: "workingTree", status: "D" },
      { path: "new.ts", group: "workingTree", status: "U" },
      { path: "clash.ts", group: "merge", status: "!" },
      { path: "new-name.ts", group: "index", status: "R", originalPath: "old-name.ts" },
      { path: "moved.ts", group: "workingTree", status: "R" },
    ]);
  });

  it("stops at the record limit", () => {
    const out = ["?? a", "?? b", "?? c", ""].join("\0");
    expect(parseGitPorcelainZ(out, 2)).toEqual({
      changes: [{ path: "a", group: "workingTree", status: "U" }, { path: "b", group: "workingTree", status: "U" }],
      truncated: true,
    });
  });

  it("reads a real repository and picks the working-tree letter for the file tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-porcelain-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
    try {
      git("init", "-q");
      writeFileSync(join(dir, "a.txt"), "1\n");
      writeFileSync(join(dir, "b.txt"), "1\n");
      git("add", ".");
      git("commit", "-qm", "init");
      writeFileSync(join(dir, "a.txt"), "2\n");
      git("add", "a.txt");
      rmSync(join(dir, "a.txt"));
      git("mv", "b.txt", "c.txt");
      writeFileSync(join(dir, "d.txt"), "new\n");
      const { changes } = parseGitPorcelainZ(git("status", "--porcelain=v1", "-z", "--untracked-files=all"));
      expect(changes).toEqual([
        { path: "a.txt", group: "index", status: "M" },
        { path: "a.txt", group: "workingTree", status: "D" },
        { path: "c.txt", group: "index", status: "R", originalPath: "b.txt" },
        { path: "d.txt", group: "workingTree", status: "U" },
      ]);
      expect(Object.fromEntries(treeStatusForChanges(changes))).toEqual({ "a.txt": "D", "c.txt": "R", "d.txt": "U" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
