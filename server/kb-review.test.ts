import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { KB_NIGHTLY, KB_USER, commitKb, kbGit } from "./kb-git.ts";
import { initKb } from "./kb-init.ts";
import { createKbReview, type KbProposal } from "./kb-review.ts";
import { KbStoreError, createKbStore, sha256 } from "./kb-store.ts";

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
  sh("-c", "commit.gpgsign=false", "-c", "user.name=kb-user", "-c", "user.email=kb@local", "commit", "-q", "-m", "init");
  const git = kbGit(root);
  const store = createKbStore(root, { git });
  const clock = { at: T0 };
  const open = (using = store) => createKbReview({ file: join(base, "kb-review.json"), store: using, git, now: () => clock.at });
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
  it("queues a link on a page a person wrote first and the steward touched last", async () => {
    const t = setup();
    const body = "# T\n\nAlpha beta gamma\n";
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_USER, "wiki/mixed.md", "# T\n\nAlpha beta\n");
    await t.commitAs(KB_NIGHTLY, "wiki/mixed.md", body);
    const result = await t.open().submit("n1", [t.proposal("link", "wiki/mixed.md", "# T\n\nAlpha [beta](target.md) gamma\n")]);
    expect(result).toMatchObject({ auto: 0, pending: 1 });
    expect(t.read("wiki/mixed.md")).toBe(body);
  });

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

  it("repairs a dead address on a page that also holds a wiki link, and refuses to change a wiki link", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/new/guide.md", "# Guide\n");
    await t.commitAs(KB_NIGHTLY, "wiki/a.md", "# A\n\n[[甲]] and [旧](sub/guide.md)\n");
    await t.commitAs(KB_NIGHTLY, "wiki/b.md", "# B\n\n[[甲]] and [旧](sub/guide.md)\n");
    const review = t.open();
    expect(await review.submit("n1", [
      t.proposal("mechanical", "wiki/a.md", "# A\n\n[[甲]] and [旧](new/guide.md)\n"),
      t.proposal("mechanical", "wiki/b.md", "# B\n\n[[乙]] and [旧](new/guide.md)\n"),
    ])).toMatchObject({ auto: 1, pending: 1 });
    expect(t.read("wiki/a.md")).toBe("# A\n\n[[甲]] and [旧](new/guide.md)\n");
    expect(t.read("wiki/b.md")).toContain("sub/guide.md");
  });

  it("adds a wiki link only when the reader still sees the same words", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/guide.md", "# 设备使用指南\n");
    await t.commitAs(KB_NIGHTLY, "wiki/bare.md", "no heading here\n");
    const plain = "# T\n\nsee guide now\n";
    await t.commitAs(KB_NIGHTLY, "wiki/p1.md", plain);
    await t.commitAs(KB_NIGHTLY, "wiki/p2.md", plain);
    await t.commitAs(KB_NIGHTLY, "wiki/p3.md", "# T\n\nsee bare now\n");
    const review = t.open();
    expect(await review.submit("n1", [
      t.proposal("link", "wiki/p1.md", "# T\n\nsee [[guide]] now\n"),
      t.proposal("link", "wiki/p2.md", "# T\n\nsee [[guide|guide]] now\n"),
      t.proposal("link", "wiki/p3.md", "# T\n\nsee [[bare]] now\n"),
    ])).toMatchObject({ auto: 2, pending: 1 });
    expect(t.read("wiki/p1.md")).toBe(plain);
    expect(t.read("wiki/p2.md")).toContain("[[guide|guide]]");
    expect(t.read("wiki/p3.md")).toContain("[[bare]]");
  });

  it("finds a wiki link's page by file name in any case and folder, as the index does", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/sub/guide.md", "# 设备使用指南\n");
    const plain = "# T\n\nsee Guide now\n";
    await t.commitAs(KB_NIGHTLY, "wiki/p1.md", plain);
    await t.commitAs(KB_NIGHTLY, "wiki/p2.md", plain);
    const review = t.open();
    expect(await review.submit("n1", [
      t.proposal("link", "wiki/p1.md", "# T\n\nsee [[Guide]] now\n"),
      t.proposal("link", "wiki/p2.md", "# T\n\nsee [[Guide|Guide]] now\n"),
    ])).toMatchObject({ auto: 1, pending: 1 });
    expect(t.read("wiki/p1.md")).toBe(plain);
    expect(t.read("wiki/p2.md")).toContain("[[Guide|Guide]]");
  });

  it("counts the quota by places: a page with 21 new links goes to review, 5 links past 17 used are deferred whole", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    const words = Array.from({ length: 21 }, (_, i) => `w${i}`);
    await t.commitAs(KB_NIGHTLY, "wiki/many.md", `# M\n\n${words.join(" ")}\n`);
    const review = t.open();
    const linked = `# M\n\n${words.map((w) => `[[target|${w}]]`).join(" ")}\n`;
    expect(await review.submit("n1", [t.proposal("link", "wiki/many.md", linked)])).toMatchObject({ auto: 0, pending: 1, deferred: 0 });
    expect(t.read("wiki/many.md")).toBe(`# M\n\n${words.join(" ")}\n`);
    expect(review.list().map((item) => item.kind)).toEqual(["link"]);

    for (let i = 0; i < 17; i++) await t.commitAs(KB_NIGHTLY, `wiki/q${i}.md`, `---\ntags: [a]\nsource: s\n---\n# Q${i}\n`);
    await t.commitAs(KB_NIGHTLY, "wiki/five.md", "# F\n\na b c d e\n");
    const night = t.open();
    expect(await night.submit("n2", Array.from({ length: 17 }, (_, i) => t.proposal("tag", `wiki/q${i}.md`, `---\ntags: [a, b]\nsource: s\n---\n# Q${i}\n`)))).toMatchObject({ auto: 17 });
    const five = "# F\n\n[[target|a]] [[target|b]] [[target|c]] [[target|d]] [[target|e]]\n";
    expect(await night.submit("n2", [t.proposal("link", "wiki/five.md", five)])).toMatchObject({ auto: 0, pending: 0, deferred: 1 });
    expect(t.read("wiki/five.md")).toBe("# F\n\na b c d e\n");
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

describe("kb review night bookkeeping", () => {
  const PLAIN = "# P\n\nAlpha beta\n";
  const LINKED = "# P\n\nAlpha [beta](target.md)\n";

  it("records a deferred change under the night it was applied", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    for (let i = 0; i < 21; i++) await t.commitAs(KB_NIGHTLY, `wiki/p${i}.md`, PLAIN);
    const review = t.open();
    await review.submit("n1", Array.from({ length: 21 }, (_, i) => t.proposal("link", `wiki/p${i}.md`, LINKED)));
    t.clock.at += DAY;
    expect(await t.open().submit("n2", [])).toMatchObject({ auto: 1 });
    const again = t.open();
    expect(await again.undoBatch("n2")).toEqual({ ok: true });
    expect(t.read("wiki/p20.md")).toBe(PLAIN);
    expect(t.read("wiki/p0.md")).toBe(LINKED);
    expect(await again.undoBatch("n1")).toEqual({ ok: true });
    for (let i = 0; i < 21; i++) expect(t.read(`wiki/p${i}.md`)).toBe(PLAIN);
  });

  it("takes the commit by its title, not from HEAD", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_NIGHTLY, "wiki/p.md", PLAIN);
    const wrapped = { ...t.store, writeBatch: async (...args: Parameters<typeof t.store.writeBatch>) => {
      const saved = await t.store.writeBatch(...args);
      await t.commitAs(KB_USER, "wiki/other.md", "mine\n");
      return saved;
    } };
    const review = t.open(wrapped);
    await review.submit("n1", [t.proposal("link", "wiki/p.md", LINKED)]);
    expect(await review.undoBatch("n1")).toEqual({ ok: true });
    expect(t.read("wiki/other.md")).toBe("mine\n");
    expect(t.read("wiki/p.md")).toBe(PLAIN);
  });

  it("keeps the groups already written when a later group fails", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    for (const name of ["l1", "l2"]) await t.commitAs(KB_NIGHTLY, `wiki/${name}.md`, PLAIN);
    for (const name of ["t1", "t2"]) await t.commitAs(KB_NIGHTLY, `wiki/${name}.md`, "---\ntags: []\n---\n# T\n");
    const wrapped = { ...t.store, writeBatch: (changes: Parameters<typeof t.store.writeBatch>[0], meta: Parameters<typeof t.store.writeBatch>[1]) => {
      if (meta.subject.includes("(tag)")) throw new KbStoreError("conflict", "raced");
      return t.store.writeBatch(changes, meta);
    } };
    const result = await t.open(wrapped).submit("n1", [
      t.proposal("link", "wiki/l1.md", LINKED), t.proposal("link", "wiki/l2.md", LINKED),
      t.proposal("tag", "wiki/t1.md", "---\ntags: [x]\n---\n# T\n"), t.proposal("tag", "wiki/t2.md", "---\ntags: [x]\n---\n# T\n"),
    ]);
    expect(result!.auto).toBe(2);
    // The failed group gave back its places and keys: the same proposals apply later that night.
    const again = await t.open().submit("n1b", [t.proposal("tag", "wiki/t1.md", "---\ntags: [x]\n---\n# T\n"), t.proposal("tag", "wiki/t2.md", "---\ntags: [x]\n---\n# T\n")]);
    expect(again!.auto).toBe(2);
    expect(t.read("wiki/t1.md")).toBe("---\ntags: [x]\n---\n# T\n");
    expect(await t.open().undoBatch("n1")).toEqual({ ok: true });
    expect(t.read("wiki/l1.md")).toBe(PLAIN);
    expect(t.read("wiki/l2.md")).toBe(PLAIN);
  });
});

