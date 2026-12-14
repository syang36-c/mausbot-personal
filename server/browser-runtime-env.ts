import { createHash } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOST_ENV = ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATH", "Path", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"];

/** One env for MCP, viewer and cleanup so they share HOME/socket paths: OS plumbing, never provider credentials. */
export function browserRuntimeEnv(overrides: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env = Object.fromEntries(HOST_ENV.flatMap((key) => process.env[key] === undefined ? [] : [[key, process.env[key]]]));
  const result: NodeJS.ProcessEnv = { ...env, ...overrides };
  // Unix sockets only: getuid exists exactly where they do (a test may fake process.platform, never this).
  if (process.getuid && !result.AGENT_BROWSER_SOCKET_DIR) {
    result.AGENT_BROWSER_SOCKET_DIR = browserSocketDirectory(result, process.getuid());
  }
  return result;
}

// agent-browser caps Unix socket addresses at 103 bytes. Its socket directory is independent of saved browser profiles.
function browserSocketDirectory(env: NodeJS.ProcessEnv, uid: number): string {
  const identity = JSON.stringify([uid, env.HOME || homedir(), env.XDG_RUNTIME_DIR, env.AGENT_BROWSER_NAMESPACE]);
  const id = createHash("sha256").update(identity).digest("hex").slice(0, 16);
  const dir = join("/tmp", `omb-b-${id}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0) {
    throw new Error("The browser socket directory must be private to this user");
  }
  return dir;
}
