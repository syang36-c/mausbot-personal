import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ files: [] as string[], opened: [] as string[], dirs: [] as string[] }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    readdir: ((path: string, ...rest: unknown[]) => { reads.dirs.push(String(path)); return (fs.readdir as unknown as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof fs.readdir,
    readFile: ((path: string, ...rest: unknown[]) => { reads.files.push(String(path)); return (fs.readFile as unknown as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof fs.readFile,
    open: ((path: string, ...rest: unknown[]) => { reads.opened.push(String(path)); return (fs.open as unknown as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof fs.open,
  };
});
import { removeTempDir } from "../../testing/cleanup.ts";
import {
  claudeProjectSlug,
  createClaudeCodexSessionsAdapter,
  parseClaudeJobTimeline,
  parseClaudeTranscriptJsonl,
  parseCodexCliPathFromToml,
  parseCodexRolloutJsonl,
  parsePsPidComm,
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
  it("continue a transcript from an earlier parse exactly as a whole parse reads it", () => {
    const claude = [
      JSON.stringify({ type: "user", cwd: "/w", message: { content: "first ask" } }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "first reply" }, { type: "tool_use", name: "Bash" }] } }),
      JSON.stringify({ type: "cost-state", totalCostUSD: 1, modelUsage: { m: { inputTokens: 5, outputTokens: 5 } } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "ok done" }] } }),
      JSON.stringify({ type: "assistant", cwd: "/other", message: { content: "second reply" } }),
      JSON.stringify({ type: "cost-state", totalCostUSD: 2 }),
    ];
    const codex = [
      JSON.stringify({ type: "session_meta", payload: { cwd: "/w" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ text: "ask" }] } }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 10 } } } }),
      JSON.stringify({ type: "response_item", payload: { type: "reasoning", summary: [{ text: "think" }] } }),
      JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{}" } }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 30 } } } }),
    ];
    const parsers = [[claude, parseClaudeTranscriptJsonl], [codex, parseCodexRolloutJsonl]] as const;
    for (const [lines, parse] of parsers) {
      const whole = parse(lines.join("\n") + "\n");
      for (let cut = 0; cut <= lines.length; cut++) {
        const head = lines.slice(0, cut).join("\n") + (cut ? "\n" : "");
        const tail = lines.slice(cut).join("\n") + "\n";
        expect(parse(tail, { value: parse(head), lines: cut })).toEqual(whole);
      }
    }
  });


  it("parses Claude project JSONL messages, thinking, tool calls, cwd, and cost-state metrics", () => {
    const raw = [
      JSON.stringify({
        type: "user",
        cwd: "/home/yangshuo/project/StoraGent",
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
    expect(parsed.cwd).toBe("/home/yangshuo/project/StoraGent");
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

  it("keeps local command arguments and leaves literal or partial markup alone", () => {
    const command = "<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>keep <notes>\nonly</command-args>";
    const partial = command.slice(0, -1);
    const rows = [
      { type: "user", rowSource: "local", message: { content: command } },
      { type: "user", rowSource: "local", message: { content: partial } },
      { type: "user", message: { content: command } },
    ];
    expect(parseClaudeTranscriptJsonl(rows.map(row => JSON.stringify(row)).join("\n")).steps.map(step => step.content))
      .toEqual(["/compact keep <notes>\nonly", partial, command]);
  });

  it("parses Claude background job state.json + timeline.jsonl when project JSONL was cleaned up", () => {
    const stateRaw = JSON.stringify({
      cwd: "/home/yangshuo/project/StoraGent",
      tokens: 516345,
      intent: "Deploy PR #158 to workstation",
      createdAt: "2026-10-15T12:25:06Z",
    });
    const timelineRaw = [
      JSON.stringify({ at: "2026-10-15T12:32:12Z", state: "done", detail: "PR #159 merged", text: "All services active." }),
      JSON.stringify({ at: "2026-10-15T12:49:16Z", state: "blocked", detail: "plan v3 ready", text: "Awaiting go-ahead." }),
    ].join("\n");

    const parsed = parseClaudeJobTimeline(stateRaw, timelineRaw);
    expect(parsed.cwd).toBe("/home/yangshuo/project/StoraGent");
    expect(parsed.tokensUsed).toBe(516345);
    expect(parsed.steps).toHaveLength(3);
    expect(parsed.steps[0]).toMatchObject({ role: "user", summary: "Deploy PR #158 to workstation" });
    expect(parsed.steps[2]).toMatchObject({ role: "assistant", summary: "plan v3 ready" });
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

  it("extracts CODEX_CLI_PATH and parses ps -eo pid=,comm=", () => {
    const toml = `CODEX_CLI_PATH = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26\\app\\resources\\codex.exe'\n`;
    expect(parseCodexCliPathFromToml(toml))
      .toBe("C:\\Program Files\\WindowsApps\\OpenAI.Codex_26\\app\\resources\\codex.exe");
    const procs = parsePsPidComm("  215444 claude\n  188731 codex\n");
    expect(procs.get(215444)).toBe("claude");
    expect(procs.get(188731)).toBe("codex");
  });
});

describe("createClaudeCodexSessionsAdapter", () => {
  it("keeps the compact command and queued turn across incremental Claude reads", async () => {
    const wslClaudeDir = makeTempDir("omb-compact-");
    const cwd = "/work";
    const sessionId = "session-one";
    const project = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(project, { recursive: true });
    mkdirSync(join(wslClaudeDir, "sessions"));
    writeFileSync(join(wslClaudeDir, "sessions", "42.json"), JSON.stringify({ sessionId, cwd, status: "busy" }));
    const file = join(project, sessionId + ".jsonl");
    const adapter = createClaudeCodexSessionsAdapter({ wslClaudeDir, winHomeDir: "" });
    const read = () => adapter.correlateTerminal({ machine: "wsl", program: "claude", pid: 42, steps: true });
    const append = (...rows: object[]) => appendFileSync(file, rows.map(row => JSON.stringify({ sessionId, ...row }) + "\n").join(""));
    append({ type: "assistant", message: { content: "previous" } });
    const before = await read();
    append({ type: "queue-operation", operation: "enqueue" });
    expect((await read())?.steps).toEqual(before?.steps);
    append(
      { type: "queue-operation", operation: "dequeue" },
      { type: "system", subtype: "compact_boundary", content: "Conversation compacted" },
      { type: "user", isCompactSummary: true, message: { content: "internal context" } },
      { type: "user", isMeta: true, message: { content: "<local-command-caveat>local</local-command-caveat>" } },
      { type: "user", rowSource: "local", message: { content: "<command-name>/compact</command-name>\n  <command-message>compact</command-message>\n  <command-args></command-args>" } },
      { type: "user", rowSource: "local", message: { content: "<local-command-stdout>Compacted</local-command-stdout>" } },
      { type: "user", promptSource: "queued", message: { content: "设置监控" } },
    );
    const compacted = await read();
    expect(compacted?.sessionId).toBe(sessionId);
    expect(compacted?.steps.map(step => [step.index, step.role, step.content])).toEqual([
      [0, "assistant", "previous"], [1, "user", "/compact"], [2, "user", "设置监控"],
    ]);
    append({ type: "assistant", message: { content: "monitoring" } });
    expect((await read())?.steps).toEqual([...compacted!.steps, expect.objectContaining({ index: 3, role: "assistant", content: "monitoring" })]);
  });

  // The adapter plays a WSL host (platform "linux"): it finds the Windows codex.exe under /mnt/<drive>/, which a Windows file system lacks.
  it.skipIf(process.platform === "win32")("clamps dead stale sessions (>90s without live PID) to finished, resolves prefix/job transcripts, and correlates live panes", async () => {
    const root = makeTempDir("omb-cc-codex-");
    const wslClaudeDir = join(root, "wsl-claude");
    const wslCodexDir = join(root, "wsl-codex");
    const winCodexDir = join(root, "win-codex");

    // 1. Live interactive Claude session (PID 215444 is in `ps` output)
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
        JSON.stringify({ type: "user", cwd, message: { content: "Run unit tests" } }),
        JSON.stringify({
          type: "cost-state",
          totalCostUSD: 1.25,
          modelUsage: { opus: { inputTokens: 2000, outputTokens: 500 } },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    // 2. Dead 6-week-old background session `8b3e3ed5` (no live PID, state="blocked", transcript in ~/.claude/jobs/8b3e3ed5/)
    const oldSec = Math.floor(Date.parse("2026-10-15T12:49:16Z") / 1000);
    const jobDir = join(wslClaudeDir, "jobs", "8b3e3ed5");
    mkdirSync(jobDir, { recursive: true });
    const jobStateFile = join(jobDir, "state.json");
    const jobTimelineFile = join(jobDir, "timeline.jsonl");
    writeFileSync(
      jobStateFile,
      JSON.stringify({
        state: "blocked",
        tokens: 516345,
        intent: "Deploy PR 158",
        cwd: "/home/yangshuo/project/StoraGent",
        updatedAt: "2026-10-15T12:49:16.252Z",
      }),
      "utf8",
    );
    writeFileSync(
      jobTimelineFile,
      JSON.stringify({ at: "2026-10-15T12:49:16.252Z", state: "blocked", detail: "plan v3 ready", text: "Waiting for W0 approval." }) + "\n",
      "utf8",
    );
    utimesSync(jobStateFile, oldSec, oldSec);
    utimesSync(jobTimelineFile, oldSec, oldSec);

    // 3. Prefix-matched Claude project JSONL under a worktree slug when cwd is omitted
    const worktreeProj = join(wslClaudeDir, "projects", "-tmp-worktree-alpha");
    mkdirSync(worktreeProj, { recursive: true });
    writeFileSync(
      join(worktreeProj, "ac0c5c9d-7453-44c2-a07b-ae47937cb6d1.jsonl"),
      JSON.stringify({ type: "user", cwd: "/tmp/worktree/alpha", message: { content: "Fix recovery regression" } }) + "\n",
      "utf8",
    );

    // 4. Fresh WSL Codex session (active writer lock + live codex PID)
    const wslThreadId = "01a21d0f-1ff1-7261-992d-bdd25e4260c1";
    mkdirSync(join(wslCodexDir, "thread-writer-locks"), { recursive: true });
    writeFileSync(join(wslCodexDir, "thread-writer-locks", `${wslThreadId}.lock`), "", "utf8");
    writeFileSync(
      join(wslCodexDir, "session_index.jsonl"),
      JSON.stringify({ id: wslThreadId, thread_name: "OpenMontage Video Check", updated_at: new Date().toISOString() }) + "\n",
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

    // 5. Stale Windows Codex session (>90s old mtime -> clamped to "finished")
    const winThreadId = "01a21802-7757-7fb3-b154-4311fab2402c";
    mkdirSync(winCodexDir, { recursive: true });
    const fakeWinCodex = join(winCodexDir, "codex.exe");
    writeFileSync(fakeWinCodex, "", "utf8");
    writeFileSync(winCodexDir + "/config.toml", `CODEX_CLI_PATH = '${fakeWinCodex}'\n`, "utf8");
    writeFileSync(
      join(winCodexDir, "session_index.jsonl"),
      JSON.stringify({ id: winThreadId, thread_name: "Desktop Patent Draft", updated_at: "2026-10-20T13:19:11Z" }) + "\n",
      "utf8",
    );
    const winDayDir = join(winCodexDir, "sessions", "2026", "10", "20");
    mkdirSync(winDayDir, { recursive: true });
    const winRollout = join(winDayDir, `rollout-2026-10-20T13-19-11-${winThreadId}.jsonl`);
    writeFileSync(
      winRollout,
      JSON.stringify({ type: "session_meta", payload: { id: winThreadId, cwd: "C:\\Users\\admin\\Documents\\ChatGPT" } }) + "\n",
      "utf8",
    );
    utimesSync(winRollout, oldSec, oldSec);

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
        if (file === "ps") {
          return { stdout: "  215444 claude\n  188731 codex\n", stderr: "" };
        }
        if (file === "/fake/bin/claude" && args[0] === "agents") {
          return {
            stdout: JSON.stringify([
              {
                pid: 215444,
                cwd,
                kind: "interactive",
                startedAt: Date.now() - 300_000,
                sessionId: claudeSessionId,
                name: "storagent-ef",
                status: "busy",
              },
              {
                id: "8b3e3ed5",
                cwd: "/nonexistent/slug",
                kind: "background",
                startedAt: oldSec * 1000,
                sessionId: "8b3e3ed5-1bb0-4f93-be72-01c663564347",
                name: "merge-pr-158-deploy-production",
                state: "blocked",
              },
            ]),
            stderr: "",
          };
        }
        return { stdout: "", stderr: "" };
      },
    });

    const agents = await adapter.listAgents();
    expect(agents.map((a) => a.id)).toEqual([
      `claude-standalone:${claudeSessionId}`,
      "claude-standalone:8b3e3ed5",
      `codex-standalone:wsl:${wslThreadId}`,
      `codex-standalone:win32:${winThreadId}`,
    ]);
    // Live PID 215444 stays "working"
    expect(agents[0]).toMatchObject({
      attention: "working",
      pid: 215444,
      costUsd: 1.25,
      tokensUsed: 2500,
      canInterrupt: true,
    });
    // Dead 6-week-old `8b3e3ed5` is clamped to "finished" with canInterrupt: false!
    expect(agents[1]).toMatchObject({
      attention: "finished",
      canInterrupt: false,
      tokensUsed: 516345,
    });
    expect(agents[2]?.attention).toBe("working");
    // Stale Windows Codex rollout (>90s old, no active writer lock) is clamped to "finished"
    expect(agents[3]).toMatchObject({
      attention: "finished",
      canInterrupt: false,
    });

    // Reliable detail & steps for dead `8b3e3ed5` (from ~/.claude/jobs/8b3e3ed5/) and 8-char prefix `ac0c5c9d`
    const deadDetail = await adapter.getDetail("claude-standalone:8b3e3ed5");
    expect(deadDetail?.agent.attention).toBe("finished");
    expect(deadDetail?.steps).toHaveLength(2);
    expect(deadDetail?.steps?.[0]?.summary).toBe("Deploy PR 158");

    const prefixSteps = await adapter.readClaudeSteps("ac0c5c9d");
    expect(prefixSteps.cwd).toBe("/tmp/worktree/alpha");
    expect(prefixSteps.steps).toHaveLength(1);

    // Terminal correlation & steering
    const claudeCorr = await adapter.correlateTerminal({ machine: "wsl", pid: 215444, cwd, program: "claude" });
    expect(claudeCorr?.sessionId).toBe(claudeSessionId);

    const codexCorr = await adapter.correlateTerminal({
      machine: "win32",
      cwd: "/mnt/c/Users/admin/Documents/ChatGPT",
      program: "codex",
    });
    expect(codexCorr?.sessionId).toBe(winThreadId);

    const codexSent = await adapter.sendMessage(`codex-standalone:win32:${winThreadId}`, "Add claim 12");
    expect(codexSent).toEqual({ ok: true, started: true, status: "queued" });
  });

  it("matches Codex terminals from one read of the session index and its sessions until the index changes", async () => {
    const root = makeTempDir("omb-cc-codex-match-");
    const wslCodexDir = join(root, "wsl-codex");
    const dayDir = join(wslCodexDir, "sessions", "2026", "12", "07");
    mkdirSync(dayDir, { recursive: true });
    const now = Date.parse("2026-12-07T10:00:00Z");
    const session = (i: number, cwd: string) => {
      const id = `01a2aaaa-bbbb-7ccc-8ddd-${String(i).padStart(12, "0")}`;
      writeFileSync(join(dayDir, `rollout-2026-12-07T10-00-00-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd } }) + "\n", "utf8");
      return JSON.stringify({ id, thread_name: `s${i}`, updated_at: new Date(now - i * 1000).toISOString() }) + "\n";
    };
    const index = join(wslCodexDir, "session_index.jsonl");
    writeFileSync(index, Array.from({ length: 30 }, (_, i) => session(i + 1, `/work/elsewhere-${i}`)).join(""), "utf8");
    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir: "", wslCodexDir });
    const terminals = ["/work/a", "/work/b", "/work/c", "/work/d"];
    reads.files.length = 0;
    reads.opened.length = 0;
    reads.dirs.length = 0;
    expect(await adapter.correlateTerminal({ machine: "wsl", cwd: "/work/elsewhere-0", program: "codex" })).toMatchObject({ title: "s1" });
    expect(reads.dirs).toEqual([dayDir]);
    for (let round = 0; round < 2; round++) {
      for (const match of await Promise.all(terminals.map((cwd) => adapter.correlateTerminal({ machine: "wsl", cwd, program: "codex" })))) expect(match).toBeNull();
    }
    expect(reads.files.filter((path) => path === index)).toHaveLength(1);
    expect(reads.opened.filter((path) => path.startsWith(dayDir))).toHaveLength(26);

    writeFileSync(index, session(0, "/work/a"), { flag: "a" });
    expect(await adapter.correlateTerminal({ machine: "wsl", cwd: "/work/a", program: "codex" })).toMatchObject({ program: "codex", title: "s0" });
  });

  it("rechecks missing, incomplete and removed sessions without an index change", async () => {
    const wslCodexDir = makeTempDir("omb-codex-refresh-");
    const day = join(wslCodexDir, "sessions", "2026", "12", "07");
    mkdirSync(day, { recursive: true });
    const index = join(wslCodexDir, "session_index.jsonl");
    writeFileSync(index, ["latest", "older"].map((id, i) => JSON.stringify({ id, updated_at: `2026-12-07T0${2 - i}:00:00Z` })).join("\n"));
    const latest = join(day, "rollout-latest.jsonl");
    const header = JSON.stringify({ type: "session_meta", payload: { cwd: "/work" } }) + "\n";
    writeFileSync(join(day, "rollout-older.jsonl"), header);
    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir: "", wslCodexDir });
    const match = () => adapter.correlateTerminal({ machine: "wsl", cwd: "/work", program: "codex" });
    expect((await match())?.sessionId).toBe("older");
    writeFileSync(latest, '{"type":"session_meta"');
    expect((await match())?.sessionId).toBe("older");
    writeFileSync(latest, header);
    expect((await match())?.sessionId).toBe("latest");
    rmSync(latest);
    expect((await match())?.sessionId).toBe("older");
    expect(reads.files.filter((path) => path === index)).toHaveLength(1);
  });

  it("names a terminal's session and its cost from the end of the transcript, and reads every step only when asked", async () => {
    const root = makeTempDir("omb-cc-correlate-");
    const wslClaudeDir = join(root, "wsl-claude");
    const wslCodexDir = join(root, "wsl-codex");
    const cwd = "/home/yangshuo/project/StoraGent";
    const sessionId = "5f1c2d3e-0000-4000-8000-000000000001";
    mkdirSync(join(wslClaudeDir, "sessions"), { recursive: true });
    writeFileSync(join(wslClaudeDir, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId, cwd }), "utf8");
    const projDir = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(projDir, { recursive: true });
    const turns = Array.from({ length: 400 }, (_, i) => JSON.stringify({ type: i % 2 ? "assistant" : "user", cwd, message: { content: `turn ${i} ${"x".repeat(200)}` } }));
    writeFileSync(join(projDir, `${sessionId}.jsonl`), [
      ...turns,
      JSON.stringify({ type: "cost-state", totalCostUSD: 3.5, modelUsage: { opus: { inputTokens: 7000, outputTokens: 1000 } } }),
    ].join("\n") + "\n", "utf8");

    const threadId = "01a2aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
    mkdirSync(wslCodexDir, { recursive: true });
    writeFileSync(join(wslCodexDir, "session_index.jsonl"),
      JSON.stringify({ id: threadId, thread_name: "Review", updated_at: new Date().toISOString() }) + "\n", "utf8");
    const dayDir = join(wslCodexDir, "sessions", "2026", "12", "07");
    mkdirSync(dayDir, { recursive: true });
    const message = (i: number) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `ask ${i} ${"y".repeat(200)}` }] } });
    writeFileSync(join(dayDir, `rollout-2026-12-07T10-00-00-${threadId}.jsonl`), [
      JSON.stringify({ type: "session_meta", payload: { id: threadId, cwd } }),
      ...Array.from({ length: 400 }, (_, i) => message(i)),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 12345 } } } }),
    ].join("\n") + "\n", "utf8");

    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir });
    expect(await adapter.correlateTerminal({ machine: "wsl", pid: 4242, cwd, program: "claude" }))
      .toMatchObject({ program: "claude", sessionId, cwd, costUsd: 3.5, tokensUsed: 8000, steps: [] });
    expect(await adapter.correlateTerminal({ machine: "wsl", cwd, program: "claude" }))
      .toMatchObject({ sessionId, costUsd: 3.5, tokensUsed: 8000, steps: [] });
    expect(await adapter.correlateTerminal({ machine: "wsl", cwd, program: "codex" }))
      .toMatchObject({ program: "codex", sessionId: threadId, tokensUsed: 12345, steps: [] });

    expect((await adapter.correlateTerminal({ machine: "wsl", pid: 4242, cwd, program: "claude", steps: true }))?.steps).toHaveLength(400);
    expect((await adapter.correlateTerminal({ machine: "wsl", cwd, program: "codex", steps: true }))?.steps).toHaveLength(400);
  });

  it("extracts cwd from >30KB/70KB Codex session_meta, filters Guardian review subagents, and scans full 31-day month", async () => {
    const tmpCodex = mkdtempSync(join(tmpdir(), "codex-guardian-test-"));
    try {
      // Create 20 empty day dirs (10..29) and put the real rollout in day 05 (earlier in month, no updatedAt match)
      for (let day = 10; day <= 29; day++) {
        mkdirSync(join(tmpCodex, "sessions", "2026", "11", String(day).padStart(2, "0")), { recursive: true });
      }
      const day05 = join(tmpCodex, "sessions", "2026", "11", "05");
      mkdirSync(day05, { recursive: true });

      const hugeInstructions = "X".repeat(72_000);
      writeFileSync(
        join(day05, "rollout-2026-11-05T10-00-00-real-user-thread.jsonl"),
        JSON.stringify({
          type: "session_meta",
          payload: { id: "real-user-thread", cwd: "/home/yangshuo/project/StoraGent", base_instructions: hugeInstructions },
        }) + "\n",
      );
      writeFileSync(
        join(day05, "rollout-2026-11-05T10-01-00-sneaky-guardian.jsonl"),
        JSON.stringify({
          type: "session_meta",
          payload: { id: "sneaky-guardian", cwd: "/home/yangshuo/project/StoraGent", source: { subagent: { other: "guardian" } } },
        }) + "\n",
      );

      const indexLines = [
        JSON.stringify({ id: "real-user-thread", thread_name: "Conformer search pipeline", updated_at: "2026-11-28T01:00:00Z" }),
        JSON.stringify({ id: "sneaky-guardian", thread_name: "Custom approval check", updated_at: "2026-11-28T01:05:00Z" }),
      ];
      for (let i = 0; i < 25; i++) {
        indexLines.push(JSON.stringify({ id: `guardian-${i}`, thread_name: "Guardian review", updated_at: "2026-11-28T02:00:00Z" }));
      }
      writeFileSync(join(tmpCodex, "session_index.jsonl"), indexLines.join("\n") + "\n");

      const adapter = createClaudeCodexSessionsAdapter({
        platform: "linux",
        wslClaudeDir: join(tmpCodex, "no-claude"),
        wslCodexDir: tmpCodex,
        winCodexDir: "",
        execFileImpl: async () => ({ stdout: "[]", stderr: "" }),
      });

      const list = await adapter.listAgents();
      expect(list.map((a) => a.id)).toEqual(["codex-standalone:wsl:real-user-thread"]);
      expect(list[0]?.cwd).toBe("/home/yangshuo/project/StoraGent");
    } finally {
      rmSync(tmpCodex, { recursive: true, force: true });
    }
  });
});
