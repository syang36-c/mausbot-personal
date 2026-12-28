import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
