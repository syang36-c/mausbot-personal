import { mkdtempSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { spawnAcp } from "./local-config.ts";
import { afterEach, vi, describe, expect, it } from "vitest";

import { ensureGrokInjectSlug } from "./grok.ts";
import { ensureKimiInjectAlias } from "./kimi.ts";

const dirs: string[] = [];
function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("private local model configuration", () => {
  it.each([["KIMI_CODE_HOME", ensureKimiInjectAlias], ["GROK_HOME", ensureGrokInjectSlug]] as const)(
    "limits the %s config to the lifetime of the child", async (key, inject) => {
      const root = temp("omb-cli-config-");
      const path = join(root, "config.toml");
      const original = '[ui]\nscreen_mode = "minimal"\n';
      writeFileSync(path, original, { mode: 0o644 });
      const env = { ...process.env, [key]: root };
      inject("omlx::qwen3-4b-instruct", env);
      const child = spawnAcp(process.execPath, ["-e", `console.log(process.env.${key});process.stdin.resume()`], { env, stdio: ["pipe", "pipe", "pipe"] });
      const [data] = await once(child.stdout, "data");
      const home = String(data).trim();
      try {
        const config = join(home, "config.toml");
        expect(home).not.toBe(root);
        expect(readFileSync(path, "utf8")).toBe(original);
        expect(readFileSync(config, "utf8")).toContain("api_key");
        expect(readFileSync(config, "utf8")).toContain("screen_mode");
        if (process.platform !== "win32") expect(statSync(config).mode & 0o777).toBe(0o600);
      } finally {
        child.stdin.end();
        await once(child, "close");
      }
      await vi.waitFor(() => expect(existsSync(home)).toBe(false));
    },
  );
});
