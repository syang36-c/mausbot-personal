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
});
