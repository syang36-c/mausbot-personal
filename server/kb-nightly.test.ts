import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { KB_NIGHTLY, commitKb, kbGit } from "./kb-git.ts";
import { createKbNightly, type KbNightlyDeps } from "./kb-nightly.ts";
import { createKbReview, kbStateFile } from "./kb-review.ts";
import { createKbStore } from "./kb-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

function setup() {
  const base = mkdtempSync(join(tmpdir(), "omb-kbn-"));
  dirs.push(base);
  const root = join(base, "kb");
  mkdirSync(join(root, "wiki"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: root });
  const git = kbGit(root);
  const store = createKbStore(root, { git });
  const clock = { at: at(3, 3, 10) };
  const read = (rel: string) => readFileSync(join(root, rel), "utf8");
  const page = async (rel: string, text: string) => {
    writeFileSync(join(root, rel), text);
    await commitKb(git, { author: KB_NIGHTLY, subject: `add: ${rel}`, paths: [rel] });
  };
  const review = () => createKbReview({ file: join(base, "kb-review.json"), store, git, now: () => clock.at });
  const snapshots = (paths: readonly string[]) => paths.map((path) => store.readDoc(path)).filter((doc) => doc.exists).map(({ path, text, hash }) => ({ path, text, hash }));
  const reply = vi.fn(async (_prompt: string): Promise<string> => JSON.stringify({ proposals: [] }));
  const open = (over: Partial<KbNightlyDeps> = {}) => createKbNightly({
    tidyHour: () => 3, lint: () => [], changedSince: () => [], pagesFor: snapshots, catalog: () => [],
    engine: () => ({ generateText: (prompt) => reply(prompt) }), review: review(), file: () => join(base, "kb-nightly.json"),
    busy: () => false, now: () => clock.at, ...over,
  });
  return { dir: base, root, clock, read, page, review, reply, open, store };
}

