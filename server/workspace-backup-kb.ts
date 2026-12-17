import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync } from "node:fs";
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

// Only content is portable. Never run Git with a repository, hooks or remotes supplied by the archive.
export function restoreKb(prepared: string, dataDir: string, config: Record<string, unknown>) {
  const folder = join(prepared, KB_FOLDER);
  if (!existsSync(folder)) return;
  if (readdirSync(folder).some((name) => !kbContent(name))) throw new Error("Unexpected file in knowledge base backup.");
  initKb(folder);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8", windowsHide: true });
  git("add", "--all");
  if (git("diff", "--cached", "--name-only").trim()) git("commit", "-m", "restore knowledge base");
  config.kb = { ...config.kb as object, root: join(dataDir, KB_FOLDER) };
}
