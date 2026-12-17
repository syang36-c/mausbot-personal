import { join } from "node:path";

import { DATA_DIR } from "./config.ts";
import type { AnyProviderDriver } from "./contracts.ts";
import { validateAntigravityRuntime } from "./drivers/antigravity-acp.ts";
import { ANTIGRAVITY_CLI_FIRST } from "./drivers/antigravity-cli-install.ts";
import { antigravityCliTarget } from "./drivers/antigravity-cli-release.ts";
import {
  antigravityCliUpdate, antigravityCliVersions, antigravityManagedInstallAvailable, antigravityNothingInstalled, foundAntigravityCli, foundCliServes, installAntigravityRuntime,
  resolveAntigravityRuntime, isAntigravityAgyPath, isAntigravityNativeAlias, isAntigravityPinnedAlias, type AntigravityInstallOptions,
} from "./drivers/antigravity-runtime.ts";
import { launchesThroughWsl } from "./harness/wsl-launch.ts";
import { antigravityRuntimesRoot } from "./engine-roots.ts";
import { createEngineUpdater, enginePlans, type EngineUpdater, type ManagedRuntime } from "./engine-updates.ts";

type Selection = { instanceId?: string } | undefined;

/** Someone on this server uses the Antigravity runtime this app installs: an added Google account, the account's path set
 * to the CLI, or a bot (or one of its tasks) or the default model on such an account. The built-in account every home
 * lists does not count, nor does an account whose CLI path runs another program. */
export async function antigravityInUse(
  instances: Readonly<Record<string, { driver: string; config?: unknown }>>,
  selections: Iterable<Selection>,
): Promise<boolean> {
  const selected = new Set(Array.from(selections, (selection) => selection?.instanceId));
  for (const [id, entry] of Object.entries(instances)) {
    if (entry.driver !== "antigravityAgent") continue;
    const value = (entry.config as { cli?: unknown } | undefined)?.cli;
    const cli = typeof value === "string" ? value.trim() : "";
    if (launchesThroughWsl(cli)) continue;
    if (id === "antigravity" && !selected.has(id) && !isAntigravityNativeAlias(cli)) continue;
    if (!cli || isAntigravityNativeAlias(cli) || isAntigravityPinnedAlias(cli)) return true;
    if (isAntigravityAgyPath(cli) && (await resolveAntigravityRuntime(cli).catch(() => null))?.source !== "override") return true;
  }
  return false;
}

/** Google's Antigravity CLI, installed and updated from its channel only while the server is opted in
 * (OMB_ANTIGRAVITY_NATIVE_CLI=1) or the runtime is in use here; a computer with the retired Classic runtime gets the CLI
 * in its place. A first install also waits while the person's own CLI here serves this app. Otherwise nothing is
 * downloaded until the card's install. */
export function antigravityManagedRuntime(
  options: Pick<AntigravityInstallOptions, "baseDir" | "fetchImpl" | "cliRelease" | "validate"> & {
    latest?: NonNullable<Parameters<typeof antigravityCliUpdate>[0]>["latest"];
    /** Antigravity is in use on this server. */
    wanted?: () => boolean | Promise<boolean>;
    /** The opt-in, read at start; given in tests. */
    cliFirst?: boolean;
    /** An install starts or ends: the cards read the engine again. */
    changed?: () => void;
    /** The person installed the CLI here themselves; given in tests. */
    foundCli?: () => Promise<boolean>;
  } = {},
): ManagedRuntime {
  const used = () => (options.cliFirst ?? ANTIGRAVITY_CLI_FIRST) || options.wanted?.();
  const firstInstall = async (): Promise<boolean> =>
    antigravityCliTarget(process.platform, process.arch) !== null
    && await antigravityNothingInstalled(options.baseDir)
    && !(await (options.foundCli ?? (async () => foundCliServes(await foundAntigravityCli())))());
  return {
    older: async (skip = []) => {
      if (skip.includes("native") || !await used()) return null;
      if (await firstInstall()) return { version: "none", channel: "native", first: true };
      const cli = await antigravityCliUpdate({ baseDir: options.baseDir, latest: options.latest });
      return cli ? { version: cli, channel: "native" } : null;
    },
    install: async () => {
      options.changed?.();
      try {
        return (await installAntigravityRuntime({
          validate: options.validate ?? validateAntigravityRuntime,
          baseDir: options.baseDir,
          fetchImpl: options.fetchImpl,
          cliRelease: options.cliRelease,
        })).version ?? undefined;
      } finally {
        options.changed?.();
      }
    },
    versions: async () => await used() ? antigravityCliVersions({ baseDir: options.baseDir, latest: options.latest }) : null,
    folder: antigravityRuntimesRoot(options.baseDir ?? DATA_DIR),
  };
}

function managedRuntimes(wanted: () => boolean | Promise<boolean>, changed: () => void): Record<string, ManagedRuntime> {
  if (!antigravityManagedInstallAvailable()) return {};
  return { antigravityAgent: antigravityManagedRuntime({ wanted, changed }) };
}

/** The server's engine updater; `start()` it once the server is up. */
export function engineUpdatesFor(deps: {
  drivers: readonly AnyProviderDriver[];
  turnRunning(): boolean;
  configuredClis(): readonly string[];
  /** Antigravity is in use on this server (antigravityInUse). */
  antigravityWanted?(): Promise<boolean>;
  updated(): void;
}): EngineUpdater {
  return createEngineUpdater({
    plans: enginePlans(deps.drivers, managedRuntimes(() => deps.antigravityWanted?.() ?? false, deps.updated)),
    statePath: join(DATA_DIR, "providers", "engine-updates.json"),
    turnRunning: deps.turnRunning,
    configuredClis: deps.configuredClis,
    updated: deps.updated,
  });
}
