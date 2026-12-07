import { execFileSync } from "node:child_process";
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
