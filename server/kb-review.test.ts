import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { KB_NIGHTLY, KB_USER, commitKb, kbGit } from "./kb-git.ts";
import { createKbReview, type KbProposal } from "./kb-review.ts";
import { createKbStore, sha256 } from "./kb-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 3, 3, 10);

function setup() {
  const base = mkdtempSync(join(tmpdir(), "omb-kbr-"));
  dirs.push(base);
  const root = join(base, "kb");
  mkdirSync(root);
  const sh = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  sh("init", "-q");
  // A real knowledge base carries this from its template; it is what keeps line endings as written on Windows.
  writeFileSync(join(root, ".gitattributes"), readFileSync(new URL("./kb-template/gitattributes", import.meta.url)));
  sh("add", ".gitattributes");
  sh("-c", "user.name=kb-user", "-c", "user.email=kb@local", "commit", "-q", "-m", "init");
  const git = kbGit(root);
  const store = createKbStore(root, { git });
  const clock = { at: T0 };
  const open = () => createKbReview({ file: join(base, "kb-review.json"), store, git, now: () => clock.at });
  const read = (rel: string) => readFileSync(join(root, rel), "utf8");
  const write = (rel: string, text: string) => {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const commitAs = async (author: string, rel: string, text: string) => {
    write(rel, text);
    await commitKb(git, { author, subject: `add: ${rel}`, paths: [rel] });
  };
  const proposal = (kind: KbProposal["kind"], path: string, after?: string, extra: Partial<KbProposal> = {}): KbProposal => ({
    kind, path, beforeHash: sha256(read(path)), after, reason: `why ${path}`, ...extra,
  });
  const commits = () => Number(sh("rev-list", "--count", "HEAD").trim());
  return { root, sh, store, clock, open, read, write, commitAs, proposal, commits };
}

describe("kb review grading", () => {
  it("applies a verified link on an AI page and queues it on a page a person touched", async () => {
    const t = setup();
    const body = "# T\n\nAlpha beta gamma\n";
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_NIGHTLY, "wiki/ai.md", body);
    await t.commitAs(KB_USER, "wiki/human.md", body);
    await t.commitAs(KB_NIGHTLY, "wiki/dirty.md", body);
    t.write("wiki/dirty.md", body + "typed by hand\n");
    const linked = "# T\n\nAlpha [beta](target.md) gamma\n";
    const review = t.open();
    const result = await review.submit("n1", [
      t.proposal("link", "wiki/ai.md", linked),
      t.proposal("link", "wiki/human.md", linked),
      t.proposal("link", "wiki/dirty.md", linked + "typed by hand\n"),
    ]);
    expect(result).toMatchObject({ auto: 1, pending: 2, deferred: 0 });
    expect(t.read("wiki/ai.md")).toBe(linked);
    expect(t.sh("log", "-1", "--format=%an|%s", "--", "wiki/ai.md").trim()).toBe("kb-nightly|nightly(link): n1");
    expect(t.read("wiki/human.md")).toBe(body);
    const items = review.list();
    expect(items.map((item) => item.path).sort()).toEqual(["wiki/dirty.md", "wiki/human.md"]);
    expect(items.find((item) => item.path === "wiki/human.md")).toMatchObject({ before: body, after: linked, kind: "link" });
  });

  it("sends rewrites that pose as mechanical or link changes to review, and drops whitespace-only edits", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    const cases: Record<string, { before: string; after: string; kind: "link" | "mechanical" }> = {
      "wiki/rewrite.md": { before: "# T\n\nAlpha beta\n", after: "# T\n\nCompletely different\n", kind: "mechanical" },
      "wiki/swap.md": { before: "# T\n\nSee [src](https://a.example/x) now\n", after: "# T\n\nSee [src](https://b.example/x) now\n", kind: "link" },
      "wiki/label.md": { before: "# T\n\nSee [src](target.md) now\n", after: "# T\n\nSee [other](target.md) now\n", kind: "link" },
      "wiki/code.md": { before: "# T\n\n```\nkeep  spacing\n```\n", after: "# T\n\n```\nkeep spacing\n```\n", kind: "mechanical" },
      "wiki/break.md": { before: "# T\n\nline one\nline two\n", after: "# T\n\nline one  \nline two\n", kind: "mechanical" },
      "wiki/outside.md": { before: "# T\n\nAlpha beta\n", after: "# T\n\nAlpha [beta](https://x.example) gamma\n", kind: "link" },
    };
    for (const [path, c] of Object.entries(cases)) await t.commitAs(KB_NIGHTLY, path, c.before);
    await t.commitAs(KB_NIGHTLY, "wiki/space.md", "# T\n\nAlpha   beta\n\n\nGamma\n");
    const review = t.open();
    const before = t.commits();
    const result = await review.submit("n1", [
      ...Object.entries(cases).map(([path, c]) => t.proposal(c.kind, path, c.after)),
      t.proposal("mechanical", "wiki/space.md", "# T\n\nAlpha beta\n\nGamma\n"),
    ]);
    expect(result).toMatchObject({ auto: 0, pending: 6, deferred: 0 });
    expect(t.commits()).toBe(before);
    expect(review.list().map((item) => item.kind)).toEqual(Array(6).fill("rewrite"));
    expect(t.read("wiki/space.md")).toBe("# T\n\nAlpha   beta\n\n\nGamma\n");
  });

  it("applies only checked mechanical repairs", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/real/Guide.md", "---\nsource: s\n---\n# Guide\n");
    await t.commitAs(KB_NIGHTLY, "wiki/dead.md", "# D\n\nRead [guide](old/Guide.md).\n");
    await t.commitAs(KB_NIGHTLY, "wiki/twin.md", "# D\n\nRead [guide](old/Twin.md).\n");
    await t.commitAs(KB_NIGHTLY, "wiki/a/Twin.md", "# A\n");
    await t.commitAs(KB_NIGHTLY, "wiki/b/Twin.md", "# B\n");
    await t.commitAs(KB_NIGHTLY, "wiki/untitled.md", "---\ntype: note\n---\n\n# Real Title\n\nBody\n");
    await t.commitAs(KB_NIGHTLY, "wiki/untitled2.md", "---\ntype: note\n---\n\n# Real Title\n\nBody\n");
    await t.commitAs(KB_NIGHTLY, "index.md", "# Index\n\n- [Other](wiki/dead.md)\n");
    const review = t.open();
    const result = await review.submit("n1", [
      t.proposal("mechanical", "wiki/dead.md", "# D\n\nRead [guide](real/Guide.md).\n"),
      t.proposal("mechanical", "wiki/twin.md", "# D\n\nRead [guide](a/Twin.md).\n"),
      t.proposal("mechanical", "wiki/untitled.md", "---\ntype: note\ntitle: Real Title\n---\n\n# Real Title\n\nBody\n"),
      t.proposal("mechanical", "wiki/untitled2.md", "---\ntype: note\ntitle: Invented\n---\n\n# Real Title\n\nBody\n"),
      t.proposal("mechanical", "index.md", "# Index\n\n- [Other](wiki/dead.md)\n- [Guide](wiki/real/Guide.md)\n"),
    ]);
    expect(result).toMatchObject({ auto: 3, pending: 2, deferred: 0 });
    expect(t.read("wiki/dead.md")).toContain("real/Guide.md");
    expect(t.read("wiki/twin.md")).toContain("old/Twin.md");
    expect(t.read("wiki/untitled.md")).toContain("title: Real Title");
    expect(t.read("wiki/untitled2.md")).not.toContain("Invented");
    expect(t.read("index.md")).toContain("wiki/real/Guide.md");
  });

  it("caps automatic changes at 20 a night and carries the rest to the next", async () => {
    const t = setup();
    for (let i = 0; i < 21; i++) await t.commitAs(KB_NIGHTLY, `wiki/p${i}.md`, `---\ntags: [a]\nsource: s\n---\n# P${i}\n`);
    const review = t.open();
    const tags = (i: number) => t.proposal("tag", `wiki/p${i}.md`, `---\ntags: [a, b]\nsource: s\n---\n# P${i}\n`);
    expect(await review.submit("n1", Array.from({ length: 21 }, (_, i) => tags(i)))).toMatchObject({ auto: 20, pending: 0, deferred: 1 });
    expect(Array.from({ length: 21 }, (_, i) => t.read(`wiki/p${i}.md`).includes("[a, b]")).filter(Boolean)).toHaveLength(20);
    t.clock.at += DAY;
    expect(await t.open().submit("n2", [])).toMatchObject({ auto: 1, pending: 0, deferred: 0 });
    expect(Array.from({ length: 21 }, (_, i) => t.read(`wiki/p${i}.md`).includes("[a, b]")).filter(Boolean)).toHaveLength(21);
    // a tag proposal that also changes the source is a rewrite
    await t.commitAs(KB_NIGHTLY, "wiki/extra.md", "---\ntags: [a]\nsource: s\n---\n# E\n");
    const extra = t.proposal("tag", "wiki/extra.md", "---\ntags: [a, b]\nsource: other\n---\n# E\n");
    expect(await t.open().submit("n2", [extra])).toMatchObject({ auto: 0, pending: 1, deferred: 0 });
    expect(t.read("wiki/extra.md")).toContain("source: s");
  });

  it("lists at most 10 suggestions a night, keeps the rest deferred across restarts and resubmits", async () => {
    const t = setup();
    for (let i = 0; i < 12; i++) await t.commitAs(KB_USER, `wiki/r${i}.md`, `# R${i}\n\nold\n`);
    const batch = () => Array.from({ length: 12 }, (_, i) => t.proposal("rewrite", `wiki/r${i}.md`, `# R${i}\n\nnew\n`));
    const review = t.open();
    const before = t.commits();
    expect(await review.submit("n1", batch())).toMatchObject({ auto: 0, pending: 10, deferred: 2 });
    expect(review.list()).toHaveLength(10);
    const again = t.open();
    expect(await again.submit("n1", batch())).toMatchObject({ auto: 0, pending: 0, deferred: 2 });
    expect(again.list()).toHaveLength(10);
    expect(t.commits()).toBe(before);
    for (let i = 0; i < 12; i++) expect(t.read(`wiki/r${i}.md`)).toContain("old");
  });

  it("drops deletes, renames and stale mechanical proposals, and commits each kind of a batch once", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_NIGHTLY, "wiki/gone.md", "# Gone\n");
    await t.commitAs(KB_NIGHTLY, "wiki/moved.md", "# Moved\n");
    await t.commitAs(KB_NIGHTLY, "wiki/stale.md", "# S\n\nAlpha beta\n");
    await t.commitAs(KB_NIGHTLY, "wiki/l1.md", "# L\n\nAlpha beta\n");
    await t.commitAs(KB_NIGHTLY, "wiki/l2.md", "# L\n\nAlpha beta\n");
    await t.commitAs(KB_NIGHTLY, "wiki/t1.md", "---\ntags: []\n---\n# T\n");
    const review = t.open();
    const stale = { ...t.proposal("mechanical", "wiki/stale.md", "# S\n\nAlpha gamma\n"), beforeHash: sha256("older") };
    const start = t.commits();
    expect(await review.submit("n1", [
      t.proposal("delete", "wiki/gone.md"),
      t.proposal("rename", "wiki/moved.md", "wiki/else.md"),
      stale,
    ])).toMatchObject({ auto: 0, pending: 0, deferred: 0 });
    expect(review.list()).toEqual([]);
    expect(t.read("wiki/gone.md")).toBe("# Gone\n");
    expect(t.read("wiki/moved.md")).toBe("# Moved\n");
    expect(t.commits()).toBe(start);
    expect(await review.submit("n2", [
      t.proposal("link", "wiki/l1.md", "# L\n\nAlpha [beta](target.md)\n"),
      t.proposal("tag", "wiki/t1.md", "---\ntags: [x]\n---\n# T\n"),
      t.proposal("link", "wiki/l2.md", "# L\n\n[Alpha](target.md) beta\n"),
    ])).toMatchObject({ auto: 3, pending: 0, deferred: 0 });
    expect(t.commits()).toBe(start + 2);
    expect(t.sh("log", "-2", "--format=%an|%s").trim().split("\n").sort()).toEqual(["kb-nightly|nightly(link): n2", "kb-nightly|nightly(tag): n2"]);
  });
});

