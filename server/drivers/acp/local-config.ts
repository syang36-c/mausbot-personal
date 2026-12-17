import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../../atomic.ts";
import { DATA_DIR } from "../../config.ts";
import { engineHomes } from "../../engine-homes/engine-homes.ts";
import { spawnCli, type CliOwner, type CliSpawnOptions } from "../../procs.ts";

type LocalConfig = { home: "GROK_HOME" | "KIMI_CODE_HOME" | "FACTORY_HOME_OVERRIDE" | "HERMES_HOME" | "QWEN_HOME"; file: string; text: string };

export const localConfigs = new WeakMap<NodeJS.ProcessEnv, LocalConfig>();
const writers = new Map<string, symbol>();

export function spawnAcp(cli: string, args: string[], opts: CliSpawnOptions, owner?: CliOwner, session?: { instanceId: string; threadId: string }) {
  const config = opts.env && localConfigs.get(opts.env);
  if (!config) return { child: spawnCli(cli, args, opts, owner), env: opts.env ?? process.env };
  const root = join(DATA_DIR, session ? "local-model-homes" : "tmp");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const scope = [session?.instanceId, session?.threadId, engineHomes.scope(), config.home, opts.env?.[config.home] ?? opts.env?.HOME];
  const home = session ? join(root, createHash("sha256").update(JSON.stringify(scope)).digest("hex")) : mkdtempSync(join(root, "local-model-"));
  const path = join(home, config.file);
  const writer = Symbol();
  const cleanup = () => {
    if (writers.get(path) !== writer) return;
    writers.delete(path);
    if (!session) {
      void rm(home, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
      return;
    }
    try {
      if (lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { force: true });
    } catch (error) {
      console.warn("Could not remove private local model configuration", error);
    }
  };
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    if (!lstatSync(home).isDirectory()) throw new Error("Invalid local model home");
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (!lstatSync(dirname(path)).isDirectory()) throw new Error("Invalid local model directory");
    writeFileAtomic(path, config.text, { mode: 0o600, durable: false });
    writers.set(path, writer);
    const box = typeof opts.box === "object" ? { ...opts.box, rw: [...opts.box.rw ?? [], home] } : opts.box;
    const child = spawnCli(cli, args, { ...opts, box, privateHome: { name: config.home, path: home } }, owner);
    child.once("close", cleanup);
    return { child, env: { ...opts.env, [config.home]: home } };
  } catch (error) {
    cleanup();
    throw error;
  }
}
