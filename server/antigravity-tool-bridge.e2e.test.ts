import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { antigravityTokenPath } from "./drivers/antigravity-acp.ts";
import { waitForExit } from "./testing/cleanup.ts";

const antigravity = { instanceId: "antigravity-work", model: "gemini-3.8-flash" };

type Pairs = Array<{ name: string; value: string }>;
type AcpServer = { name: string; url?: string; headers?: Pairs };

const initialize = { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } };
const listRequest = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const pairs = (list: Pairs | undefined) => Object.fromEntries((list ?? []).map((entry) => [entry.name, entry.value]));

async function toolNames(server: AcpServer): Promise<string[]> {
  expect(server.url, "the agents server is reached over HTTP").toBeDefined();
  const post = (body: unknown) => fetch(server.url!, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...pairs(server.headers) },
  });
  await post(initialize);
  const text = await (await post(listRequest)).text();
  const data = text.split("\n").find((line) => line.startsWith("data:"))?.slice(5) ?? text;
  return (JSON.parse(data).result.tools as Array<{ name: string }>).map((tool) => tool.name);
}

async function listedAgentsTools(serverEnv: Record<string, string>): Promise<string[]> {
  const fixture = await launchVerificationServer();
  const { dataDir, url, logPath } = fixture.info;
  let server: ChildProcess | undefined;
  const sessions = join(dataDir, "antigravity-sessions.jsonl");
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    return await response.json() as any;
  };
  const control = async (...args: string[]) => await runControlOmb([...args, "--url", url]) as any;
  try {
    await waitForExit(fixture.child, { signal: "SIGTERM" });
    const runtime = join(dataDir, "fake-antigravity");
    mkdirSync(runtime, { recursive: true });
    const fakeAcp = fileURLToPath(new URL("./testing/fake-acp-cli.ts", import.meta.url));
    for (const name of ["agy.ts", process.platform === "win32" ? "localharness_external.exe" : "localharness_external"]) {
      copyFileSync(fakeAcp, join(runtime, name));
      chmodSync(join(runtime, name), 0o755);
    }
    const token = antigravityTokenPath(antigravity.instanceId, dataDir);
    mkdirSync(dirname(token), { recursive: true });
    writeFileSync(token, "{}", { mode: 0o600 });
    const configPath = join(dataDir, "config.json");
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    config.instances[antigravity.instanceId] = {
      driver: "antigravityAgent",
      config: { cli: join(runtime, "agy.ts") },
      environment: { FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: antigravity.model, FAKE_ACP_MODE: "echo", FAKE_ACP_AGENT_NAME: "Antigravity ACP Server", FAKE_ACP_MCP_APPEND_FILE: sessions },
    };
    writeFileSync(configPath, JSON.stringify(config));
    const log = openSync(logPath, "a", 0o600);
    server = spawn(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./index.ts", import.meta.url))], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...verificationServerEnvironment({}, dataDir, Number(new URL(url).port)), ...serverEnv }, stdio: ["ignore", log, log],
    });
    closeSync(log);
    await expect.poll(async () => {
      try { return (await fetch(url + "/api/health", { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
    }, { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => ((await api("GET", "/api/instances?fresh=1")).instances as any[])
      .find((entry) => entry.instanceId === antigravity.instanceId)?.snapshot.authenticated, { timeout: 20_000 }).toBe(true);

    const { bot } = await control("new-bot", "--name", "Kai");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: antigravity });
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "Hello");
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "60")).status).toBe("settled");

    const handed = readFileSync(sessions, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { mcpServers: AcpServer[] | null });
    const agents = handed.flatMap((entry) => entry.mcpServers ?? []).find((entry) => /agents/.test(entry.name));
    expect(agents, "the agents server is handed over").toBeDefined();
    return await toolNames(agents!);
  } finally {
    await waitForExit(server, { signal: "SIGTERM" });
    await fixture.close();
    expect(existsSync(dataDir), "fixture removed").toBe(false);
  }
}

it("an Antigravity turn's agents server lists the bridge's tools by default", async () => {
  const names = await listedAgentsTools({});
  expect(names.slice(-2)).toEqual(["find_tool", "use_tool"]);
  expect(names.length).toBeLessThanOrEqual(20);
}, 120_000);

it("an Antigravity turn's agents server lists no bridge tools when OMB_AGENTS_TOOL_BRIDGE=0", async () => {
  const names = await listedAgentsTools({ OMB_AGENTS_TOOL_BRIDGE: "0" });
  expect(names).not.toContain("find_tool");
  expect(names).not.toContain("use_tool");
}, 120_000);
