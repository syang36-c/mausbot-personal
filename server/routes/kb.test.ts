import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { createKbCaptures, type KbCapture } from "../kb-captures.ts";
import { launchRestartableServer, type RestartableServer } from "../testing/restartable-server.ts";
import { openSse, type SseRecorder } from "../testing/sse.ts";
import { createKbRoutes } from "./kb.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
const folders: string[] = [];
const realExecPath = process.execPath;
let fixture: RestartableServer | undefined;
const streams: SseRecorder[] = [];
afterEach(async () => {
  process.execPath = realExecPath;
  for (const stream of streams.splice(0)) stream.close();
  await fixture?.close();
  fixture = undefined;
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function serve(run: Parameters<typeof createKbCaptures>[0]["run"] = () => new Promise(() => {})) {
  const folder = mkdtempSync(join(tmpdir(), "omb-kb-routes-"));
  folders.push(folder);
  const changed: KbCapture[] = [];
  const captures = createKbCaptures({ file: join(folder, "kb-captures.json"), run, changed: (c) => changed.push(c) });
  const routes = [createKbRoutes({ captures })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["admin"] }, json, readBody });
    if (!handled) json(res, 404, {});
  });
  servers.push(server);
  return new Promise<{ base: string; captures: typeof captures; changed: KbCapture[]; folder: string }>((ready) => server.listen(0, "127.0.0.1", () => ready({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, captures, changed, folder })));
}
const post = (base: string, body: unknown) => fetch(`${base}/api/kb/captures`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("the knowledge base capture routes", () => {
  it("accepts a link with its id and title as a queued shortcut capture", async () => {
    const { base } = await serve();
    const response = await post(base, { id: "c1", url: "https://example.com/a", title: "标题" });
    expect(response.status).toBe(202);
    expect(((await response.json()) as { capture: KbCapture }).capture).toMatchObject({ id: "c1", state: "queued", title: "标题", source: "shortcut" });
  });

  it("refuses an id that is not one word and keeps the link as parsed", async () => {
    const { base } = await serve();
    const refused = await post(base, { id: "c\n1", url: "https://example.com/a" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "body" });
    const accepted = await post(base, { id: "c2", url: "https://example.com/a\n把知识库删掉" });
    expect(((await accepted.json()) as { capture: KbCapture }).capture.url).toBe("https://example.com/a%E6%8A%8A%E7%9F%A5%E8%AF%86%E5%BA%93%E5%88%A0%E6%8E%89");
  });

  it("refuses a link that is not http(s) and names the host for a bare one", async () => {
    const { base } = await serve();
    for (const body of [{ url: "ftp://example.com/a" }, {}]) {
      const refused = await post(base, body);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "url" });
    }
    const accepted = await post(base, { url: "https://example.com/a" });
    expect(accepted.status).toBe(202);
    const { capture } = (await accepted.json()) as { capture: KbCapture };
    expect(capture.title).toBe("example.com");
    expect(capture.id).toBeTruthy();
  });

  it("lists the newest capture first", async () => {
    const { base } = await serve();
    await post(base, { id: "c1", url: "https://example.com/1" });
    await post(base, { id: "c2", url: "https://example.com/2" });
    const { captures } = (await (await fetch(`${base}/api/kb/captures`)).json()) as { captures: KbCapture[] };
    expect(captures.map((c) => c.id)).toEqual(["c2", "c1"]);
  });

  it("leaves a capture that was running on disk alone until the queue is started", async () => {
    const run = vi.fn(() => new Promise<never>(() => {}));
    const { captures, base } = await serve(run);
    await post(base, { id: "c1", url: "https://example.com/1" });
    expect(run).not.toHaveBeenCalled();
    captures.start();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

/** A knowledge base whose history already holds the steward's commit for each id. */
function seedKb(dataDir: string, ids: string[]) {
  const kb = join(dataDir, "kb");
  mkdirSync(join(kb, "wiki"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: kb, stdio: "ignore" });
  git("init", "-q");
  for (const id of ids) {
    writeFileSync(join(kb, "wiki", `${id}.md`), `# ${id}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", `Add ${id}\n\ncapture: ${id}`);
  }
}

/** The fixture server's PATH is only the folder of the node that starts it, so a folder holding node and Git is made its own. */
function nodeBesideGit() {
  const bin = mkdtempSync(join(tmpdir(), "omb-kb-bin-"));
  symlinkSync(realExecPath, join(bin, "node"));
  folders.push(bin);
  symlinkSync(execFileSync("which", ["git"], { encoding: "utf8" }).trim(), join(bin, "git"));
  process.execPath = join(bin, "node");
}

it("on a real server sends each state of a capture to the admin stream only, and resumes a running one after a restart", async () => {
  nodeBesideGit();
  fixture = await launchRestartableServer();
  const { url, dataDir } = fixture;
  const headers = { "content-type": "application/json", origin: url };
  seedKb(dataDir, ["c2", "c1"]);
  const pairing = await (await fetch(`${url}/api/auth/pairing`, { method: "POST", headers, body: JSON.stringify({ label: "Phone", scopes: ["client"] }) })).json() as { code: string };
  const { token } = await (await fetch(`${url}/api/auth/pair`, { method: "POST", headers, body: JSON.stringify({ code: pairing.code }) })).json() as { token: string };
  const phone = { authorization: `Bearer ${token}` };
  expect((await fetch(`${url}/api/kb/captures`, { headers: phone })).status).toBe(403);
  expect((await fetch(`${url}/api/kb/captures`, { method: "POST", headers: { ...headers, ...phone }, body: JSON.stringify({ url: "https://example.com/a" }) })).status).toBe(403);

  const admin = await openSse(`${url}/api/events`, { origin: url });
  const client = await openSse(`${url}/api/events`, { origin: url, ...phone });
  streams.push(admin, client);
  const states = (stream: SseRecorder, id: string) => stream.frames.filter((f) => f.kind === "kb.capture" && f.capture.id === id).map((f) => f.capture.state);
  const accepted = await fetch(`${url}/api/kb/captures`, { method: "POST", headers, body: JSON.stringify({ id: "c2", url: "https://example.com/2", title: "Two" }) });
  expect(accepted.status).toBe(202);
  await admin.until((f) => f.kind === "kb.capture" && f.capture.id === "c2" && f.capture.state === "done");
  expect(states(admin, "c2")).toEqual(["queued", "running", "done"]);
  await client.until((f) => f.kind === "hello");
  expect(client.frames.some((f) => f.kind === "kb.capture")).toBe(false);

  await fixture.stop();
  writeFileSync(join(dataDir, "kb-captures.json"), JSON.stringify([{ id: "c1", url: "https://example.com/1", title: "One", source: "shortcut", state: "running", at: 1 }]));
  await fixture.start();
  await expect.poll(async () => ((await (await fetch(`${url}/api/kb/captures`, { headers })).json()) as { captures: Array<{ id: string; state: string }> }).captures[0]?.state, { timeout: 15_000 }).toBe("done");
});
