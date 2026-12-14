import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const ANTIGRAVITY_APP_DATA_DIR = "antigravity-acp";

/** The CLI's own home. The default account runs in it and shares its sign-in with the CLI in a terminal, as the default
 * Claude and Codex accounts share `~/.claude` and `~/.codex`; an added account has a profile of its own. */
export const antigravityCliHome = () => join(homedir(), ".gemini");

/** The folder under a profile where the CLI keeps its sign-in and conversations: in its own home, the name it uses there. */
export const antigravityAppDataDir = (profileDirectory: string) =>
  resolve(profileDirectory) === antigravityCliHome() ? "antigravity-cli" : ANTIGRAVITY_APP_DATA_DIR;

/** Where Antigravity keeps the full output of a tool result it cut short (`steps/<N>/output.txt`), which it then tells
 * the model to read. Only the given session's folder: another conversation's under the same profile stays unreadable. */
export function antigravitySessionOutputDirectory(profile: string, sessionId: string | null): string | undefined {
  if (sessionId === null || !/^[\w-]+$/.test(sessionId) || !existsSync(profile)) return undefined;
  return join(realpathSync.native(profile), antigravityAppDataDir(profile), "brain", sessionId, ".system_generated");
}

function antigravitySkillsDirectory(profile: string): string {
  return join(profile, antigravityAppDataDir(profile), "omb-skills");
}

export function antigravityProfileBox(profile: string): { rw: string[]; ro: string[] } {
  const skills = antigravitySkillsDirectory(profile);
  // On Linux a nested mount doesn't prevent renaming its parent. Bind the parent while allowing token replacement inside it.
  return { rw: [dirname(skills)], ro: [skills] };
}

export function ensureAntigravitySkillsDirectory(profile: string): string {
  const skills = antigravitySkillsDirectory(profile);
  for (const path of [dirname(skills), skills]) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!lstatSync(path).isDirectory()) throw new Error("Antigravity staging path must be a real directory.");
  }
  return skills;
}
