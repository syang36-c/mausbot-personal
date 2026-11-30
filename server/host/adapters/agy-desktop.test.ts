import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { removeTempDir } from "../../testing/cleanup.ts";
import {
  cleanHarnessStepText,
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

describe("parseAgyTranscriptJsonl and cleanHarnessStepText", () => {
  it("strips <USER_REQUEST>, <CONTEXT_SUMMARY>, <SYSTEM_MESSAGE>, and <system-reminder> wrappers cleanly", () => {
    expect(cleanHarnessStepText(
      "<CONTEXT_SUMMARY>\nhidden\n</CONTEXT_SUMMARY>\n<USER_REQUEST>\n天环星联与「烬海防线」\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nfoo\n</ADDITIONAL_METADATA>",
      "user",
    )).toBe("天环星联与「烬海防线」");

    // Handles compact truncated <USER_REQUEST> without closing tag and <USER_SETTINGS_CHANGE>
    expect(cleanHarnessStepText("<USER_REQUEST>\nTruncated prompt body", "user")).toBe("Truncated prompt body");
    expect(cleanHarnessStepText("<USER_SETTINGS_CHANGE>\nModel changed\n</USER_SETTINGS_CHANGE>\nActual text", "user")).toBe("Actual text");
    expect(cleanHarnessStepText("<SYSTEM_MESSAGE>\n[swarm] ping\n</SYSTEM_MESSAGE>", "system")).toBe("");
    expect(cleanHarnessStepText("Hello<system-reminder>secret</system-reminder>", "user")).toBe("Hello");
    expect(cleanHarnessStepText(
      "Created At: 2026-11-30T00:40:08-08:00\nCompleted At: 2026-11-30T00:40:11-08:00\nCreated At: 2026-11-30T00:40:08-08:00\nCompleted At: 2026-11-30T00:40:11-08:00\nSearch result payload",
      "tool",
    )).toBe("Search result payload");
  });

  it("maps USER_EXPLICIT + USER_INPUT turns to role 'user' and strips <USER_SETTINGS_CHANGE>", () => {
    const jsonl = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-28T01:05:25Z",
        content: "<USER_REQUEST>\n识别提土旁\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-11-27.\n</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>\nThe user changed setting Model Selection.\n</USER_SETTINGS_CHANGE>",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T01:05:26Z",
        content: "图片中完整可见的文字为 https://www.googleapis.com/auth/drive",
      }),
      JSON.stringify({
        step_index: 2,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-28T01:05:33Z",
        content: "<USER_REQUEST>\n图片\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>",
      }),
    ].join("\n");

    const parsed = parseAgyTranscriptJsonl(jsonl);
    expect(parsed.steps).toEqual([
      {
        index: 0,
        role: "user",
        summary: "识别提土旁",
        content: "识别提土旁",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-28T01:05:25Z",
      },
      {
        index: 1,
        role: "assistant",
        summary: "图片中完整可见的文字为 https://www.googleapis.com/auth/drive",
        content: "图片中完整可见的文字为 https://www.googleapis.com/auth/drive",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-28T01:05:26Z",
      },
      {
        index: 2,
        role: "user",
        summary: "图片",
        content: "图片",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-28T01:05:33Z",
      },
    ]);
  });

  it("extracts user, planner thinking/tool calls, tool outputs, and total tokens while dropping empty system wrappers", () => {
    const jsonl = [
      JSON.stringify({
        step_index: 0,
        source: "SYSTEM",
        type: "SYSTEM_MESSAGE",
        content: "The following is a <SYSTEM_MESSAGE>\n<SYSTEM_MESSAGE>internal</SYSTEM_MESSAGE>",
      }),
      JSON.stringify({
        step_index: 1,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-11-27T13:00:00Z",
        content: "<USER_REQUEST>\nInspect the auth service\nand report issues.\n</USER_REQUEST>",
      }),
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-27T13:00:02Z",
        input_tokens: 1200,
        output_tokens: 300,
        thinking: "Checking auth handler first.",
        tool_calls: [{ name: "read_file", args: { Path: "auth.ts" } }],
      }),
      JSON.stringify({
        step_index: 3,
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
        index: 1,
        role: "user",
        summary: "Inspect the auth service",
        content: "Inspect the auth service\nand report issues.",
        thinking: undefined,
        toolName: undefined,
        timestamp: "2026-11-27T13:00:00Z",
      },
      {
        index: 2,
        role: "assistant",
        summary: "Tool call: read_file",
        content: undefined,
        thinking: "Checking auth handler first.",
        toolName: "read_file",
        timestamp: "2026-11-27T13:00:02Z",
      },
      {
        index: 3,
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
  it("resolves human project names from config/projects/*.json, skips stale hubs, reads transcripts, and steers/cancels", async () => {
    const geminiRoot = makeTempDir("omb-gemini-win-");
    const agyDir = join(geminiRoot, "antigravity");
    const projectsDir = join(geminiRoot, "config", "projects");
    const wslCliDir = makeTempDir("omb-agy-cli-");
    const daemonDir = join(agyDir, "daemon");
    mkdirSync(daemonDir, { recursive: true });
    mkdirSync(projectsDir, { recursive: true });

    const projectUuid = "1bc98904-2e2d-4227-b50e-14be9b2b87f7";
    writeFileSync(
      join(projectsDir, `${projectUuid}.json`),
      JSON.stringify({
        id: projectUuid,
        name: "分子计算",
        projectResources: { resources: [{ folderUri: "file:///d%3A/agy/%E5%88%86%E5%AD%90%E8%AE%A1%E7%AE%97" }] },
      }),
      "utf8",
    );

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
                metadata: { createTime: "2026-11-27T12:00:00Z", projectId: projectUuid },
                annotations: { title: "StoraGent 与 Ester 对照分析" },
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
            metadata: { projectId: projectUuid },
            annotations: { title: "StoraGent 与 Ester 对照分析" },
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
      JSON.stringify({ step_index: 0, source: "USER", content: "<USER_REQUEST>\nFix router bug\n</USER_REQUEST>", input_tokens: 100, output_tokens: 50 }) + "\n",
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
      projectsDir,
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
        title: "StoraGent 与 Ester 对照分析",
        attention: "working",
        workspace: "分子计算",
        space: "分子计算",
        cwd: "d:\\agy\\分子计算",
        sessionId: "conv-12345678",
        canSend: true,
        canInterrupt: true,
      });

      const detail = await adapter.getDetail("agy-desktop:conv-12345678");
      expect(detail?.agent.tokensUsed).toBe(150);
      expect(detail?.steps).toHaveLength(1);
      expect(detail?.steps?.[0]?.content).toBe("Fix router bug");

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

  it("rolls up active child subagent/swarm runState to idle parent conversations while keeping stopped swarms idle", async () => {
    const agyDir = makeTempDir("omb-agy-sub-");
    mkdirSync(join(agyDir, "daemon"), { recursive: true });
    mkdirSync(join(agyDir, "brain", "conv-pipette", ".system_generated", "subagents"), { recursive: true });
    mkdirSync(join(agyDir, "brain", "conv-stopped-swarm", ".system_generated", "swarm"), { recursive: true });

    writeFileSync(
      join(agyDir, "brain", "conv-pipette", ".system_generated", "subagents", "child-browser-1.json"),
      JSON.stringify({
        conversationId: "child-browser-1",
        subagentDescriptor: { typeName: "browser", role: "Daken ZADP Pipettors Browser Inspector" },
      }),
      "utf8",
    );

    const cancelledIds: string[] = [];
    const livePort = await listenJson((url, headers, body) => {
      if (headers["x-antigravity-csrf-token"] !== "tok-sub") return { status: 403, json: {} };
      if (url === "/product.v1.ConversationService/ListConversations") {
        if (body.parentConversationId === "conv-pipette") {
          return {
            json: {
              conversations: [
                {
                  id: "child-browser-1",
                  metadata: { parentConversationId: "conv-pipette", rootConversationId: "conv-pipette" },
                  state: { runState: "RUN_STATE_RUNNING", updateTime: "2026-11-30T09:32:35Z" },
                },
                {
                  id: "child-worker-idle",
                  metadata: { parentConversationId: "conv-pipette", rootConversationId: "conv-pipette" },
                  state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T09:28:10Z" },
                },
              ],
            },
          };
        }
        if (body.parentConversationId === "conv-stopped-swarm") {
          return {
            json: {
              conversations: [
                {
                  id: "child-stopped-1",
                  metadata: { parentConversationId: "conv-stopped-swarm" },
                  state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-29T13:00:00Z" },
                },
              ],
            },
          };
        }
        return {
          json: {
            conversations: [
              {
                id: "conv-pipette",
                annotations: { title: "自动化移液设备项目文件夹创建" },
                state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T09:28:31Z" },
              },
              {
                id: "conv-stopped-swarm",
                annotations: { title: "已完成的历史蜂群任务" },
                state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-29T13:05:00Z" },
              },
            ],
          },
        };
      }
      if (url === "/product.v1.ConversationService/GetConversation" && body.conversationId === "conv-pipette") {
        return {
          json: {
            id: "conv-pipette",
            annotations: { title: "自动化移液设备项目文件夹创建" },
            state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T09:28:31Z" },
          },
        };
      }
      if (url === "/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation") {
        cancelledIds.push(String(body.cascadeId ?? ""));
        return { json: {} };
      }
      return { status: 404, json: {} };
    });

    writeFileSync(
      join(agyDir, "daemon", `hub_${livePort}.json`),
      JSON.stringify({ pid: 1, httpPort: livePort, csrfToken: "tok-sub" }),
      "utf8",
    );

    const adapter = createAgyDesktopAdapter({ platform: "linux", agyDataDir: agyDir, wslCliDataDir: "" });
    try {
      const listed = await adapter.listAgents();
      const pipette = listed.agents.find((a) => a.sessionId === "conv-pipette");
      const stoppedSwarm = listed.agents.find((a) => a.sessionId === "conv-stopped-swarm");

      expect(pipette?.attention).toBe("working");
      expect(pipette?.canInterrupt).toBe(true);
      expect(pipette?.updatedAt).toBe("2026-11-30T09:32:35Z");
      expect(pipette?.statusMessage).toContain("Daken ZADP Pipettors Browser Inspector");

      expect(stoppedSwarm?.attention).toBe("idle");
      expect(stoppedSwarm?.canInterrupt).toBe(false);

      const single = await adapter.getConversation("agy-desktop:conv-pipette");
      expect(single?.attention).toBe("working");
      expect(single?.canInterrupt).toBe(true);

      await adapter.interrupt("agy-desktop:conv-pipette");
      expect(cancelledIds).toEqual(expect.arrayContaining(["conv-pipette", "child-browser-1"]));
    } finally {
      await adapter.close();
    }
  });
});
