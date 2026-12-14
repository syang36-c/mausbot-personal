import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import {
  MESH_CODEX_TABLE_NAME,
  MESH_MCP_SERVER_NAME,
  syncLocalCliMeshConfigs,
  upsertCodexMeshToml,
  writeMeshStdioBridge,
} from "./agent-mesh-cli-sync.ts";

const tempDirs: string[] = [];
const servers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const server of servers) server.close();
  for (const dir of tempDirs) await removeTempDir(dir);
});

describe("writeMeshStdioBridge", () => {
  it("bridges stdio JSON-RPC messages to /api/agent-mesh/mcp bypassing HTTP_PROXY and ignores 202 notifications", async () => {
    const dir = makeTempDir("omb-mesh-bridge-");
    const seenHeaders: Array<Record<string, string | string[] | undefined>> = [];
    const seenMethods: string[] = [];

    const server = createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seenHeaders.push(req.headers);
        const msg = JSON.parse(body) as { id?: number; method: string };
        seenMethods.push(msg.method);
        if (msg.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { protocolVersion: "2024-11-05", serverInfo: { name: "mausbot-mesh", version: "1.0.0" } },
        }, null, 2));
      });
    });
    servers.push(server);
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });

    const bridgePath = writeMeshStdioBridge(dir, { port, token: "mesh-secret-xyz" });
    expect(existsSync(bridgePath)).toBe(true);

    const output = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [bridgePath], {
        env: {
          ...process.env,
          HTTP_PROXY: "http://127.0.0.1:1",
          HTTPS_PROXY: "http://127.0.0.1:1",
          NODE_USE_ENV_PROXY: "1",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (c) => (stdout += c));
      child.stderr.on("data", (c) => (stderr += c));
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) + "\n");
      child.stdin.end();
    });

    expect(output.code).toBe(0);
    expect(output.stderr).toBe("");
    expect(seenMethods).toEqual(["initialize", "notifications/initialized", "ping"]);
    expect(seenHeaders[0]?.authorization).toBe("Bearer mesh-secret-xyz");
    expect(seenHeaders[0]?.["x-mausbot-mesh-token"]).toBe("mesh-secret-xyz");

    const lines = output.stdout.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!) as { id: number }).toMatchObject({ id: 1 });
    expect(JSON.parse(lines[1]!) as { id: number }).toMatchObject({ id: 2 });
  });

  it("sends nothing after initialize until its reply is through, and nothing after a notification until it is, yet runs requests side by side", async () => {
    const dir = makeTempDir("omb-mesh-bridge-order-");
    const seen: string[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const msg = JSON.parse(body) as { id?: number; method: string };
        seen.push(`in ${msg.method}${msg.id === undefined ? "" : ` ${msg.id}`}`);
        if (msg.id === undefined) { res.writeHead(202); res.end(); return; }
        // The handshake's reply and the first tool call are slow, so anything sent at once would arrive before them.
        const delay = msg.method === "initialize" || msg.id === 3 ? 150 : 0;
        setTimeout(() => {
          seen.push(`out ${msg.id}`);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
        }, delay);
      });
    });
    servers.push(server);
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
    const bridgePath = writeMeshStdioBridge(dir, { port, token: "mesh-secret-xyz" });
    const code = await new Promise<number | null>((resolve) => {
      const child = spawn(process.execPath, [bridgePath], { stdio: ["pipe", "ignore", "ignore"] });
      child.on("close", resolve);
      const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
      send({ id: 1, method: "initialize", params: {} });
      send({ method: "notifications/initialized" });
      send({ id: 3, method: "tools/call", params: {} });
      send({ id: 4, method: "tools/call", params: {} });
      child.stdin.end();
    });

    expect(code).toBe(0);
    expect(seen.slice(0, 3)).toEqual(["in initialize 1", "out 1", "in notifications/initialized"]);
    // The slow call 3 does not hold call 4 back.
    expect(seen.indexOf("in tools/call 4")).toBeLessThan(seen.indexOf("out 3"));
  });
});

