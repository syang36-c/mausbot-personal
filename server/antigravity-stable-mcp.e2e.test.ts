import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { antigravityTokenPath } from "./drivers/antigravity-acp.ts";
import { waitForExit } from "./testing/cleanup.ts";

// Not the default account, whose profile is the home folder of whichever process reads it.
const antigravity = { instanceId: "antigravity-work", model: "gemini-3.8-flash" };

it("an Antigravity conversation hands its engine the same MCP servers after a stop, a changed approval level and a restart", async () => {
  const fixture = await launchVerificationServer();
  const { dataDir, url, logPath } = fixture.info;
  let server: ChildProcess | undefined;
  const runtime = join(dataDir, "fake-antigravity");
  const gate = join(dataDir, "prompt-gate");
  const started = join(dataDir, "prompt-started");
  const sessions = join(dataDir, "antigravity-sessions.jsonl");
  const evidence: unknown[] = [{ url, dataDir }];
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    const value = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(value)}`).toBe(200);
    return value;
  };
  const control = async (...args: string[]) => {
    const result = await runControlOmb([...args, "--url", url]) as any;
    evidence.push({ command: args, result });
    return result;
  };
  const startServer = async () => {
    const log = openSync(logPath, "a", 0o600);
    server = spawn(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./index.ts", import.meta.url))], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: verificationServerEnvironment({}, dataDir, Number(new URL(url).port)), stdio: ["ignore", log, log],
    });
    closeSync(log);
    await expect.poll(async () => {
      try { return (await fetch(url + "/api/health", { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
    }, { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => ((await api("GET", "/api/instances?fresh=1")).instances as any[])
      .find((entry) => entry.instanceId === antigravity.instanceId)?.snapshot.authenticated, { timeout: 20_000 }).toBe(true);
  };
  const recorded = (): Array<{ pid: number; method: string; mcpServers: unknown }> => existsSync(sessions)
    ? readFileSync(sessions, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  try {
    await waitForExit(fixture.child, { signal: "SIGTERM" });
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
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: antigravity.model, FAKE_ACP_MODE: "echo-gated", FAKE_ACP_AGENT_NAME: "Antigravity ACP Server",
        FAKE_ACP_GATE_FILE: gate, FAKE_ACP_STARTED_FILE: started, FAKE_ACP_MCP_APPEND_FILE: sessions,
      },
    };
    writeFileSync(configPath, JSON.stringify(config));
    writeFileSync(gate, "open");
    await startServer();

    const { bots } = await api("GET", "/api/bots") as { bots: Array<{ id: string; chiefOfStaff?: boolean }> };
    const starter = bots.find((bot) => bot.chiefOfStaff);
    if (starter) await api("PATCH", `/api/bots/${starter.id}`, { chiefOfStaff: false });
    const { bot } = await control("new-bot", "--name", "Kai");
    // Only the conversation runs on Antigravity: the bot itself stays on its default engine.
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: antigravity });
    const turn = async (text: string) => {
      await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
      expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "60")).status).toBe("settled");
    };

    await turn("First message");
    rmSync(gate);
    rmSync(started, { force: true });
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "Second message, stopped");
    await expect.poll(() => existsSync(started), { timeout: 30_000, message: "the second prompt reached the engine" }).toBe(true);
    await control("interrupt", "--bot", bot.id, "--task", threadId);
    await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "60");
    writeFileSync(gate, "open");
    await turn("Third message, after the stop");
    // A changed level is not a changed bearer, which agy 1.5.18 would keep as a second copy of every server.
    await api("PATCH", `/api/bots/${bot.id}`, { approvalMode: "ask", applyToAllThreads: true });
    await turn("Fourth message, after the approval level changed");

    await waitForExit(server, { signal: "SIGTERM" });
    await startServer();
    await turn("Fifth message, after a restart");

    // The model list is read in a session of its own, with no servers.
    const entries = recorded().filter((entry) => Array.isArray(entry.mcpServers) && entry.mcpServers.length > 0);
    evidence.push({ sessions: entries });
    expect(entries.map((entry) => entry.method), "a session, resumed after the stop and after the restart").toEqual(["session/new", "session/resume", "session/resume"]);
    expect(new Set(entries.map((entry) => entry.pid)).size, "each in its own engine process").toBe(3);
    const first = JSON.stringify(entries[0]!.mcpServers);
    expect(first, "the agents server is handed over").toMatch(/agents/);
    for (const entry of entries) expect(JSON.stringify(entry.mcpServers), `${entry.method} in ${entry.pid}`).toBe(first);
  } finally {
    const evidencePath = `${logPath}.antigravity-stable-mcp.json`;
    try {
      writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    } finally {
      await waitForExit(server, { signal: "SIGTERM" });
      await fixture.close();
      console.info(JSON.stringify({ logPath, evidencePath, fixtureRemoved: !existsSync(dataDir) }));
    }
  }
}, 300_000);
