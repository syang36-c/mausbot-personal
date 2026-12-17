import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import type { ProviderSnapshot } from "../contracts.ts";
import { splitCliString } from "../env-path.ts";

/** Explicit override for WSL networking mode detection ("mirrored" | "nat"). */
export const WSL_NETWORKING_ENV = "OMB_WSL_NETWORKING_MODE";

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1"] as const;

/** Shown on an engine whose custom command starts it inside WSL when WSL is in NAT mode: it chats, but OpenMausBot's
 * tool servers sit on Windows' loopback, which a NAT-isolated WSL engine cannot reach. Suppressed in mirrored mode. */
export const WSL_ENGINE_WARNING = {
  title: "This engine runs inside WSL",
  message: "Its command starts it inside WSL, so it can chat but can't use OpenMausBot's tools (team, browser, computer, data and the rest). Install the engine on Windows itself and set its CLI path to that install to get them.",
} as const;

/** Whether a custom CLI command starts the engine through WSL on Windows: wsl.exe, or the bash.exe in System32 that
 * forwards to WSL (Git Bash's bash.exe is a native Windows program and is not counted). Never true off Windows. */
export function launchesThroughWsl(cli: string | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "win32" || !cli) return false;
  const head = (splitCliString(cli)[0] ?? "").toLowerCase();
  const name = win32.basename(head);
  if (name === "wsl" || name === "wsl.exe") return true;
  return /[\\/]windows[\\/](system32|sysnative)[\\/]bash(\.exe)?$/.test(head);
}

