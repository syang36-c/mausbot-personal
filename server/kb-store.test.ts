import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { kbGit } from "./kb-git.ts";
import { initKb } from "./kb-init.ts";
import { createKbIndex } from "./kb-index.ts";
import { createKbStore } from "./kb-store.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "omb-kbs-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const put = (root: string, rel: string, text = "x") => {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), text);
};

describe("kb store reading", () => {
  it("skips oversized pages in the index and refuses binary originals as text", () => {
    const root = tmp(), store = createKbStore(root);
    put(root, "raw/a.xlsx", "PK");
    put(root, "wiki/big.md");
    put(root, "wiki/ok.md");
    truncateSync(join(root, "wiki/big.md"), 30 * 1024 * 1024 + 1);
    expect(() => store.readDoc("raw/a.xlsx")).toThrowError(expect.objectContaining({ status: 415 }));
    expect(() => store.readDoc("wiki/big.md")).toThrowError(expect.objectContaining({ status: 413 }));
    expect(createKbIndex(store).pages().map((p) => p.path)).toEqual(["wiki/ok.md"]);
  });

  it("restores trusted backup hooks on a clone without enabling repository hooks", () => {
    const source = tmp(), clone = tmp();
    initKb(source);
    execFileSync("git", ["clone", "-q", source, clone]);
    const hook = join(clone, ".githooks/post-commit");
    const trusted = readFileSync(hook);
    writeFileSync(hook, "exit 1");
    expect(createKbStore(clone).ready()).toBe(true);
    const config = () => execFileSync("git", ["config", "--local", "--list"], { cwd: clone, encoding: "utf8" });
    expect(config()).not.toContain("core.hookspath");
    writeFileSync(hook, trusted);
    expect(createKbStore(clone).ready()).toBe(true);
    expect(config()).toContain("core.hookspath=.git/kb-hooks");
    expect(readFileSync(join(clone, ".git/kb-hooks/post-commit"))).toEqual(trusted);
    expect(config()).toContain("user.name=kb-user");
  });

  it("stays ready when Git cannot set up the backup hook", () => {
    const source = tmp(), clone = tmp();
    initKb(source);
    execFileSync("git", ["clone", "-q", source, clone]);
    vi.stubEnv("PATH", tmp());
    try {
      expect(createKbStore(clone).ready()).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });

  it("lists one level, folders first, hiding dot entries", () => {
    const root = tmp();
    mkdirSync(join(root, "raw"));
    mkdirSync(join(root, "wiki/sub"), { recursive: true });
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, ".githooks"));
    put(root, "wiki/b.md");
    put(root, "index.md");
    const store = createKbStore(root);
    expect(store.listTree().map((e) => e.path)).toEqual(["raw", "wiki", "index.md"]);
    expect(store.listTree("wiki").map((e) => e.path)).toEqual(["wiki/sub", "wiki/b.md"]);
    expect(store.listTree("wiki")[1]).toMatchObject({ name: "b.md", kind: "file", size: 1 });
  });

  it("reads a document with its hash, and an absent one as empty", () => {
    const root = tmp();
    put(root, "wiki/b.md", "内容");
    const store = createKbStore(root);
    expect(store.readDoc("wiki/b.md")).toMatchObject({ text: "内容", hash: sha("内容"), exists: true });
    expect(store.readDoc("wiki/none.md")).toMatchObject({ text: "", exists: false });
  });

  it("refuses paths that leave the base or name protected places, and keeps working", () => {
    const root = tmp();
    put(root, "wiki/b.md", "ok");
    const store = createKbStore(root);
    for (const bad of ["../x", "wiki/../../x", "C:/x", "\\\\srv\\share\\x", "wiki/a.md:s", "wiki/CON.md", "wiki/a.md.", "wiki/a ", ".git/config", ".GIT/config", ".Githooks/post-commit", "wiki/.GIT/x", "/etc/passwd", ""]) {
      expect(() => store.readDoc(bad), bad).toThrowError(expect.objectContaining({ code: "path", status: 400 }));
    }
    expect(store.readDoc("wiki/b.md").text).toBe("ok");
  });

  it("refuses a path through a link, even one that points inside the base", () => {
    const root = tmp();
    put(root, "wiki/real/a.md", "a");
    // A junction on Windows, where it needs no admin rights; a plain directory link elsewhere.
    symlinkSync(join(root, "wiki/real"), join(root, "wiki/alias"), "junction");
    const store = createKbStore(root);
    expect(() => store.readDoc("wiki/alias/a.md")).toThrowError(expect.objectContaining({ code: "path" }));
    expect(store.readDoc("wiki/real/a.md").text).toBe("a");
  });

  it("is ready only when the base exists", () => {
    const root = tmp();
    expect(createKbStore(join(root, "none")).ready()).toBe(false);
    expect(createKbStore(root).ready()).toBe(false);
    execFileSync("git", ["init", "-q"], { cwd: root });
    expect(createKbStore(root).ready()).toBe(true);
  });

  it("refuses a directory but reads a large page without a size cap", () => {
    const root = tmp();
    mkdirSync(join(root, "wiki"));
    put(root, "wiki/big.md", "x".repeat(3 * 1024 * 1024));
    put(root, "wiki/small.md", "露营小页");
    const store = createKbStore(root);
    expect(() => store.readDoc("wiki")).toThrowError(expect.objectContaining({ code: "path" }));
    const index = createKbIndex(store);
    expect(index.pages().map((p) => p.path)).toEqual(["wiki/big.md", "wiki/small.md"]);
    expect(index.search("露营").map((h) => h.path)).toEqual(["wiki/small.md"]);
  });
});

