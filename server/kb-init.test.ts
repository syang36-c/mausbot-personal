import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { kbRoot } from "./kb-config.ts";
import { initKb } from "./kb-init.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "omb-kb-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Injected git: records the calls, reports something staged so the commit goes ahead, and history when told to. */
const fake =
  (calls: string[][] = [], history = false) =>
  (args: string[]) => {
    calls.push(args);
    return args[0] === "diff" || (history && args[0] === "for-each-ref") ? "x\n" : "";
  };
const real = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

const NINE = [
  ".githooks/post-commit",
  ".gitattributes",
  ".gitignore",
  "AGENTS.md",
  "CLAUDE.md",
  "index.md",
  "log.md",
  "raw/assets/.gitkeep",
  "wiki/.gitkeep",
].sort();

describe("kb root", () => {
  it("defaults to ~/kb and honours an absolute kb.root; initKb without a root uses the same result", () => {
    expect(kbRoot({})).toBe(join(homedir(), "kb"));
    const root = tmp();
    expect(kbRoot({ kb: { root } })).toBe(root);
    const r = initKb(undefined, { git: fake(), config: { kb: { root } } });
    expect(r.created).toEqual(NINE);
    expect(readFileSync(join(root, "index.md"), "utf8")).toContain("目录");
  });
});