/** Parses `networkingMode` under `[wsl2]` from a Windows `.wslconfig` file. */
export function parseWslNetworkingMode(wslConfigText: string): string | undefined {
  let section = "wsl2";
  for (const rawLine of wslConfigText.split(/\r?\n/)) {
    const trimmed = rawLine.replace(/^\uFEFF/, "").trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    const header = /^\[([^\]]+)\]$/.exec(trimmed);
    if (header) {
      section = header[1]!.trim().toLowerCase();
      continue;
    }
    if (section !== "wsl2") continue;
    const kv = /^networkingMode\s*=\s*([^\s#;]+)/i.exec(trimmed);
    if (kv) return kv[1]!.trim().toLowerCase();
  }
  return undefined;
}

let cachedLinuxWslMode: string | null | undefined;

function detectLinuxWslMode(): string | undefined {
  if (cachedLinuxWslMode !== undefined) return cachedLinuxWslMode ?? undefined;
  try {
    const out = execFileSync("wslinfo", ["--networking-mode"], {
      encoding: "utf8",
      timeout: 1_500,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim().toLowerCase();
    if (out) {
      cachedLinuxWslMode = out;
      return out;
    }
  } catch {
    // Fall back to /mnt/c/Users/*/.wslconfig when wslinfo is unavailable.
  }
  try {
    const usersRoot = "/mnt/c/Users";
    if (existsSync(usersRoot)) {
      for (const entry of readdirSync(usersRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const cfgPath = posix.join(usersRoot, entry.name, ".wslconfig");
        if (!existsSync(cfgPath)) continue;
        const mode = parseWslNetworkingMode(readFileSync(cfgPath, "utf8"));
        if (mode) {
          cachedLinuxWslMode = mode;
          return mode;
        }
      }
    }
  } catch {
    // Ignore unreadable Windows user folders.
  }
  cachedLinuxWslMode = null;
  return undefined;
}

export interface WslMirroredOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  wslInfo?: () => string | undefined;
}

/** True when WSL2 uses `networkingMode=mirrored`, sharing `127.0.0.1` loopback directly between Windows and WSL. */
export function isWslMirroredNetworking(options: WslMirroredOptions = {}): boolean {
  const env = options.env ?? process.env;
  const override = env[WSL_NETWORKING_ENV]?.trim().toLowerCase();
  if (override === "mirrored" || override === "1" || override === "true") return true;
  if (override === "nat" || override === "0" || override === "false") return false;

  const platform = options.platform ?? process.platform;
  if (platform === "win32") {
    const cfgPath = join(options.homeDir ?? homedir(), ".wslconfig");
    try {
      if (existsSync(cfgPath)) {
        return parseWslNetworkingMode(readFileSync(cfgPath, "utf8")) === "mirrored";
      }
    } catch {
      return false;
    }
    return false;
  }

  if (platform === "linux" && (options.wslInfo || env.WSL_DISTRO_NAME || env.WSL_INTEROP)) {
    const mode = options.wslInfo ? options.wslInfo() : detectLinuxWslMode();
    return mode?.trim().toLowerCase() === "mirrored";
  }

  return false;
}

/** Verifies direct HTTP reachability on `127.0.0.1` bypassing any system HTTP proxy (`:7897`). */
export async function probeWslMirroredLoopback(
  targetUrl: string,
  timeoutMs = 600,
  fetchImpl?: typeof fetch,
): Promise<boolean> {
  if (fetchImpl) {
    try {
      const response = await fetchImpl(targetUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return response.status > 0;
    } catch {
      return false;
    }
  }
  const { Agent, fetch: undiciFetch } = await import("undici");
  const dispatcher = new Agent({ connect: { timeout: timeoutMs } });
  try {
    const response = await undiciFetch(targetUrl, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      dispatcher,
    });
    return response.status > 0;
  } catch {
    return false;
  } finally {
    await dispatcher.close().catch(() => {});
  }
}

/** Translates a Windows path (`C:\...` or `\\wsl.localhost\<distro>\...`) to its WSL POSIX path (`/mnt/c/...` or `/...`). */
export function windowsToWslPath(inputPath: string): string {
  if (!inputPath) return inputPath;
  const stripped = inputPath.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
  const uncWsl = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\/]+(?:[\\/](.*))?$/i.exec(stripped);
  if (uncWsl) {
    const rest = (uncWsl[1] ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    return rest ? `/${rest}` : "/";
  }
  const drive = /^([a-zA-Z]):(?:[\\/](.*))?$/.exec(stripped);
  if (drive) {
    const letter = drive[1]!.toLowerCase();
    const rest = (drive[2] ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    return rest ? `/mnt/${letter}/${rest}` : `/mnt/${letter}`;
  }
  return inputPath;
}

/** Translates a WSL POSIX path (`/mnt/c/...` or `/home/...`) to its Windows path (`C:\...` or `\\wsl.localhost\<distro>\...`). */
export function wslToWindowsPath(
  inputPath: string,
  distro: string = process.env.WSL_DISTRO_NAME || "Ubuntu-24.04",
): string {
  if (!inputPath || /^[a-zA-Z]:[\\/]/.test(inputPath) || inputPath.startsWith("\\\\")) return inputPath;
  const mnt = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(inputPath);
  if (mnt) {
    const letter = mnt[1]!.toUpperCase();
    const rest = (mnt[2] ?? "").replace(/\//g, "\\");
    return rest ? `${letter}:\\${rest}` : `${letter}:\\`;
  }
  if (inputPath.startsWith("/")) {
    const rest = inputPath.replace(/^\/+/, "").replace(/\//g, "\\");
    return rest ? `\\\\wsl.localhost\\${distro}\\${rest}` : `\\\\wsl.localhost\\${distro}`;
  }
  return inputPath;
}

/** Converts `inputPath` to the native path format expected on `target` (`"win32"` or `"wsl"`). */
export function translateWorkspacePath(
  inputPath: string,
  target: "win32" | "wsl",
  distro?: string,
): string {
  return target === "win32" ? wslToWindowsPath(inputPath, distro) : windowsToWslPath(inputPath);
}

/** Injects loopback `NO_PROXY`/`no_proxy` and registers `WSLENV` entries so `wsl.exe` forwards them across Win32 -> WSL. */
export function withWslLoopbackEnv(
  env: Record<string, string | undefined>,
  wslEnvEntries: readonly string[] = [],
): Record<string, string | undefined> {
  const hosts = [env.NO_PROXY, env.no_proxy]
    .flatMap((value) => (value ?? "").split(","))
    .map((host) => host.trim())
    .filter(Boolean);
  const mergedNoProxy = [...new Set([...hosts, ...LOOPBACK_HOSTS])].join(",");
  env.NO_PROXY = mergedNoProxy;
  env.no_proxy = mergedNoProxy;

  const existingEntries = (env.WSLENV ?? "")
    .split(":")
    .map((item) => item.trim())
    .filter(Boolean);
  const seenNames = new Set(existingEntries.map((item) => item.split("/")[0]!));
  for (const entry of ["NO_PROXY/u", "no_proxy/u", ...wslEnvEntries]) {
    const varName = entry.split("/")[0]!;
    if (!seenNames.has(varName)) {
      existingEntries.push(entry);
      seenNames.add(varName);
    }
  }
  env.WSLENV = existingEntries.join(":");
  return env;
}

/** The status of an available engine with the WSL notice added when its command goes through WSL in NAT mode, unless
 * mirrored networking is active (loopback is shared) or the engine already reports a warning of its own. */
export function withWslNotice(
  snapshot: ProviderSnapshot,
  cli: string | undefined,
  options?: { mirrored?: boolean; homeDir?: string; env?: NodeJS.ProcessEnv },
): ProviderSnapshot {
  const mirrored = options?.mirrored ?? isWslMirroredNetworking({ homeDir: options?.homeDir, env: options?.env });
  const notice = snapshot.state === "available" && !snapshot.warning && launchesThroughWsl(cli) && !mirrored;
  return notice ? { ...snapshot, warning: WSL_ENGINE_WARNING } : snapshot;
}

/** A Windows path a program inside WSL cannot open as written: a drive path, or one under \\wsl.localhost. */
const WINDOWS_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\(?:\?\\|wsl\.localhost\\|wsl\$\\))/i;

/** wsl.exe options that come before the command, each followed by its value. */
const WSL_VALUE_OPTIONS = new Set(["-d", "--distribution", "-u", "--user", "--cd", "--shell-type", "--distribution-id"]);

/** Starts `"$@"` with the person's own WSL environment, as their terminal has it: bash's login and interactive startup
 * files (where nvm, ~/.local/bin and the like are set up) run first, with anything they print sent to stderr so it
 * never mixes into the program's output, then the program replaces the shell in the folder it was started in. */
export const WSL_LOGIN_LAUNCH = `exec 3>&1 1>&2; exec bash -lic 'cd -- "$0" || exit 1; exec "$@" 1>&3 3>&-' "$PWD" "$@"`;

/** wsl.exe's arguments as they start the program inside WSL in the person's own environment (WSL_LOGIN_LAUNCH). Through
 * WSL's shell (`--`, or a bare command) a `\` or a quote in an argument is the shell's to read, and C:\Users arrives as
 * C:Users; with `--exec` each argument arrives as given. An argument that is a Windows path becomes the WSL path the
 * program can open. wsl.exe's own commands (`--version`, `--list`) are left as they are. */
export function wslExecArgs(args: readonly string[], claudeDirectory?: string): string[] {
  const options: string[] = [];
  let i = 0;
  while (WSL_VALUE_OPTIONS.has(args[i] ?? "") || args[i] === "--system") {
    options.push(...(args[i] === "--system" ? [args[i]!] : [args[i]!, args[i + 1] ?? ""]));
    i += args[i] === "--system" ? 1 : 2;
  }
  if (args[i] === "--" || args[i] === "-e" || args[i] === "--exec") i++;
  const [program, ...rest] = args.slice(i);
  if (program === undefined || (program.startsWith("-") && i === options.length)) return [...args];
  const account = claudeDirectory ? ["env", `CLAUDE_CONFIG_DIR=${wslWindowsProgram(claudeDirectory)}`] : [];
  return [...options, "--exec", "sh", "-c", WSL_LOGIN_LAUNCH, "sh", ...account, program, ...rest.map((arg) => (WINDOWS_PATH.test(arg) ? windowsToWslPath(arg) : arg))];
}

/** Never handed into WSL: Windows' own settings, and the homes where an engine keeps its sign-in. An engine inside WSL
 * keeps its own, in WSL. GIT_ carries this server's Git sign-in helper, a Windows program. */
const KEPT_ON_WINDOWS = new Set(["PATH", "Path", "PATHEXT", "WSLENV", "HOME", "USERPROFILE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA",
  "SystemRoot", "ComSpec", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "CODEX_SQLITE_HOME"]);

/** `existing` (a WSLENV value) with `names` added, each both ways, unless already named. */
function withWslEnvNames(existing: string | undefined, names: Iterable<string>): string {
  const entries = (existing ?? "").split(":").map((item) => item.trim()).filter(Boolean);
  const seen = new Set(entries.map((item) => item.split("/")[0]!));
  for (const name of names) if (!seen.has(name)) { entries.push(name); seen.add(name); }
  return entries.join(":");
}

/** WSLENV for a launch through wsl.exe: every variable the app set for it (each one that differs from the app's own
 * environment) is named, so wsl.exe hands it to the program inside WSL and that program hands it back to the Windows
 * programs it starts (tool servers, hooks), which WSL does only for names in WSLENV. */
export function wslLaunchEnv(env: NodeJS.ProcessEnv, base: NodeJS.ProcessEnv = process.env): string {
  const set = Object.keys(env).filter((name) => env[name] !== undefined && env[name] !== base[name] && !KEPT_ON_WINDOWS.has(name) && !name.startsWith("GIT_"));
  return withWslEnvNames(env.WSLENV, set);
}

/** A spawn of `cli` that goes through wsl.exe, made to start its program directly with what the app set for it. */
export function wslSpawn<T extends { command: string; args: string[]; env?: NodeJS.ProcessEnv }>(
  resolved: T, cli: string, env: NodeJS.ProcessEnv | undefined, platform: NodeJS.Platform = process.platform, privateHome?: string,
): T {
  if (!launchesThroughWsl(cli, platform)) return resolved;
  const full = { ...(env ?? process.env), ...resolved.env };
  const directory = full.CLAUDE_CONFIG_DIR !== process.env.CLAUDE_CONFIG_DIR ? full.CLAUDE_CONFIG_DIR : undefined;
  const names = wslLaunchEnv(full);
  const WSLENV = privateHome ? names.split(":").map((entry) => entry.split("/")[0] === privateHome ? `${privateHome}/p` : entry).join(":") : names;
  return { ...resolved, args: wslExecArgs(resolved.args, directory), env: { ...resolved.env, WSLENV } };
}

/** A Windows tool server (an MCP stdio entry) as an engine inside WSL starts it: the program by its WSL path, which WSL
 * runs as a Windows program; its arguments as they are, for the Windows program to read; and its settings named in
 * WSLENV so they reach it. Anything else (a command inside WSL, a server by URL) is left as it is. */
export function wslStdioServer<T>(server: T): T {
  const mount = server as { command?: unknown; env?: unknown } | null;
  if (!mount || typeof mount.command !== "string" || !WINDOWS_PATH.test(mount.command)) return server;
  const env = mount.env && typeof mount.env === "object" ? mount.env as Record<string, string> : {};
  return { ...server, command: windowsToWslPath(mount.command), env: { ...env, WSLENV: withWslEnvNames(env.WSLENV, Object.keys(env)) } };
}

/** ACP's tool servers (env as name and value pairs) as an engine `cli` inside WSL starts them, as wslStdioServer does:
 * a Windows program by its WSL path, its arguments as they are, its settings named in WSLENV. */
export function wslAcpStdioServers<T>(cli: string, servers: T[], platform: NodeJS.Platform = process.platform): T[] {
  if (!launchesThroughWsl(cli, platform)) return servers;
  return servers.map((server) => {
    const mount = server as { command?: unknown; env?: unknown };
    if (typeof mount.command !== "string" || !WINDOWS_PATH.test(mount.command)) return server;
    const env = Array.isArray(mount.env) ? mount.env as Array<{ name: string; value: string }> : [];
    const kept = env.filter((entry) => entry.name !== "WSLENV");
    const names = withWslEnvNames(env.find((entry) => entry.name === "WSLENV")?.value, kept.map((entry) => entry.name));
    return { ...server, command: windowsToWslPath(mount.command), env: [...kept, { name: "WSLENV", value: names }] };
  });
}

/** The Windows program at `path` as a command inside WSL runs it. */
export function wslWindowsProgram(path: string): string {
  return WINDOWS_PATH.test(path) ? windowsToWslPath(path) : path;
}

/** Run in the default WSL distribution's login shell, interactive so nvm and other .bashrc setups load: prints the
 * distribution, then each name found on that PATH. `type -P` looks past aliases (`alias claude='claude --yolo'`). */
const FIND_SCRIPT = `printf 'omb-wsl\\tdistro\\t%s\\n' "$WSL_DISTRO_NAME"; for n in "$@"; do type -P "$n" >/dev/null && printf 'omb-wsl\\tcli\\t%s\\n' "$n"; done`;

/** The commands that start each named CLI inside WSL, read from FIND_SCRIPT's output: by name, so the launch finds it on
 * the person's PATH (WSL_LOGIN_LAUNCH) wherever a Node.js version change under nvm moves it. */
export function parseWslClis(stdout: string): Map<string, string> {
  const found = new Map<string, string>();
  const lines = stdout.split(/\r?\n/).filter((line) => line.startsWith("omb-wsl\t")).map((line) => line.split("\t").slice(1));
  const distro = lines.find(([kind]) => kind === "distro")?.[1]?.trim();
  if (!distro || /\s/.test(distro)) return found;
  for (const [kind, name] of lines) if (kind === "cli" && name && /^[\w.-]+$/.test(name)) found.set(name, `wsl.exe -d ${distro} --exec ${name}`);
  return found;
}

export type WslCliFinder = (name: string) => Promise<string | null>;

/** On Windows, finds a CLI installed inside WSL; elsewhere, or without WSL, finds nothing. One look serves every name
 * for a while, found or not, so an engine that is in neither place does not start WSL on every status check. */
export function wslCliFinder(
  names: readonly string[],
  run: (args: string[]) => Promise<string> = (args) => new Promise((resolve) => {
    execFile("wsl.exe", args, { timeout: 20_000, windowsHide: true, encoding: "utf8" }, (_error, stdout) => resolve(stdout ?? ""));
  }),
  ttlMs = 10 * 60_000,
): WslCliFinder {
  let look: { at: number; found: Promise<Map<string, string>> } | null = null;
  return async (name) => {
    if (!look || Date.now() - look.at > ttlMs) look = { at: Date.now(), found: run(["--exec", "bash", "-lic", FIND_SCRIPT, "omb-wsl", ...names]).then(parseWslClis, () => new Map()) };
    return (await look.found).get(name) ?? null;
  };
}

/** A folder as the engine `cli` starts reads it: for an engine inside WSL, the WSL path (a C:\ path it would take as a
 * relative one, inside its own working folder). Codex starts its tool servers in the folder its thread names. */
export function engineFolder(cli: string, folder: string, platform: NodeJS.Platform = process.platform): string {
  return launchesThroughWsl(cli, platform) ? windowsToWslPath(folder) : folder;
}

/** A path an engine inside WSL sent (a file it reads or edits), as this computer opens it: under its own distribution's
 * \\wsl.localhost share, or the drive a /mnt path names. Any other engine's path is left as it is. */
export function engineHostPath(cli: string, path: string, platform: NodeJS.Platform = process.platform): string {
  return launchesThroughWsl(cli, platform) ? wslToWindowsPath(path, wslDistro(cli)) : path;
}

/** The distribution a WSL launch string names with -d or --distribution; none means WSL's default. */
export function wslDistro(cli: string): string | undefined {
  const args = splitCliString(cli);
  const at = args.findIndex((arg) => arg === "-d" || arg === "--distribution");
  return at >= 0 ? args[at + 1] || undefined : undefined;
}
