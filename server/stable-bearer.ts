// Bearers that stay the same for one conversation's slot and grants across turns, stops and restarts, for an engine
// that hashes each MCP server's launch into the server's identity and keeps every identity it was given in its session.
// Security: a bearer is honoured only while the harness holds its capability, which a turn's mint adds and the end or
// stop of that turn removes, so between turns it is refused. Known open risk: a stopped turn's late call that arrives
// while a later turn of the same conversation runs is honoured with that turn's grants.
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY_BYTES = 32;

/** This install's key for stable bearers, made on first use; only its owner may read it. */
export function stableBearerKey(dataDir: string): Buffer {
  const file = join(dataDir, "stable-bearers.key");
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(file, randomBytes(KEY_BYTES), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = readFileSync(file);
  if (key.byteLength < KEY_BYTES) throw new Error("the stable bearer key is damaged");
  return key;
}

/** 48 hex characters, as a random bearer is. */
export function stableBearer(key: Buffer, threadId: string, slot: string, grants: string): string {
  return createHmac("sha256", key).update(JSON.stringify([threadId, slot, grants])).digest("hex").slice(0, 48);
}
