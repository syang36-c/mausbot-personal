import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "../../testing/cleanup.ts";
import {
  cleanHarnessStepText,
  createAgyDesktopAdapter,
  formatAgyConversationTitle,
  isAgySidebarConversationCandidate,
  parseAgyTranscriptJsonl,
  stripAgyPrefix,
  toAgyAgentRecord,
  toSqliteImmutableUri,
} from "./agy-desktop.ts";
import { shortModelName } from "./agy-transcript.ts";
import { createClaudeCodexSessionsAdapter } from "./claude-codex-sessions.ts";

const statSyncCalls = vi.hoisted(() => ({ paths: [] as string[], looked: [] as string[] }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const looking = <T extends (...args: never[]) => unknown>(call: T): T => ((path: string, ...rest: unknown[]) => { statSyncCalls.looked.push(String(path)); return (call as unknown as (...args: unknown[]) => unknown)(path, ...rest); }) as unknown as T;
  return { ...fs, existsSync: looking(fs.existsSync), readdirSync: looking(fs.readdirSync), statSync: ((path: string, ...rest: unknown[]) => { statSyncCalls.paths.push(String(path)); return (fs.statSync as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof fs.statSync };
});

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

function writeSummariesDb(
  cliDir: string,
  rows: Array<{
    conversation_id: string;
    title?: string;
    workspace_uris?: string[];
    last_modified_time?: string;
    nesting_depth?: number;
    parent_conversation_id?: string;
  }>,
): void {
  const db = new DatabaseSync(join(cliDir, "conversation_summaries.db"));
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT,
        workspace_uris TEXT,
        last_modified_time TEXT,
        nesting_depth INTEGER DEFAULT 0,
        parent_conversation_id TEXT DEFAULT ''
      )
    `);
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO conversation_summaries
        (conversation_id, title, workspace_uris, last_modified_time, nesting_depth, parent_conversation_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      stmt.run(
        r.conversation_id,
        r.title ?? "",
        JSON.stringify(r.workspace_uris ?? []),
        r.last_modified_time ?? "2026-12-18 10:00:00+00:00",
        r.nesting_depth ?? 0,
        r.parent_conversation_id ?? "",
      );
    }
  } finally {
    db.close();
  }
}

afterAll(async () => {
  for (const server of servers) server.close();
  for (const dir of tempDirs) await removeTempDir(dir);
});

it("reads the images of an Antigravity conversation only from its own folder", async () => {
  const agyDataDir = mkdtempSync(join(tmpdir(), "omb-agy-images-"));
  tempDirs.push(agyDataDir);
  const own = join(agyDataDir, "brain", "conv-1"), logs = join(own, ".system_generated", "logs"), other = join(agyDataDir, "brain", "conv-2");
  mkdirSync(logs, { recursive: true });
  mkdirSync(other, { recursive: true });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const path of [join(own, "a b.png"), join(own, "c.png"), join(other, "x.png")]) writeFileSync(path, png);
  symlinkSync(join(other, "x.png"), join(own, "link.png"));
  const row = (content: string, ...uris: string[]) => JSON.stringify({ source: "MODEL", type: "GENERIC", content, media: uris.map((uri) => ({ mime_type: "image/png", uri })) }) + "\n";
  writeFileSync(join(logs, "transcript.jsonl"),
    JSON.stringify({ source: "USER_EXPLICIT", type: "USER_INPUT", content: "看", media: [{ mime_type: "image/png", uri: "C:/Users/me/.gemini/antigravity/brain/conv-1/c.png" }, { mime_type: "application/pdf", uri: "/x.pdf" }] }) + "\n"
    + row("OK", `file://${own}/a%20b.png`)
    + row("bad", `${other}/x.png`, `${own}/../conv-2/x.png`, `${own}/link.png`, `${own}/gone.png`));
  const adapter = createAgyDesktopAdapter({ platform: "linux", agyDataDir, wslCliDataDir: "" });
  const { steps } = await adapter.readSteps("conv-1");
  expect(steps.map((step) => [step.role, step.images?.length ?? 0])).toEqual([["user", 1], ["tool", 1], ["tool", 4]]);
  const got = await Promise.all(steps.flatMap((step) => step.images ?? []).map((ref) => adapter.readImage("conv-1", ref)));
  expect(got.map((image) => image?.mimeType)).toEqual(["image/png", "image/png", undefined, undefined, undefined, undefined]);
  expect(await adapter.readImage("conv-2", steps[0]!.images![0]!)).toBeUndefined();
});

