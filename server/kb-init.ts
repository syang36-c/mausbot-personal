// Lays the knowledge base skeleton down. Only missing files are written, so a file the owner edited is never touched.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeFileAtomic } from "./atomic.ts";
import { loadConfig, type AppConfig } from "./config.ts";
import { kbRoot } from "./kb-config.ts";
import { defaultDataDir } from "./data-dir.ts";

/** Runs git in the base and returns what it printed; `env` is added to the process environment. */
export type KbGit = (args: string[], cwd: string, env?: Record<string, string>) => string;

/** Template names avoid dot-prefixes so this repo's own git does not read them as its config. "" is an empty file. */
const SKELETON: Record<string, string> = {
  ".githooks/post-commit": "post-commit",
  ".gitattributes": "gitattributes",
  ".gitignore": "gitignore",
  "AGENTS.md": "CLAUDE.md",
  "CLAUDE.md": "CLAUDE.md",
  "index.md": "index.md",
  "log.md": "log.md",
  "raw/assets/.gitkeep": "",
  "wiki/.gitkeep": "",
};

/**
 * The command the rules give for PDF page text. On Windows it is a wrapper in the data folder, rewritten on every
 * init (run it again after a reinstall): the packaged app runs as Electron, which is Node only with ELECTRON_RUN_AS_NODE.
 */
function pdfCommand(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const bundled = join(here, "kb-pdf-pages.js");
  const entry = existsSync(bundled) ? `"${bundled}"` : `--experimental-strip-types "${join(here, "kb-pdf-pages.ts")}"`;
  const direct = `"${process.execPath}" ${entry}`;
  if (process.platform !== "win32") return direct;
  const wrapper = join(defaultDataDir(), "kb-pdf-pages.cmd");
  mkdirSync(dirname(wrapper), { recursive: true });
  const asNode = process.versions.electron ? 'set "ELECTRON_RUN_AS_NODE=1"\r\n' : "";
  // cmd reads a script in the console's code page; UTF-8 first, so a Chinese install path is read as written.
  writeFileAtomic(wrapper, `@echo off\r\nchcp 65001 >nul\r\n${asNode}${direct} %*\r\n`);
  // `call` keeps cmd from stripping the outer quotes, so the wrapper and the PDF may both hold spaces.
  return `cmd.exe /c call "${wrapper}"`;
}

const HOOK = ".githooks/post-commit";

const defaultGit: KbGit = (args, cwd, env) =>
  execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8", windowsHide: true, env: { ...process.env, ...env } });

function configureBackup(dir: string, git: KbGit) {
  const hooks = ".git/kb-hooks";
  const folder = join(dir, hooks);
  if (lstatSync(join(dir, ".git"), { throwIfNoEntry: false })?.isDirectory()) {
    mkdirSync(folder, { recursive: true });
    if (!lstatSync(folder).isDirectory()) throw new Error("Invalid backup hook directory");
    writeFileAtomic(join(folder, "post-commit"), readFileSync(new URL("./kb-template/post-commit", import.meta.url)), { mode: 0o755 });
  }
  git(["config", "core.hooksPath", hooks], dir);
  git(["config", "user.name", "kb-user"], dir);
  git(["config", "user.email", "kb@local"], dir);
  // Commits are made unattended, by the app and by the steward's plain git: a signing key that asks for a passphrase
  // would stop every one of them.
  git(["config", "commit.gpgsign", "false"], dir);
}

export function managedKb(dir: string): boolean {
  const stat = (path: string) => lstatSync(join(dir, path), { throwIfNoEntry: false });
  return Boolean(stat(".git")?.isDirectory() && stat(".githooks")?.isDirectory() && stat(HOOK)?.isFile()
    && stat("wiki")?.isDirectory() && stat("index.md")?.isFile());
}

export function restoreKbBackup(dir: string) {
  if (!managedKb(dir)) return;
  const hook = join(dir, HOOK);
  const template = readFileSync(new URL("./kb-template/post-commit", import.meta.url));
  if (lstatSync(hook).size !== template.length || !readFileSync(hook).equals(template)) return;
  if (!defaultGit(["config", "--local", "--name-only", "--list"], dir).split("\n").includes("core.hookspath")) {
    configureBackup(dir, defaultGit);
  }
}

export function initKb(
  root?: string,
  options: { git?: KbGit; config?: Pick<AppConfig, "kb"> } = {},
): { created: string[] } {
  const dir = root ?? kbRoot(options.config ?? loadConfig());
  const git = options.git ?? defaultGit;
  const created: string[] = [];
  const pdf = pdfCommand();
  for (const [rel, template] of Object.entries(SKELETON)) {
    const path = join(dir, rel);
    if (existsSync(path)) continue;
    mkdirSync(dirname(path), { recursive: true });
    const body = template ? readFileSync(new URL(`./kb-template/${template}`, import.meta.url), "utf8") : "";
    writeFileAtomic(path, body.replaceAll("{{PDF_COMMAND}}", pdf));
    if (rel === HOOK) chmodSync(path, 0o755);
    created.push(rel);
  }
  created.sort();
  if (!existsSync(join(dir, ".git"))) git(["init"], dir);
  // No ref means no commit yet: a new repository, or one whose first commit never happened.
  const fresh = !git(["for-each-ref", "--count=1"], dir).trim();
  configureBackup(dir, git);
  // Only the skeleton: files the owner already keeps here are theirs to commit.
  const paths = fresh ? Object.keys(SKELETON) : created;
  if (paths.length === 0) return { created };
  const stage = (env?: Record<string, string>) => {
    git(["add", "--", ...paths], dir, env);
    // A Windows checkout has no execute bit; the index entry carries it to a clone on another system.
    if (paths.includes(HOOK)) git(["update-index", "--add", "--chmod=+x", HOOK], dir, env);
  };
  stage();
  // The commit is built in a private index (HEAD, or nothing yet, plus these paths), so what the owner staged stays out
  // of it and stays staged. `commit -- <paths>` would do that too, but drops the mode just set.
  const index = { GIT_INDEX_FILE: join(dir, ".git", "kb-init-index") };
  git(["read-tree", ...(fresh ? ["--empty"] : ["HEAD"])], dir, index);
  stage(index);
  // The skeleton is the app's, not the owner's writing: under the steward's name the tidy may keep the index it holds.
  if (git(["diff", "--cached", "--name-only"], dir, index).trim()) git(["-c", "user.name=kb-ai", "commit", "-m", "init knowledge base"], dir, index);
  rmSync(index.GIT_INDEX_FILE, { force: true });
  return { created };
}
