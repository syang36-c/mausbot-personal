import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { verificationServerEnvironment } from "./control-omb.ts";
import { removeTempDir, waitForExit } from "../server/testing/cleanup.ts";
import { freePortBlock } from "../server/testing/ports.ts";
import { buildClip, clipRequest, pairRequest, type ClipBody } from "../extensions/kb-clipper/src/send.ts";

// The browser-environment file cannot hold this: happy-dom rewrites import.meta.url.
const image = (type: string, size: number) => new Response(new Uint8Array(size), { headers: { "content-type": type } });

describe("against the desktop server", () => {
  const ROOT = fileURLToPath(new URL("..", import.meta.url));
  let child: ChildProcess | undefined, home: string, kb: string, server: string;
  const origin = { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" };
  const clipFiles = () => (existsSync(join(kb, "raw", "clips")) ? readdirSync(join(kb, "raw", "clips")) : []);
  const queued = async () => ((await (await fetch(`${server}/api/kb/captures`)).json()) as { captures: unknown[] }).captures;
  const send = (token: string | null, body: ClipBody) => {
    const { url, init } = clipRequest(server, token ?? "omb_sess_none", body);
    const headers = { ...(init.headers as Record<string, string>), ...origin };
    if (token === null) delete headers.authorization;
    return fetch(url, { ...init, headers });
  };
  async function pair(scopes: string[]) {
    const offer = (await (await fetch(`${server}/api/auth/pairing`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scopes }) })).json()) as { code: string };
    const { url, init } = pairRequest(server, offer.code);
    const response = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...origin } });
    expect(response.status).toBe(200);
    return (await response.json()) as { token: string; session?: { id: string } };
  }
  // The sealed PATH holds only node; the knowledge base commits with git.
  const sealedEnv = (port: number) => {
    const env = verificationServerEnvironment({}, home, port);
    const gitDir = execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0];
    return { ...env, PATH: [env.PATH, dirname(gitDir)].join(delimiter) };
  };
  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), "omb-kb-clipper-"));
    mkdirSync(join(home, "tmp"));
    kb = join(home, "kb");
    mkdirSync(join(kb, "wiki"), { recursive: true });
    mkdirSync(join(kb, "raw"));
    execFileSync("git", ["init", "-q"], { cwd: kb });
    writeFileSync(join(home, "config.json"), JSON.stringify({ kb: { root: kb } }));
    const port = await freePortBlock([0, 1]);
    server = `http://127.0.0.1:${port}`;
    const log = openSync(join(home, "server.log"), "a", 0o600);
    try {
      child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server/index.ts")], { cwd: ROOT, env: sealedEnv(port), stdio: ["ignore", log, log] });
    } finally { closeSync(log); }
    await vi.waitFor(async () => { expect((await fetch(`${server}/api/health`, { signal: AbortSignal.timeout(1000) })).ok).toBe(true); }, { timeout: 20_000, interval: 100 });
  }, 30_000);
  afterAll(async () => {
    await waitForExit(child, { signal: "SIGTERM" });
    if (home) await removeTempDir(home);
  });

  it("takes a clip from an admin pairing and refuses a missing, client-only or revoked one without writing", async () => {
    const body = await buildClip({ url: "https://www.zhihu.com/p/1", title: "标题", markdown: "正文", imageUrls: [] }, async () => image("image/png", 1));
    expect([401, 403]).toContain((await send(null, body)).status);
    const clientOnly = await pair(["client"]);
    expect([401, 403]).toContain((await send(clientOnly.token, body)).status);
    const admin = await pair(["admin", "client"]);
    expect(clipFiles()).toEqual([]);
    expect(await queued()).toEqual([]);
    const ok = await send(admin.token, body);
    expect(ok.status, await ok.clone().text()).toBe(202);
    expect(clipFiles()).toHaveLength(1);
    expect(await queued()).toHaveLength(1);
    const sessions = (await (await fetch(`${server}/api/auth/sessions`)).json()) as { sessions: { id: string; label?: string }[] };
    const mine = sessions.sessions.find((s) => s.label === "kb-clipper" && s.id !== undefined);
    expect(mine).toBeDefined();
    for (const s of sessions.sessions) await fetch(`${server}/api/auth/sessions/${s.id}`, { method: "DELETE" });
    const again = await buildClip({ url: "https://www.zhihu.com/p/2", title: "", markdown: "二", imageUrls: [] }, async () => image("image/png", 1));
    expect([401, 403]).toContain((await send(admin.token, again)).status);
    expect(clipFiles()).toHaveLength(1);
    expect(await queued()).toHaveLength(1);
  });
});
