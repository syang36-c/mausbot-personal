import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { removeTempDir } from "../../testing/cleanup.ts";
import {
  createAgyDesktopAdapter,
  parseAgyTranscriptJsonl,
  stripAgyPrefix,
} from "./agy-desktop.ts";
import { createClaudeCodexSessionsAdapter } from "./claude-codex-sessions.ts";

const tempDirs: string[] = [];
const servers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function listenJson(
  handler: (url: string, headers: Record<string, string | string[] | undefined>, body: Record<string, unknown>) => { status?: number; json: unknown },
): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        const out = handler(req.url ?? "", req.headers, parsed);
        res.statusCode = out.status ?? 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(out.json));
      });
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as { port: number }).port);
    });
  });
}

afterAll(async () => {
  for (const server of servers) server.close();
  for (const dir of tempDirs) await removeTempDir(dir);
});

describe("parseAgyTranscriptJsonl", () => {
  it("extracts user, planner thinking/tool calls, tool outputs, and total tokens", () => {
    const jsonl = [
      JSON.stringify({
        step_index: 0,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-11-27T13:00:00Z",
        content: "Inspect the auth service\nand report issues.",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-27T13:00:02Z",
        input_tokens: 1200,
        output_tokens: 300,
        thinking: "Checking auth handler first.",
        tool_calls: [{ name: "read_file", args: { Path: "auth.ts" } }],
      }),
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        created_at: "2026-11-27T13:00:03Z",
        content: "export function login() {}",
      }),
    ].join("\n");

    const parsed = parseAgyTranscriptJsonl(jsonl);
    expect(parsed.tokensUsed).toBe(1500);
    expect(parsed.steps).toEqual([
      {
        index: 0,
        role: "user",
        summary: "Inspect the auth service",
        content: "Inspect the auth service\nand report issues.",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-27T13:00:00Z",
      },
      {
        index: 1,
        role: "assistant",
        summary: "Tool call: read_file",
        content: undefined,
        thinking: "Checking auth handler first.",
        toolName: "read_file",
        timestamp: "2026-11-27T13:00:02Z",
      },
      {
        index: 2,
        role: "tool",
        summary: "export function login() {}",
        content: "export function login() {}",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-27T13:00:03Z",
      },
    ]);
  });
});