describe("initKb", () => {
  it("lays down the nine paths, identical rule files, and a first commit with the hook mode registered", () => {
    const root = tmp();
    const calls: string[][] = [];
    const { created } = initKb(root, { git: fake(calls) });
    expect(created).toEqual(NINE);
    expect(readFileSync(join(root, "CLAUDE.md"))).toEqual(readFileSync(join(root, "AGENTS.md")));
    expect(readFileSync(join(root, ".gitattributes"), "utf8")).toBe("* text=auto eol=lf\nraw/** -text\n");
    expect(calls).toContainEqual(["init"]);
    expect(calls).toContainEqual(["config", "core.hooksPath", ".git/kb-hooks"]);
    expect(calls).toContainEqual(["config", "user.name", "kb-user"]);
    expect(calls).toContainEqual(["config", "user.email", "kb@local"]);
    expect(calls).toContainEqual(["update-index", "--add", "--chmod=+x", ".githooks/post-commit"]);
    // The skeleton is committed under the steward's name: the owner has written none of it.
    expect(calls.filter((c) => c.includes("commit"))).toEqual([["-c", "user.name=kb-ai", "commit", "-m", "init knowledge base"]]);
  });

  it.skipIf(process.platform === "win32")("writes the hook executable, so a commit reaches the backup", () => {
    const root = tmp();
    initKb(root);
    expect(statSync(join(root, ".githooks/post-commit")).mode & 0o111).not.toBe(0);
    writeFileSync(join(root, "log.md"), "changed\n");
    real(root, "add", "log.md");
    const remote = join(tmp(), "backup.git");
    real(root, "init", "-q", "--bare", remote);
    real(root, "remote", "add", "origin", remote);
    const r = spawnSync("git", ["commit", "-m", "change"], { cwd: root, encoding: "utf8" });
    expect(r.status).toBe(0);
    const branch = real(root, "branch", "--show-current").trim();
    expect(real(remote, "rev-parse", `refs/heads/${branch}`)).toBe(real(root, "rev-parse", "HEAD"));
  });

  it("leaves an edited file alone and asks for no commit", () => {
    const root = tmp();
    initKb(root, { git: fake() });
    writeFileSync(join(root, "index.md"), "我的目录");
    const calls: string[][] = [];
    expect(initKb(root, { git: fake(calls, true) }).created).toEqual([]);
    expect(readFileSync(join(root, "index.md"), "utf8")).toBe("我的目录");
    expect(calls.filter((c) => c.includes("commit"))).toEqual([]);
  });

  it("recreates only what is missing", () => {
    const root = tmp();
    initKb(root, { git: fake() });
    rmSync(join(root, "log.md"));
    expect(initKb(root, { git: fake([], true) }).created).toEqual(["log.md"]);
  });

  it("commits only what it laid down, as kb-user, and leaves the owner's staged work staged", () => {
    const root = tmp();
    initKb(root);
    expect(real(root, "log", "--format=%an <%ae> %s")).toBe("kb-ai <kb@local> init knowledge base\n");
    expect(real(root, "ls-files", "-s", ".githooks/post-commit")).toMatch(/^100755 /);
    writeFileSync(join(root, "wiki", "草稿.md"), "草稿");
    real(root, "add", "--", "wiki/草稿.md");
    rmSync(join(root, "log.md"));
    // The file put back equals HEAD: nothing to commit, and that is not an error.
    expect(initKb(root).created).toEqual(["log.md"]);
    expect(real(root, "rev-list", "--count", "HEAD")).toBe("1\n");
    expect(real(root, "-c", "core.quotePath=false", "diff", "--cached", "--name-only")).toBe("wiki/草稿.md\n");
    // A new skeleton file is committed alone; the staged draft stays staged.
    real(root, "rm", "-q", "index.md");
    real(root, "commit", "-q", "-m", "drop index", "--", "index.md");
    expect(initKb(root).created).toEqual(["index.md"]);
    expect(real(root, "show", "--format=", "--name-only", "HEAD")).toBe("index.md\n");
    expect(real(root, "-c", "core.quotePath=false", "diff", "--cached", "--name-only")).toBe("wiki/草稿.md\n");
  });

  it("keeps what the owner staged in a repository with no commit yet out of the first commit, still staged", () => {
    const root = tmp();
    real(root, "init", "-q");
    writeFileSync(join(root, "私人.md"), "草稿");
    real(root, "add", "--", "私人.md");
    initKb(root);
    expect(real(root, "show", "--format=", "--name-only", "HEAD").trim().split("\n").sort()).toEqual(NINE);
    expect(real(root, "-c", "core.quotePath=false", "diff", "--cached", "--name-only")).toBe("私人.md\n");
  });

  it("makes its first commit, and later ones, under a global config that demands a failing signature", () => {
    const root = tmp();
    const config = join(tmp(), "gitconfig");
    writeFileSync(config, "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n");
    const saved = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      initKb(root);
      expect(real(root, "rev-list", "--count", "HEAD")).toBe("1\n");
      // As the steward commits: plain git in the base, without the app's own flags.
      writeFileSync(join(root, "wiki", "a.md"), "# A\n");
      real(root, "add", "wiki/a.md");
      real(root, "commit", "-q", "-m", "收录");
      expect(real(root, "rev-list", "--count", "HEAD")).toBe("2\n");
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = saved;
    }
  });

  it("finishes the git side of a folder that has the files but no repository or hook setting", () => {
    const root = tmp();
    initKb(root, { git: fake() });
    expect(initKb(root).created).toEqual([]);
    expect(real(root, "show", "--format=", "--name-only", "HEAD").trim().split("\n").sort()).toEqual(NINE);
    // The same when the repository exists but the first commit never happened.
    const half = tmp();
    initKb(half, { git: fake() });
    real(half, "init", "-q");
    initKb(half);
    expect(real(half, "rev-list", "--count", "HEAD")).toBe("1\n");
    real(root, "config", "--unset", "core.hooksPath");
    initKb(root);
    expect(real(root, "config", "core.hooksPath")).toBe(".git/kb-hooks\n");
  });

  it("writes rules with every section and the fixed phrases", () => {
    const root = tmp();
    initKb(root, { git: fake() });
    const rules = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const headings = rules.split("\n").filter((l) => l.startsWith("## "));
    expect(headings).toEqual(
      ["目录结构", "属性", "收藏", "收录", "查询", "体检", "被取代", "依据强弱", "大类", "版本与备份"].map((h) => `## ${h}`),
    );
    for (const s of [
      "capture: <id>",
      "（依据：强｜中｜弱）",
      "evidence",
      "## [YYYY-MM-DD] ingest | 标题",
      "../raw/",
      "不满 20 篇只打标签",
      "category 只能从中选",
      "kb-user <kb@local>",
      "-c user.name=kb-ai",
      "收藏、收录、查询三项流程",
      "raw 只增",
      "不自动删除、不自动改名",
      "明确要求批量",
      "页面名、提交号和备份结果",
      "kb-push-errors/<完整提交号>",
      "git.exe rev-parse HEAD",
      "未配置备份",
      "先把原件存进 `raw/`",
      "title type source platform category tags created updated evidence status superseded_by",
    ]) expect(rules).toContain(s);
    const collect = rules.slice(rules.indexOf("## 收藏"), rules.indexOf("## 收录"));
    for (const s of ["发布日期", "相对时间", "视频笔记只存封面", "不存视频文件"]) expect(collect).toContain(s);
  });
});

