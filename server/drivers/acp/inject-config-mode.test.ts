import { mkdtempSync, readdirSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { engineHomes } from "../../engine-homes/engine-homes.ts";
import { localConfigs, spawnAcp } from "./local-config.ts";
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
  engineHomes.stop();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("private local model configuration", () => {
  it.each([["KIMI_CODE_HOME", "config.toml"], ["HERMES_HOME", "config.yaml"], ["GROK_HOME", "config.toml"], ["FACTORY_HOME_OVERRIDE", ".factory/settings.json"]] as const)(
    "keeps the team spawn's %s token out of permanent sign-ins", async (key, file) => {
      const root = temp("omb-team-config-");
      const dataDir = join(root, "data");
      const env = { ...process.env, HOME: root };
      engineHomes.start({ dataDir, serverHome: root, audienceOf: () => "team", threads: () => [], env });
      localConfigs.set(env, { home: key, file, text: "test-token" });
      const script = `const home = process.env.${key}; console.log(home);
        console.log(require('node:fs').readFileSync(require('node:path').join(home, '${file}'), 'utf8'))`;
      const child = engineHomes.within("thread", () => spawnAcp(process.execPath, ["-e", script], { env, box: false }, "bot"));
      let output = "";
      child.stdout.on("data", (chunk) => { output += chunk; });
      expect((await once(child, "close"))[0]).toBe(0);
      const [home, token] = output.trim().split(/\r?\n/);
      expect(token).toBe("test-token");
      await vi.waitFor(() => expect(existsSync(join(home!, file))).toBe(false));
      expect(readdirSync(dataDir, { recursive: true }).filter((path) => String(path).endsWith(file))).toEqual([]);
    },
  );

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
