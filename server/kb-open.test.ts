import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { KB_USER, commitKb, kbGit } from "./kb-git.ts";
import { openKb } from "./kb-open.ts";
import { sha256 } from "./kb-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

it("keeps what was opened and confirmed in one knowledge base out of another, and back again", () => {
  const data = mkdtempSync(join(tmpdir(), "omb-kbo-"));
  dirs.push(data);
  const fresh = openKb(data, join(data, "b")).heat.score("wiki/guide.md", 0);
  openKb(data, join(data, "a")).heat.confirmed("wiki/guide.md");
  expect(openKb(data, join(data, "b")).heat.score("wiki/guide.md", 0)).toBe(fresh);
  expect(openKb(data, join(data, "a")).heat.score("wiki/guide.md", 0)).toBeGreaterThan(fresh);
});

it("keeps each knowledge base's waiting proposals and pause to itself, from A to B and back to A", async () => {
  const data = mkdtempSync(join(tmpdir(), "omb-kbo-"));
  dirs.push(data);
  const [a, b] = [join(data, "a"), join(data, "b")];
  for (const root of [a, b]) {
    mkdirSync(join(root, "wiki"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(join(root, "wiki", "p.md"), "# P\n\n旧\n");
    await commitKb(kbGit(root), { author: KB_USER, subject: "p", paths: ["wiki/p.md"] });
  }
  const before = readFileSync(join(a, "wiki", "p.md"), "utf8");
  const inA = openKb(data, a).review;
  await inA.submit("n1", [{ kind: "rewrite", path: "wiki/p.md", beforeHash: sha256(before), after: "# P\n\n新\n", reason: "r" }]);
  inA.setPaused(true);
  const inB = openKb(data, b).review;
  expect([inB.list(), inB.paused()]).toEqual([[], false]);
  const again = openKb(data, a).review;
  expect(again.list().map((item) => item.path)).toEqual(["wiki/p.md"]);
  expect(again.paused()).toBe(true);
});
