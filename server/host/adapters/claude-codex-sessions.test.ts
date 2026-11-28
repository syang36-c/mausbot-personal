import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { removeTempDir } from "../../testing/cleanup.ts";
import {
  claudeProjectSlug,
  createClaudeCodexSessionsAdapter,
  parseClaudeTranscriptJsonl,
  parseCodexCliPathFromToml,
  parseCodexRolloutJsonl,
} from "./claude-codex-sessions.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempDirs) await removeTempDir(dir);
});

describe("Claude and Codex JSONL parsers", () => {
  it("parses Claude project JSONL messages, thinking, tool calls, and cost-state metrics", () => {
    const raw = [
      JSON.stringify({
        type: "user",
        timestamp: "2026-11-27T10:00:00Z",
        message: { content: "Check the failing tests" },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-11-27T10:00:02Z",
        message: {
          content: [
            { type: "thinking", thinking: "Running pytest first." },
            { type: "tool_use", name: "Bash", input: { command: "pytest" } },
          ],
        },
      }),
      JSON.stringify({
        type: "cost-state",
        totalCostUSD: 0.425,
        modelUsage: {
          "claude-sonnet-5": { inputTokens: 1000, outputTokens: 250, thinkingTokens: 150 },
        },
      }),
    ].join("\n");

    const parsed = parseClaudeTranscriptJsonl(raw);
    expect(parsed.costUsd).toBe(0.425);
    expect(parsed.tokensUsed).toBe(1400);
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.steps[0]?.summary).toBe("Check the failing tests");
    expect(parsed.steps[1]).toMatchObject({
      role: "assistant",
      summary: "Tool call: Bash",
      thinking: "Running pytest first.",
      toolName: "Bash",
    });
  });

  it("parses Codex rollout JSONL metadata, reasoning, function calls, and token_count", () => {
    const raw = [
      JSON.stringify({
        timestamp: "2026-11-27T11:00:00Z",
        type: "session_meta",
        payload: { id: "thr-1", cwd: "/home/yangshuo/project/OpenMontage" },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T11:00:01Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Optimize Vite bundle" }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T11:00:02Z",
        type: "response_item",
        payload: {
          type: "reasoning",
          summary: [{ type: "summary_text", text: "Inspecting vite.config.ts" }],
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T11:00:03Z",
        type: "response_item",
        payload: {
          type: "function_call",
          name: "exec_command",
          arguments: "{\"cmd\":\"pnpm build\"}",
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-27T11:00:04Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: { total_token_usage: { total_tokens: 9876 } },
        },
      }),
    ].join("\n");

    const parsed = parseCodexRolloutJsonl(raw);
    expect(parsed.cwd).toBe("/home/yangshuo/project/OpenMontage");
    expect(parsed.tokensUsed).toBe(9876);
    expect(parsed.steps.map((s) => s.role)).toEqual(["user", "assistant", "tool"]);
    expect(parsed.steps[2]?.toolName).toBe("exec_command");
  });

  it("extracts CODEX_CLI_PATH from Windows config.toml", () => {
    const toml = `CODEX_CLI_PATH = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26\\app\\resources\\codex.exe'\n`;
    expect(parseCodexCliPathFromToml(toml))
      .toBe("C:\\Program Files\\WindowsApps\\OpenAI.Codex_26\\app\\resources\\codex.exe");
  });
});

