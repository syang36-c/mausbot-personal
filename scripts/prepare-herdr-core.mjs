/** Stages Windows herdr-core binaries (herdr-core.exe, hc.exe, conpty/) into dist-native/herdr-core/win32-x64/. */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEST_DIR = path.join(REPO_ROOT, "dist-native", "herdr-core", "win32-x64");

function hasCoreBinaries(dir) {
  return (
    Boolean(dir) &&
    existsSync(path.join(dir, "herdr-core.exe")) &&
    existsSync(path.join(dir, "hc.exe"))
  );
}

export function resolveHerdrCoreSourceDir(env = process.env) {
  const candidates = [];
  if (env.HERDR_CORE_DIR?.trim()) candidates.push(env.HERDR_CORE_DIR.trim());
  if (env.LOCALAPPDATA?.trim()) {
    candidates.push(path.win32.join(env.LOCALAPPDATA.trim(), "Programs", "herdr-core"));
  }
  if (env.USERPROFILE?.trim()) {
    candidates.push(
      path.win32.join(env.USERPROFILE.trim(), "AppData", "Local", "Programs", "herdr-core"),
    );
  }
  candidates.push("C:\\Users\\admin\\AppData\\Local\\Programs\\herdr-core");
  candidates.push("/mnt/c/Users/admin/AppData/Local/Programs/herdr-core");

  if (existsSync("/mnt/c/Users")) {
    const skip = new Set(["Public", "Default", "Default User", "All Users"]);
    try {
      for (const user of readdirSync("/mnt/c/Users")) {
        if (!skip.has(user) && user !== "admin") {
          candidates.push(path.posix.join("/mnt/c/Users", user, "AppData/Local/Programs/herdr-core"));
        }
      }
    } catch {}
  }

  for (const candidate of candidates) {
    if (hasCoreBinaries(candidate)) return candidate;
  }
  return null;
}

export function stageHerdrCore(options = {}) {
  const sourceDir = options.sourceDir ?? resolveHerdrCoreSourceDir(options.env);
  const destDir = options.destDir ?? DEST_DIR;
  const allowMissing = Boolean(options.allowMissing);

  if (!sourceDir || !hasCoreBinaries(sourceDir)) {
    if (allowMissing) {
      return { ok: false, skipped: true, destDir };
    }
    throw new Error(
      "Could not locate Windows herdr-core installation (expected herdr-core.exe + hc.exe in HERDR_CORE_DIR or %LOCALAPPDATA%\\Programs\\herdr-core).",
    );
  }

  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });

  for (const bin of ["herdr-core.exe", "hc.exe"]) {
    cpSync(path.join(sourceDir, bin), path.join(destDir, bin));
  }

  const conptySrc = path.join(sourceDir, "conpty");
  if (existsSync(conptySrc)) {
    cpSync(conptySrc, path.join(destDir, "conpty"), { recursive: true });
  }

  const noticesSrc = path.join(sourceDir, "THIRD-PARTY-NOTICES");
  if (existsSync(noticesSrc)) {
    cpSync(noticesSrc, path.join(destDir, "THIRD-PARTY-NOTICES"), { recursive: true });
  }

  const stagedFiles = [
    path.join(destDir, "herdr-core.exe"),
    path.join(destDir, "hc.exe"),
  ];
  for (const file of stagedFiles) {
    if (!existsSync(file) || statSync(file).size === 0) {
      throw new Error(`Staged herdr-core binary missing or empty: ${file}`);
    }
  }

  return { ok: true, sourceDir, destDir };
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const allowMissing = process.argv.includes("--allow-missing");
  const result = stageHerdrCore({ allowMissing });
  if (result.skipped) {
    console.warn(`[prepare-herdr-core] Skipped staging (herdr-core not found); dest=${result.destDir}`);
  } else {
    console.log(`[prepare-herdr-core] Staged ${result.sourceDir} -> ${result.destDir}`);
  }
}
