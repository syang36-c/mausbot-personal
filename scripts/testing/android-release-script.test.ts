import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../android-release.sh", import.meta.url));

describe("scripts/android-release.sh APK integrity verification", () => {
  it("verifies 16KB zipalign and cryptographic apksigner certs instead of raw grep -qa", () => {
    const source = readFileSync(SCRIPT, "utf8");
    expect(source).not.toMatch(/\bgrep\s+-[a-zA-Z]*a\b.*\$apk/);
    expect(source).toContain("zipalign");
    expect(source).toMatch(/zipalign["']?\s+-c\s+-P\s+16\s+4\b/);
    expect(source).toContain("apksigner");
    expect(source).toMatch(/apksigner["']?\s+verify\s+--print-certs\b/);
    expect(source).toContain("OpenMausBot Android personal");
  });

  it("passes bash syntax check", () => {
    const check = spawnSync("bash", ["-n", SCRIPT], { encoding: "utf8", timeout: 5_000 });
    expect(check.error).toBeUndefined();
    expect(check.status, check.stderr).toBe(0);
  });
});
