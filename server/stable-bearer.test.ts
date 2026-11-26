import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { bearerForGrants, type SessionCredentials } from "./engine-prestart.ts";
import { stableBearer, stableBearerKey } from "./stable-bearer.ts";

const dirs: string[] = [];
const dataDir = () => { const dir = mkdtempSync(join(tmpdir(), "stable-bearer-")); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("stable bearers", () => {
  it("makes the key once, readable by its owner only, and keeps it across loads", () => {
    const dir = dataDir();
    const key = stableBearerKey(dir);
    expect(key.byteLength).toBe(32);
    if (process.platform !== "win32") expect(statSync(join(dir, "stable-bearers.key")).mode & 0o777).toBe(0o600);
    expect(stableBearerKey(dir).equals(key)).toBe(true);
    expect(readFileSync(join(dir, "stable-bearers.key")).equals(key)).toBe(true);
  });

  it("refuses a damaged key", () => {
    const dir = dataDir();
    writeFileSync(join(dir, "stable-bearers.key"), Buffer.alloc(4));
    expect(() => stableBearerKey(dir)).toThrow(/damaged/);
  });

  it("is the same for one conversation, slot and grants, and differs when any of them or the key does", () => {
    const key = stableBearerKey(dataDir());
    const token = stableBearer(key, "thread-1", "bot agents", '{"approval":"full"}');
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    expect(stableBearer(key, "thread-1", "bot agents", '{"approval":"full"}')).toBe(token);
    for (const other of [
      stableBearer(key, "thread-2", "bot agents", '{"approval":"full"}'),
      stableBearer(key, "thread-1", "bot browser", '{"approval":"full"}'),
      stableBearer(key, "thread-1", "bot agents", '{"approval":"ask"}'),
      stableBearer(stableBearerKey(dataDir()), "thread-1", "bot agents", '{"approval":"full"}'),
    ]) expect(other).not.toBe(token);
  });

  it("comes back after the conversation's bearers were retired, where a random one would not", () => {
    const credentials: SessionCredentials = new Map();
    const derived = stableBearer(stableBearerKey(dataDir()), "thread-1", "bot agents", "grants");
    expect(bearerForGrants(credentials, "thread-1", "bot agents", "grants", derived)).toBe(derived);
    const random = bearerForGrants(credentials, "thread-2", "bot agents", "grants");
    credentials.clear();
    expect(bearerForGrants(credentials, "thread-1", "bot agents", "grants", derived)).toBe(derived);
    expect(bearerForGrants(credentials, "thread-2", "bot agents", "grants")).not.toBe(random);
  });

  it("wins over a random bearer the conversation already holds for the same grants", () => {
    const credentials: SessionCredentials = new Map([["thread-1", new Map([["bot agents", { grants: "grants", token: "r".repeat(48) }]])]]);
    expect(bearerForGrants(credentials, "thread-1", "bot agents", "grants", "d".repeat(48))).toBe("d".repeat(48));
    expect(credentials.get("thread-1")!.get("bot agents")!.token).toBe("d".repeat(48));
  });
});
