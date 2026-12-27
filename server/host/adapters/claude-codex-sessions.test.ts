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
  guessCodexCommand,
  latestSubagents,
  parseClaudeJobTimeline,
  parseClaudeTranscriptJsonl,
  parseCodexCliPathFromToml,
  parseCodexRolloutJsonl,
  parsePsPidComm,
  QUICK_READ_BYTES,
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
      JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "看图" }, { type: "image", source: { type: "base64", data: "AA==" } }] } }),
      JSON.stringify({ type: "user", timestamp: "2026-12-26T01:00:00Z", toolUseResult: { status: "async_launched", agentId: "a1", description: "d" }, message: { content: "launched" } }),
    ];
    const codex = [
      JSON.stringify({ type: "session_meta", payload: { cwd: "/w" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ text: "ask" }] } }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 10 } } } }),
      JSON.stringify({ type: "response_item", payload: { type: "reasoning", summary: [{ text: "think" }] } }),
      JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{}" } }),
      JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: [{ type: "input_text", text: "图" }, { type: "input_image", image_url: "data:image/png;base64,AA==" }] } }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 30 } } } }),
    ];
    const parsers = [[claude, parseClaudeTranscriptJsonl], [codex, parseCodexRolloutJsonl]] as const;
    for (const [lines, parse] of parsers) {
      const whole = parse(lines.join("\n") + "\n");
      for (let cut = 0; cut <= lines.length; cut++) {
        const head = lines.slice(0, cut).join("\n") + (cut ? "\n" : "");
        const tail = lines.slice(cut).join("\n") + "\n";
        expect(parse(tail, { value: parse(head), lines: cut, offset: Buffer.byteLength(head) })).toEqual(whole);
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

  it("shows what the person sends while Claude works, and neither task notices nor harness rows as theirs", () => {
    const queued = (attachment: object) => ({ type: "attachment", timestamp: "2026-12-26T01:00:00Z", attachment: { type: "queued_command", commandMode: "prompt", ...attachment } });
    const rows = [
      queued({ prompt: "stop after this", origin: { kind: "human" } }),
      queued({ prompt: [{ type: "text", text: "like this" }, { type: "text", text: "and that" }] }),
      queued({ prompt: "from another session", isMeta: true }),
      queued({ commandMode: "task-notification", prompt: "<task-notification>\n<task-id>a1</task-id>\n</task-notification>" }),
      { type: "attachment", attachment: { type: "file", content: "x" } },
      { type: "user", isMeta: true, message: { content: [{ type: "text", text: "Base directory for this skill: /s" }] } },
      { type: "user", isMeta: true, message: { content: [{ type: "text", text: "[Image: source: /tmp/a.png]" }] } },
      { type: "user", message: { content: [{ type: "text", text: "see" }, { type: "text", text: "[Image: source: /tmp/a.png]" }] } },
    ];
    const { steps } = parseClaudeTranscriptJsonl(rows.map(row => JSON.stringify(row)).join("\n"));
    expect(steps.map(step => step.index)).toEqual(steps.map(step => step.index).toSorted((a, b) => a - b));
    expect(steps.map(step => [step.role, step.content])).toEqual([
      ["user", "stop after this"], ["user", "like this\nand that"], ["user", "see"],
    ]);
    expect(steps[0]).toMatchObject({ summary: "stop after this", timestamp: "2026-12-26T01:00:00Z" });
  });

  it("marks what Claude says on the way to a tool, and not what it ends its turn with", () => {
    const { steps } = parseClaudeTranscriptJsonl([
      { type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "text", text: "先看一眼。" }] } },
      { type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "x", name: "Bash", input: { command: "ls" } }] } },
      { type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "看完了。" }] } },
    ].map((row) => JSON.stringify(row)).join("\n"));
    expect(steps.map((step) => [step.content, step.interim])).toEqual([["先看一眼。", true], [undefined, undefined], ["看完了。", undefined]]);
  });

  it("marks what the program itself says to Claude, and leaves out its notes about pictures", () => {
    const { steps } = parseClaudeTranscriptJsonl([
      { type: "user", isMeta: true, message: { content: "[Image: original 2560x1720, displayed at 2000x1344.]" } },
      { type: "user", isMeta: true, promptSource: "system", message: { content: "keep an eye on the build" } },
      { type: "user", promptSource: "typed", message: { content: "thanks" } },
    ].map(row => JSON.stringify(row)).join("\n"));
    expect(steps.map(step => [step.content, step.origin])).toEqual([["keep an eye on the build", "program"], ["thanks", undefined]]);
  });

  it("marks what Codex says before its turn is over", () => {
    const say = (text: string, phase?: string) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }], ...(phase ? { phase } : {}) } });
    expect(parseCodexRolloutJsonl([say("looking", "commentary"), say("found it", "final_answer"), say("older")].join("\n")).steps.map(step => [step.content, step.interim]))
      .toEqual([["looking", true], ["found it", undefined], ["older", undefined]]);
  });

  it("says what each Claude tool call does, and keeps a result's place when it is empty", () => {
    const use = (name: string, input: object) => ({ type: "tool_use", name, input });
    const { steps } = parseClaudeTranscriptJsonl([
      { type: "assistant", message: { content: [
        use("Bash", { command: "cd /repo && pnpm test\n--run", description: "Run the tests" }),
        use("Bash", { command: "cd '/my repo'; git status\n  --short" }),
        use("Agent", { description: "Check sign-in", prompt: "long" }),
        use("Read", { file_path: "/repo/a.ts", offset: 10, limit: 5 }),
        use("Poll", {}),
      ] } },
      { type: "user", message: { content: [{ type: "tool_result", content: "" }, { type: "tool_result", is_error: true, content: "Exit code 2\nboom" }] } },
      { type: "user", message: { content: [{ type: "tool_result", content: "Exit code 2 is what grep gives" }] } },
    ].map(row => JSON.stringify(row)).join("\n"));
    expect(steps[0]!.toolCalls).toEqual([
      { name: "Bash", detail: "Run the tests" }, { name: "Bash", detail: "git status --short" }, { name: "Agent", detail: "Check sign-in" },
      { name: "Read", filePath: "/repo/a.ts", startLine: 10, endLine: 14 }, { name: "Poll" },
    ]);
    expect(steps.slice(1).map(step => [step.role, step.content])).toEqual([
      ["tool", undefined], ["tool", "Command exited with code 2\nboom"], ["tool", "Exit code 2 is what grep gives"],
    ]);
  });

  it("guesses the shell command in a Codex script, and shows the script's first line when it has none", () => {
    expect(guessCodexCommand('const r = await tools.exec_command({cmd:"rg \\"a b\\" src", workdir: d});')).toBe('rg "a b" src');
    expect(guessCodexCommand("await tools.exec_command({ cmd: `git log\n -3` })")).toBe("git log\n -3");
    expect(guessCodexCommand("text(await tools.web__run(q));\nmore")).toBe("text(await tools.web__run(q));");
    expect(guessCodexCommand('tools.exec_command({cmd:"unclosed')).toBe('tools.exec_command({cmd:"unclosed');
    expect(guessCodexCommand("")).toBe("");
  });

  it("tells running, done and unfinished subagents of the latest batch apart", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 1, minute)).toISOString();
    const launch = (id: string, minute: number) => ({ type: "user", timestamp: at(minute), toolUseResult: { status: "async_launched", agentId: id, description: `Job ${id}` }, message: { content: [] } });
    const resume = (id: string, minute: number) => ({ type: "user", timestamp: at(minute), toolUseResult: { success: true, resumedAgentId: id }, message: { content: [] } });
    const end = (id: string, minute: number, status: string) => ({ type: "queue-operation", operation: "enqueue", timestamp: at(minute), content: `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>x</summary>\n</task-notification>` });
    const of = (rows: object[], aliveSince?: number) => latestSubagents(parseClaudeTranscriptJsonl(rows.map(row => JSON.stringify(row)).join("\n")).subagentEvents, aliveSince);
    const states = (rows: object[], aliveSince?: number) => of(rows, aliveSince)?.map(({ id, state }) => `${id} ${state}`);

    const old = [launch("old", 0), end("old", 1, "completed")];
    const batch = [...old, launch("a", 2), launch("b", 3), end("c", 5, "killed"), launch("c", 4), end("b", 6, "completed"), end("shell1", 6, "failed")];
    expect(of(batch)).toEqual([
      { id: "a", title: "Job a", state: "running", startedAt: at(2) },
      { id: "b", title: "Job b", state: "done", startedAt: at(3), endedAt: at(6) },
      { id: "c", title: "Job c", state: "failed", startedAt: at(4), endedAt: at(5) },
    ]);
    expect(states([...batch, resume("b", 7)])).toEqual(["a running", "c failed", "b running"]);
    expect(states([...batch, end("a", 8, "completed"), launch("d", 9)])).toEqual(["d running"]);
    expect(states(batch, Date.parse(at(30)))).toEqual(["a failed", "b done", "c failed"]);
    expect(states([...batch, launch("d", 31)], Date.parse(at(30)))).toEqual(["d running"]);
    expect(of([end("shell1", 1, "completed")])).toBeUndefined();
  });

  it("shows a finish notice's summary without its ids and paths", () => {
    const notice = "<task-notification>\n<task-id>a1b2</task-id>\n<tool-use-id>toolu_9</tool-use-id>\n<output-file>/tmp/a1b2.output</output-file>\n<status>completed</status>\n<summary>Agent \"Check sign-in\" finished</summary>\n<result>long report</result>\n</task-notification>";
    const { steps } = parseClaudeTranscriptJsonl(JSON.stringify({ type: "user", message: { content: notice } }));
    expect(steps.map(step => step.content)).toEqual(['<task-notification><summary>Agent "Check sign-in" finished</summary></task-notification>']);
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
    expect(parsed.steps.map((s) => s.role)).toEqual(["user", "assistant", "assistant"]);
    expect(parsed.steps[2]).toMatchObject({ toolName: "exec_command", toolCalls: [{ name: "exec_command", detail: "pnpm build" }] });
  });

  it("tells a Claude session's model and context from its last answer, a switch and a compaction", () => {
    const answer = (model: string, input: number, extra = {}) => ({ type: "assistant", message: { model, content: [], usage: { input_tokens: input, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100, output_tokens: 9999 } }, ...extra });
    const of = (...rows: object[]) => {
      const { model, contextUsed } = parseClaudeTranscriptJsonl(rows.map((row) => JSON.stringify(row)).join("\n"));
      return [model, contextUsed];
    };
    const switched = { type: "user", rowSource: "local", message: { content: "<local-command-stdout>Set model to `Fable 5.2 (default)` for this session only</local-command-stdout>" } };
    expect(of({ type: "user", message: { content: "hi" } })).toEqual([undefined, undefined]);
    expect(of(answer("claude-opus-5-6", 5), answer("claude-haiku-5-5", 7, { isSidechain: true }), answer("<synthetic>", 0))).toEqual(["Opus 5.6", 1105]);
    expect(of(answer("claude-opus-5-6", 5), switched)).toEqual(["Fable 5.2", 1105]);
    expect(of(switched, answer("claude-opus-5-6", 5), { type: "system", subtype: "compact_boundary" })).toEqual(["Opus 5.6", undefined]);
  });

  it("gives a Claude terminal's context left by the window its settings name, and none without one", async () => {
    const wslClaudeDir = makeTempDir("omb-cc-context-"), cwd = "/repo", sessionId = "5f1c2d3e-0000-4000-8000-000000000002";
    const projDir = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(projDir, { recursive: true });
    writeFileSync(join(projDir, `${sessionId}.jsonl`), JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-6", content: "hi", usage: { input_tokens: 180_892 } } }) + "\n");
    mkdirSync(join(wslClaudeDir, "sessions"));
    writeFileSync(join(wslClaudeDir, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId, cwd }));
    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir: join(wslClaudeDir, "none") });
    const left = async (settings: string) => {
      writeFileSync(join(wslClaudeDir, "settings.json"), settings);
      const match = await adapter.correlateTerminal({ machine: "wsl", pid: 4242, cwd, program: "claude", steps: true });
      return [match?.model, match?.contextLeft];
    };
    expect(await left('{"autoCompactWindow":450000}')).toEqual(["Opus 5.6", 60]);
    expect(await left('{"autoCompactWindow":100000}')).toEqual(["Opus 5.6", 0]);
    for (const settings of ["{}", "not json", '{"autoCompactWindow":450000,"autoCompactEnabled":false}']) expect(await left(settings)).toEqual(["Opus 5.6", undefined]);
  });

  it("finds the Claude a terminal's shell started, not the folder's newest, and leaves the model out of a match by folder", async () => {
    const wslClaudeDir = makeTempDir("omb-cc-child-"), cwd = "/repo";
    const projDir = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(projDir, { recursive: true });
    mkdirSync(join(wslClaudeDir, "sessions"));
    writeFileSync(join(wslClaudeDir, "settings.json"), '{"autoCompactWindow":1000}');
    const session = (sessionId: string, model: string, ageMs: number) => {
      const file = join(projDir, `${sessionId}.jsonl`);
      writeFileSync(file, JSON.stringify({ type: "assistant", message: { model, content: sessionId, usage: { input_tokens: 100 } } }) + "\n");
      utimesSync(file, new Date(Date.now() - ageMs), new Date(Date.now() - ageMs));
    };
    session("worker", "claude-sonnet-5-6", 60_000);
    session("newest", "claude-opus-5-6", 0);
    writeFileSync(join(wslClaudeDir, "sessions", "502.json"), JSON.stringify({ pid: 502, sessionId: "worker", cwd }));
    const execFileImpl = vi.fn(async (_file: string, args: readonly string[]) => ({ stdout: args.at(-1) === "500" ? "  501\n  502\n" : "", stderr: "" }));
    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir: join(wslClaudeDir, "none"), execFileImpl });
    const find = (pid: number) => adapter.correlateTerminal({ machine: "wsl", pid, cwd, program: "claude", steps: true });
    expect(await find(500)).toMatchObject({ sessionId: "worker", model: "Sonnet 5.6", contextLeft: 90 });
    await find(500);
    expect(execFileImpl).toHaveBeenCalledTimes(1);
    rmSync(join(wslClaudeDir, "sessions", "502.json"));
    session("restarted", "claude-opus-5-6", 30_000);
    writeFileSync(join(wslClaudeDir, "sessions", "600.json"), JSON.stringify({ pid: 600, sessionId: "restarted", cwd }));
    execFileImpl.mockResolvedValueOnce({ stdout: "  600\n", stderr: "" });
    expect(await find(500)).toMatchObject({ sessionId: "restarted", model: "Opus 5.6", contextLeft: 90 });
    const guessed = await find(700);
    expect(guessed?.sessionId).toBe("newest");
    expect([guessed?.model, guessed?.contextLeft]).toEqual([undefined, undefined]);
  });

  it("tells a Codex session's model, and the context left as Codex counts it", () => {
    const of = (...rows: object[]) => {
      const { model, contextLeft } = parseCodexRolloutJsonl(rows.map((row) => JSON.stringify(row)).join("\n"));
      return [model, contextLeft];
    };
    const count = (total: number, model_context_window: number | null = 258_400) => ({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { total_tokens: total }, total_token_usage: { total_tokens: 900_000 }, model_context_window } } });
    const turn = { type: "turn_context", payload: { model: "gpt-6.3-astra" } };
    expect(of(turn, count(100_000))).toEqual(["GPT-6.3 Astra", 64]);
    expect(of(turn, count(217_000))).toEqual(["GPT-6.3 Astra", 17]);
    expect(of(count(5_000))).toEqual([undefined, 100]);
    expect(of(count(300_000))).toEqual([undefined, 0]);
    expect(of(count(100_000), count(100_000, null))).toEqual([undefined, undefined]);
    expect(of(turn, { type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model: "gpt-6-luna" } } })).toEqual(["GPT-6 Luna", undefined]);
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
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 2]);
  const base64 = (bytes: Buffer) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } });
  const lines = (...rows: object[]) => rows.map(row => JSON.stringify(row) + "\n").join("");

  it("gives every Claude image a ref that returns its own bytes, and nothing for any other ref", async () => {
    const wslClaudeDir = makeTempDir("omb-claude-images-");
    const project = join(wslClaudeDir, "projects", claudeProjectSlug("/work"));
    mkdirSync(join(project, "session-one", "subagents"), { recursive: true });
    const file = join(project, "session-one.jsonl");
    writeFileSync(file, lines(
      { type: "user", message: { content: "先看这个" } },
      { type: "user", message: { content: [{ type: "text", text: "两张" }, base64(PNG), base64(JPEG)] } },
    ));
    writeFileSync(join(project, "session-two.jsonl"), lines({ type: "user", message: { content: [base64(PNG)] } }));
    writeFileSync(join(project, "session-one", "subagents", "agent-a1.jsonl"), lines({ type: "user", message: { content: [{ type: "tool_result", content: [base64(JPEG)] }] } }));
    const adapter = createClaudeCodexSessionsAdapter({ wslClaudeDir, winHomeDir: "" });
    const session = { program: "claude", machine: "wsl", sessionId: "session-one", cwd: "/work" } as const;
    await adapter.readClaudeSteps("session-one", "/work");
    appendFileSync(file, lines(
      { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: [{ type: "text", text: "加一张" }, base64(JPEG)] } },
      { type: "user", message: { content: [{ type: "tool_result", content: [base64(PNG)] }, { type: "tool_result", content: [{ type: "text", text: "shot" }, base64(JPEG)] }] } },
      { type: "user", message: { content: [{ type: "image", source: { type: "base64", data: Buffer.from("<svg/>").toString("base64") } }] } },
    ));
    const { steps } = await adapter.readClaudeSteps("session-one", "/work");
    expect(JSON.stringify(steps)).not.toContain(PNG.toString("base64"));
    expect(steps.map(step => [step.role, step.content, step.images?.length ?? 0])).toEqual([
      ["user", "先看这个", 0], ["user", "两张", 2], ["user", "加一张", 1], ["tool", undefined, 1], ["tool", "shot", 1], ["user", undefined, 1],
    ]);
    const refs = steps.flatMap(step => step.images ?? []);
    const got = await Promise.all(refs.map(ref => adapter.readImage(session, ref)));
    expect(got.map(image => image && [image.mimeType, image.bytes])).toEqual([
      ["image/png", PNG], ["image/jpeg", JPEG], ["image/jpeg", JPEG], ["image/png", PNG], ["image/jpeg", JPEG], undefined,
    ]);
    for (const ref of ["", "0-0", "nope", `${refs[0]}9`, "../x"]) expect(await adapter.readImage(session, ref)).toBeUndefined();
    expect(await adapter.readImage({ ...session, sessionId: "session-two" }, refs[0]!)).toBeUndefined();

    const [own] = (await adapter.readSubagentSteps("session-one", "a1", "/work"))!;
    expect((await adapter.readImage(session, own!.images![0]!, "a1"))?.bytes).toEqual(JPEG);
    expect(await adapter.readImage(session, own!.images![0]!)).toBeUndefined();
    for (const id of ["a2", "../a1", ""]) expect(await adapter.readSubagentSteps("session-one", id, "/work")).toBeUndefined();
  });

  it("gives Codex images refs in the message and beside the call that returned them", async () => {
    const wslCodexDir = makeTempDir("omb-codex-images-");
    const day = join(wslCodexDir, "sessions", "2026", "12", "26");
    mkdirSync(day, { recursive: true });
    const image = (bytes: Buffer) => ({ type: "input_image", image_url: `data:image/png;base64,${bytes.toString("base64")}` });
    const item = (payload: object) => ({ type: "response_item", payload });
    writeFileSync(join(day, "rollout-2026-12-26T00-00-00-thread-1.jsonl"), lines(
      item({ type: "message", role: "user", content: [{ type: "input_text", text: "<image name=[Image #1]>" }, image(PNG), { type: "input_text", text: "</image>" }, { type: "input_text", text: "看" }] }),
      item({ type: "custom_tool_call", name: "exec", input: 'await tools.exec_command({cmd:"ls"})' }),
      item({ type: "custom_tool_call_output", output: [{ type: "input_text", text: "Script completed" }, image(JPEG)] }),
      item({ type: "function_call_output", output: "plain" }),
    ));
    const adapter = createClaudeCodexSessionsAdapter({ wslClaudeDir: "", wslCodexDir, winHomeDir: "" });
    const { steps } = await adapter.readCodexSteps("thread-1", "wsl");
    expect(steps.map(step => [step.role, step.content, step.toolCalls?.[0]?.detail, step.images?.length ?? 0])).toEqual([
      ["user", "看", undefined, 1], ["assistant", undefined, "ls", 0], ["tool", undefined, undefined, 1], ["tool", undefined, undefined, 0],
    ]);
    const session = { program: "codex", machine: "wsl", sessionId: "thread-1" } as const;
    expect((await adapter.readImage(session, steps[0]!.images![0]!))?.bytes).toEqual(PNG);
    expect((await adapter.readImage(session, steps[2]!.images![0]!))?.mimeType).toBe("image/jpeg");
  });

  it("counts a session's subagents without opening their files", async () => {
    const wslClaudeDir = makeTempDir("omb-subagents-");
    const project = join(wslClaudeDir, "projects", claudeProjectSlug("/work"));
    mkdirSync(join(project, "s1", "subagents"), { recursive: true });
    mkdirSync(join(wslClaudeDir, "sessions"));
    writeFileSync(join(wslClaudeDir, "sessions", "7.json"), JSON.stringify({ sessionId: "s1", cwd: "/work", startedAt: Date.parse("2026-12-26T01:00:00Z") }));
    const launch = (id: string, timestamp: string) => ({ type: "user", timestamp, toolUseResult: { status: "async_launched", agentId: id, description: id }, message: { content: [] } });
    writeFileSync(join(project, "s1.jsonl"), lines({ type: "user", message: { content: "派 32 个" } }, launch("dead", "2026-12-26T00:00:00Z"), ...Array.from({ length: 32 }, (_, n) => launch(`n${n}`, "2026-12-26T02:00:00Z"))));
    for (let n = 0; n < 32; n++) writeFileSync(join(project, "s1", "subagents", `agent-n${n}.jsonl`), lines({ type: "user", message: { content: "go" } }));
    const adapter = createClaudeCodexSessionsAdapter({ wslClaudeDir, winHomeDir: "" });
    const opened = () => [...reads.opened, ...reads.files].filter(path => path.includes("/subagents/"));
    reads.opened = []; reads.files = [];
    const match = await adapter.correlateTerminal({ machine: "wsl", program: "claude", pid: 7, steps: true });
    expect(match?.subagents?.map(({ state }) => state)).toEqual(Array(32).fill("running"));
    expect(opened()).toEqual([]);
    const ended = await adapter.correlateTerminal({ machine: "wsl", program: "claude", pid: 7, steps: true, ended: true });
    expect(ended?.subagents?.every(({ state }) => state === "failed")).toBe(true);
    expect((await adapter.readSubagentSteps("s1", "n3", "/work"))?.map(step => step.content)).toEqual(["go"]);
    expect(opened()).toEqual([join(project, "s1", "subagents", "agent-n3.jsonl")]);
  });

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
    expect(compacted?.steps.map(step => [step.role, step.content])).toEqual([
      ["assistant", "previous"], ["user", "/compact"], ["user", "设置监控"],
    ]);
    append({ type: "assistant", message: { content: "monitoring" } });
    expect((await read())?.steps).toEqual([...compacted!.steps, expect.objectContaining({ role: "assistant", content: "monitoring" })]);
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

  it("opens a long Claude conversation from its end, numbered as the whole of it is, and says when it cannot be read", async () => {
    const wslClaudeDir = makeTempDir("omb-cc-quick-");
    const cwd = "/work", sessionId = "5f1c2d3e-0000-4000-8000-000000000002";
    const project = join(wslClaudeDir, "projects", claudeProjectSlug(cwd));
    mkdirSync(join(wslClaudeDir, "sessions"), { recursive: true });
    mkdirSync(project, { recursive: true });
    writeFileSync(join(wslClaudeDir, "sessions", "7.json"), JSON.stringify({ pid: 7, sessionId, cwd }));
    const file = join(project, `${sessionId}.jsonl`);
    const read = (quick: boolean, adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir: "" })) =>
      adapter.correlateTerminal({ machine: "wsl", pid: 7, cwd, program: "claude", steps: true, quick });

    expect(await read(true)).toMatchObject({ steps: [] });
    expect(await read(true)).not.toHaveProperty("stepsUnread");

    const row = (i: number) => JSON.stringify({ type: i % 2 ? "assistant" : "user", message: { content: [{ type: "text", text: `turn ${i} ${"x".repeat(QUICK_READ_BYTES / 40)}` }] } });
    writeFileSync(file, Array.from({ length: 60 }, (_, i) => row(i)).join("\n") + "\n");
    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir: "" });
    const end = await read(true, adapter), whole = await read(false, adapter);
    expect(whole!.steps).toHaveLength(60);
    expect(whole).not.toHaveProperty("recentOnly");
    expect(end!.recentOnly).toBe(true);
    expect(end!.steps.length).toBeGreaterThan(30);
    expect(end!.steps).toEqual(whole!.steps.slice(-end!.steps.length));
    expect((await read(true, adapter))!.steps).toHaveLength(60);

    rmSync(file);
    mkdirSync(file);
    expect(await read(false)).toMatchObject({ steps: [], stepsUnread: true });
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

  it("finds the newest message at the end of a long log, and keeps it while only tool output follows", async () => {
    const root = makeTempDir("omb-cc-newest-");
    const wslClaudeDir = join(root, "claude"), wslCodexDir = join(root, "codex"), cwd = "/work", sessionId = "5f1c2d3e-0000-4000-8000-000000000003";
    const project = join(wslClaudeDir, "projects", claudeProjectSlug(cwd)), day = join(wslCodexDir, "sessions", "2026", "12", "07");
    for (const dir of [join(wslClaudeDir, "sessions"), project, day]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(wslClaudeDir, "sessions", "7.json"), JSON.stringify({ pid: 7, sessionId, cwd }));
    writeFileSync(join(wslCodexDir, "session_index.jsonl"), JSON.stringify({ id: "s0", updated_at: "2026-12-07T00:00:00Z" }) + "\n");
    const bulk = "x".repeat(100_000);
    const claude = (role: string, block: object) => JSON.stringify({ type: role, timestamp: "2026-12-07T00:00:01Z", message: { content: [block] } }) + "\n";
    const codex = (payload: object) => JSON.stringify({ type: "response_item", timestamp: "2026-12-07T00:00:01Z", payload }) + "\n";
    const claudeOutput = claude("user", { type: "tool_result", content: bulk }), codexOutput = codex({ type: "function_call_output", output: bulk });
    const claudeLog = join(project, `${sessionId}.jsonl`), codexLog = join(day, "rollout-s0.jsonl");
    writeFileSync(claudeLog, claudeOutput.repeat(5) + claude("user", { type: "text", text: "go" }) + claude("assistant", { type: "text", text: "Looking into it" }) + claudeOutput);
    writeFileSync(codexLog, JSON.stringify({ type: "session_meta", payload: { cwd } }) + "\n" + codexOutput.repeat(5) + codex({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Looking into it" }] }) + codexOutput);

    const adapter = createClaudeCodexSessionsAdapter({ platform: "linux", wslClaudeDir, wslCodexDir });
    const newest = async (program: string) => (await adapter.correlateTerminal({ machine: "wsl", cwd, program, ...(program === "claude" ? { pid: 7 } : {}) }))?.newest;
    for (const program of ["claude", "codex"]) expect(await newest(program)).toMatchObject({ role: "assistant", content: "Looking into it" });
    appendFileSync(claudeLog, claudeOutput.repeat(5));
    appendFileSync(codexLog, codexOutput.repeat(5));
    for (const program of ["claude", "codex"]) expect(await newest(program)).toMatchObject({ content: "Looking into it" });
    appendFileSync(claudeLog, claude("user", { type: "text", text: "next job" }));
    expect(await newest("claude")).toMatchObject({ role: "user", content: "next job" });
    expect(await adapter.correlateTerminal({ machine: "wsl", cwd, program: "claude" })).not.toHaveProperty("newest");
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
