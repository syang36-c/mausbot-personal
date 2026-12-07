import { linkSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";

export function fixtureNodeBin(dir: string): string {
  const bin = join(dir, "test-node-bin");
  mkdirSync(bin, { recursive: true });
  const node = join(bin, process.platform === "win32" ? "node.exe" : "node");
  // A node version-manager shim can require the real HOME even when a fixture just needs this Node executable.
  try {
    if (process.platform === "win32") linkSync(process.execPath, node);
    else symlinkSync(process.execPath, node);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = statSync(node, { bigint: true });
    const expected = statSync(process.execPath, { bigint: true });
    if (existing.dev !== expected.dev || existing.ino !== expected.ino) throw error;
  }
  return bin;
}
