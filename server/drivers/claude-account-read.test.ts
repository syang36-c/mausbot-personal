import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { readClaudeAccount, readClaudeAccountModels } from "./claude-sign-in.ts";

const dir = mkdtempSync(join(tmpdir(), "omb-claude-account-read-"));
afterAll(() => removeTempDir(dir));

/** A CLI that answers `auth status --json` and records every other start (the initialize read) and exits. */
function fakeCli(): { cli: string; starts: () => string[]; cwds: () => string[] } {
  const log = join(dir, `starts-${Math.random().toString(36).slice(2)}`);
  const cwdLog = `${log}.cwd`;
  const cli = join(dir, `claude-${Math.random().toString(36).slice(2)}`);
  writeFileSync(log, "");
  writeFileSync(cwdLog, "");
  writeFileSync(cli, `#!/bin/sh\nif [ "$1" = auth ]; then echo auth >> '${log}'; echo '{"loggedIn":true,"email":"a@example.com","authMethod":"claude.ai"}'; exit 0; fi\necho other >> '${log}'\npwd >> '${cwdLog}'\nexit 1\n`);
  chmodSync(cli, 0o755);
  return { cli, starts: () => readFileSync(log, "utf8").split("\n").filter(Boolean), cwds: () => readFileSync(cwdLog, "utf8").split("\n").filter(Boolean) };
}

describe.skipIf(process.platform === "win32")("reading the Claude account", () => {
  it("reads only `auth status` on a small box, starting no engine for the initialize answer", async () => {
    const { cli, starts } = fakeCli();
    const read = await readClaudeAccount({ cli, executable: cli, env: { ...process.env }, small: true });
    expect(read).toEqual({ authenticated: true, account: { email: "a@example.com" } });
    expect(starts()).toEqual(["auth"]);
  });

  it("still starts the CLI for its initialize answer above the small line", async () => {
    const { cli, starts } = fakeCli();
    const read = await readClaudeAccount({ cli, executable: cli, env: { ...process.env }, small: false });
    expect(read.authenticated).toBe(true);
    expect(starts()).toContain("other");
  });

  it("starts every account and model read in one kept empty folder, so no read leaves a folder of its own behind", async () => {
    const temp = join(dir, `temp-${Math.random().toString(36).slice(2)}`);
    mkdirSync(temp);
    vi.stubEnv("TMPDIR", temp);
    try {
      const { cli, cwds } = fakeCli();
      await readClaudeAccount({ cli, executable: cli, env: { ...process.env }, small: false });
      await readClaudeAccount({ cli, executable: cli, env: { ...process.env }, small: false });
      await readClaudeAccountModels({ cli, executable: cli, env: { ...process.env } });
      expect(readdirSync(temp)).toEqual(["omb-claude-empty"]);
      expect(readdirSync(join(temp, "omb-claude-empty"))).toEqual([]);
      expect(cwds()).toEqual(Array(3).fill(join(temp, "omb-claude-empty")));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
