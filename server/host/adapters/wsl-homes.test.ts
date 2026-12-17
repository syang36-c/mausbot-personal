import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../../testing/cleanup.ts";
import { wslHomesRoot, wslHomeWith } from "./wsl-homes.ts";

const root = mkdtempSync(join(tmpdir(), "omb-wsl-homes-"));
afterAll(() => removeTempDir(root));

describe("wslHomeWith", () => {
  it("picks the first home holding a tool's folder, from one listing of the homes", async () => {
    mkdirSync(join(root, "ada", ".codex"), { recursive: true });
    mkdirSync(join(root, "bob", ".gemini", "antigravity-cli"), { recursive: true });
    expect(await wslHomeWith(root, [".claude", ".codex"])).toBe(join(root, "ada"));
    expect(await wslHomeWith(root, [join(".gemini", "antigravity-cli")])).toBe(join(root, "bob"));
    mkdirSync(join(root, "cat", ".claude"), { recursive: true });
    expect(await wslHomeWith(root, [".claude"])).toBe("");
  });

  it("finds nothing where the distro cannot be reached", async () => {
    expect(await wslHomeWith(join(root, "missing"), [".claude"])).toBe("");
  });

  it("names the distro's homes as Windows sees them", () => {
    expect(wslHomesRoot("Ubuntu-24.04")).toBe("\\\\wsl.localhost\\Ubuntu-24.04\\home");
  });
});