describe("kb review decisions", () => {
  const park = async (t: ReturnType<typeof setup>, path: string, before: string, after: string, kind: KbProposal["kind"] = "rewrite") => {
    await t.commitAs(KB_USER, path, before);
    const review = t.open();
    await review.submit(`n-${path}`, [t.proposal(kind, path, after)]);
    return { review, id: review.list().find((item) => item.path === path)!.id };
  };

  it("applies an accepted proposal as the owner and drops a rejected one", async () => {
    const t = setup();
    const { review, id } = await park(t, "wiki/mine.md", "# M\n\nold\n", "# M\n\nnew\n");
    await review.decide(id, "accept");
    expect(t.read("wiki/mine.md")).toBe("# M\n\nnew\n");
    expect(t.sh("log", "-1", "--format=%an|%s").trim()).toBe("kb-user|accept: wiki/mine.md");
    expect(review.list()).toEqual([]);
    await t.commitAs(KB_USER, "wiki/other.md", "# O\n\nold\n");
    await review.submit("n9", [t.proposal("rewrite", "wiki/other.md", "# O\n\nnew\n")]);
    const commits = t.commits();
    await review.decide(review.list()[0].id, "reject");
    expect(t.read("wiki/other.md")).toBe("# O\n\nold\n");
    expect(review.list()).toEqual([]);
    expect(t.commits()).toBe(commits);
  });

  it("refuses to accept over a page that changed since, and keeps the proposal", async () => {
    const t = setup();
    const { review, id } = await park(t, "wiki/mine.md", "# M\n\nold\n", "# M\n\nnew\n");
    t.write("wiki/mine.md", "# M\n\nedited later\n");
    await expect(review.decide(id, "accept")).rejects.toMatchObject({ code: "conflict", status: 409 });
    expect(t.read("wiki/mine.md")).toBe("# M\n\nedited later\n");
    expect(review.list().map((item) => item.id)).toEqual([id]);
  });

  it("only lets a contradiction be removed", async () => {
    const t = setup();
    await t.commitAs(KB_USER, "wiki/c.md", "# C\n");
    const review = t.open();
    await review.submit("n1", [t.proposal("contradiction", "wiki/c.md", undefined, { sources: ["wiki/a.md", "wiki/b.md"] })]);
    const [item] = review.list();
    expect(item).toMatchObject({ kind: "contradiction", sources: ["wiki/a.md", "wiki/b.md"] });
    await expect(review.decide(item.id, "accept")).rejects.toMatchObject({ code: "decision", status: 400 });
    await review.decide(item.id, "reject");
    expect(review.list()).toEqual([]);
  });

  it("hides a proposal at 14 days to the millisecond and refuses it by id", async () => {
    const t = setup();
    const { review, id } = await park(t, "wiki/mine.md", "# M\n\nold\n", "# M\n\nnew\n");
    t.clock.at = T0 + 14 * DAY - 1;
    expect(review.list()).toHaveLength(1);
    t.clock.at = T0 + 14 * DAY;
    expect(review.list()).toEqual([]);
    for (const decision of ["accept", "reject"] as const) await expect(review.decide(id, decision)).rejects.toMatchObject({ code: "missing", status: 404 });
    expect(t.read("wiki/mine.md")).toBe("# M\n\nold\n");
  });

  it("accepts all in bulk only the checked, current mechanical ones", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_USER, "wiki/old.md", "# O\n\nAlpha beta\n");
    const review = t.open();
    await review.submit("n1", [t.proposal("link", "wiki/old.md", "# O\n\nAlpha [beta](target.md)\n")]);
    t.clock.at = T0 + 14 * DAY;
    await t.commitAs(KB_USER, "wiki/fresh.md", "# F\n\nAlpha beta\n");
    await t.commitAs(KB_USER, "wiki/plain.md", "# P\n\nold\n");
    await t.commitAs(KB_USER, "wiki/fake.md", "# K\n\nold\n");
    await review.submit("n2", [
      t.proposal("link", "wiki/fresh.md", "# F\n\nAlpha [beta](target.md)\n"),
      t.proposal("rewrite", "wiki/plain.md", "# P\n\nnew\n"),
      t.proposal("mechanical", "wiki/fake.md", "# K\n\nsomething else\n"),
    ]);
    expect(review.list()).toHaveLength(3);
    expect(await review.acceptAllMechanical()).toEqual({ accepted: 1, skipped: 2 });
    expect(t.read("wiki/fresh.md")).toContain("[beta](target.md)");
    expect(t.read("wiki/old.md")).toBe("# O\n\nAlpha beta\n");
    expect(t.read("wiki/plain.md")).toContain("old");
    expect(t.read("wiki/fake.md")).toContain("old");
    expect(review.list().map((item) => item.path).sort()).toEqual(["wiki/fake.md", "wiki/plain.md"]);
  });
});

