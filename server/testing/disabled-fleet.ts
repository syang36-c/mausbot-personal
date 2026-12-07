import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN_DRIVERS } from "../drivers/builtIn.ts";
import { npmEnginesPrefix } from "../engine-roots.ts";
import { DEFAULT_FLEET, PRODUCT_FLEET_ADDITIONS } from "../instance-fleets.ts";

const cliDrivers = new Set(BUILT_IN_DRIVERS.filter((driver) => driver.defaultConfig().cli).map((driver) => driver.driverKind));
export const disabledFleet = Object.fromEntries(
  Object.entries({ ...DEFAULT_FLEET, ...PRODUCT_FLEET_ADDITIONS })
    .filter(([, entry]) => cliDrivers.has(entry.driver))
    .map(([id]) => [id, { driver: "not-a-real-driver" }]),
);

export function fixtureEnginePath(dataDir: string, name: string): string {
  const prefix = npmEnginesPrefix(dataDir);
  mkdirSync(prefix, { recursive: true });
  return join(prefix, name);
}