describe("kb review grading, as a reader sees the page", () => {
  it("adds an index line on its own in a knowledge base just made by init", async () => {
    const root = join(mkdtempSync(join(tmpdir(), "omb-kbr-init-")), "kb");
    dirs.push(join(root, ".."));
    initKb(root);
    const git = kbGit(root);
    const store = createKbStore(root, { git });
    mkdirSync(join(root, "wiki"), { recursive: true });
    writeFileSync(join(root, "wiki", "g.md"), "---\nsource: s\n---\n# G\n");
    await commitKb(git, { author: "kb-ai", subject: "收录", paths: ["wiki/g.md"] });
    const before = readFileSync(join(root, "index.md"), "utf8");
    const review = createKbReview({ file: join(root, "..", "kb-review.json"), store, git });
    const after = `${before}- [G](wiki/g.md)\n`;
    expect(await review.submit("n1", [{ kind: "mechanical", path: "index.md", beforeHash: sha256(before), after, reason: "listed" }])).toMatchObject({ auto: 1 });
  });

  it("does not take a link that turns a heading into a paragraph as a link addition", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    await t.commitAs(KB_NIGHTLY, "wiki/h.md", "# First heading\n\nbody\n");
    expect(await t.open().submit("n1", [t.proposal("link", "wiki/h.md", "[# First heading](target.md)\n\nbody\n")])).toMatchObject({ auto: 0, pending: 1 });
    expect(t.read("wiki/h.md")).toBe("# First heading\n\nbody\n");
  });

  it("repairs a dead link's file only, keeping the section it pointed at", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/real/Guide.md", "# Guide\n");
    await t.commitAs(KB_NIGHTLY, "wiki/keep.md", "# K\n\nRead [guide](moved/Guide.md#safety).\n");
    await t.commitAs(KB_NIGHTLY, "wiki/swap.md", "# S\n\nRead [guide](moved/Guide.md#safety).\n");
    expect(await t.open().submit("n1", [
      t.proposal("mechanical", "wiki/keep.md", "# K\n\nRead [guide](real/Guide.md#safety).\n"),
      t.proposal("mechanical", "wiki/swap.md", "# S\n\nRead [guide](real/Guide.md#unrelated).\n"),
    ])).toMatchObject({ auto: 1, pending: 1 });
    expect(t.read("wiki/keep.md")).toContain("real/Guide.md#safety");
    expect(t.read("wiki/swap.md")).toContain("moved/Guide.md#safety");
  });

  it("does not add the same index line twice in one proposal", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/real/Guide.md", "---\nsource: s\n---\n# Guide\n");
    await t.commitAs(KB_NIGHTLY, "index.md", "# Index\n");
    const line = "- [Guide](wiki/real/Guide.md)\n";
    expect(await t.open().submit("n1", [t.proposal("mechanical", "index.md", `# Index\n${line}${line}`)])).toMatchObject({ auto: 0, pending: 1 });
  });

  it("keeps two contradictions of one page with different sources apart, and one reported twice as one", async () => {
    const t = setup();
    await t.commitAs(KB_USER, "wiki/a.md", "# A\n");
    const review = t.open();
    const against = (...sources: string[]) => t.proposal("contradiction", "wiki/a.md", undefined, { sources });
    expect(await review.submit("n1", [against("wiki/a.md", "wiki/b.md"), against("wiki/a.md", "wiki/c.md"), against("wiki/b.md", "wiki/a.md")])).toMatchObject({ pending: 2 });
    expect(review.list().map((item) => item.sources)).toEqual([["wiki/a.md", "wiki/b.md"], ["wiki/a.md", "wiki/c.md"]]);
  });

  it("reports the groups it wrote and puts back a group whose commit fails, with the reason", async () => {
    const PLAIN = "# P\n\nAlpha beta\n";
    const LINKED = "# P\n\nAlpha [beta](target.md)\n";
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    for (const name of ["l1", "l2"]) await t.commitAs(KB_NIGHTLY, `wiki/${name}.md`, PLAIN);
    await t.commitAs(KB_NIGHTLY, "wiki/t1.md", "---\ntags: []\n---\n# T\n");
    const git = kbGit(t.root);
    const refusing = createKbStore(t.root, { git: (args) => (args.includes("commit") && args.some((arg) => arg.includes("(tag)")) ? Promise.reject(new Error("index.lock exists")) : git(args)) });
    const result = await t.open(refusing).submit("n1", [
      t.proposal("link", "wiki/l1.md", LINKED), t.proposal("link", "wiki/l2.md", LINKED),
      t.proposal("tag", "wiki/t1.md", "---\ntags: [x]\n---\n# T\n"),
    ]);
    expect(result).toMatchObject({ auto: 2, error: expect.stringContaining("index.lock exists") });
    expect(t.read("wiki/t1.md")).toBe("---\ntags: []\n---\n# T\n");
    expect(t.sh("status", "--porcelain")).toBe("");
    expect(await t.open().undoBatch("n1")).toEqual({ ok: true });
    expect(t.read("wiki/l1.md")).toBe(PLAIN);
  });
});

