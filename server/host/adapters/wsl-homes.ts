import { existsSync, readdirSync } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { join, posix } from "node:path";

const SYSTEM_WIN_USERS = new Set(["All Users", "Default", "Default User", "Public"]);

const listed = new Map<string, Promise<string[]>>();

/** Where Windows sees a WSL distro's home folders. Reaching it may start the WSL machine, so it is only read on first use. */
export const wslHomesRoot = (distro: string): string => `\\\\wsl.localhost\\${distro}\\home`;

/** The first home folder under `root` holding any of `markers`, or "". The homes are listed once per root. */
export async function wslHomeWith(root: string, markers: readonly string[]): Promise<string> {
  let homes = listed.get(root);
  if (!homes) {
    homes = readdir(root, { withFileTypes: true }).then((entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name)), () => []);
    listed.set(root, homes);
  }
  for (const home of await homes) {
    const found = await Promise.all(markers.map((marker) => access(join(home, marker)).then(() => true, () => false)));
    if (found.includes(true)) return home;
  }
  return "";
}

/** From WSL: the Windows user folder that holds Codex or Antigravity, else one holding either tool's folder. */
export function detectWindowsHomeOnWsl(): string {
  try {
    if (existsSync("/mnt/c/Users")) {
      let fallback = "";
      for (const entry of readdirSync("/mnt/c/Users", { withFileTypes: true })) {
        if (!entry.isDirectory() || SYSTEM_WIN_USERS.has(entry.name) || /^(?:CodexSandbox|TEMP|UMFD-|WDAGUtilityAccount)/i.test(entry.name)) continue;
        const candidate = posix.join("/mnt/c/Users", entry.name);
        if (existsSync(posix.join(candidate, ".codex", "session_index.jsonl")) || existsSync(posix.join(candidate, ".gemini", "antigravity", "daemon"))) return candidate;
        if (!fallback && (existsSync(posix.join(candidate, ".codex")) || existsSync(posix.join(candidate, ".gemini")))) fallback = candidate;
      }
      if (fallback) return fallback;
    }
  } catch { /* ignore */ }
  return "/mnt/c/Users/admin";
}
