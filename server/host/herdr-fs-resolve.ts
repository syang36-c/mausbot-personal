/**
 * Cross-OS (`win32` + `wsl`) file path detection, resolution, direct host reading,
 * bounded project file search, and Windows File Explorer reveal.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, open as openFile, readFile, readdir, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as hostJoin, posix, win32 } from "node:path";
import type {
  ExternalAgentMachine,
  ExternalAgentPasteImageRequest,
  ExternalAgentPasteImageResult,
} from "../../shared/external-agents.ts";
import type {
  HerdrFileContentResponse,
  HerdrResolveFileRequest,
  HerdrResolveFileResponse,
  HerdrRevealResponse,
} from "../../shared/herdr-workspace-types.ts";
import { writeFileAtomic } from "../atomic.ts";
import { encodeText, fileText } from "../editable-text.ts";
import { decodeFileUriToPath } from "./adapters/agy-transcript.ts";

export const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  ipynb: "application/x-ipynb+json; charset=utf-8",
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  mdx: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

const BINARY_MIME_PREFIXES = ["image/", "video/", "audio/"];
const MAX_SEARCH_VISITED = 25_000;
const MAX_SEARCH_DEPTH = 7;
const SKIP_SEARCH_DIRS = new Set([
  ".git", "node_modules", "dist", "dist-server", "out", "coverage", "win-unpacked", "release",
  ".venv", "venv", "__pycache__", ".next", ".nuxt", ".output", ".svelte-kit", ".wrangler",
  "target", "build", "vendor", ".turbo", ".cache", ".parcel-cache", ".pytest_cache",
  ".mypy_cache", ".ruff_cache", ".gradle", "Pods", "DerivedData",
]);
const PRIORITY_ROOT_DIRS = new Set([
  "src", "server", "shared", "packages", "apps", "lib", "scripts", ".agents",
  "app", "client", "frontend", "backend", "companion", "electron", "cmd", "pkg", "internal", "crates", "tools",
]);
const DEFERRED_ROOT_DIRS = new Set([
  "docs", "evals", "examples", "fixtures", "benchmarks", "archive", "public", "static", "assets", "test-results",
]);

function shouldSkipSearchDir(name: string): boolean {
  if (SKIP_SEARCH_DIRS.has(name)) return true;
  const lower = name.toLowerCase();
  return lower.startsWith("dist-") || lower.startsWith(".venv") || lower.startsWith("cmake-build-");
}

function rootEntryRank(name: string, isDir: boolean): number {
  if (!isDir) return 0;
  if (PRIORITY_ROOT_DIRS.has(name)) return 1;
  if (DEFERRED_ROOT_DIRS.has(name)) return 3;
  if (name.startsWith(".")) return 3;
  return 2;
}

export function mimeTypeForPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.trim().toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function isExplicitBinaryMime(mimeType: string): boolean {
  if (mimeType === "image/svg+xml") return false;
  if (mimeType === "application/pdf") return true;
  return BINARY_MIME_PREFIXES.some((p) => mimeType.startsWith(p));
}

let cachedWslDistroUnc: string | null = null;
export function detectWslDistroUncRoot(platform = process.platform): string | null {
  if (platform !== "win32") return null;
  if (cachedWslDistroUnc) return cachedWslDistroUnc;
  const preferred = `\\\\wsl.localhost\\${process.env.OMB_WSL_DISTRO || "Ubuntu-24.04"}`;
  if (existsSync(preferred)) {
    cachedWslDistroUnc = preferred;
    return preferred;
  }
  try {
    const entries = readdirSync("\\\\wsl.localhost");
    const match = entries.find((d) => !d.toLowerCase().startsWith("docker-desktop"));
    if (match) {
      cachedWslDistroUnc = `\\\\wsl.localhost\\${match}`;
      return cachedWslDistroUnc;
    }
  } catch { /* ignore */ }
  return preferred;
}

function isRemoteMachine(machine: string) {
  return Boolean(machine) && !["win32", "local", "wsl"].includes(machine);
}

