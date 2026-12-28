import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../win-install.sh", import.meta.url));
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("scripts/win-install.sh install log synchronization", () => {
  it("truncates LOG synchronously before launching the detached installer in append mode", () => {
    const source = readFileSync(SCRIPT, "utf8");
    const lines = source.split(/\r?\n/);
    const launchIdx = lines.findIndex((line) => line.includes("setsid nohup") && line.includes("--install"));
    expect(launchIdx).toBeGreaterThan(-1);

    const truncateIdx = lines.findIndex((line) => /^\s*:\s*>\s*"\$LOG"\s*$/.test(line));
    expect(
      truncateIdx,
      "scripts/win-install.sh must synchronously truncate $LOG with `: > \"$LOG\"` before `setsid nohup ... --install` to prevent reading a stale `=== INSTALL OK` from the previous run",
    ).toBeGreaterThan(-1);
    expect(truncateIdx).toBeLessThan(launchIdx);

    const launchLine = lines[launchIdx]!;
    expect(launchLine).toContain('>> "$LOG"');
    expect(launchLine).not.toMatch(/[^>]> "\$LOG"/);
  });

  it("waits for the new install sentinel instead of reading a stale INSTALL OK from a prior run", () => {
    const dir = mkdtempSync(join(tmpdir(), "omb-win-install-log-"));
    tempDirs.push(dir);
    const logPath = join(dir, "install.log");
    const markerPath = join(dir, "done.marker");
    writeFileSync(logPath, "=== INSTALL OK\n");

    const script = [
      "set -euo pipefail",
      `LOG=${JSON.stringify(logPath)}`,
      `MARKER=${JSON.stringify(markerPath)}`,
      ': > "$LOG"',
      '(sleep 0.2; echo "=== INSTALL OK"; touch "$MARKER") >> "$LOG" 2>&1 < /dev/null &',
      'until grep -qE "^=== INSTALL (OK|FAILED)" "$LOG" 2>/dev/null; do sleep 0.05; done',
      'test -f "$MARKER"',
      'cat "$LOG"',
      'grep -q "^=== INSTALL OK" "$LOG"',
    ].join("\n");

    const result = spawnSync("bash", ["-c", script], { encoding: "utf8", timeout: 5_000 });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("=== INSTALL OK");
  });

  it("ends a failed detached install with a result line and refuses a second install while one runs", () => {
    const lines = readFileSync(SCRIPT, "utf8").split(/\r?\n/);
    const at = (pattern: RegExp, from = 0) => lines.findIndex((line, index) => index >= from && pattern.test(line));
    const installBranch = at(/--install/);
    const taskkill = at(/taskkill\.exe/, installBranch);
    const trap = at(/^\s*trap .*EXIT/, installBranch);
    expect(trap, "the detached stage needs an EXIT trap that prints the FAILED marker when it dies without one").toBeGreaterThan(-1);
    expect(trap).toBeLessThan(taskkill);
    expect(lines[trap]).toContain("=== INSTALL FAILED");
    const lock = at(/flock -n/);
    expect(lock, "one install owns the checkout and the log until its detached stage ends").toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(at(/^fi$/, installBranch));
  });

  it("checks for working bots again after the build, right before the app is stopped", () => {
    const lines = readFileSync(SCRIPT, "utf8").split(/\r?\n/);
    const build = lines.findIndex((line) => line.includes("build.cmd"));
    const launch = lines.findIndex((line) => line.includes("setsid nohup") && line.includes("--install"));
    const checks = lines.flatMap((line, index) => (/^refuse_if_working$/.test(line) ? [index] : []));
    expect(checks).toHaveLength(2);
    expect(checks[0]).toBeLessThan(build);
    expect(checks[1]).toBeGreaterThan(build);
    expect(checks[1]).toBeLessThan(launch);
  });

  it("type-checks the commit and builds its UI in WSL, and the Windows build runs neither tsc nor vite", () => {
    const lines = readFileSync(SCRIPT, "utf8").split(/\r?\n/);
    const at = (text: string) => lines.findIndex((line) => line.includes(text));
    const build = at("build.cmd");
    const steps = [at("pnpm install --frozen-lockfile"), at("pnpm -s typecheck && pnpm -s exec vite build"), at('rm -rf "$S/dist"'), at('cp -r "$tree/dist" "$S/dist"'), build];
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(lines[build]).toContain("package:win:prebuilt");

    const { scripts } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
    const commands = (name: string): string[] => scripts[name]!.split(" && ").flatMap((command) => {
      const nested = /^pnpm (\S+)$/.exec(command)?.[1];
      return nested && scripts[nested] ? commands(nested) : [command];
    });
    expect(commands("package:win:prebuilt").filter((command) => /^(tsc|vite) /.test(command))).toEqual([]);
    expect(commands("package:win")).toEqual([...commands("typecheck"), "vite build", ...commands("package:win:prebuilt")]);
  });

  it("verifies that the answer on 8799 is MausBot's, and that its old ports are kept rather than the whole machine's unchanged", () => {
    const source = readFileSync(SCRIPT, "utf8");
    expect(source).toMatch(/healthy\(\).*grep -q '"app":"openmausbot"'/);
    expect(source).not.toMatch(/"\$\(ports\)" (=|!=) "\$\(cat/);
    expect(source).toContain("comm -23");
  });
});

/**
 * One answer of the fake tasklist.exe; the last one repeats. `ended` puts the setup's files in place first, and
 * `running-until-reported` ends the setup only after the script has written its result.
 */
type Poll = "absent" | "running" | "running-until-reported" | "ended" | "fails" | "hangs";

/** What the build has under resources; Vite puts a hash of the content in the names under ui/assets. */
const BUILD_FILES = ["server/index.js", "app.asar", "ui/index.html", "ui/rail.html", "ui/assets/index-NewBuild.js", "ui/assets/LICENSE-B2iKf1gn."];

/**
 * Runs the detached stage of a copy of the script whose folders are in a temp dir and whose Windows programs are fakes.
 * The fake setup replaces every file of the build except those in `leaves`.
 */
function runInstallStage(options: { polls: Poll[]; call: "hangs" | "fails"; leaves?: string[] }) {
  const dir = mkdtempSync(join(tmpdir(), "omb-win-install-stage-"));
  tempDirs.push(dir);
  const at = (path: string) => join(dir, path);
  const build = at("mausbot-build");
  const app = at("AppData/Local/Programs/openmausbot/resources");
  const put = (root: string, file: string, content: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  mkdirSync(at("bin"));
  for (const file of BUILD_FILES) {
    put(join(build, "src/release/win-unpacked/resources"), file, "new build");
    // The real setup writes a dot at the end of a name as an underscore.
    if (!options.leaves?.includes(file)) put(at("installs"), file.replace(/\.$/, "_"), "new build");
  }
  for (const file of ["server/index.js", "app.asar", "ui/index.html", "ui/rail.html", "ui/assets/index-OldBuild.js"]) put(app, file, "old build");
  writeFileSync(join(build, "ports.before"), "127.0.0.1:8799\n");
  writeFileSync(at("polls"), `${options.polls.join("\n")}\n`);

  const fake = (name: string, body: string) => {
    writeFileSync(at(`bin/${name}`), `#!/bin/bash\nD=${JSON.stringify(dir)}\n${body}\n`);
    chmodSync(at(`bin/${name}`), 0o755);
  };
  fake("sleep", "exit 0");
  fake("timeout", 'shift; exec /usr/bin/timeout 0.2 "$@"');
  fake("taskkill.exe", "exit 0");
  fake("wslpath", 'echo "$2"');
  fake("cmd.exe", options.call === "hangs" ? 'echo $$ > "$D/call.pid"; exec /bin/sleep 60' : "exit 1");
  fake("tasklist.exe", `
poll=$(head -n 1 "$D/polls")
[ "$(wc -l < "$D/polls")" = 1 ] || sed -i 1d "$D/polls"
if [ "$poll" = running-until-reported ]; then
  poll=running
  if grep -q '^=== INSTALL' "${build}/install.log"; then
    poll=absent
    flock -n "$D/lock" true || touch "$D/locked-after-report"
  fi
fi
case $poll in
  fails) exit 1 ;;
  hangs) exec /bin/sleep 60 ;;
  running) printf '"Image Name","PID"\\r\\n"OpenMausBot-9.9.9-setup.exe","4242"\\r\\n' ;;
  ended) cp -r "$D/installs/." "${app}" ;;&
  *) printf 'INFO: No tasks are running which match the specified criteria.\\r\\n' ;;
esac`);
  fake("explorer.exe", 'touch "$D/opened"; exit 1');
  fake("curl", `echo '{"app":"openmausbot"}'`);
  fake("netstat.exe", "echo '  TCP  127.0.0.1:8799  0.0.0.0:0  LISTENING  1'");

  const source = readFileSync(SCRIPT, "utf8").replaceAll("/mnt/c/Users/admin", dir);
  expect(source).not.toContain("/mnt/");
  writeFileSync(at("win-install.sh"), source);
  const log = openSync(join(build, "install.log"), "a");
  // The caller's lock on fd 9, which the detached stage inherits.
  const locked = 'exec 9> "$1"; shift; flock -n 9 || exit 99; exec bash "$@"';
  const run = spawnSync("bash", ["-c", locked, "bash", at("lock"), at("win-install.sh"), "--install", join(build, "src/release/OpenMausBot-9.9.9-setup.exe")], {
    env: { PATH: [at("bin"), "/usr/bin", "/bin"].join(delimiter) }, stdio: ["ignore", log, log], timeout: 15_000,
  });
  closeSync(log);
  let callAlive = false;
  if (existsSync(at("call.pid"))) {
    try { process.kill(Number(readFileSync(at("call.pid"), "utf8")), "SIGKILL"); callAlive = true; } catch { callAlive = false; }
  }
  const results = readFileSync(join(build, "install.log"), "utf8").split("\n").filter((line) => line.startsWith("=== "));
  return { status: run.status, results, opened: existsSync(at("opened")), callAlive, lockedAfterReport: existsSync(at("locked-after-report")) };
}

describe.skipIf(process.platform !== "linux")("scripts/win-install.sh --install once the setup is started", () => {
  it("checks and opens the app when the setup has ended but the call that started it never returns", () => {
    expect(runInstallStage({ polls: ["running", "running", "ended"], call: "hangs" }))
      .toEqual({ status: 0, results: ["=== INSTALL OK"], opened: true, callAlive: false, lockedAfterReport: false });
  }, 30_000);

  it("waits for a setup that shows up after the call that started it has already failed", () => {
    expect(runInstallStage({ polls: ["absent", "absent", "running", "ended"], call: "fails" }))
      .toMatchObject({ status: 0, results: ["=== INSTALL OK"], opened: true });
  }, 30_000);

  it("does not take a process list that fails or never answers for the end of the setup", () => {
    expect(runInstallStage({ polls: ["running", "fails", "hangs", "running", "ended"], call: "hangs" }))
      .toMatchObject({ status: 0, results: ["=== INSTALL OK"], opened: true });
  }, 30_000);

  it.each(["hangs", "fails"] as const)("reports a setup that never started, when the call that starts it %s", (call) => {
    expect(runInstallStage({ polls: ["absent"], call }))
      .toMatchObject({ status: 1, results: ["=== INSTALL FAILED: the installed server/index.js is not this build's"], opened: false, callAlive: false });
  }, 30_000);

  it.each(["server/index.js", "app.asar", "ui/index.html", "ui/rail.html"])("reports a setup that ended without replacing %s, and leaves the app closed", (file) => {
    expect(runInstallStage({ polls: ["running", "ended"], call: "hangs", leaves: [file] }))
      .toMatchObject({ status: 1, results: [`=== INSTALL FAILED: the installed ${file} is not this build's`], opened: false });
  }, 30_000);

  it("reports a setup that ended without installing one of the UI's assets, and leaves the app closed", () => {
    expect(runInstallStage({ polls: ["running", "ended"], call: "hangs", leaves: ["ui/assets/index-NewBuild.js"] }))
      .toMatchObject({ status: 1, results: ["=== INSTALL FAILED: the installed ui/assets lacks index-NewBuild.js of this build"], opened: false });
  }, 30_000);

  it("reports a setup that does not end, and keeps the install lock until it has", () => {
    expect(runInstallStage({ polls: ["running-until-reported"], call: "hangs" }))
      .toEqual({ status: 1, results: ["=== INSTALL FAILED: the setup still runs after 10 minutes"], opened: false, callAlive: false, lockedAfterReport: true });
  }, 30_000);
});