describe("kb review pending and pause", () => {
  it("lists a proposal still waiting once, however many nights it is proposed", async () => {
    const t = setup();
    await t.commitAs(KB_USER, "wiki/r.md", "# R\n\nold\n");
    const review = t.open();
    expect(await review.submit("n1", [t.proposal("rewrite", "wiki/r.md", "# R\n\nnew\n")])).toMatchObject({ pending: 1 });
    t.clock.at += DAY;
    expect(await review.submit("n2", [t.proposal("rewrite", "wiki/r.md", "# R\n\nnew\n")])).toMatchObject({ pending: 0 });
    expect(review.list()).toHaveLength(1);
  });

  it("answers null while paused and leaves what was held over for the next submit", async () => {
    const t = setup();
    await t.commitAs(KB_NIGHTLY, "wiki/target.md", "# Target\n");
    for (let i = 0; i < 22; i++) await t.commitAs(KB_NIGHTLY, `wiki/p${i}.md`, "# P\n\nAlpha beta\n");
    const linked = "# P\n\nAlpha [beta](target.md)\n";
    const review = t.open();
    await review.submit("n1", Array.from({ length: 21 }, (_, i) => t.proposal("link", `wiki/p${i}.md`, linked)));
    t.clock.at += DAY;
    review.setPaused(true);
    expect(await review.submit("n2", [t.proposal("link", "wiki/p21.md", linked)])).toBeNull();
    expect(t.read("wiki/p20.md")).toBe("# P\n\nAlpha beta\n");
    expect(t.read("wiki/p21.md")).toBe("# P\n\nAlpha beta\n");
    review.setPaused(false);
    expect(await review.submit("n3", [])).toMatchObject({ auto: 1 });
    expect(t.read("wiki/p20.md")).toBe(linked);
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

  it("accepts a proposal on a page saved with a byte order mark", async () => {
    const t = setup();
    const { review, id } = await park(t, "wiki/bom.md", "\uFEFF# M\n\nold\n", "# M\n\nnew\n");
    await review.decide(id, "accept");
    expect(t.read("wiki/bom.md")).toBe("\uFEFF# M\n\nnew\n");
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
    expect(await review.acceptAllMechanical()).toEqual({ accepted: 1, skipped: 2, conflicts: [] });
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

  it("commits and undoes under a global config that demands a failing signature", async () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-kbg-"));
    dirs.push(dir);
    const config = join(dir, "gitconfig");
    writeFileSync(config, "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n");
    const saved = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      const t = await night();
      expect(t.read("wiki/l.md")).toContain("[beta](target.md)");
      expect(await t.review.undoBatch("n1")).toEqual({ ok: true });
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = saved;
    }
  });

  it("puts the repository back when the last commit of an undo fails, and a retry succeeds", async () => {
    const t = await night();
    const failing = { on: true };
    const flaky = (args: string[]) => (failing.on && args.includes("commit") ? Promise.reject(new Error("commit refused")) : kbGit(t.root)(args));
    const review = createKbReview({ file: join(t.root, "..", "kb-review.json"), store: t.store, git: flaky, now: () => t.clock.at });
    const tree = () => t.sh("write-tree");
    const before = { ...t.state(), tree: tree(), status: t.sh("status", "--porcelain") };
    await expect(review.undoBatch("n1")).rejects.toThrow("commit refused");
    expect({ ...t.state(), tree: tree(), status: t.sh("status", "--porcelain") }).toEqual(before);
    failing.on = false;
    expect(await review.undoBatch("n1")).toEqual({ ok: true });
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

  it("refuses when a page of the night was renamed since, changing nothing", async () => {
    const t = await night();
    t.sh("mv", "wiki/l.md", "wiki/l2.md");
    t.sh("-c", "commit.gpgsign=false", "-c", "user.name=kb-user", "-c", "user.email=kb@local", "commit", "-q", "-m", "rename");
    const before = { head: t.sh("rev-parse", "HEAD"), index: t.sh("ls-files", "-s"), l2: t.read("wiki/l2.md") };
    expect(await t.review.undoBatch("n1")).toEqual({ ok: false, conflict: ["wiki/l.md"] });
    expect({ head: t.sh("rev-parse", "HEAD"), index: t.sh("ls-files", "-s"), l2: t.read("wiki/l2.md") }).toEqual(before);
  });

  it("holds a page save made while an undo is under way until the undo is done", async () => {
    const t = await night();
    const stale = sha256(t.read("wiki/l.md"));
    let save: Promise<unknown> | undefined;
    // The save is made just as the undo is about to revert, after its check that the pages are clean.
    const git = async (args: string[]) => {
      if (args[0] === "revert" && !save) {
        save = t.store.saveDoc("wiki/l.md", "# L\n\nmine\n", { expectedHash: stale }).catch((error: unknown) => error);
        await new Promise((done) => setTimeout(done, 100));
      }
      return kbGit(t.root)(args);
    };
    const review = createKbReview({ file: join(t.root, "..", "kb-review.json"), store: t.store, git, now: () => t.clock.at });
    expect(await review.undoBatch("n1")).toEqual({ ok: true });
    expect(await save).toMatchObject({ code: "conflict" });
    expect(t.read("wiki/l.md")).toBe("# L\n\nAlpha beta\n");
    expect(t.sh("status", "--porcelain")).toBe("");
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