describe("createAgyDesktopAdapter", () => {
  it("skips stale hub_*.json files, connects with Connect + CSRF headers, reads brain transcripts, and steers/cancels", async () => {
    const agyDir = makeTempDir("omb-agy-win-");
    const wslCliDir = makeTempDir("omb-agy-cli-");
    const daemonDir = join(agyDir, "daemon");
    mkdirSync(daemonDir, { recursive: true });

    const seenRequests: Array<{ url: string; csrf: string | undefined; proto: string | undefined; body: Record<string, unknown> }> = [];
    const liveCsrf = "csrf-live-token-999";

    const livePort = await listenJson((url, headers, body) => {
      seenRequests.push({
        url,
        csrf: headers["x-antigravity-csrf-token"] as string | undefined,
        proto: headers["connect-protocol-version"] as string | undefined,
        body,
      });
      if (headers["x-antigravity-csrf-token"] !== liveCsrf || headers["connect-protocol-version"] !== "1") {
        return { status: 403, json: { error: "forbidden" } };
      }
      if (url === "/product.v1.ConversationService/ListConversations") {
        return {
          json: {
            conversations: [
              {
                id: "conv-12345678",
                metadata: { createTime: "2026-11-27T12:00:00Z", projectId: "proj-alpha" },
                annotations: { title: "Refactor Router" },
                state: { summary: "Running unit tests", runState: "RUN_STATE_RUNNING", updateTime: "2026-11-27T12:05:00Z" },
              },
            ],
          },
        };
      }
      if (url === "/product.v1.ConversationService/GetConversation") {
        return {
          json: {
            id: "conv-12345678",
            metadata: { projectId: "proj-alpha" },
            annotations: { title: "Refactor Router" },
            state: { summary: "Running unit tests", runState: "RUN_STATE_RUNNING", updateTime: "2026-11-27T12:05:00Z" },
          },
        };
      }
      if (url === "/product.v1.ConversationService/CreateConversation") {
        return {
          json: {
            conversation: {
              id: "conv-new-99",
              annotations: { title: String(body.title ?? "Untitled") },
              state: { runState: "RUN_STATE_RUNNING", updateTime: "2026-11-27T12:06:00Z" },
            },
          },
        };
      }
      if (url === "/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation") {
        return { json: {} };
      }
      return { status: 404, json: {} };
    });

    // Write a newer-looking dead hub file and a live hub file to verify active probing skips dead ports.
    const deadFile = join(daemonDir, "hub_1.json");
    writeFileSync(deadFile, JSON.stringify({ pid: 99999, httpPort: 1, csrfToken: "dead" }), "utf8");
    const liveFile = join(daemonDir, `hub_${livePort}.json`);
    writeFileSync(liveFile, JSON.stringify({ pid: 45788, httpPort: livePort, csrfToken: liveCsrf, lsVersion: "2.35.1" }), "utf8");
    const nowSec = Date.now() / 1000;
    utimesSync(liveFile, nowSec - 10, nowSec - 10);
    utimesSync(deadFile, nowSec, nowSec);

    const logDir = join(agyDir, "brain", "conv-12345678", ".system_generated", "logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(
      join(logDir, "transcript.jsonl"),
      JSON.stringify({ step_index: 0, source: "USER", content: "Fix router bug", input_tokens: 100, output_tokens: 50 }) + "\n",
      "utf8",
    );

    const cliLogDir = join(wslCliDir, "brain", "cli-conv-42", ".system_generated", "logs");
    mkdirSync(cliLogDir, { recursive: true });
    writeFileSync(
      join(cliLogDir, "transcript.jsonl"),
      JSON.stringify({ step_index: 0, source: "MODEL", thinking: "Working inside /home/yangshuo/project/OpenMausBot" }) + "\n",
      "utf8",
    );

    const execCalls: Array<{ file: string; args: readonly string[] }> = [];
    const adapter = createAgyDesktopAdapter({
      platform: "linux",
      agyDataDir: agyDir,
      wslCliDataDir: wslCliDir,
      languageServerExe: "C:\\Users\\admin\\AppData\\Local\\Programs\\antigravity\\resources\\bin\\language_server.exe",
      probeTimeoutMs: 250,
      execFileImpl: async (file, args) => {
        execCalls.push({ file, args });
        return { stdout: "ok", stderr: "" };
      },
    });

    try {
      expect(stripAgyPrefix("agy-desktop:conv-12345678")).toBe("conv-12345678");
      const hub = await adapter.discoverHub();
      expect(hub?.httpPort).toBe(livePort);

      const listed = await adapter.listAgents();
      expect(listed.connected).toBe(true);
      expect(listed.agents).toHaveLength(1);
      expect(listed.agents[0]).toMatchObject({
        id: "agy-desktop:conv-12345678",
        source: "agy-desktop",
        machine: "win32",
        program: "agy",
        title: "Refactor Router",
        attention: "working",
        workspace: "proj-alpha",
        sessionId: "conv-12345678",
        canSend: true,
        canInterrupt: true,
      });

      const detail = await adapter.getDetail("agy-desktop:conv-12345678");
      expect(detail?.agent.tokensUsed).toBe(150);
      expect(detail?.steps).toHaveLength(1);
      expect(detail?.steps?.[0]?.summary).toBe("Fix router bug");

      const cliMatch = await adapter.correlateWslCliSession({ cwd: "/home/yangshuo/project/OpenMausBot" });
      expect(cliMatch?.sessionId).toBe("cli-conv-42");
      expect(cliMatch?.steps).toHaveLength(1);

      const spawned = await adapter.createConversation({ title: "Nightly check", prompt: "Run lint", model: "pro" });
      expect(spawned.ok).toBe(true);
      expect(spawned.sessionId).toBe("conv-new-99");
      expect(spawned.firstMessageSent).toBe(true);

      const sent = await adapter.sendMessage("agy-desktop:conv-12345678", "Continue with step 2", { title: "Followup" });
      expect(sent).toEqual({ ok: true, started: true, status: "sent_via_agentapi" });
      expect(execCalls[0]).toEqual({
        file: "/mnt/c/Users/admin/AppData/Local/Programs/antigravity/resources/bin/language_server.exe",
        args: ["agentapi", "send-message", "--title=Followup", "conv-12345678", "Continue with step 2"],
      });

      const cancelled = await adapter.interrupt("agy-desktop:conv-12345678");
      expect(cancelled).toEqual({ ok: true, outcome: "cancelled" });
      expect(seenRequests.some((r) => r.url.endsWith("/CancelCascadeInvocation") && r.body.cascadeId === "conv-12345678")).toBe(true);
    } finally {
      await adapter.close();
    }
  });

  it("stays responsive under concurrent Promise.all with 24 large Codex rollout files", async () => {
    const agyDir = makeTempDir("omb-agy-conc-");
    const codexDir = makeTempDir("omb-codex-conc-");
    mkdirSync(join(agyDir, "daemon"), { recursive: true });
    const dayDir = join(codexDir, "sessions", "2026", "11", "27");
    mkdirSync(dayDir, { recursive: true });

    const indexLines: string[] = [];
    const padding = "x".repeat(64 * 1024);
    for (let i = 0; i < 24; i++) {
      const id = `01a21d0f-0000-7000-8000-${String(i).padStart(12, "0")}`;
      indexLines.push(JSON.stringify({ id, thread_name: `Heavy Thread ${i}`, updated_at: "2026-11-27T12:00:00Z" }));
      writeFileSync(
        join(dayDir, `rollout-2026-11-27T12-00-00-${id}.jsonl`),
        `${JSON.stringify({ type: "session_meta", payload: { id, cwd: `/repo/${i}` } })}\n${JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: padding }] } })}\n`,
        "utf8",
      );
    }
    writeFileSync(join(codexDir, "session_index.jsonl"), indexLines.join("\n") + "\n", "utf8");

    const livePort = await listenJson((url, headers) => {
      if (headers["x-antigravity-csrf-token"] !== "tok") return { status: 403, json: {} };
      if (url === "/product.v1.ConversationService/ListConversations") {
        return { json: { conversations: [{ id: "conv-fast", state: { runState: "RUN_STATE_IDLE" } }] } };
      }
      return { status: 404, json: {} };
    });
    writeFileSync(join(agyDir, "daemon", `hub_${livePort}.json`), JSON.stringify({ pid: 1, httpPort: livePort, csrfToken: "tok" }), "utf8");

    const agy = createAgyDesktopAdapter({ platform: "linux", agyDataDir: agyDir, wslCliDataDir: "" });
    const cc = createClaudeCodexSessionsAdapter({
      platform: "linux",
      wslClaudeDir: "",
      wslCodexDir: codexDir,
      winCodexDir: "",
      maxCodexThreadsPerMachine: 24,
      execFileImpl: async () => ({ stdout: "[]", stderr: "" }),
    });

    try {
      const [agyRes, ccRes] = await Promise.all([agy.listAgents(), cc.listAgents()]);
      expect(agyRes.connected).toBe(true);
      expect(agyRes.agents).toHaveLength(1);
      expect(ccRes).toHaveLength(24);
      expect(ccRes[0]?.cwd).toMatch(/^\/repo\//);
    } finally {
      await agy.close();
    }
  });
});