describe("kb nightly tidy", () => {
  it("binds a proposal to the snapshot it was shown and applies it once a night", async () => {
    const t = setup();
    await t.page("wiki/target.md", "# Target\n");
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    t.reply.mockResolvedValue(JSON.stringify({ proposals: [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "related" }] }));
    const review = t.review();
    const nightly = t.open({ review, changedSince: (cursor) => (cursor ? [{ at: 20, path: "wiki/b.md" }] : [{ at: 5, path: "wiki/a.md" }]), catalog: () => [{ path: "wiki/target.md", title: "Target" }] });
    await nightly.tick();
    expect(t.read("wiki/a.md")).toBe("# A\n\nAlpha [beta](target.md)\n");
    expect(t.reply.mock.calls[0][0]).toContain("Alpha beta");
    // The other pages are listed for the model to link to, without their text.
    expect(t.reply.mock.calls[0][0]).toContain("- wiki/target.md Target");
    expect(nightly.status().lastRun).toMatchObject({ batchId: expect.any(String), auto: 1, pending: 0, deferred: 0 });
    expect(nightly.status().lastRun).not.toHaveProperty("error");
    const first = nightly.status().lastRun;
    // A page changed since: the night is done all the same, and nothing is handed over or recorded again.
    await t.page("wiki/b.md", "# B\n\nAlpha beta\n");
    const submit = vi.spyOn(review, "submit");
    t.clock.at = at(3, 3, 20);
    await nightly.tick();
    expect(t.reply).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(nightly.status().lastRun).toEqual(first);
  });

  it("keeps a state file per knowledge base: a night under another file starts from the beginning", async () => {
    const t = setup();
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    const files = { current: join(t.dir, "kb-nightly-a.json") };
    const nightly = t.open({ file: () => files.current, changedSince: (cursor) => (cursor ? [] : [{ at: 5, path: "wiki/a.md" }]) });
    await nightly.tick();
    const first = readFileSync(files.current, "utf8");
    expect(t.reply).toHaveBeenCalledTimes(1);
    files.current = join(t.dir, "kb-nightly-b.json");
    await nightly.tick();
    expect(t.reply).toHaveBeenCalledTimes(2);
    expect(t.reply.mock.calls[1][0]).toContain("Alpha beta");
    expect(readFileSync(join(t.dir, "kb-nightly-a.json"), "utf8")).toBe(first);
  });

  it("names the state files by the knowledge base root", () => {
    const a = kbStateFile("/d", "/a/kb", "kb-review");
    const b = kbStateFile("/d", "/b/kb", "kb-review");
    expect(a).not.toBe(b);
    for (const file of [a, b]) expect(file).toMatch(/^[\\/]d[\\/]kb-review-.*\.json$/);
    expect(kbStateFile("/d", "/a/kb", "kb-review")).toBe(a);
  });

  it("names one state file for a Windows root however its letters are cased", () => {
    expect(kbStateFile("/d", "c:\\KB", "kb-review", "win32")).toBe(kbStateFile("/d", "C:\\kb\\", "kb-review", "win32"));
    expect(kbStateFile("/d", "/a/KB", "kb-review", "linux")).not.toBe(kbStateFile("/d", "/a/kb", "kb-review", "linux"));
  });

  describe("pages it wrote itself", () => {
    const linkA = { proposals: [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "related" }] };
    /** `wiki/a.md` changed before the first night and, by its time stamp, again before the second. */
    const changedSince = (cursor: { at: number; path: string } | null) => [{ at: cursor ? 9 : 5, path: "wiki/a.md" }];
    async function firstNight() {
      const t = setup();
      await t.page("wiki/target.md", "# Target\n");
      await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
      t.reply.mockResolvedValueOnce(JSON.stringify(linkA));
      return t;
    }

    it("does not hand a page it changed itself to the model again, yet moves the cursor past it", async () => {
      const t = await firstNight();
      await t.open({ changedSince }).tick();
      t.clock.at = at(4, 3, 10);
      const restarted = t.open({ changedSince });
      await restarted.tick();
      expect(t.reply).toHaveBeenCalledTimes(1);
      expect(restarted.status().scannedTo).toEqual({ at: 9, path: "wiki/a.md" });
    });

    it("hands it over as usual once someone else changed it", async () => {
      const t = await firstNight();
      await t.open({ changedSince }).tick();
      writeFileSync(join(t.root, "wiki/a.md"), "# A\n\nRewritten by hand\n");
      t.clock.at = at(4, 3, 10);
      await t.open({ changedSince }).tick();
      expect(t.reply).toHaveBeenCalledTimes(2);
      expect(t.reply.mock.calls[1][0]).toContain("Rewritten by hand");
    });

    it("still leaves it alone on the third night, while nobody has touched it", async () => {
      const t = await firstNight();
      // Its own write moved its time stamp past the first night's cursor; nothing changes after that.
      const stamp = { at: 5 };
      const since = (cursor: { at: number; path: string } | null) => [{ at: stamp.at, path: "wiki/a.md" }].filter((page) => !cursor || page.at > cursor.at);
      const lint = () => [{ kind: "orphan" as const, path: "wiki/a.md" }];
      await t.open({ changedSince: since }).tick();
      stamp.at = 9;
      for (const day of [4, 5]) {
        t.clock.at = at(day, 3, 10);
        await t.open({ changedSince: since, lint }).tick();
      }
      expect(t.reply).toHaveBeenCalledTimes(1);
      expect(t.open().status().lastRun).toMatchObject({ batchId: "nightly-2026-12-05" });
    });

    it("does not hand it over through a lint finding either", async () => {
      const t = await firstNight();
      await t.open({ changedSince }).tick();
      t.clock.at = at(4, 3, 10);
      await t.open({ changedSince: () => [], lint: () => [{ kind: "orphan", path: "wiki/a.md" }] }).tick();
      expect(t.reply).toHaveBeenCalledTimes(1);
    });

    it("does not let a skipped page take one of the ten places", async () => {
      const t = await firstNight();
      const others = Array.from({ length: 10 }, (_, i) => `wiki/p${String(i).padStart(2, "0")}.md`);
      for (const name of others) await t.page(name, `# ${name}\n\nbody of ${name}\n`);
      const changedSince = (cursor: { at: number; path: string } | null) => (cursor ? ["wiki/a.md", ...others] : ["wiki/a.md"]).map((path) => ({ at: cursor ? 9 : 5, path }));
      await t.open({ changedSince }).tick();
      t.clock.at = at(4, 3, 10);
      const restarted = t.open({ changedSince });
      await restarted.tick();
      const prompt = t.reply.mock.calls[1][0];
      for (const name of others) expect(prompt).toContain(`body of ${name}`);
      expect(prompt).not.toContain('<page path="wiki/a.md">');
      expect(restarted.status().scannedTo).toEqual({ at: 9, path: others[9] });
    });
  });

  it("does not apply when the page changed after the snapshot", async () => {
    const t = setup();
    await t.page("wiki/target.md", "# Target\n");
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    t.reply.mockImplementation(async () => {
      writeFileSync(join(t.root, "wiki/a.md"), "# A\n\nEdited meanwhile\n");
      return JSON.stringify({ proposals: [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "r" }] });
    });
    const nightly = t.open({ changedSince: () => [{ at: 5, path: "wiki/a.md" }] });
    await nightly.tick();
    expect(t.read("wiki/a.md")).toBe("# A\n\nEdited meanwhile\n");
    expect(nightly.status().lastRun).toMatchObject({ auto: 0, pending: 0 });
  });

  it("waits for the hour, a quiet steward and an unpaused review", async () => {
    const t = setup();
    await t.page("wiki/a.md", "# A\n");
    const changedSince = () => [{ at: 5, path: "wiki/a.md" }];
    t.clock.at = at(3, 2, 59);
    let busy = true;
    const nightly = t.open({ changedSince, busy: () => busy });
    await nightly.tick();
    t.clock.at = at(3, 3, 0);
    await nightly.tick();
    busy = false;
    const paused = t.review();
    paused.setPaused(true);
    const held = t.open({ changedSince, review: paused });
    await held.tick();
    expect(t.reply).not.toHaveBeenCalled();
    expect(nightly.status().lastRun).toBeUndefined();
    paused.setPaused(false);
    await nightly.tick();
    expect(t.reply).toHaveBeenCalledTimes(1);
  });

  it("drops what the model answered for a knowledge base that is no longer the one configured", async () => {
    const t = setup();
    await t.page("wiki/target.md", "# Target\n");
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    const files = { current: join(t.dir, "kb-nightly-a.json") };
    t.reply.mockImplementation(async () => {
      files.current = join(t.dir, "kb-nightly-b.json");
      return JSON.stringify({ proposals: [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "r" }] });
    });
    await t.open({ file: () => files.current, changedSince: () => [{ at: 5, path: "wiki/a.md" }] }).tick();
    expect(t.read("wiki/a.md")).toBe("# A\n\nAlpha beta\n");
    expect([existsSync(join(t.dir, "kb-nightly-a.json")), existsSync(join(t.dir, "kb-nightly-b.json"))]).toEqual([false, false]);
  });

  it("shows the model only the findings of pages it was given, and the rest on the next night", async () => {
    const t = setup();
    const names = Array.from({ length: 11 }, (_, i) => `wiki/p${String(i).padStart(2, "0")}.md`);
    for (const name of names) await t.page(name, `# ${name}\n`);
    const lint = () => names.map((path) => ({ kind: "orphan" as const, path }));
    await t.open({ lint }).tick();
    t.clock.at = at(4, 3, 10);
    await t.open({ lint }).tick();
    const [first, second] = t.reply.mock.calls.map(([prompt]) => prompt);
    for (const prompt of [first, second]) {
      const shown = names.filter((name) => prompt.includes(`<page path="${name}">`));
      expect(shown).toHaveLength(10);
      expect(names.filter((name) => prompt.includes(`- orphan ${name}`))).toEqual(shown);
    }
    expect(names.every((name) => first.includes(`<page path="${name}">`) || second.includes(`<page path="${name}">`))).toBe(true);
  });

  it("records nothing when the review is paused while the model is thinking", async () => {
    const t = setup();
    await t.page("wiki/target.md", "# Target\n");
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    const review = t.review();
    t.reply.mockImplementation(async () => {
      review.setPaused(true);
      return JSON.stringify({ proposals: [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "r" }] });
    });
    const nightly = t.open({ review, changedSince: () => [{ at: 5, path: "wiki/a.md" }] });
    await nightly.tick();
    expect(t.read("wiki/a.md")).toBe("# A\n\nAlpha beta\n");
    expect(nightly.status()).toEqual({ scannedTo: null });
  });

  it.each<[string, unknown[]]>([
    ["a rewrite without after", [{ kind: "link", path: "wiki/a.md", after: "# A\n\nAlpha [beta](target.md)\n", reason: "r" }, { kind: "rewrite", path: "wiki/b.md", reason: "r" }]],
    ["a contradiction with one source", [{ kind: "contradiction", path: "wiki/b.md", reason: "r", sources: ["wiki/a.md"] }]],
    ["a contradiction with one source written twice", [{ kind: "contradiction", path: "wiki/b.md", reason: "r", sources: ["wiki/a.md", " wiki/a.md "] }]],
  ])("rejects the whole reply for %s", async (_name, proposals) => {
    const t = setup();
    await t.page("wiki/target.md", "# Target\n");
    await t.page("wiki/a.md", "# A\n\nAlpha beta\n");
    await t.page("wiki/b.md", "# B\n");
    t.reply.mockResolvedValue(JSON.stringify({ proposals }));
    const nightly = t.open({ changedSince: () => ["wiki/a.md", "wiki/b.md"].map((path) => ({ at: 5, path })) });
    await nightly.tick();
    expect(t.read("wiki/a.md")).toBe("# A\n\nAlpha beta\n");
    expect(nightly.status().lastRun?.error).toMatch(/proposals/i);
  });

  it("shows the index when a page is missing from it", async () => {
    const t = setup();
    await t.page("wiki/a.md", "# A\n");
    await t.page("index.md", "# Index\n\nHOME-TEXT\n");
    const nightly = t.open({ lint: () => [{ kind: "index-missing", path: "wiki/a.md" }] });
    await nightly.tick();
    expect(t.reply.mock.calls[0][0]).toContain("HOME-TEXT");
  });

  it("keeps a place for the index without dropping a changed page past the cursor", async () => {
    const t = setup();
    const names = Array.from({ length: 11 }, (_, i) => `wiki/p${String(i).padStart(2, "0")}.md`);
    for (const name of names) await t.page(name, `# ${name}\n\nBODY-${name}\n`);
    await t.page("index.md", "# Index\n\nHOME-TEXT\n");
    const changedSince = vi.fn((cursor: { at: number; path: string } | null) => names.filter((path) => !cursor || path > cursor.path).map((path) => ({ at: 7, path })));
    const nightly = t.open({ changedSince, lint: () => [{ kind: "index-missing", path: names[0]! }] });
    await nightly.tick();
    const prompt = t.reply.mock.calls[0]![0];
    expect(prompt).toContain("HOME-TEXT");
    const shown = names.filter((name) => prompt.includes(`BODY-${name}`));
    expect(nightly.status().scannedTo).toEqual({ at: 7, path: shown[shown.length - 1] });
    expect(shown).toEqual(names.slice(0, 9));
  });

  it("shows the index it wrote itself when a page is still missing from it", async () => {
    const t = setup();
    await t.page("wiki/a.md", "# A\n");
    await t.page("index.md", "# Index\n\nHOME-TEXT\n");
    const lint = vi.fn(() => [] as { kind: "index-missing"; path: string }[]);
    const reply = JSON.stringify({ proposals: [{ kind: "link", path: "index.md", after: "# Index\n\n[[a|HOME-TEXT]]\n", reason: "r" }] });
    t.reply.mockResolvedValueOnce(reply);
    const changedSince = vi.fn((cursor: { at: number; path: string } | null) => (cursor ? [] : [{ at: 7, path: "index.md" }]));
    await t.open({ changedSince, lint }).tick();
    expect(t.read("index.md")).toBe("# Index\n\n[[a|HOME-TEXT]]\n");
    t.clock.at = at(4, 3, 10);
    lint.mockReturnValue([{ kind: "index-missing", path: "wiki/a.md" }]);
    await t.open({ changedSince, lint }).tick();
    expect(t.reply.mock.calls[1]![0]).toContain("HOME-TEXT");
  });

  it("skips the model on a quiet night but still settles what was held over", async () => {
    const t = setup();
    const submit = vi.fn(async (_batch: string, _proposals: readonly unknown[]) => ({ auto: 1, pending: 0, deferred: 0, wrote: [] }));
    const review = { submit, paused: () => false };
    await t.open({ review }).tick();
    t.clock.at = at(4, 3, 10);
    const restarted = t.open({ review });
    await restarted.tick();
    expect(t.reply).not.toHaveBeenCalled();
    expect(submit.mock.calls.map((call) => call[1])).toEqual([[], []]);
    expect(restarted.status().lastRun).toMatchObject({ auto: 1, pending: 0, deferred: 0 });
  });

  it("walks eleven pages of one timestamp over two nights, resuming from the saved cursor", async () => {
    const t = setup();
    const names = Array.from({ length: 11 }, (_, i) => `wiki/p${String(i).padStart(2, "0")}.md`);
    const marker = "END-OF-PAGE-ELEVEN";
    for (const name of names) await t.page(name, `# ${name}\n\n${"x".repeat(3000)}${name === names[10] ? marker : ""}\n`);
    const changedSince = vi.fn((cursor: { at: number; path: string } | null) => names.filter((path) => !cursor || path > cursor.path).slice(0, 10).map((path) => ({ at: 7, path })));
    await t.open({ changedSince }).tick();
    expect(changedSince).toHaveBeenLastCalledWith(null);
    expect(t.reply.mock.calls[0][0]).not.toContain(marker);
    t.clock.at = at(4, 3, 10);
    const restarted = t.open({ changedSince });
    await restarted.tick();
    expect(changedSince).toHaveBeenLastCalledWith({ at: 7, path: names[9] });
    expect(t.reply.mock.calls[1][0]).toContain(marker);
    expect(restarted.status().scannedTo).toEqual({ at: 7, path: names[10] });
  });

  it.each<[string, Partial<KbNightlyDeps>, (reply: ReturnType<typeof setup>["reply"]) => void, RegExp]>([
    ["no engine", { engine: () => null }, () => {}, /engine/i],
    ["a refused call", {}, (reply) => reply.mockRejectedValue(new Error("quota")), /quota/],
    ["empty output", {}, (reply) => reply.mockResolvedValue("  "), /empty/i],
    ["output that is not JSON", {}, (reply) => reply.mockResolvedValue("sorry, no"), /proposals/i],
    ["a malformed proposal", {}, (reply) => reply.mockResolvedValue(JSON.stringify({ proposals: [{ kind: "link", path: "wiki/a.md" }] })), /proposals/i],
    ["a path that was not shown", {}, (reply) => reply.mockResolvedValue(JSON.stringify({ proposals: [{ kind: "rewrite", path: "wiki/other.md", after: "x", reason: "r" }] })), /snapshot/i],
  ])("records %s as an error and changes nothing", async (_name, over, arrange, expected) => {
    const t = setup();
    await t.page("wiki/a.md", "# A\n\nAlpha\n");
    await t.page("wiki/other.md", "# Other\n");
    arrange(t.reply);
    const nightly = t.open({ changedSince: () => [{ at: 5, path: "wiki/a.md" }], ...over });
    await expect(nightly.tick()).resolves.toBeUndefined();
    expect(nightly.status().lastRun?.error).toMatch(expected);
    expect(nightly.status().scannedTo).toBeNull();
    expect(t.read("wiki/a.md")).toBe("# A\n\nAlpha\n");
    expect(t.read("wiki/other.md")).toBe("# Other\n");
  });
});