export function mapWorkspacePathToHostFs(machine: string, targetPath: string): string | null {
  if (isRemoteMachine(machine.trim())) return null;
  const raw = targetPath.trim();
  if (!raw) return null;
  if (/^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+/i.test(raw)) {
    if (process.platform === "win32") return raw.replace(/\//g, "\\");
    const m = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(.*)$/i.exec(raw.replace(/\//g, "\\"));
    return m ? (m[1]!.replace(/\\/g, "/") || "/") : null;
  }
  const m = machine.trim().toLowerCase();
  if (process.platform === "win32") {
    if (/^[a-zA-Z]:[\\/]/.test(raw)) return raw.replace(/\//g, "\\");
    const mntMatch = /^\/mnt\/([a-zA-Z])(\/.*)?$/.exec(raw);
    if (mntMatch) {
      const drive = mntMatch[1]!.toUpperCase();
      const rest = (mntMatch[2] || "\\").replace(/\//g, "\\");
      return `${drive}:${rest}`;
    }
    if (raw.startsWith("/")) {
      const uncRoot = detectWslDistroUncRoot();
      return uncRoot ? `${uncRoot}${raw.replace(/\//g, "\\")}` : null;
    }
    if (!m || m === "win32" || m === "local") return raw.replace(/\//g, "\\");
    return null;
  }
  // Running inside Linux/WSL directly
  const winDrive = /^([a-zA-Z]):[\\/](.*)$/.exec(raw);
  if (winDrive) {
    return `/mnt/${winDrive[1]!.toLowerCase()}/${winDrive[2]!.replace(/\\/g, "/")}`;
  }
  if (raw.startsWith("/")) return raw;
  return null;
}

export function parseFileReferenceInput(rawRef: string): { cleanPath: string; line?: number; endLine?: number } {
  let s = String(rawRef ?? "").trim();
  if ((s.startsWith("`") && s.endsWith("`")) || (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  let line: number | undefined;
  let endLine: number | undefined;

  const hashMatch = /#L(\d+)(?:-L?(\d+))?$/i.exec(s);
  if (hashMatch) {
    line = Number(hashMatch[1]);
    if (hashMatch[2]) endLine = Number(hashMatch[2]);
    s = s.slice(0, hashMatch.index);
  }
  if (s.startsWith("file://")) {
    s = decodeFileUriToPath(s) ?? s;
  }
  // A pytest node id (`tests/test_a.py::TestB::test_c`) names its file.
  s = s.replace(/(?:::\w+)+$/, "");
  // Strip trailing `(L10-20)` or `:42(:10)` / `:42-50` without stripping Windows drive `C:\`
  const parenRange = /\s*\(L(\d+)(?:-L?(\d+))?\)\s*$/i.exec(s);
  if (parenRange) {
    if (line === undefined) line = Number(parenRange[1]);
    if (endLine === undefined && parenRange[2]) endLine = Number(parenRange[2]);
    s = s.slice(0, parenRange.index);
  } else {
    const colonSuffix = /^(.*?):(\d+)(?:(?::\d+)|(?:-(\d+)))?$/.exec(s);
    if (colonSuffix && colonSuffix[1] && !/^[a-zA-Z]$/.test(colonSuffix[1])) {
      if (line === undefined) line = Number(colonSuffix[2]);
      if (endLine === undefined && colonSuffix[3]) endLine = Number(colonSuffix[3]);
      s = colonSuffix[1];
    }
  }
  return {
    cleanPath: s.trim(),
    ...(line !== undefined && Number.isFinite(line) ? { line } : {}),
    ...(endLine !== undefined && Number.isFinite(endLine) ? { endLine } : {}),
  };
}

export function detectExplicitPathTarget(rawPath: string): { machine: "win32" | "wsl"; absolutePath: string; hostFsPath: string | null } | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;

  const wslUnc = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(.*)$/i.exec(trimmed.replace(/\//g, "\\"));
  if (wslUnc) {
    const rest = (wslUnc[2] || "").replace(/\\/g, "/");
    const posixPath = posix.normalize(rest.startsWith("/") ? rest : `/${rest}`);
    const hostFsPath = process.platform === "win32"
      ? `\\\\wsl.localhost\\${wslUnc[1]}${posixPath.replace(/\//g, "\\")}`
      : posixPath;
    return { machine: "wsl", absolutePath: posixPath, hostFsPath };
  }

  const mntDrive = /^\/mnt\/([a-zA-Z])(\/.*)?$/.exec(trimmed.replace(/\\/g, "/"));
  if (mntDrive) {
    const drive = mntDrive[1]!.toUpperCase();
    const rest = (mntDrive[2] || "/").replace(/\//g, "\\");
    const winPath = win32.normalize(`${drive}:${rest}`);
    return { machine: "win32", absolutePath: winPath, hostFsPath: mapWorkspacePathToHostFs("win32", winPath) };
  }

  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    const winPath = win32.normalize(trimmed.replace(/\//g, "\\"));
    return { machine: "win32", absolutePath: winPath, hostFsPath: mapWorkspacePathToHostFs("win32", winPath) };
  }

  if (trimmed.startsWith("/")) {
    const posixPath = posix.normalize(trimmed.replace(/\\/g, "/"));
    return { machine: "wsl", absolutePath: posixPath, hostFsPath: mapWorkspacePathToHostFs("wsl", posixPath) };
  }

  return null;
}

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

export async function resolveNormalizedTarget(options: {
  path?: string;
  cwd?: string;
  machine?: string;
  resolveMachineCwd: (machine: string, rawCwd: string | undefined) => Promise<string>;
}): Promise<{
  machine: string;
  resolvedCwd: string;
  relPath: string;
  absolutePath: string;
  hostFsPath: string | null;
  outsideCwd: boolean;
}> {
  const rawPath = (options.path ?? "").trim();
  const rawCwd = (options.cwd ?? "").trim();
  if (rawPath.includes("\0") || rawCwd.includes("\0")) {
    throw badRequest("Null bytes are not allowed in file paths.");
  }

  const parsedRef = rawPath ? parseFileReferenceInput(rawPath).cleanPath : "";
  const requested = options.machine?.trim() ?? "";
  const explicit = (path: string) => isRemoteMachine(requested)
    ? (posix.isAbsolute(path) ? { machine: requested, absolutePath: posix.normalize(path), hostFsPath: null } : null)
    : detectExplicitPathTarget(path);
  const explicitPath = explicit(parsedRef);
  const explicitCwd = explicit(rawCwd);

  const machine = explicitPath?.machine
    ?? explicitCwd?.machine
    ?? ((options.machine || (process.platform === "win32" ? "win32" : "wsl")).trim());
  const isWin = (target: string) => target === "win32" || target === "local";
  const isWinTarget = isWin(machine);

  const resolvedCwd = rawCwd
    ? (explicitCwd && explicitCwd.machine === machine ? explicitCwd.absolutePath : await options.resolveMachineCwd(machine, rawCwd))
    : "";

  if (explicitPath) {
    const abs = explicitPath.absolutePath;
    const normAbs = abs.replace(/\\/g, "/").replace(/\/+$/, "");
    const normCwd = resolvedCwd.replace(/\\/g, "/").replace(/\/+$/, "");
    if (normCwd) {
      const same = isWinTarget ? normAbs.toLowerCase() === normCwd.toLowerCase() : normAbs === normCwd;
      if (same) {
        return { machine, resolvedCwd, relPath: "", absolutePath: abs, hostFsPath: explicitPath.hostFsPath, outsideCwd: false };
      }
      const pfx = `${normCwd}/`;
      if (isWinTarget ? normAbs.toLowerCase().startsWith(pfx.toLowerCase()) : normAbs.startsWith(pfx)) {
        const rel = normAbs.slice(pfx.length);
        return { machine, resolvedCwd, relPath: rel, absolutePath: abs, hostFsPath: explicitPath.hostFsPath, outsideCwd: false };
      }
    }
    return {
      machine,
      resolvedCwd: resolvedCwd || (isWinTarget ? win32.dirname(abs) : posix.dirname(abs)),
      relPath: abs,
      absolutePath: abs,
      hostFsPath: explicitPath.hostFsPath,
      outsideCwd: true,
    };
  }

  if (parsedRef === "~" || parsedRef.startsWith("~/") || parsedRef.startsWith("~\\")) {
    const homeMachine = options.machine?.trim() || machine;
    const expanded = await options.resolveMachineCwd(homeMachine, parsedRef);
    return {
      machine: homeMachine,
      resolvedCwd: (homeMachine === machine && resolvedCwd) || (isWin(homeMachine) ? win32.dirname(expanded) : posix.dirname(expanded)),
      relPath: expanded,
      absolutePath: expanded,
      hostFsPath: mapWorkspacePathToHostFs(homeMachine, expanded),
      outsideCwd: true,
    };
  }

  // Relative path inside resolvedCwd
  let cleanRel = parsedRef.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (cleanRel.split("/").some((seg) => seg === "..")) {
    throw badRequest("Path traversal outside workspace folder is not allowed.");
  }
  const sep = isWinTarget ? "\\" : "/";
  const absolutePath = resolvedCwd
    ? (cleanRel ? `${resolvedCwd.replace(/[\\/]+$/, "")}${sep}${cleanRel.replace(/\//g, sep)}` : resolvedCwd)
    : cleanRel;
  return {
    machine,
    resolvedCwd,
    relPath: cleanRel,
    absolutePath,
    hostFsPath: absolutePath ? mapWorkspacePathToHostFs(machine, absolutePath) : null,
    outsideCwd: false,
  };
}

const saves = new Map<string, Promise<unknown>>();

/**
 * Saves text over a file this computer can reach. `base` is the text the editor opened: a file that no longer
 * holds it was changed by someone else since, and is left as it is.
 */
export async function writeDirectHostFileContent(hostFsPath: string, content: string, base: string, previousPath?: string): Promise<{ ok: true; size: number }> {
  const path = await realpath(hostFsPath).catch(() => null);
  const info = path && await stat(path).catch(() => null);
  if (!path || !info || !info.isFile()) throw Object.assign(new Error("The file is no longer there."), { status: 404 });
  const save = (saves.get(path) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const before = await readFile(path);
    const current = fileText(before);
    if (current.text !== base) throw Object.assign(new Error("The file was changed since it was opened."), { status: 409 });
    const bytes = !current.readOnly && encodeText(content, current.encoding);
    if (!bytes) throw Object.assign(new Error("Cannot save in the original encoding."), { status: 403 });
    if (previousPath) writeFileAtomic(previousPath, before, { mode: info.mode & 0o777 });
    writeFileAtomic(path, bytes, { mode: info.mode & 0o777 });
    return { ok: true as const, size: bytes.length };
  });
  saves.set(path, save);
  try {
    return await save;
  } finally {
    if (saves.get(path) === save) saves.delete(path);
  }
}

export async function readDirectHostFileContent(
  hostFsPath: string,
  meta: { path: string; relativePath: string; absolutePath: string; maxBytes: number },
): Promise<HerdrFileContentResponse | null> {
  const info = await stat(hostFsPath).catch(() => null);
  if (!info) return null;
  if (info.isDirectory()) {
    throw badRequest("Cannot preview a directory as a file.");
  }
  const mimeType = mimeTypeForPath(meta.path || meta.absolutePath);
  if (isExplicitBinaryMime(mimeType)) {
    return {
      path: meta.path,
      relativePath: meta.relativePath,
      absolutePath: meta.absolutePath,
      mimeType,
      content: "",
      size: info.size,
      binary: true,
      truncated: false,
    };
  }

  const fh = await openFile(hostFsPath, "r");
  try {
    const toRead = Math.min(info.size, meta.maxBytes + 1);
    const buf = Buffer.allocUnsafe(toRead);
    const { bytesRead } = await fh.read(buf, 0, toRead, 0);
    const slice = buf.subarray(0, bytesRead);
    const truncated = info.size > meta.maxBytes || bytesRead < info.size;
    const doc = fileText(slice.subarray(0, meta.maxBytes), truncated);
    const binary = doc.text.slice(0, 8192).includes("\0");
    return {
      path: meta.path,
      relativePath: meta.relativePath,
      absolutePath: meta.absolutePath,
      mimeType,
      content: binary ? "" : doc.text,
      ...(doc.readOnly && { readOnly: true }),
      size: info.size,
      binary,
      truncated,
    };
  } finally {
    await fh.close().catch(() => {});
  }
}

/** Security invariant: a click opens a file in its default program only when that program does not run the file. */
const RUNS_ON_OPEN = new Set([
  ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi", ".msp", ".scr",
  ".hta", ".cpl", ".lnk", ".url", ".pif", ".jar", ".reg", ".application", ".appref-ms", ".msc", ".scf", ".inf", ".sct",
]);

export async function revealHostPathInExplorer(
  winOrHostPath: string,
  { spawnImpl = spawn, open = false, platform = process.platform }: { spawnImpl?: typeof spawn; open?: boolean; platform?: NodeJS.Platform } = {},
): Promise<HerdrRevealResponse> {
  const normalized = platform === "win32" ? winOrHostPath.replace(/\//g, "\\") : winOrHostPath;
  let isDir = false;
  try {
    isDir = statSync(normalized).isDirectory();
  } catch { /* if stat fails, fall back to opening parent or path directly */ }
  const opens = open && (isDir || !RUNS_ON_OPEN.has(win32.extname(normalized).toLowerCase()));

  if (platform === "win32") {
    // IMPORTANT: explorer.exe parses GetCommandLineW directly and ignores "/select,C:\..." if the whole token is quoted.
    // Passing `/select,"<path>"` with windowsVerbatimArguments: true selects the exact file on both C:\ and \\wsl.localhost\.
    // explorer.exe "<file>" opens the file in its default program.
    const safePath = normalized.replace(/"/g, "");
    const rawArg = isDir || opens ? `"${safePath}"` : `/select,"${safePath}"`;
    const child = spawnImpl("explorer.exe", [rawArg], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      windowsVerbatimArguments: true,
    });
    child.unref();
  }
  return { ok: true, revealedPath: normalized, ...(open ? { opened: opens } : {}) };
}

async function searchInsideHostCwd(hostCwd: string, needleRel: string): Promise<{ relPath: string; isDir: boolean } | null> {
  const normNeedle = needleRel.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!normNeedle) return null;
  const needleLower = normNeedle.toLowerCase();
  const isBareName = !normNeedle.includes("/");

  const queue: Array<{ hostDir: string; relPrefix: string; depth: number }> = [{ hostDir: hostCwd, relPrefix: "", depth: 0 }];
  let visited = 0;
  let ciFallback: { relPath: string; isDir: boolean } | null = null;

  while (queue.length > 0 && visited < MAX_SEARCH_VISITED) {
    const cur = queue.shift()!;
    let dirents;
    try {
      dirents = await readdir(cur.hostDir, { withFileTypes: true });
    } catch {
      continue;
    }
    if (cur.depth === 0 && dirents.length > 1) {
      dirents.sort((a, b) => {
        const rankDiff = rootEntryRank(a.name, a.isDirectory()) - rootEntryRank(b.name, b.isDirectory());
        return rankDiff !== 0 ? rankDiff : a.name.localeCompare(b.name);
      });
    }
    for (const d of dirents) {
      if (d.isDirectory() && shouldSkipSearchDir(d.name)) continue;
      visited++;
      if (visited > MAX_SEARCH_VISITED) break;
      const rel = cur.relPrefix ? `${cur.relPrefix}/${d.name}` : d.name;
      const isDir = d.isDirectory();

      if (isBareName) {
        if (d.name === normNeedle) return { relPath: rel, isDir };
        if (!ciFallback && d.name.toLowerCase() === needleLower) ciFallback = { relPath: rel, isDir };
      } else {
        if (rel === normNeedle || rel.endsWith(`/${normNeedle}`)) return { relPath: rel, isDir };
        if (!ciFallback && (rel.toLowerCase() === needleLower || rel.toLowerCase().endsWith(`/${needleLower}`))) {
          ciFallback = { relPath: rel, isDir };
        }
      }

      if (isDir && cur.depth < MAX_SEARCH_DEPTH) {
        queue.push({ hostDir: hostJoin(cur.hostDir, d.name), relPrefix: rel, depth: cur.depth + 1 });
      }
    }
  }
  return ciFallback;
}

export async function resolveWorkspaceFileReference(
  req: HerdrResolveFileRequest,
  deps: { resolveMachineCwd: (machine: string, rawCwd: string | undefined) => Promise<string> },
): Promise<HerdrResolveFileResponse> {
  const { cleanPath, line, endLine } = parseFileReferenceInput(req.rawRef);
  if (!cleanPath || cleanPath.includes("\0")) {
    throw badRequest("A valid file path reference is required.");
  }

  // A note links up to a neighbouring folder (`../raw/a.md`). Only naming a file, this may leave the folder, as a full path already may.
  const up = cleanPath.split(/[\\/]/).includes("..") && !win32.isAbsolute(cleanPath) && req.cwd ? req.cwd.trim() : "";
  const target = await resolveNormalizedTarget({
    path: posix.isAbsolute(up) ? posix.join(up, cleanPath.replace(/\\/g, "/")) : win32.isAbsolute(up) ? win32.join(up, cleanPath) : cleanPath,
    cwd: req.cwd,
    machine: req.machine,
    resolveMachineCwd: deps.resolveMachineCwd,
  });

  const isWin = target.machine === "win32" || target.machine === "local";
  const sep = isWin ? "\\" : "/";
  const titleOf = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]+/).pop() || p;

  if (target.hostFsPath) {
    const st = await stat(target.hostFsPath).catch(() => null);
    if (st) {
      return {
        ok: true,
        found: true,
        isDir: st.isDirectory(),
        machine: target.machine,
        cwd: target.outsideCwd ? (isWin ? win32.dirname(target.absolutePath) : posix.dirname(target.absolutePath)) : (target.resolvedCwd || (isWin ? win32.dirname(target.absolutePath) : posix.dirname(target.absolutePath))),
        path: target.outsideCwd ? target.absolutePath : (target.relPath || target.absolutePath),
        absolutePath: target.absolutePath,
        hostPath: target.hostFsPath,
        title: titleOf(target.absolutePath),
        ...(line !== undefined ? { line } : {}),
        ...(endLine !== undefined ? { endLine } : {}),
      };
    }
  }

  // Fallback: if cleanPath is relative/bare and resolvedCwd exists on host, search inside resolvedCwd (maxDepth=5, maxEntries=2500)
  if (!target.outsideCwd && target.resolvedCwd && target.relPath) {
    const hostCwd = mapWorkspacePathToHostFs(target.machine, target.resolvedCwd);
    if (hostCwd && existsSync(hostCwd)) {
      const matched = await searchInsideHostCwd(hostCwd, target.relPath);
      if (matched) {
        const abs = `${target.resolvedCwd.replace(/[\\/]+$/, "")}${sep}${matched.relPath.replace(/\//g, sep)}`;
        const hp = mapWorkspacePathToHostFs(target.machine, abs) ?? undefined;
        return {
          ok: true,
          found: true,
          isDir: matched.isDir,
          machine: target.machine,
          cwd: target.resolvedCwd,
          path: matched.relPath,
          absolutePath: abs,
          ...(hp ? { hostPath: hp } : {}),
          title: titleOf(abs),
          ...(line !== undefined ? { line } : {}),
          ...(endLine !== undefined ? { endLine } : {}),
        };
      }
    }
  }

  return {
    ok: true,
    found: false,
    isDir: false,
    machine: target.machine,
    cwd: target.resolvedCwd,
    path: target.relPath || target.absolutePath,
    absolutePath: target.absolutePath,
    ...(target.hostFsPath ? { hostPath: target.hostFsPath } : {}),
    title: titleOf(target.absolutePath || cleanPath),
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

const MAX_PASTE_BYTES = 25 * 1024 * 1024;
const STAGED_PASTE_TTL_MS = 24 * 60 * 60 * 1000;
const PASTE_MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

async function pruneStagedImages(dirPath: string): Promise<void> {
  try {
    const cutoff = Date.now() - STAGED_PASTE_TTL_MS;
    const entries = await readdir(dirPath);
    await Promise.all(entries.map(async (entry) => {
      if (!entry.startsWith("paste-")) return;
      const full = hostJoin(dirPath, entry);
      const st = await stat(full).catch(() => null);
      if (st && st.isFile() && st.mtimeMs < cutoff) await unlink(full).catch(() => {});
    }));
  } catch { /* best-effort */ }
}

export async function stageClipboardPasteImage(
  targetMachine: ExternalAgentMachine,
  req: ExternalAgentPasteImageRequest,
  opts: { clipboardTempDir?: string; platform?: NodeJS.Platform; wslDistro?: string } = {},
): Promise<ExternalAgentPasteImageResult> {
  const platform = opts.platform ?? process.platform;
  if (req.fileName && (req.fileName.includes("..") || /[\\/\0]/.test(req.fileName))) {
    throw badRequest("Invalid image fileName.");
  }
  const mime = String(req.mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  const ext = PASTE_MIME_EXT[mime];
  if (!ext && !req.fileName) throw badRequest("Unsupported image mimeType.");

  const rawB64 = String(req.dataBase64 ?? "").trim().replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
  if (!rawB64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(rawB64)) throw badRequest("Invalid base64 image payload.");
  const decoded = Buffer.from(rawB64, "base64");
  if (decoded.byteLength === 0) throw badRequest("Empty file.");
  if (decoded.byteLength > MAX_PASTE_BYTES) {
    throw Object.assign(new Error("The file exceeds the 25 MB limit."), { status: 413 });
  }

  const ending = ext ? `.${ext}` : `-${req.fileName!.replace(/[^\p{L}\p{N}.-]+/gu, "_").slice(-80)}`;
  const fileName = `paste-${Date.now()}-${randomBytes(4).toString("hex")}${ending}`;
  if (targetMachine === "wsl") {
    const posixPath = opts.clipboardTempDir
      ? `${opts.clipboardTempDir.replace(/\\/g, "/").replace(/\/+$/, "")}/${fileName}`
      : posix.join("/tmp/openmausbot-clipboard", fileName);
    let hostDir: string;
    if (opts.clipboardTempDir) {
      hostDir = opts.clipboardTempDir;
    } else if (platform === "win32") {
      const distro = opts.wslDistro || process.env.OMB_WSL_DISTRO || win32.basename(detectWslDistroUncRoot(platform)!);
      const wslLocalhostRoot = `\\\\wsl.localhost\\${distro}\\tmp`;
      const wslDollarRoot = `\\\\wsl$\\${distro}\\tmp`;
      const baseTmp = existsSync(wslLocalhostRoot) || !existsSync(wslDollarRoot) ? wslLocalhostRoot : wslDollarRoot;
      hostDir = win32.join(baseTmp, "openmausbot-clipboard");
    } else {
      hostDir = "/tmp/openmausbot-clipboard";
    }
    await mkdir(hostDir, { recursive: true });
    const join = platform === "win32" && !opts.clipboardTempDir ? win32.join : hostJoin;
    await writeFile(join(hostDir, fileName), decoded);
    void pruneStagedImages(hostDir);
    const shellSafe = /\s/.test(posixPath) ? `'${posixPath.replace(/'/g, "'\\''")}' ` : `${posixPath} `;
    return { ok: true, path: posixPath, shellText: shellSafe };
  }

  const hostDir = opts.clipboardTempDir ?? (platform === "win32" ? win32.join(tmpdir(), "openmausbot-clipboard") : hostJoin(tmpdir(), "openmausbot-clipboard"));
  await mkdir(hostDir, { recursive: true });
  const fullWinPath = platform === "win32" && !opts.clipboardTempDir ? win32.join(hostDir, fileName) : hostJoin(hostDir, fileName);
  await writeFile(fullWinPath, decoded);
  void pruneStagedImages(hostDir);
  const shellText = /\s/.test(fullWinPath) ? `"${fullWinPath}" ` : `${fullWinPath} `;
  return { ok: true, path: fullWinPath, shellText };
}