describe("parseAgyTranscriptJsonl and cleanHarnessStepText", () => {
  it("names the model of the last answer", () => {
    const answer = (model: string) => JSON.stringify({ step_index: 0, source: "MODEL", type: "PLANNER_RESPONSE", content: "hi", model });
    expect(parseAgyTranscriptJsonl(answer("gemini-4-carbon-high") + "\n" + answer("gemini-helium-xhigh")).model).toBe("Gemini Helium");
  });

  it("words a model id as its program shows it, and leaves one it does not know", () => {
    const ids = ["claude-opus-5-6", "claude-opus-5", "claude-haiku-5-5-20261001", "claude-opus-4-20250514", "claude-opus-5-5-high", "gpt-6.3-astra", "gpt-6", "gemini-4-neon-medium", "gemini-4-hydrogen-tiered-high", "gemini-pro-orchestrator-neon", "Fable 5.2"];
    expect(ids.map(shortModelName)).toEqual(["Opus 5.6", "Opus 5", "Haiku 5.5", "Opus 4", "Opus 5.5", "GPT-6.3 Astra", "GPT-6", "Gemini Neon", "Gemini Hydrogen", "gemini-pro-orchestrator-neon", "Fable 5.2"]);
  });

  it("continues a transcript from an earlier parse exactly as a whole parse reads it", () => {
    const lines = [
      JSON.stringify({ source: "USER_EXPLICIT", type: "USER_INPUT", content: "do it", input_tokens: 3 }),
      JSON.stringify({ type: "PLANNER_RESPONSE", thinking: "plan", tool_calls: [{ name: "run_command", args: { CommandLine: "ls" } }], output_tokens: 4 }),
      "",
      JSON.stringify({ step_index: 9, type: "TOOL_RESPONSE", content: "listing" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", content: "done", output_tokens: 2 }),
    ];
    const whole = parseAgyTranscriptJsonl(lines.join("\n") + "\n");
    for (let cut = 0; cut <= lines.length; cut++) {
      const head = lines.slice(0, cut).join("\n") + (cut ? "\n" : "");
      const tail = lines.slice(cut).join("\n") + "\n";
      expect(parseAgyTranscriptJsonl(tail, { value: parseAgyTranscriptJsonl(head), lines: cut, offset: Buffer.byteLength(head) })).toEqual(whole);
    }
  });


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

    const rawCitationTitle = "4 倍率（4x quota） 指的是 Google Antigravity CLI（agy）在 1.5.17 版本起，针对自定义 Agent（Custom Agent）扣减 Gemini 5 小时与周额度时，单位 Token 消耗约为默认 Agent 的 4 倍。 [[1](https://discuss.ai.google.dev/t/antigravity-cli-custom-agents/206231), [2](https://apidog.com/blog/antigravity-acp-custom-agent-quota/)]";
    const formattedTitle = formatAgyConversationTitle(rawCitationTitle);
    expect(formattedTitle).not.toContain("https://");
    expect(formattedTitle.length).toBeLessThanOrEqual(96);
    expect(formatAgyConversationTitle("查看 [ChatMarkdown.tsx](file:///repo/src/ChatMarkdown.tsx#L10) 与 [Wiki](https://en.wikipedia.org/wiki/Foo_(bar))"))
      .toBe("查看 ChatMarkdown.tsx 与 Wiki");

    const rec = toAgyAgentRecord({
      id: "1fa22c48-955f-4fc3-8a7c-b710b32fb4d6",
      state: { summary: rawCitationTitle, runState: "RUN_STATE_IDLE" },
    });
    expect(rec.title).toBe(formattedTitle);
    expect(rec.title).not.toContain("https://");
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
        toolCalls: [{ name: "read_file", detail: "auth.ts", filePath: "auth.ts" }],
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

  it("extracts rich toolCalls details for read_file line ranges, run_command summaries, search, grep, subagent, and swarm", () => {
    const jsonl = JSON.stringify({
      step_index: 7,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-30T10:00:00Z",
      tool_calls: [
        { name: "read_file", args: { Path: "C:\\repo\\skills\\SKILL.md", StartLine: 1, EndLine: 375 } },
        { name: "edit_file", args: { Path: "/home/user/src/routes/index.ts" } },
        { name: "run_command", args: { toolSummary: "Unit test execution", CommandLine: "pnpm test\n--run" } },
        { name: "search_web", args: { query: "\"adu4391\" aqueous battery" } },
        { name: "grep_search", args: { Query: "ListConversations", SearchPath: "/home/user/src/server" } },
        { name: "invoke_subagent", args: { Role: "Frontend Audit" } },
        { name: "swarm", args: { action: "add", name: "verifier" } },
        { name: "read_board", args: { since: 174 } },
        { name: "swarm_wait", args: { since: 179 } },
      ],
    });
    const parsed = parseAgyTranscriptJsonl(jsonl);
    expect(parsed.steps).toHaveLength(1);
    expect(parsed.steps[0]?.toolCalls).toEqual([
      { name: "read_file", detail: "SKILL.md (L1-375)", filePath: "C:\\repo\\skills\\SKILL.md", startLine: 1, endLine: 375 },
      { name: "edit_file", detail: "routes/index.ts", filePath: "/home/user/src/routes/index.ts" },
      { name: "run_command", detail: "Unit test execution: pnpm test --run" },
      { name: "search_web", detail: "\"adu4391\" aqueous battery" },
      { name: "grep_search", detail: "ListConversations in server" },
      { name: "invoke_subagent", detail: "Frontend Audit" },
      { name: "swarm", detail: "add verifier" },
      { name: "read_board", detail: "since #174" },
      { name: "swarm_wait", detail: "since #179" },
    ]);
  });

  it("unwraps JSON-stringified tool_calls.args values from real transcript.jsonl without stray quotes", () => {
    const jsonl = JSON.stringify({
      step_index: 12,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      tool_calls: [
        {
          name: "read_file",
          args: {
            Path: JSON.stringify("C:\\Users\\admin\\repo\\EXPLORER_GAPS_REPORT.md"),
            StartLine: "1",
            EndLine: "165",
          },
        },
        {
          name: "swarm",
          args: { action: JSON.stringify("kill"), name: JSON.stringify("explorer-gaps") },
        },
        {
          name: "swarm",
          args: { action: JSON.stringify("status") },
        },
        {
          name: "post_message",
          args: { text: JSON.stringify("@infra-harness ready for check") },
        },
        {
          name: "read_board",
          args: { since: "179" },
        },
        {
          name: "swarm_wait",
          args: { since: "179", mentions_only: "true" },
        },
      ],
    });
    const parsed = parseAgyTranscriptJsonl(jsonl);
    expect(parsed.steps[0]?.toolCalls).toEqual([
      {
        name: "read_file",
        detail: "EXPLORER_GAPS_REPORT.md (L1-165)",
        filePath: "C:\\Users\\admin\\repo\\EXPLORER_GAPS_REPORT.md",
        startLine: 1,
        endLine: 165,
      },
      { name: "swarm", detail: "kill explorer-gaps" },
      { name: "swarm", detail: "status" },
      { name: "post_message", detail: "@infra-harness ready for check" },
      { name: "read_board", detail: "since #179" },
      { name: "swarm_wait", detail: "since #179" },
    ]);
    for (const tc of parsed.steps[0]?.toolCalls ?? []) {
      expect(tc.detail).not.toContain('"');
    }
  });
});

describe("isAgySidebarConversationCandidate", () => {
  it("keeps titled root conversations and drops subagents, tool-started runs and idle untitled roots", () => {
    expect(isAgySidebarConversationCandidate({ id: "a", metadata: { rootConversationId: "a" }, annotations: { title: "Plan" } })).toBe(true);
    expect(isAgySidebarConversationCandidate({ id: "b", annotations: { title: "No metadata" } })).toBe(true);
    expect(isAgySidebarConversationCandidate({ id: "c", metadata: { rootConversationId: "root" }, annotations: { title: "Child" } })).toBe(false);
    expect(isAgySidebarConversationCandidate({ id: "d", metadata: { parentConversationId: "p", rootConversationId: "d" }, annotations: { title: "Sub" } })).toBe(false);
    expect(isAgySidebarConversationCandidate({ id: "e", metadata: { rootConversationId: "e" }, state: { runState: "RUN_STATE_IDLE" } })).toBe(false);
    expect(isAgySidebarConversationCandidate({ id: "f", metadata: { rootConversationId: "f" }, annotations: { title: "  " }, state: { runState: "RUN_STATE_RUNNING" } })).toBe(true);
  });
});

describe("createAgyDesktopAdapter", () => {
  it("reaches into no WSL folder while the Windows server is starting", async () => {
    statSyncCalls.looked.length = 0;
    const agy = createAgyDesktopAdapter({ platform: "win32" });
    const sessions = createClaudeCodexSessionsAdapter({ platform: "win32" });
    expect(statSyncCalls.looked.filter((path) => path.includes("wsl.localhost"))).toEqual([]);
    await agy.close();
    void sessions;
  });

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
    writeSummariesDb(wslCliDir, [
      {
        conversation_id: "cli-conv-42",
        title: "CLI Task",
        workspace_uris: ["file:///home/yangshuo/project/OpenMausBot"],
      },
    ]);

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

      const cliMatch = await adapter.correlateWslCliSession({
        cwd: "/home/yangshuo/project/OpenMausBot",
        title: "Antigravity CLI · CLI Task",
      });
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
        return { json: { conversations: [{ id: "conv-fast", annotations: { title: "Fast" }, state: { runState: "RUN_STATE_IDLE" } }] } };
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

  it("looks at each idle conversation's subagent and swarm folders once per list", async () => {
    const agyDir = makeTempDir("omb-agy-stats-");
    mkdirSync(join(agyDir, "daemon"), { recursive: true });
    const ids = ["idle-1", "idle-2", "idle-3"];
    const livePort = await listenJson((url, _headers, body) => {
      if (url !== "/product.v1.ConversationService/ListConversations") return { status: 404, json: {} };
      if (body.pageSize === 1) return { json: { conversations: [] } };
      return { json: { conversations: ids.map((id) => ({ id, annotations: { title: id }, state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-29T00:00:00Z" } })) } };
    });
    writeFileSync(join(agyDir, "daemon", `hub_${livePort}.json`), JSON.stringify({ pid: 1, httpPort: livePort, csrfToken: "tok" }), "utf8");
    const adapter = createAgyDesktopAdapter({ platform: "linux", agyDataDir: agyDir, wslCliDataDir: "" });
    try {
      statSyncCalls.paths.length = 0;
      expect((await adapter.listAgents()).agents).toHaveLength(3);
      const brainStats = statSyncCalls.paths.filter((path) => path.includes(join(agyDir, "brain")));
      expect(brainStats).toHaveLength(ids.length * 2);
    } finally {
      await adapter.close();
    }
  });

  it("deduplicates single-flight listAgents, skips cold swarm/subagent roots with 0 child RPCs, and caps warm child RPCs", async () => {
    const agyDir = makeTempDir("omb-agy-cold-");
    mkdirSync(join(agyDir, "daemon"), { recursive: true });

    // Cold historical swarm (>10 minutes old on disk -> must emit ZERO parentConversationId RPCs!)
    const coldSwarmDir = join(agyDir, "brain", "conv-cold-swarm", ".system_generated", "swarm");
    const coldMemberLogDir = join(agyDir, "brain", "worker-cold-1", ".system_generated", "logs");
    mkdirSync(coldSwarmDir, { recursive: true });
    mkdirSync(coldMemberLogDir, { recursive: true });
    const membersFile = join(coldSwarmDir, "members.json");
    const boardFile = join(coldSwarmDir, "board.jsonl");
    const coldTranscript = join(coldMemberLogDir, "transcript.jsonl");
    writeFileSync(membersFile, JSON.stringify({ members: { w1: { conversation_id: "worker-cold-1" } } }), "utf8");
    writeFileSync(boardFile, "{}\n", "utf8");
    writeFileSync(coldTranscript, "{}\n", "utf8");
    const tenMinAgoSec = (Date.now() - 10 * 60 * 1000) / 1000;
    for (const p of [coldTranscript, membersFile, boardFile, coldSwarmDir]) {
      utimesSync(p, tenMinAgoSec, tenMinAgoSec);
    }

    // 3 warm subagent roots -> at most 2 child ListConversations RPCs per listAgents() call
    for (const id of ["warm-1", "warm-2", "warm-3"]) {
      const subDir = join(agyDir, "brain", id, ".system_generated", "subagents");
      mkdirSync(subDir, { recursive: true });
      writeFileSync(join(subDir, `${id}-child.json`), JSON.stringify({ conversationId: `${id}-child` }), "utf8");
    }

    const parentRpcTargets: string[] = [];
    let rootListCalls = 0;
    const livePort = await listenJson((url, headers, body) => {
      if (headers["x-antigravity-csrf-token"] !== "tok-cold") return { status: 403, json: {} };
      if (url === "/product.v1.ConversationService/ListConversations") {
        if (body.pageSize === 1) return { json: { conversations: [] } };
        if (typeof body.parentConversationId === "string") {
          parentRpcTargets.push(body.parentConversationId);
          return { json: { conversations: [] } };
        }
        rootListCalls++;
        return {
          json: {
            conversations: [
              { id: "conv-cold-swarm", annotations: { title: "conv-cold-swarm" }, state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-29T00:00:00Z" } },
              { id: "warm-1", annotations: { title: "warm-1" }, state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T10:00:00Z" } },
              { id: "warm-2", annotations: { title: "warm-2" }, state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T10:00:00Z" } },
              { id: "warm-3", annotations: { title: "warm-3" }, state: { runState: "RUN_STATE_IDLE", updateTime: "2026-11-30T10:00:00Z" } },
            ],
          },
        };
      }
      return { status: 404, json: {} };
    });
    writeFileSync(join(agyDir, "daemon", `hub_${livePort}.json`), JSON.stringify({ pid: 1, httpPort: livePort, csrfToken: "tok-cold" }), "utf8");

    const adapter = createAgyDesktopAdapter({ platform: "linux", agyDataDir: agyDir, wslCliDataDir: "" });
    try {
      // Concurrent listAgents() calls share a single in-flight request + 3s TTL cache
      const [r1, r2, r3] = await Promise.all([adapter.listAgents(), adapter.listAgents(), adapter.listAgents()]);
      expect(r1.agents).toHaveLength(4);
      expect(r2.agents).toHaveLength(4);
      expect(r3.agents).toHaveLength(4);
      expect(rootListCalls).toBe(1);
      // Cold swarm root NEVER queried! And at most 2 warm roots queried in one listAgents() pass!
      expect(parentRpcTargets).not.toContain("conv-cold-swarm");
      expect(parentRpcTargets.length).toBeLessThanOrEqual(2);
    } finally {
      await adapter.close();
    }
  });

  it("maps ask_question / RequestFeedback to blocked and annotations last_user_view_time to done + unreadDone", async () => {
    const agyDir = makeTempDir("omb-agy-attention-");
    mkdirSync(join(agyDir, "daemon"), { recursive: true });
    mkdirSync(join(agyDir, "annotations"), { recursive: true });

    // 1. Blocked conversation waiting on ask_question
    const qLogDir = join(agyDir, "brain", "conv-ask", ".system_generated", "logs");
    mkdirSync(qLogDir, { recursive: true });
    writeFileSync(
      join(qLogDir, "transcript.jsonl"),
      [
        JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", content: "<USER_REQUEST>Deploy service</USER_REQUEST>" }),
        JSON.stringify({
          step_index: 1,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          tool_calls: [{ name: "ask_question", args: { questions: JSON.stringify([{ question: "Which region should we deploy to?" }]) } }],
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    // 2. Completed unread conversation (updateTime newer than annotations/<id>.pbtxt last_user_view_time)
    const doneLogDir = join(agyDir, "brain", "conv-unread-done", ".system_generated", "logs");
    mkdirSync(doneLogDir, { recursive: true });
    writeFileSync(
      join(doneLogDir, "transcript.jsonl"),
      [
        JSON.stringify({ step_index: 0, source: "USER", type: "USER_INPUT", content: "<USER_REQUEST>Run blind audit</USER_REQUEST>" }),
        JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", content: "All 10 stages passed blind audit." }),
      ].join("\n") + "\n",
      "utf8",
    );
    const updIso = new Date().toISOString();
    const viewedSec = Math.floor((Date.parse(updIso) - 300_000) / 1000);
    writeFileSync(
      join(agyDir, "annotations", "conv-unread-done.pbtxt"),
      `title:"Swarm Workflow For Mechanical Engineering" last_user_view_time:{seconds:${viewedSec} nanos:0}`,
      "utf8",
    );

    const livePort = await listenJson((url, headers) => {
      if (headers["x-antigravity-csrf-token"] !== "tok-att") return { status: 403, json: {} };
      if (url === "/product.v1.ConversationService/ListConversations") {
        return {
          json: {
            conversations: [
              { id: "conv-ask", annotations: { title: "Deploy Flow" }, state: { runState: "RUN_STATE_IDLE", updateTime: updIso } },
              { id: "conv-unread-done", annotations: { title: "Swarm Workflow For Mechanical Engineering" }, state: { runState: "RUN_STATE_IDLE", updateTime: updIso } },
            ],
          },
        };
      }
      return { status: 404, json: {} };
    });
    writeFileSync(join(agyDir, "daemon", `hub_${livePort}.json`), JSON.stringify({ pid: 1, httpPort: livePort, csrfToken: "tok-att" }), "utf8");

    const adapter = createAgyDesktopAdapter({ platform: "linux", agyDataDir: agyDir, wslCliDataDir: "" });
    try {
      const { agents } = await adapter.listAgents();
      const askAgent = agents.find((a) => a.sessionId === "conv-ask");
      const doneAgent = agents.find((a) => a.sessionId === "conv-unread-done");

      expect(askAgent?.attention).toBe("blocked");
      expect(askAgent?.blockedKind).toBe("question");
      expect(askAgent?.statusMessage).toContain("Which region should we deploy to?");

      expect(doneAgent?.attention).toBe("done");
      expect(doneAgent?.unreadDone).toBe(true);
      expect(typeof doneAgent?.turn).toBe("number");
    } finally {
      await adapter.close();
    }
  });

  it("correlates WSL CLI sessions strictly via PID presence lock and root conversation_summaries without cross-wiring", async () => {
    const agyDir = makeTempDir("omb-agy-wsl-corr-");
    const wslCliDir = makeTempDir("omb-wsl-cli-corr-");

    const writeCliTranscript = (convId: string, text: string, mtimeOffsetSec = 0) => {
      const logDir = join(wslCliDir, "brain", convId, ".system_generated", "logs");
      mkdirSync(logDir, { recursive: true });
      const file = join(logDir, "transcript.jsonl");
      writeFileSync(
        file,
        JSON.stringify({ step_index: 0, source: "USER", type: "USER_INPUT", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` }) + "\n",
        "utf8",
      );
      if (mtimeOffsetSec !== 0) {
        const ts = Date.now() / 1000 + mtimeOffsetSec;
        utimesSync(file, ts, ts);
      }
    };

    // Two distinct root sessions in the same repo + a subagent with newer mtime + another repo mentioning OpenMausBot
    writeCliTranscript("sess-repo-a-1", "Task 1 in /home/yangshuo/project/OpenMausBot", -60);
    writeCliTranscript("sess-repo-a-2", "Task 2 in /home/yangshuo/project/OpenMausBot", -20);
    writeCliTranscript("subagent-worker", "Subagent working on /home/yangshuo/project/OpenMausBot", +20);
    writeCliTranscript("sess-other-repo", "Audited /home/yangshuo/project/OpenMausBot logs from StoraGent", +60);

    writeSummariesDb(wslCliDir, [
      {
        conversation_id: "sess-repo-a-1",
        title: "Android App Redesign Plan",
        workspace_uris: ["file:///home/yangshuo/project/OpenMausBot"],
        last_modified_time: "2026-12-18 10:18:11+00:00",
        nesting_depth: 0,
        parent_conversation_id: "",
      },
      {
        conversation_id: "sess-repo-a-2",
        title: "History Sessions View",
        workspace_uris: ["file:///home/yangshuo/project/OpenMausBot"],
        last_modified_time: "2026-12-18 10:19:00+00:00",
        nesting_depth: 0,
        parent_conversation_id: "",
      },
      {
        conversation_id: "subagent-worker",
        title: "Android App Redesign Plan",
        workspace_uris: ["file:///home/yangshuo/project/OpenMausBot"],
        last_modified_time: "2026-12-18 10:22:00+00:00",
        nesting_depth: 1,
        parent_conversation_id: "sess-repo-a-1",
      },
      {
        conversation_id: "sess-other-repo",
        title: "Review And Consolidate AI Chats",
        workspace_uris: ["file:///home/yangshuo/project/StoraGent"],
        last_modified_time: "2026-12-18 10:23:00+00:00",
        nesting_depth: 0,
        parent_conversation_id: "",
      },
    ]);

    const pidMap = new Map<number, { kind: "found"; sessionId: string } | { kind: "idle" } | { kind: "unavailable" }>([
      [101, { kind: "found", sessionId: "sess-repo-a-1" }],
      [102, { kind: "found", sessionId: "sess-repo-a-2" }],
      [103, { kind: "idle" }],
      [104, { kind: "unavailable" }],
    ]);

    const adapter = createAgyDesktopAdapter({
      platform: "linux",
      agyDataDir: agyDir,
      wslCliDataDir: wslCliDir,
      resolveWslPidSessionId: async (pid) => pidMap.get(pid) ?? { kind: "unavailable" },
    });

    try {
      // 1. Exact PID lock resolves two terminals sharing the same cwd to distinct sessions (ignoring subagent / other repo)
      const m1 = await adapter.correlateWslCliSession({
        pid: 101,
        cwd: "/home/yangshuo/project/OpenMausBot",
        title: "Antigravity CLI · Android App Redesign Plan",
      });
      const m2 = await adapter.correlateWslCliSession({
        pid: 102,
        cwd: "/home/yangshuo/project/OpenMausBot",
        title: "Antigravity CLI · History Sessions View",
      });
      expect(m1?.sessionId).toBe("sess-repo-a-1");
      expect(m2?.sessionId).toBe("sess-repo-a-2");

      // 2. Idle agy PID must return null instead of hijacking sibling OpenMausBot sessions
      const mIdle = await adapter.correlateWslCliSession({
        pid: 103,
        cwd: "/home/yangshuo/project/OpenMausBot",
        title: "yangshuo@DESKTOP: ~/project/OpenMausBot",
      });
      expect(mIdle).toBeNull();

      // 3. When PID is unavailable, root-only DB match picks exact (workspace, title) and rejects subagent/cross-project mentions
      const mDb = await adapter.correlateWslCliSession({
        pid: 104,
        cwd: "/home/yangshuo/project/OpenMausBot",
        statusMessage: "Android App Redesign Plan",
      });
      expect(mDb?.sessionId).toBe("sess-repo-a-1");

      // 4. Cross-project body mention must NEVER match when workspace_uris is StoraGent or title doesn't match any root row
      const mNoTitle = await adapter.correlateWslCliSession({
        cwd: "/home/yangshuo/project/OpenMausBot",
        title: "yangshuo@DESKTOP: ~/project/OpenMausBot",
      });
      expect(mNoTitle).toBeNull();

      const mOtherProjectTitleMismatch = await adapter.correlateWslCliSession({
        cwd: "/home/yangshuo/project/OpenMausBot",
        statusMessage: "Review And Consolidate AI Chats",
      });
      expect(mOtherProjectTitleMismatch).toBeNull();
    } finally {
      await adapter.close();
    }
  });

  it("formats immutable SQLite URIs across UNC, drive, and POSIX paths", () => {
    expect(toSqliteImmutableUri("\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\.gemini\\antigravity-cli\\conversation_summaries.db"))
      .toBe("file:////wsl.localhost/Ubuntu-24.04/home/yangshuo/.gemini/antigravity-cli/conversation_summaries.db?immutable=1");
    expect(toSqliteImmutableUri("C:\\Users\\admin\\my dir\\sum#1?v=2.db"))
      .toBe("file:///C:/Users/admin/my%20dir/sum%231%3Fv=2.db?immutable=1");
    expect(toSqliteImmutableUri("/home/yangshuo/.gemini/antigravity-cli/conversation_summaries.db"))
      .toBe("file:///home/yangshuo/.gemini/antigravity-cli/conversation_summaries.db?immutable=1");
  });

  it("falls back to wsl.exe on win32 only when execWslCommand returns null", async () => {
    const agyDir = makeTempDir("omb-agy-win32-pid-");
    const wslCliDir = makeTempDir("omb-wsl-win32-pid-");
    const logDir = join(wslCliDir, "brain", "sess-win-fallback", ".system_generated", "logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(
      join(logDir, "transcript.jsonl"),
      JSON.stringify({ step_index: 0, source: "ASSISTANT_RESPONSE", content: "Fallback via wsl.exe" }) + "\n",
      "utf8",
    );

    const wslCalls: Array<{ file: string; args: readonly string[] }> = [];
    const execWslCommand = vi.fn(async (argv: readonly string[]) => {
      const pid = argv[argv.length - 1];
      return pid === "702" ? "" : null;
    });
    const adapter = createAgyDesktopAdapter({
      platform: "win32",
      agyDataDir: agyDir,
      wslCliDataDir: wslCliDir,
      wslDistro: "Ubuntu-24.04",
      execWslCommand,
      execFileImpl: async (file, args) => {
        wslCalls.push({ file, args });
        return {
          stdout: "FOUND:/home/yangshuo/.gemini/antigravity-cli/presence/sess-win-fallback.lock\n",
          stderr: "",
        };
      },
    });

    try {
      const matched = await adapter.correlateWslCliSession({
        pid: 701,
        cwd: "/home/yangshuo/project/OpenMausBot",
      });
      expect(matched?.sessionId).toBe("sess-win-fallback");
      expect(matched?.steps[0]?.content).toBe("Fallback via wsl.exe");
      expect(execWslCommand).toHaveBeenCalledTimes(1);
      expect(wslCalls).toHaveLength(1);
      expect(wslCalls[0]?.file).toBe("wsl.exe");
      expect(wslCalls[0]?.args.slice(0, 4)).toEqual(["-d", "Ubuntu-24.04", "-e", "sh"]);
      expect(wslCalls[0]?.args[wslCalls[0].args.length - 1]).toBe("701");

      const nonNullEmpty = await adapter.correlateWslCliSession({
        pid: 702,
        cwd: "/home/yangshuo/project/OpenMausBot",
      });
      expect(nonNullEmpty).toBeNull();
      expect(execWslCommand).toHaveBeenCalledTimes(2);
      expect(wslCalls).toHaveLength(1);
    } finally {
      await adapter.close();
    }
  });
});