// The stub git is a POSIX shell script run through `sh`, which Windows lacks outside Git for Windows; there the real hook is checked in the installed app.
describe.skipIf(process.platform === "win32")("post-commit hook", () => {
  // A stub git on PATH: the hook's only input is what git reports, so the answers are scripted per run.
  function run(root: string, stub: string, env: Record<string, string>): number {
    const bin = join(stub, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'echo "$@" >> "$STUB_LOG"',
        'case "$1" in',
        '  rev-parse) if [ "$2" = "--git-dir" ]; then echo .git; else echo "$STUB_SHA"; fi;;',
        '  remote) [ "$STUB_ORIGIN" = 1 ];;',
        '  push) echo "prompt=$GIT_TERMINAL_PROMPT gcm=$GCM_INTERACTIVE" >> "$STUB_LOG"; if [ -n "$STUB_PUSH_ERROR" ]; then echo "$STUB_PUSH_ERROR" >&2; exit 1; fi;;',
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const out = spawnSync("sh", [join(root, ".githooks", "post-commit")], {
      cwd: root,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: join(stub, "log"), ...env },
    });
    return out.status ?? -1;
  }
  const setup = () => {
    const root = tmp();
    const stub = tmp();
    initKb(root, { git: fake() });
    mkdirSync(join(root, ".git"));
    writeFileSync(join(stub, "log"), "");
    return { root, stub, log: () => readFileSync(join(stub, "log"), "utf8") };
  };

  it("pushes HEAD to origin and clears the latest-failure marker", () => {
    const { root, stub, log } = setup();
    writeFileSync(join(root, ".git", "kb-push-failed"), "old");
    expect(run(root, stub, { STUB_ORIGIN: "1", STUB_SHA: "aaa" })).toBe(0);
    expect(log()).toContain("push origin HEAD");
    // Unattended: a sign-in that would wait for a person fails the push instead of holding the commit.
    expect(log()).toContain("prompt=0 gcm=never");
    expect(existsSync(join(root, ".git", "kb-push-failed"))).toBe(false);
  });

  it("keeps the commit on a failed push, records the reason per commit, and a later success clears only the marker", () => {
    const { root, stub } = setup();
    expect(run(root, stub, { STUB_ORIGIN: "1", STUB_SHA: "bad1", STUB_PUSH_ERROR: "remote: denied" })).toBe(0);
    expect(readFileSync(join(root, ".git", "kb-push-failed"), "utf8")).toContain("remote: denied");
    expect(readFileSync(join(root, ".git", "kb-push-errors", "bad1"), "utf8")).toContain("remote: denied");
    expect(run(root, stub, { STUB_ORIGIN: "1", STUB_SHA: "good2" })).toBe(0);
    expect(existsSync(join(root, ".git", "kb-push-failed"))).toBe(false);
    expect(readFileSync(join(root, ".git", "kb-push-errors", "bad1"), "utf8")).toContain("remote: denied");
  });

  it("does nothing without an origin", () => {
    const { root, stub, log } = setup();
    expect(run(root, stub, { STUB_ORIGIN: "0", STUB_SHA: "ccc" })).toBe(0);
    expect(log()).not.toContain("push");
    expect(existsSync(join(root, ".git", "kb-push-failed"))).toBe(false);
  });
});
