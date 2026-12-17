import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DATA_DIR } from "../../config.ts";
import { spawnCli } from "../../procs.ts";

type LocalConfig = { home: "GROK_HOME" | "KIMI_CODE_HOME" | "FACTORY_HOME_OVERRIDE" | "HERMES_HOME" | "QWEN_HOME"; file: string; text: string };

export const localConfigs = new WeakMap<NodeJS.ProcessEnv, LocalConfig>();

export const spawnAcp: typeof spawnCli = (cli, args, opts, owner) => {
  const config = opts.env && localConfigs.get(opts.env);
  if (!config) return spawnCli(cli, args, opts, owner);
  const root = join(DATA_DIR, "tmp");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const home = mkdtempSync(join(root, "local-model-"));
  try {
    const path = join(home, config.file);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, config.text, { mode: 0o600, flag: "wx" });
    const box = typeof opts.box === "object" ? { ...opts.box, rw: [...opts.box.rw ?? [], home] } : opts.box;
    const child = spawnCli(cli, args, { ...opts, box, privateHome: { name: config.home, path: home } }, owner);
    child.once("close", () => void rm(home, { recursive: true, force: true, maxRetries: 4 }).catch(() => {}));
    return child;
  } catch (error) {
    rmSync(home, { recursive: true, force: true });
    throw error;
  }
};