describe("syncLocalCliMeshConfigs", () => {
  it("idempotently updates Antigravity JSON (including empty 0-byte file), Claude .claude.json with .bak-mausbot, and Win/WSL Codex TOML", async () => {
    const root = makeTempDir("omb-mesh-sync-");
    const winAgy = join(root, "win-gemini", "config", "mcp_config.json");
    const wslAgy = join(root, "wsl-gemini", "config", "mcp_config.json");
    const wslClaude = join(root, "wsl-home", ".claude.json");
    const wslCodex = join(root, "wsl-home", ".codex", "config.toml");
    const winCodex = join(root, "win-home", ".codex", "config.toml");

    mkdirSync(join(root, "win-gemini", "config"), { recursive: true });
    writeFileSync(winAgy, "", "utf8");

    mkdirSync(join(root, "wsl-gemini", "config"), { recursive: true });
    writeFileSync(wslAgy, JSON.stringify({ mcpServers: { rea: { command: "rea", args: ["mcp"] } } }, null, 2), "utf8");

    mkdirSync(join(root, "wsl-home", ".codex"), { recursive: true });
    const originalClaude = JSON.stringify({
      numStartups: 42,
      projects: { "/home/yangshuo/project/StoraGent": { allowedTools: [] } },
      mcpServers: { existing: { type: "stdio", command: "python3", args: ["srv.py"] } },
    }, null, 2);
    writeFileSync(wslClaude, originalClaude, "utf8");
    writeFileSync(wslCodex, 'model = "gpt-6.2-astra"\n\n[mcp_servers.rea]\ncommand = "rea"\nargs = ["mcp"]\n', "utf8");

    mkdirSync(join(root, "win-home", ".codex"), { recursive: true });
    writeFileSync(winCodex, 'model = "gpt-6.2-astra"\r\n', "utf8");

    const bridgeWinPath = "C:\\Users\\admin\\.openmausbot\\agent-mesh-stdio.mjs";
    const first = await syncLocalCliMeshConfigs({
      port: 8799,
      token: "tok-1",
      bridgeWindowsPath: bridgeWinPath,
      winNodeCommand: "C:\\Users\\admin\\mausbot-build\\node\\node.exe",
      wslNodeCommand: "/home/yangshuo/.nvm/versions/node/v24.22.3/bin/node",
      targets: {
        winAntigravityConfigPath: winAgy,
        wslAntigravityConfigPath: wslAgy,
        wslClaudeJsonPath: wslClaude,
        wslCodexTomlPath: wslCodex,
        winCodexTomlPath: winCodex,
      },
    });

    expect(first.errors).toEqual([]);
    expect(first.updated).toHaveLength(5);
    expect(first.skipped).toEqual([]);

    // Verify backups created once and unrelated keys preserved
    expect(readFileSync(`${wslClaude}.bak-mausbot`, "utf8")).toBe(originalClaude);
    const claudeParsed = JSON.parse(readFileSync(wslClaude, "utf8")) as Record<string, unknown>;
    expect(claudeParsed.numStartups).toBe(42);
    expect((claudeParsed.mcpServers as Record<string, unknown>)[MESH_MCP_SERVER_NAME]).toEqual({
      type: "stdio",
      command: "/home/yangshuo/.nvm/versions/node/v24.22.3/bin/node",
      args: ["/mnt/c/Users/admin/.openmausbot/agent-mesh-stdio.mjs"],
    });

    const winAgyParsed = JSON.parse(readFileSync(winAgy, "utf8")) as { mcpServers: Record<string, unknown> };
    expect(winAgyParsed.mcpServers[MESH_MCP_SERVER_NAME]).toEqual({
      command: "C:\\Users\\admin\\mausbot-build\\node\\node.exe",
      args: [bridgeWinPath],
    });

    const wslAgyParsed = JSON.parse(readFileSync(wslAgy, "utf8")) as { mcpServers: Record<string, unknown> };
    expect(wslAgyParsed.mcpServers.rea).toEqual({ command: "rea", args: ["mcp"] });
    expect(wslAgyParsed.mcpServers[MESH_MCP_SERVER_NAME]).toEqual({
      command: "/home/yangshuo/.nvm/versions/node/v24.22.3/bin/node",
      args: ["/mnt/c/Users/admin/.openmausbot/agent-mesh-stdio.mjs"],
    });

    const wslToml = readFileSync(wslCodex, "utf8");
    expect(wslToml).toContain(`[mcp_servers.${MESH_CODEX_TABLE_NAME}]`);
    expect(wslToml).toContain('"/mnt/c/Users/admin/.openmausbot/agent-mesh-stdio.mjs"');
    expect(readFileSync(winCodex, "utf8")).toContain("\r\n");

    // Second run with identical inputs is 100% no-op
    const second = await syncLocalCliMeshConfigs({
      port: 8799,
      token: "tok-1",
      bridgeWindowsPath: bridgeWinPath,
      winNodeCommand: "C:\\Users\\admin\\mausbot-build\\node\\node.exe",
      wslNodeCommand: "/home/yangshuo/.nvm/versions/node/v24.22.3/bin/node",
      targets: {
        winAntigravityConfigPath: winAgy,
        wslAntigravityConfigPath: wslAgy,
        wslClaudeJsonPath: wslClaude,
        wslCodexTomlPath: wslCodex,
        winCodexTomlPath: winCodex,
      },
    });
    expect(second.updated).toEqual([]);
    expect(second.skipped).toHaveLength(5);

    // Marker replacement updates cleanly without duplicating blocks
    const updatedToml = upsertCodexMeshToml(wslToml, { command: "node", bridgePath: "/new/bridge.mjs" });
    expect(updatedToml.match(/# BEGIN MAUSBOT MESH/g)).toHaveLength(1);
    expect(updatedToml).toContain('"/new/bridge.mjs"');
  });

  it("refuses to clobber malformed .claude.json and reports an error", async () => {
    const root = makeTempDir("omb-mesh-badjson-");
    const badClaude = join(root, ".claude.json");
    writeFileSync(badClaude, "{truncated-json", "utf8");

    const res = await syncLocalCliMeshConfigs({
      port: 8799,
      token: "tok",
      bridgeWindowsPath: "C:\\bridge.mjs",
      targets: { wslClaudeJsonPath: badClaude },
    });
    expect(res.updated).toEqual([]);
    expect(res.errors).toHaveLength(1);
    expect(readFileSync(badClaude, "utf8")).toBe("{truncated-json");
  });
});