describe("kb review undo", () => {
  /** One night's batch with a link and a tag change, each on a page of its own. */
  async function night() {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_NIGHTLY, "wiki/l.md", "# L\n\nAlpha beta\n");
    await t.commitAs(KB_NIGHTLY, "wiki/t.md", "---\ntags: []\n---\n# T\n");
    await t.commitAs(KB_USER, "wiki/draft.md", "# D\n");
    await t.commitAs(KB_USER, "wiki/draft2.md", "# D2\n");
    const head = t.sh("rev-parse", "HEAD").trim();
    const review = t.open();
    await review.submit("n1", [
      t.proposal("link", "wiki/l.md", "# L\n\nAlpha [beta](target.md)\n"),
      t.proposal("tag", "wiki/t.md", "---\ntags: [x]\n---\n# T\n"),
    ]);
    const state = () => ({
      head: t.sh("rev-parse", "HEAD"), index: t.sh("ls-files", "-s"), staged: t.sh("diff", "--cached"),
      files: ["wiki/l.md", "wiki/t.md", "wiki/draft.md", "wiki/draft2.md"].map((path) => t.read(path)),
    });
    return { ...t, head, review, state };
  }

  it("takes back one night as a single new commit and keeps the earlier ones", async () => {
    const t = await night();
    expect(await t.review.undoBatch("n1")).toEqual({ ok: true });
    expect(t.sh("diff", t.head, "HEAD", "--stat").trim()).toBe("");
    const subjects = t.sh("log", "--format=%an|%s").trim().split("\n");
    expect(subjects).toContain("kb-nightly|nightly(link): n1");
    expect(subjects).toContain("kb-nightly|nightly(tag): n1");
    expect(t.sh("rev-list", "--count", `${t.head}..HEAD`).trim()).toBe("3");
    expect(await t.review.undoBatch("n1")).toEqual({ ok: true });
    expect(t.sh("rev-list", "--count", `${t.head}..HEAD`).trim()).toBe("3");
  });

  it("keeps line endings as LF under core.autocrlf=true", async () => {
    const t = await night();
    t.sh("config", "core.autocrlf", "true");
    expect(await t.review.undoBatch("n1")).toEqual({ ok: true });
    expect(t.read("wiki/l.md")).toBe("# L\n\nAlpha beta\n");
    expect(t.read("wiki/t.md")).toBe("---\ntags: []\n---\n# T\n");
  });

  it.each(["staged", "unstaged"])("refuses while an affected page has %s changes, changing nothing", async (how) => {
    const t = await night();
    t.write("wiki/t.md", "---\ntags: [x]\n---\n# T\n\nmine\n");
    if (how === "staged") t.sh("add", "wiki/t.md");
    const before = t.state();
    expect(await t.review.undoBatch("n1")).toEqual({ ok: false, conflict: ["wiki/t.md"] });
    expect(t.state()).toEqual(before);
  });

  it("restores everything when the second of several reverts conflicts", async () => {
    const t = await night();
    await t.commitAs(KB_USER, "wiki/l.md", "# L\n\nAlpha [beta](target.md) and more\n");
    t.write("wiki/draft.md", "# D\n\nstaged\n");
    t.sh("add", "wiki/draft.md");
    t.write("wiki/draft2.md", "# D2\n\nunstaged\n");
    const before = t.state();
    expect(await t.review.undoBatch("n1")).toEqual({ ok: false, conflict: ["wiki/l.md"] });
    expect(t.state()).toEqual(before);
    expect(t.read("wiki/t.md")).toContain("tags: [x]");
  });

  it("leaves unrelated staged and unstaged drafts as they were", async () => {
    const t = await night();
    t.write("wiki/draft.md", "# D\n\nstaged\n");
    t.sh("add", "wiki/draft.md");
    t.write("wiki/draft2.md", "# D2\n\nunstaged\n");
    expect(await t.review.undoBatch("n1")).toEqual({ ok: true });
    expect(t.sh("status", "--short").trim().split("\n")).toEqual(["M  wiki/draft.md", " M wiki/draft2.md"]);
    expect(t.read("wiki/draft2.md")).toBe("# D2\n\nunstaged\n");
    expect(t.read("wiki/l.md")).toBe("# L\n\nAlpha beta\n");
  });

  it("keeps the pause across a restart and treats an unknown night as nothing to undo", async () => {
    const t = setup();
    await t.commitAs(KB_USER, "wiki/a.md", "# A\n");
    const review = t.open();
    expect(review.paused()).toBe(false);
    review.setPaused(true);
    const again = t.open();
    expect(again.paused()).toBe(true);
    const commits = t.commits();
    expect(await again.undoBatch("none")).toEqual({ ok: true });
    expect(t.commits()).toBe(commits);
  });
});
