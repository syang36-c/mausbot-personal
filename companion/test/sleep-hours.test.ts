import { createServer, request, type Server } from "node:http";
import { afterEach, beforeEach, expect, it } from "vitest";

import { createProxyHandler } from "../src/proxy.ts";

const beijing = (time: string) => Date.parse(`2026-12-24T${time}+08:00`);
const servers: Server[] = [];
let now = 0, reached: string[] = [], port = 0;

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as { port: number }).port;
};

beforeEach(async () => {
  reached = [];
  const harnessPort = await listen(createServer((req, res) => {
    reached.push(`${req.method} ${req.url}`);
    if (req.url === "/api/events") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: {\"kind\":\"ping\"}\n\n");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.url === "/api/health" ? "{\"app\":\"openmausbot\"}" : "{}");
  }));
  const handler = createProxyHandler({
    harnessPort, bedtimeClock: () => now, serverName: () => "pc",
    authenticate: () => ({ id: "phone-1", cloudDesktopAccess: true, browserControlAccess: true }),
    redeem: () => ({ token: "t", device: { id: "phone-2" } }),
  });
  const server = createServer(handler);
  server.on("upgrade", (req, socket, head) => handler.upgrade(req, socket, head));
  port = await listen(server);
});
afterEach(async () => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

const APP = { "x-openmausbot-bedtime": "1" };
const ask = async (method: string, path: string, headers: Record<string, string> = {}) =>
  (await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", ...headers }, ...(method === "POST" && { body: "{}" }) })).status;
/** Whether the stream is still open after `ms`. */
const streamOpenAfter = async (ms: number, headers: Record<string, string> = {}) => {
  const stop = new AbortController();
  const response = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { authorization: "Bearer t", ...headers }, signal: stop.signal });
  expect(response.status).toBe(200);
  let open = true;
  const reader = response.body!.getReader();
  void (async () => { while (!(await reader.read()).done); })().catch(() => {}).finally(() => { open = false; });
  await new Promise((done) => setTimeout(done, ms));
  const was = open;
  stop.abort();
  return was;
};

it("turns an app without the lock away from 23 to 8 and never says it was unpaired", async () => {
  for (const [time, status] of [["22:59:58", 200], ["23:00:00", 503], ["02:00:00", 503], ["07:59:59", 503], ["08:00:00", 200]] as const) {
    now = beijing(time);
    expect([time, await ask("GET", "/api/bots")]).toEqual([time, status]);
  }
  now = beijing("23:30:00");
  reached = [];
  expect(await ask("GET", "/api/events")).toBe(503);
  expect(await ask("POST", "/api/pair")).toBe(503);
  expect(await ask("POST", "/api/bots/b1/messages")).toBe(503);
  expect(reached).toEqual([]);
  expect(await ask("GET", "/api/health")).toBe(200);
});

it("leaves the app with the lock its reminders, and nothing to read or send", async () => {
  now = beijing("23:30:00");
  expect(await streamOpenAfter(20, APP)).toBe(true);
  expect(await ask("GET", "/api/bots", APP)).toBe(200);
  expect(await ask("GET", "/api/phones/self/jobs", APP)).toBe(200);
  expect(await ask("POST", "/api/todos/ops", APP)).toBe(200);
  expect(await ask("POST", "/api/todos/ops")).toBe(503);
  for (const [method, path] of [["GET", "/api/cards"], ["POST", "/api/cards/c1"], ["POST", "/api/bots/b1/messages"], ["POST", "/api/bots/b1/respond"], ["POST", "/api/bots"], ["GET", "/api/threads/t1/messages"], ["GET", "/api/search"], ["POST", "/api/live/session"]] as const) {
    expect([path, await ask(method, path, APP)]).toEqual([path, 503]);
  }
});

it("cuts at 23 what an app without the lock opened before", async () => {
  now = beijing("23:00:00") - 60;
  expect(await streamOpenAfter(400)).toBe(false);
  expect(await streamOpenAfter(400, APP)).toBe(true);
});

it("opens no desktop view at night", async () => {
  now = beijing("23:30:00");
  const status = await new Promise((done, fail) => request({ port, host: "127.0.0.1", path: "/anything", headers: { connection: "Upgrade", upgrade: "websocket" } })
    .on("response", (res) => { res.resume(); done(res.statusCode); }).on("error", fail).end());
  expect(status).toBe(503);
});