describe("createClaudeCodexSessionsAdapter", () => {
  it("discovers standalone Claude + Win/WSL Codex sessions, correlates Herdr terminals, and queues messages", async () => {
    const root = makeTempDir("omb-cc-codex-");
    const wslClaudeDir = join(root, "wsl-claude");
    const wslCodexDir = join(root, "wsl-codex");
    const winCodexDir = join(root, "win-codex");

    // Seed Claude session metadata + project JSONL
    const cwd = "/home/yangshuo/project/StoraGent";
    const claudeSessionId = "bf815aa8-d277-43e2-890d-837546154198";
    mkdirSync(join(wslClaudeDir, "sessions"), { recursive: true });
    writeFileSync(
      join(wslClaudeDir, "sessions", "215444.json"),
      JSON.stringify({ pid: 215444, sessionId: claudeSessionId, cwd, name: "storagent-ef" }),
      "utf8",
    );
    const claudeProjDir = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(claudeProjDir, { recursive: true });
    writeFileSync(
      join(claudeProjDir, `${claudeSessionId}.jsonl`),
      [
        JSON.stringify({ type: "user", message: { content: "Run unit tests" } }),
        JSON.stringify({
          type: "cost-state",
          totalCostUSD: 1.25,
          modelUsage: { opus: { inputTokens: 2000, outputTokens: 500 } },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    // Seed WSL Codex session + writer lock + rollout
    const wslThreadId = "01a21d0f-1ff1-7261-992d-bdd25e4260c1";
    mkdirSync(join(wslCodexDir, "thread-writer-locks"), { recursive: true });
    writeFileSync(join(wslCodexDir, "thread-writer-locks", `${wslThreadId}.lock`), "", "utf8");
    writeFileSync(
      join(wslCodexDir, "session_index.jsonl"),
      JSON.stringify({ id: wslThreadId, thread_name: "OpenMontage Video Check", updated_at: "2026-11-27T12:51:00Z" }) + "\n",
      "utf8",
    );
    const wslDayDir = join(wslCodexDir, "sessions", "2026", "11", "27");
    mkdirSync(wslDayDir, { recursive: true });
    writeFileSync(
      join(wslDayDir, `rollout-2026-11-27T12-51-00-${wslThreadId}.jsonl`),
      [
        JSON.stringify({ type: "session_meta", payload: { id: wslThreadId, cwd: "/home/yangshuo/project/OpenMontage" } }),
        JSON.stringify({
          type: "response_item",
          payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Check r6_video.py" }] },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    // Seed Windows Codex session + fake codex.exe path in config.toml
    const winThreadId = "01a21802-7757-7fb3-b154-4311fab2402c";
    mkdirSync(winCodexDir, { recursive: true });
    const fakeWinCodex = join(winCodexDir, "codex.exe");
    writeFileSync(fakeWinCodex, "", "utf8");
    writeFileSync(winCodexDir + "/config.toml", `CODEX_CLI_PATH = '${fakeWinCodex}'\n`, "utf8");
    writeFileSync(
      join(winCodexDir, "session_index.jsonl"),
      JSON.stringify({ id: winThreadId, thread_name: "Desktop Patent Draft", updated_at: "2026-11-26T13:19:11Z" }) + "\n",
      "utf8",
    );
    const winDayDir = join(winCodexDir, "sessions", "2026", "11", "26");
    mkdirSync(winDayDir, { recursive: true });
    writeFileSync(
      join(winDayDir, `rollout-2026-11-26T13-19-11-${winThreadId}.jsonl`),
      JSON.stringify({ type: "session_meta", payload: { id: winThreadId, cwd: "C:\\Users\\admin\\Documents\\ChatGPT" } }) + "\n",
      "utf8",
    );

    const execCalls: Array<{ file: string; args: readonly string[] }> = [];
    const adapter = createClaudeCodexSessionsAdapter({
      platform: "linux",
      wslClaudeDir,
      wslCodexDir,
      winCodexDir,
      wslClaudeBin: "/fake/bin/claude",
      wslCodexBin: "/fake/bin/codex",
      activeRolloutWindowMs: 0,
      execFileImpl: async (file, args) => {
        execCalls.push({ file, args });
        if (file === "/fake/bin/claude" && args[0] === "agents") {
          return {
            stdout: JSON.stringify([
              {
                pid: 215444,
                cwd,
                kind: "interactive",
                startedAt: 1795785165321,
                sessionId: claudeSessionId,
                name: "storagent-ef",
                status: "busy",
              },
              {
                id: "8b3e3ed5",
                cwd,
                kind: "background",
                startedAt: 1792067106455,
                sessionId: "8b3e3ed5-1bb0-4f93-be72-01c663564347",
                name: "merge-pr-158",
                state: "blocked",
              },
            ]),
            stderr: "",
          };
        }
        return { stdout: "{}", stderr: "" };
      },
    });

    const agents = await adapter.listAgents();
    expect(agents.map((a) => a.id)).toEqual([
      `claude-standalone:${claudeSessionId}`,
      "claude-standalone:8b3e3ed5",
      `codex-standalone:wsl:${wslThreadId}`,
      `codex-standalone:win32:${winThreadId}`,
    ]);
    expect(agents[0]).toMatchObject({
      attention: "working",
      costUsd: 1.25,
      tokensUsed: 2500,
    });
    expect(agents[1]?.attention).toBe("blocked");
    expect(agents[2]?.attention).toBe("working");
    expect(agents[3]?.attention).toBe("idle");

    // Deduplication support when Herdr already owns PID 215444
    const filtered = await adapter.listAgents({ excludePids: new Set([215444]) });
    expect(filtered.find((a) => a.pid === 215444)).toBeUndefined();

    // Terminal correlation for Herdr Claude pane by PID and Codex pane by CWD
    const claudeCorr = await adapter.correlateTerminal({
      machine: "wsl",
      pid: 215444,
      cwd,
      program: "claude",
    });
    expect(claudeCorr).toMatchObject({
      program: "claude",
      sessionId: claudeSessionId,
      costUsd: 1.25,
      tokensUsed: 2500,
    });
    expect(claudeCorr?.steps).toHaveLength(1);

    const codexCorr = await adapter.correlateTerminal({
      machine: "win32",
      cwd: "/mnt/c/Users/admin/Documents/ChatGPT",
      program: "codex",
    });
    expect(codexCorr?.sessionId).toBe(winThreadId);

    // Steering and stopping
    const codexSent = await adapter.sendMessage(`codex-standalone:win32:${winThreadId}`, "Add claim 12");
    expect(codexSent).toEqual({ ok: true, started: true, status: "queued" });
    expect(execCalls.some((c) =>
      c.file === fakeWinCodex
      && c.args[0] === "queue"
      && c.args.includes(winThreadId)
      && c.args.includes("--resume"))).toBe(true);

    const bgStop = await adapter.interrupt("claude-standalone:8b3e3ed5");
    expect(bgStop).toEqual({ ok: true, outcome: "stopped_background_session" });
    expect(execCalls.some((c) => c.file === "/fake/bin/claude" && c.args[0] === "stop" && c.args[1] === "8b3e3ed5")).toBe(true);
  });
});
