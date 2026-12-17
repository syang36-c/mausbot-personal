import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseStoredConfig } from "./config.ts";
import { kbRoot } from "./kb-config.ts";
import { initKb, managedKb } from "./kb-init.ts";

export const KB_FOLDER = "kb-library";
export const kbContent = (name: string) => ["wiki", "raw", "index.md", "log.md", "practice.md"].includes(name);

export function backupKbRoot(dataDir: string, config: unknown, warnings: string[]) {
  const settings = parseStoredConfig(config as Parameters<typeof parseStoredConfig>[0]);
  const path = resolve(kbRoot(settings));
  const local = join(dataDir, KB_FOLDER);
  if (path !== local && existsSync(local)) warnings.push(`Inactive knowledge base not included: ${local}`);
  if ((path === local || path === kbRoot({})) && lstatSync(path, { throwIfNoEntry: false })?.isDirectory() && managedKb(path)) return path;
  if (settings.kb?.root || existsSync(path)) warnings.push(`External knowledge base not included: ${path}`);
}

const hasGit = () => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
};

// Only content is portable. Never run Git with a repository, hooks or remotes supplied by the archive.
export function restoreKb(prepared: string, dataDir: string, config: Record<string, unknown>): string[] {
  const folder = join(prepared, KB_FOLDER);
  if (!existsSync(folder)) return [];
  if (readdirSync(folder).some((name) => !kbContent(name))) throw new Error("Unexpected file in knowledge base backup.");
  const inUse = resolve(kbRoot(config as Parameters<typeof kbRoot>[0]));
  const skipped = managedKb(inUse) ? `this computer keeps the one at ${inUse}` : hasGit() ? "" : "Git was not found on this computer";
  if (skipped) {
    rmSync(folder, { recursive: true, force: true });
    return [`Knowledge base in the backup not restored: ${skipped}`];
  }
  initKb(folder);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8", windowsHide: true });
  git("add", "--all");
  if (git("diff", "--cached", "--name-only").trim()) git("commit", "-m", "restore knowledge base");
  config.kb = { ...config.kb as object, root: join(dataDir, KB_FOLDER) };
  return [];
}

export function kbStaysInPlace(dataDir: string, prepared: string): boolean {
  const config = join(prepared, "config.json");
  return !existsSync(join(prepared, KB_FOLDER)) && existsSync(config) && resolve(kbRoot(JSON.parse(readFileSync(config, "utf8")))) === resolve(dataDir, KB_FOLDER);
}
