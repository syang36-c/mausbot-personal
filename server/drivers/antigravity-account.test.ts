import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { antigravityAccount } from "./antigravity-account.ts";

let home: string;
let path: string;
const signIn = { token: { access_token: "synthetic-access", refresh_token: "synthetic-refresh", expiry: "2099-01-01T00:00:00Z" }, auth_method: "oauth", id_token_email: "one@example.test" };
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "omb-google-identity-"));
  path = join(home, "antigravity-oauth-token");
  await writeFile(path, JSON.stringify(signIn));
});
afterEach(async () => { vi.unstubAllGlobals(); await rm(home, { recursive: true, force: true }); });

it("reads the saved email from the sign-in file without any network request or change to the file", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  expect(await antigravityAccount(path)).toEqual({ email: "one@example.test", method: "login" });
  await writeFile(path, JSON.stringify({ ...signIn, id_token_email: "two@example.test" }));
  expect((await antigravityAccount(path))?.email).toBe("two@example.test");
  expect(await readFile(path, "utf8")).toBe(JSON.stringify({ ...signIn, id_token_email: "two@example.test" }));
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  "{}", "null", "broken",
  JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "r" }),
  JSON.stringify({ ...signIn, id_token_email: 12 }),
  JSON.stringify({ ...signIn, id_token_email: "not an email" }),
  "x".repeat(1024 * 1024 + 1),
])("has no identity for a file without a usable email, still without a network request (%#)", async (raw) => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  await writeFile(path, raw);
  expect(await antigravityAccount(path)).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
});

it("has no identity for a missing file", async () => {
  await rm(path);
  expect(await antigravityAccount(path)).toBeUndefined();
});
