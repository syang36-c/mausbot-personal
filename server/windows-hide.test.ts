// A console-subsystem child spawned without windowsHide opens a visible console window on
// Windows. Every spawn/exec site in server/ and electron/ must set windowsHide (a no-op elsewhere), spread
// OWN_GROUP, or be allowlisted here with the reason it may stay as it is.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const repoRelative = (root: string, file: string, getRelative = relative): string => getRelative(root, file).replace(/\\/g, "/");
const APIS = ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"];

const isTestFile = (name: string): boolean =>
  /\.(test|node-test|e2e|integration|spec)\.[cm]?[jt]sx?$/.test(name) || name.endsWith(".d.ts");

function childProcessFiles(): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) visit(path);
      else if (!isTestFile(entry) && /\.(ts|mts|mjs)$/.test(entry) && readFileSync(path, "utf8").includes("node:child_process")) found.push(path);
    }
  };
  for (const dir of ["server", "electron"]) visit(join(ROOT, dir));
  return found;
}

/** child_process entry points plus the local names bound to them (`promisify(execFile)`, `run = options.run ?? execFileAsync`, `run = execFile`). */
function trackedNames(src: string): Set<string> {
  const names = new Set(APIS);
  for (const match of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']node:child_process["']/g)) {
    for (const binding of (match[1] ?? "").split(",")) {
      const parts = binding.trim().split(/\s+as\s+/);
      if (APIS.includes(parts[0] ?? "") && parts[1]) names.add(parts[1]);
    }
  }
  for (const match of src.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s*["']node:child_process["']/g)) {
    for (const api of APIS) names.add(`${match[1]}.${api}`);
  }
  for (let round = 0; round < 3; round++) {
    const bare = (identifier: string | undefined): boolean => identifier !== undefined && names.has(identifier);
    const aliased = (name: string | undefined, rhs: string | undefined): void => {
      if (name && !names.has(name) && bare(rhs)) names.add(name);
    };
    for (const m of src.matchAll(/(?:const|let)\s+(\w+)(?:\s*:[^=]+)?\s*=\s*promisify\(([\w$.]+)\)/g)) aliased(m[1], m[2]);
    for (const m of src.matchAll(/(?:const|let)\s+(\w+)(?:\s*:[^=]+)?\s*=\s*(?:[\w$.]+\s*\?\?\s*)?(\w+)\s*(?![\w(=])/g)) aliased(m[1], m[2]);
    for (const m of src.matchAll(/(?<![\w.=])(\w+)\s*=\s*(?!=)(\w+)\s*(?![\w(=])/g)) aliased(m[1], m[2]);
  }
  return names;
}

/** One entry per allowed unhidden site: `file` is repo-relative (a trailing `/` allows the whole directory), `match` picks the call when the file has several. */
const ALLOWED: Array<{ file: string; match?: string; why: string }> = [
  // Test rigs: spawn fixture servers under vitest on CI runners, never in the shipped desktop app.
  { file: "server/testing/", why: "test rig, runs under vitest only" },

  // Linux-only features and probes.
  { file: "server/bot-box/box-bridge.ts", match: "spawn(command[0]!", why: "runs inside the Linux bot box" },
  { file: "server/bot-box/box-probe.ts", match: "spawnSync(spec.engine.name", why: "runs inside the Linux bot box" },
  { file: "server/bot-box/box-probe.ts", match: 'spawnSync("python3"', why: "runs inside the Linux bot box" },
  { file: "server/bot-box/detect.ts", match: "spawnSync(bwrap", why: "bubblewrap probe; box detection reports not-linux off Linux" },
  { file: "server/bot-box/self-check.ts", match: 'spawn("sleep"', why: "Linux box self-check" },
  { file: "server/bot-box/self-check.ts", match: "spawn(wrapped.command", why: "Linux box self-check" },
  { file: "server/browser/desktop/policy.ts", match: "execFileSync(candidate", why: "bwrap sandbox policy probe, Linux" },
  { file: "server/browser/desktop/displays.ts", match: "spawn(xvnc", why: "Xvnc per-display server, Linux desktops only" },
  { file: "server/browser/desktop/displays.ts", match: "spawnProcess(file, args", why: "Xvnc per-display server, Linux desktops only" },
  { file: "server/caddy.ts", match: 'spawnSync("tar"', why: "ensureCaddy refuses win32 before any download; the tar extraction is POSIX-only" },
  { file: "server/cloud-clock-keeper.ts", match: "spawnSync(DATE", why: "/bin/date clock step, Linux cloud home" },
  { file: "server/cloud-home-start.ts", match: 'spawnSync("/usr/bin/flock"', why: "Linux cloud home" },
  { file: "server/cloud-home-start.ts", match: "spawnSync(command, args", why: "Linux cloud home" },
  { file: "server/cloud-home-start.ts", match: "spawn(command, args, { env: clockPipe", why: "Linux cloud home" },
  { file: "server/cloud-home-start.ts", match: "spawn(edgeBin", why: "Linux cloud home" },
  { file: "server/cloud-home-start.ts", match: "spawn(tunnel.command", why: "Linux cloud home" },
  { file: "server/fleet-cli.ts", match: 'execFileSync("/usr/bin/getent"', why: "Linux root fleet agent (getuid/getent)" },
  { file: "server/fleet-cli.ts", match: "execFileSync(process.execPath", why: "Linux root fleet agent (getuid/getent)" },
  { file: "server/fleet-cli.ts", match: "spawn(command!", why: "Linux root fleet agent (getuid/getent)" },
  { file: "server/harness/wsl-launch.ts", match: 'execFileSync("wslinfo"', why: "WSL networking probe; called only on Linux" },
  { file: "server/host/conversation-folder-cleanup.ts", match: 'execFile("rm"', why: "GNU rm probe, Linux-gated" },
  { file: "server/host/conversation-folder-cleanup.ts", match: 'execFile("nice"', why: "GNU coreutils, Linux" },
  { file: "server/host/conversation-folder-cleanup.ts", match: 'execFile("chmod"', why: "GNU coreutils, Linux" },
  { file: "server/meetings/meetbot.ts", match: 'execFileSync("pactl"', why: "PulseAudio null sink, Linux meeting bot" },
  { file: "server/meetings/meetbot.ts", match: 'execFileSync("ffmpeg"', why: "Linux meeting bot" },
  { file: "server/meetings/meetbot.ts", match: "spawn(config.chrome", why: "/usr/bin/google-chrome, Linux meeting bot" },
  { file: "server/meetings/meetbot.ts", match: 'spawn("bash"', why: "whisper venv install, Linux" },
  { file: "server/meetings/meetbot.ts", match: "spawn(python", why: "whisper worker, Linux" },
  { file: "server/meetings/meetbot.ts", match: 'spawn("ffmpeg"', why: "Linux meeting bot" },
  { file: "server/server-launcher.ts", match: "spawn(process.execPath, server.args", why: "Linux container image entry" },
  { file: "server/engine-records.ts", match: "execFile(PS, args", why: "ps(1) process records, POSIX" },
  { file: "server/engine-records.ts", match: "execFileSync(PS", why: "ps(1) process records, POSIX" },
  { file: "server/proc-descendants.ts", match: "execFileSync(process.platform", why: "ps(1), POSIX" },

  // macOS-only.
  { file: "server/browser/chrome/resolve.ts", match: 'spawnSync("osascript"', why: "macOS AppleScript probe" },
  { file: "server/engine-standalone.ts", match: 'execFile("/usr/bin/codesign"', why: "macOS code signing" },
  { file: "server/headless/saved-servers.ts", match: 'spawnSync("/usr/bin/security"', why: "macOS keychain" },
  { file: "electron/build-speech-helper.mjs", match: '"swiftc"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-speech-helper.mjs", match: '"lipo"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-speech-helper.mjs", match: '"codesign"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-pointer-helper.mjs", match: '"swift"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-pointer-helper.mjs", match: '"lipo"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-pointer-helper.mjs", match: '"codesign"', why: "macOS build tool, not shipped runtime" },
  { file: "electron/build-pointer-helper.mjs", match: "execFile(process.execPath", why: "development build of the macOS pointer helper; talk-main starts it only on darwin" },
  { file: "electron/cloud-sync-mark.mjs", match: "/usr/bin/xattr", why: "macOS quarantine mark; the win32 branch writes Zone.Identifier without a child" },
  { file: "electron/cua.mjs", match: 'execFileAsync("/usr/bin/open"', why: "darwin-gated standalone driver attach (returns null off darwin)" },
  { file: "electron/shell-path.mjs", match: 'execFile(shell, ["-l", "-i", "-c"', why: "POSIX login-shell PATH probe; commandPath returns env.PATH on win32" },
  { file: "electron/speech.mjs", match: "/usr/bin/mkfifo", why: "macOS speech lifeline fifo" },
  { file: "electron/speech.mjs", match: "/usr/bin/open", why: "macOS helper launch; the Windows path sets windowsHide" },
  { file: "electron/system-name.mjs", match: "/usr/bin/id", why: "goes through run(), which sets windowsHide" },
  { file: "electron/system-name.mjs", match: 'exec("getent"', why: "goes through run(), which sets windowsHide" },
  { file: "electron/system-proxy.mjs", match: 'execFile("/usr/sbin/scutil"', why: "macOS proxy settings" },

  // Options come prebuilt, deliberately detached, or through an approved hiding helper.
  { file: "server/drivers/antigravity-runtime.ts", match: 'execFile(executablePath, ["--version"], options', why: "options are built just above with windowsHide" },
  { file: "server/drivers/codex-process.ts", match: "spawn()", why: "spawnHoldingSlot's callback parameter; callers spawn through spawnCli/execFileInGroup, which hide" },
  { file: "server/drivers/device-auth.ts", match: "private exec(args", why: "method declaration; its body spawns via procs.ts spawnCli, which hides on Windows" },
  { file: "server/github/gh-cli.ts", match: "spawn(file: string", why: "interface declaration, not a call" },
  { file: "server/github/gh-cli.ts", match: "spawn(file, args, env) {", why: "adapter method definition; its body sets windowsHide" },
  { file: "server/headless/prompt.ts", match: 'spawn(command, args, { stdio: "ignore", detached: true }', why: "deliberately detached + unref'd browser opener; Windows' opener rundll32 is GUI-subsystem" },
  { file: "server/env-path.ts", match: 'spawn(shell, ["-l", "-i", "-c"', why: "POSIX login-shell PATH probe ($SHELL), deliberately detached: an interactive shell takes the terminal's foreground" },
  { file: "server/vps-ssh.ts", match: 'execFile("ssh"', why: "needs a ControlMaster config, and prepareVpsSsh returns configPath null on win32, so ensureVpsSshMaster returns before this" },
  { file: "server/mcp-bridge.ts", match: "shell: false, windowsHide, env, stdio", why: "consoleChild selects windowsHide at the bridge caller" },
  { file: "server/mcp-gate.ts", match: '...(process.platform === "win32" ? { windowsHide: true } : {})', why: "windowsHide is true on win32" },
  { file: "server/procs.ts", match: '...(process.platform === "win32" ? { windowsHide: true } : { detached: true })', why: "windowsHide is true on win32" },
  { file: "server/memory-store.ts", match: 'stdio: "ignore", windowsHide: false, detached: true', why: "GUI openers must remain visible on Windows" },
  { file: "electron/elevated-install.mjs", match: "pkexec", why: "Linux package install (pkexec + .deb)" },
  { file: "electron/terminal-launch.mjs", match: "run(executable, args, options", why: "options come from the callers; the win32 caller passes windowsHide: true" },
];

interface Site { line: number; api: string; text: string; call: ts.CallExpression }

function callSites(src: string, names: Set<string>): Site[] {
  const sites: Site[] = [];
  const source = ts.createSourceFile("scan.ts", src, ts.ScriptTarget.Latest, true);
  function trackedCallee(expr: ts.Expression): string | undefined {
    if (ts.isParenthesizedExpression(expr)) return trackedCallee(expr.expression);
    if (ts.isConditionalExpression(expr)) return trackedCallee(expr.whenTrue) ?? trackedCallee(expr.whenFalse);
    if (ts.isBinaryExpression(expr) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(expr.operatorToken.kind)) {
      return trackedCallee(expr.left) ?? trackedCallee(expr.right);
    }
    const name = expr.getText(source);
    return names.has(name) ? name : undefined;
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const api = trackedCallee(node.expression);
      if (api) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        sites.push({ line, api, text: node.getText(source), call: node });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

function hidesConsole(site: Site): boolean {
  return site.call.arguments.slice(1, 3).some((argument) => {
    if (!ts.isObjectLiteralExpression(argument)) return false;
    let hidden = false;
    for (const property of argument.properties) {
      if (ts.isSpreadAssignment(property)) hidden = ts.isIdentifier(property.expression) && property.expression.text === "OWN_GROUP";
      else if (ts.isPropertyAssignment(property) && property.name.getText().replace(/^["']|["']$/g, "") === "windowsHide") {
        hidden = property.initializer.kind === ts.SyntaxKind.TrueKeyword;
      }
    }
    return hidden;
  });
}

describe("windows console hiding", () => {
  it.each([
    ['import { spawn as start } from "node:child_process"; start("cmd.exe");', "start"],
    ['import * as cp from "node:child_process"; cp.spawn("cmd.exe");', "cp.spawn"],
    ['import { execFile } from "node:child_process"; const run = promisify(execFile); run("cmd.exe");', "run"],
    ['import * as cp from "node:child_process"; const run = promisify(cp.execFile); run("cmd.exe", [], { windowsHide: false });', "run"],
  ])("detects an unhidden child process through imported bindings", (src, api) => {
    const site = callSites(src, trackedNames(src)).find((candidate) => candidate.api === api);
    expect(site).toBeDefined();
    expect(site && hidesConsole(site)).toBe(false);
  });

  it.each([
    'spawn("cmd.exe", [], { windowsHide: false })',
    'spawn("windowsHide")',
    'spawn("cmd.exe", ["windowsHide: true"])',
    'spawn("cmd.exe", [], { env: { windowsHide: true } })',
    'spawn("cmd.exe", [], { windowsHide: true, windowsHide: false })',
    'spawn("cmd.exe", [], { windowsHide: true, ...other })',
    'spawn("cmd.exe", [], { windowsHide: true, note: ")", ...{ windowsHide: false } })',
    `spawn("cmd.exe", [], { windowsHide: true, note: "${"x".repeat(8_000)}", ...{ windowsHide: false } })`,
    'spawn("cmd.exe", [], { ...OWN_GROUP, windowsHide: false })',
    'spawn("cmd.exe", [], { note: "windowsHide: true" })',
    'spawn({ windowsHide: true }, [])',
    'spawn("cmd.exe", [], { /* windowsHide: true */ })',
  ])("rejects an unrelated or disabled hiding option", (src) => {
    const site = callSites(src, trackedNames(src))[0];
    expect(site && hidesConsole(site)).toBe(false);
  });

  it.each([
    'spawn("cmd.exe", [], { windowsHide: true })',
    'spawn("cmd.exe", [], { ...OWN_GROUP })',
    'import * as cp from "node:child_process"; const run = promisify(cp.execFile); run("cmd.exe", [")"], { windowsHide: true })',
    'spawn("cmd.exe", [`run ${f(")")}`], { windowsHide: true })',
    'spawn("cmd.exe", [")"], { windowsHide: true }).once("error", onError)',
    'spawn("cmd.exe", [")"], { windowsHide: true }) as ChildProcess',
    'spawn("cmd.exe", [/\\)/], { windowsHide: true })',
  ])("accepts an enabled hiding option", (src) => {
    const site = callSites(src, trackedNames(src))[0];
    expect(site && hidesConsole(site)).toBe(true);
  });

  it("distinguishes method declarations from calls to a child process", () => {
    const src = 'interface Client { spawn(): void } class Real { spawn() { return (options.spawnImpl ?? spawn)("cmd.exe") } }';
    expect(callSites(src, trackedNames(src)).map((site) => site.api)).toEqual(["spawn"]);
  });

  it("normalizes Windows paths for the allowlist", () => {
    expect(repoRelative("C:\\repo\\", "C:\\repo\\server\\testing\\fixture.ts", win32.relative)).toBe("server/testing/fixture.ts");
  });

  it("every child_process spawn in server/ and electron/ hides its console on Windows or is allowlisted", () => {
    const unhidden: string[] = [];
    for (const file of childProcessFiles()) {
      const rel = repoRelative(ROOT, file);
      const src = readFileSync(file, "utf8");
      const lines = src.split("\n");
      for (const site of callSites(src, trackedNames(src))) {
        if (hidesConsole(site)) continue;
        const line = (lines[site.line - 1] ?? "").trim();
        const why = ALLOWED.find((entry) =>
          (entry.file.endsWith("/") ? rel.startsWith(entry.file) : rel === entry.file)
          && (!entry.match || `${site.text}\n${line}`.includes(entry.match)),
        )?.why;
        if (!why) unhidden.push(`${rel}:${site.line} [${site.api}] ${line.replace(/\s+/g, " ").slice(0, 130)}`);
      }
    }
    expect(unhidden, [
      "child_process sites that hide no console on Windows (add windowsHide: true, or an allowlist entry with the",
      "reason it stays unhidden: POSIX-only, deliberately detached, or an approved helper):",
      ...unhidden,
    ].join("\n")).toEqual([]);
  });
});