describe("kb store saving", () => {
  const git = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  /** A real repository with `wiki/a.md` = 旧 committed, and a store whose Git calls are recorded and may be made to fail. */
  function fixture(failCommits = 0) {
    const root = tmp();
    initKb(root);
    put(root, "wiki/a.md", "旧");
    git(root, "add", "wiki/a.md");
    git(root, "commit", "-m", "seed");
    const calls: string[][] = [];
    let failing = failCommits;
    const store = createKbStore(root, {
      git: async (args) => {
        calls.push(args);
        if (args.includes("commit") && failing-- > 0) throw new Error("git is down");
        return kbGit(root)(args);
      },
    });
    const count = () => Number(git(root, "rev-list", "--count", "HEAD").trim());
    return { root, store, calls, count };
  }

  it("round trips Chinese pages and hashes the encoded bytes", async () => {
    const { root, store } = fixture();
    const path = "wiki/a.md";
    writeFileSync(join(root, path), Buffer.from("d6d0cec4", "hex"));
    const doc = store.readDoc(path);
    expect(doc.text).toBe("中文");
    const saved = await store.saveDoc(path, "中文1", { expectedHash: doc.hash });
    expect(readFileSync(join(root, path)).toString("hex")).toBe("d6d0cec431");
    expect(saved.hash).toBe(store.readDoc(path).hash);
    writeFileSync(join(root, path), Buffer.from([0xff]));
    await expect(store.saveDoc(path, "oops", { expectedHash: store.readDoc(path).hash })).rejects.toMatchObject({ code: "read-only" });
  });

  it("saves when the hash matches and commits that path as kb-user", async () => {
    const { root, store, calls, count } = fixture();
    const before = count();
    const saved = await store.saveDoc("wiki/a.md", "新", { expectedHash: sha("旧") });
    expect(saved).toEqual({ path: "wiki/a.md", text: "新", hash: sha("新"), exists: true });
    expect(readFileSync(join(root, "wiki/a.md"), "utf8")).toBe("新");
    expect(count()).toBe(before + 1);
    expect(git(root, "log", "-1", "--format=%an|%s")).toBe("kb-user|edit: wiki/a.md\n");
    expect(git(root, "show", "--name-only", "--format=").trim()).toBe("wiki/a.md");
    expect(calls.flat()).toContain("--author=kb-user <kb@local>");
  });

  it("lets only one of two concurrent saves from the same hash through", async () => {
    const { root, store } = fixture();
    const results = await Promise.allSettled([
      store.saveDoc("wiki/a.md", "甲", { expectedHash: sha("旧") }),
      store.saveDoc("wiki/a.md", "乙", { expectedHash: sha("旧") }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: "conflict", status: 409, current: "甲", currentHash: sha("甲") });
    expect(readFileSync(join(root, "wiki/a.md"), "utf8")).toBe("甲");
  });

  it("commits nothing when a rewrite leaves the text as it is, even with someone's edit still uncommitted on disk", async () => {
    const { root, store, count } = fixture();
    put(root, "wiki/a.md", "手改");
    const before = count();
    await store.rewriteDoc("wiki/a.md", (current) => current.text, { author: "kb-user", subject: "practice: wiki/a.md -> read" });
    expect(count()).toBe(before);
    expect(git(root, "status", "--porcelain", "--", "wiki/a.md")).toBe(" M wiki/a.md\n");
  });

  it("rejects a stale hash and leaves file and history alone", async () => {
    const { root, store, count } = fixture();
    const before = count();
    await expect(store.saveDoc("wiki/a.md", "新", { expectedHash: "0000" })).rejects.toMatchObject({ code: "conflict", status: 409, current: "旧", currentHash: sha("旧") });
    expect(readFileSync(join(root, "wiki/a.md"), "utf8")).toBe("旧");
    expect(count()).toBe(before);
  });

  it("keeps the saved text when Git fails, and a retry adds just the missing commit", async () => {
    const { root, store, count } = fixture(1);
    const before = count();
    await expect(store.saveDoc("wiki/a.md", "新", { expectedHash: sha("旧") })).rejects.toMatchObject({ code: "commit-failed", status: 500, currentHash: sha("新") });
    expect(readFileSync(join(root, "wiki/a.md"), "utf8")).toBe("新");
    expect(count()).toBe(before);
    await store.saveDoc("wiki/a.md", "新", { expectedHash: sha("新") });
    expect(count()).toBe(before + 1);
    await store.saveDoc("wiki/a.md", "新", { expectedHash: sha("新") });
    expect(count()).toBe(before + 1);
  });

  it("refuses read-only places and creates a new page with parents", async () => {
    const { root, store, count } = fixture();
    for (const path of ["raw/x.md", "log.md", "wiki/a.txt"]) {
      await expect(store.saveDoc(path, "改", {}), path).rejects.toMatchObject({ code: "read-only", status: 403 });
    }
    expect(existsSync(join(root, "raw/x.md"))).toBe(false);
    expect(existsSync(join(root, "wiki/a.txt"))).toBe(false);
    expect(readFileSync(join(root, "log.md"), "utf8")).not.toContain("改");
    const before = count();
    await store.saveDoc("wiki/new/页.md", "内容", {});
    expect(readFileSync(join(root, "wiki/new/页.md"), "utf8")).toBe("内容");
    expect(count()).toBe(before + 1);
  });
});

describe("kb store uploads", () => {
  const count = (root: string) => Number(execFileSync("git", ["rev-list", "--count", "HEAD"], { cwd: root, encoding: "utf8" }).trim());
  const files = (root: string, dir: string) => readdirSync(join(root, dir)).filter((n) => n !== ".gitkeep");
  const fixture = () => {
    const root = tmp();
    initKb(root);
    return { root, store: createKbStore(root) };
  };
  const bytesA = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
  const bytesB = Buffer.from("%PDF-1.4 报告");
  const short = (data: Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 12);

  it("names an image by its content, once, and commits it once", async () => {
    const { root, store } = fixture();
    const before = count(root);
    const first = await store.addAsset("截图 1.PNG", bytesA);
    const second = await store.addAsset("截图 1.PNG", bytesA);
    expect(first).toEqual({ path: `raw/assets/${short(bytesA)}.png` });
    expect(second).toEqual(first);
    expect(files(root, "raw/assets")).toEqual([`${short(bytesA)}.png`]);
    expect(count(root)).toBe(before + 1);
    for (const name of ["a.svg", "a.html"]) await expect(store.addAsset(name, bytesA), name).rejects.toMatchObject({ code: "type", status: 415 });
    expect(files(root, "raw/assets")).toHaveLength(1);
  });

  it("opens a raw file with its type, and refuses paths outside raw", async () => {
    const { root, store } = fixture();
    const { path } = await store.addAsset("a.png", bytesA);
    expect(store.openRaw(path)).toEqual({ bytes: bytesA, mimeType: "image/png" });
    put(root, "raw/a.pdf", "%PDF");
    expect(store.openRaw("raw/a.pdf").mimeType).toBe("application/pdf");
    for (const bad of ["../x", "wiki/b.md", "raw/none.pdf"]) expect(() => store.openRaw(bad), bad).toThrowError(expect.objectContaining({ code: "path", status: 400 }));
  });

  it("stores an inbox file under its content hash and cleaned name, and commits it before the steward starts", async () => {
    const { root, store } = fixture();
    const result = await store.addInbox("C:\\tmp\\报告 v2.pdf", bytesB);
    expect(result).toEqual({ path: `raw/inbox/${short(bytesB)}-报告-v2.pdf` });
    expect(readFileSync(join(root, result.path))).toEqual(bytesB);
    expect(execFileSync("git", ["show", `HEAD:${result.path}`], { cwd: root })).toEqual(bytesB);
    for (const name of ["a.pdf:s", "CON.pdf", "a.pdf.", "dir/"]) await expect(store.addInbox(name, bytesB), name).rejects.toMatchObject({ code: "path", status: 400 });
    await expect(store.addInbox("big.bin", Buffer.alloc(31 * 1024 * 1024))).rejects.toMatchObject({ code: "too-large", status: 413 });
    expect(files(root, "raw/inbox")).toEqual([`${short(bytesB)}-报告-v2.pdf`]);
  });
});
