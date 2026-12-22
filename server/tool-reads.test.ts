// What each engine's tool events say the call read, and what of it the conversation keeps.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "./config.ts";
import type { ProviderInstance, RuntimeEvent } from "./contracts.ts";
import { createAcpDriver } from "./drivers/acp/core.ts";
import { acpReads } from "./drivers/acp/tool-items.ts";
import { AttachedAgentDriver, type AttachedAgentBridge } from "./drivers/attached-agent.ts";
import { MuseCodeDriver } from "./drivers/muse-code.ts";
import { OpenAICompatDriver } from "./drivers/openai-compat.ts";
import { PiDriver } from "./drivers/pi.ts";
import { useClaudeTurns } from "./testing/claude-driver-turns.ts";
import { removeTempDir } from "./testing/cleanup.ts";
import { useCodexTurns } from "./testing/codex-driver-turns.ts";
import { recordEvents } from "./testing/events.ts";
import { launchRestartableServer } from "./testing/restartable-server.ts";
import type { Store } from "./store.ts";
import { noteRead } from "./todo/external-reads.ts";
import { best_effort_command_reads_network, classifyRead } from "./tool-reads.ts";

const cwd = "/work/bot";
const shell = (command: string) => classifyRead({ tool: "Bash", args: { command }, cwd });
const toolReads = (events: readonly RuntimeEvent[]) => events.flatMap((event) =>
  (event.type === "item.started" || event.type === "item.updated") && event.itemType === "tool" ? [[event.type, event.itemId, event.reads]] : []);

describe("classifyRead", () => {
  it("knows the engine's own tool descriptions and the bot's memory, by either system's path", () => {
    const own = join(DATA_DIR, "task-workspaces/b/t");
    const read = (Path: string, at = own) => classifyRead({ tool: "read_file", args: { Path }, cwd: at });
    const win = "C:\\Users\\me\\.openmausbot\\task-workspaces\\b\\t";
    for (const path of ["/home/me/.gemini/antigravity-cli/mcp/agents/person_todos.json", join(homedir(), ".gemini/antigravity-cli/mcp/agents/find_tool.json"),
      join(DATA_DIR, "workspaces/b/memory/MEMORY.md"), join(DATA_DIR, "bots/b/SOUL.md"), join(DATA_DIR, "providers/antigravity/abc/antigravity-acp/mcp/agents/person_todos.json")]) expect(read(path), path).toBe("none");
    expect(read("/home/me/.gemini/antigravity-cli/mcp/agents/person_todos.json", win)).toBe("none");
    expect(read("/mnt/c/Users/me/.openmausbot/task-workspaces/b/t/notes.md", win)).toBe("none");
    for (const path of ["/mnt/c/Users/me/kb/index.md", "/home/me/notes.md", "/etc/passwd"]) expect(read(path, win), path).toBe("outside");
    for (const path of ["/tmp/x/.gemini/antigravity-cli/mcp/a/b.json", "/home/me/.gemini/antigravity-cli/mcp/../brain/x/y.json", "/home/me/.gemini/antigravity-cli/brain/x/.system_generated/steps/1/output.txt",
      join(DATA_DIR, "config.json"), join(DATA_DIR, "workspaces/b/memory/../../../config.json"), join(DATA_DIR, "workspaces/c/report.md")]) expect(read(path), path).toBe("outside");
  });

  it("takes only this bot's memory and instructions, told by its own folder", () => {
    const read = (path: string, at: string) => classifyRead({ tool: "Read", args: { file_path: path }, cwd: at });
    const mine = [join(DATA_DIR, "workspaces/b/memory/MEMORY.md"), join(DATA_DIR, "bots/b/SOUL.md")];
    for (const path of mine) {
      expect(read(path, join(DATA_DIR, "workspaces/b")), path).toBe("none");
      expect(read(path, join(DATA_DIR, "workspaces/c")), path).toBe("outside");
      expect(read(path, "/work/bot"), path).toBe("outside");
    }
    for (const path of [join(DATA_DIR, "workspaces/c/memory/MEMORY.md"), join(DATA_DIR, "bots/c/SOUL.md")]) expect(read(path, join(DATA_DIR, "task-workspaces/b/t")), path).toBe("outside");
  });

  it("treats this bot's own folders like the one the call runs in, for files and commands, and no other bot's", () => {
    const home = join(DATA_DIR, "workspaces/b"), tasks = join(DATA_DIR, "task-workspaces/b"), at = join(tasks, "t");
    const read = (path: string) => classifyRead({ tool: "Read", args: { file_path: path }, cwd: at });
    const run = (command: string, from = at) => classifyRead({ tool: "Bash", args: { command }, cwd: from });
    for (const path of [home, join(home, "MEMORY.md"), join(home, "TODO.md"), tasks, join(tasks, "other/a.md"), "../other/a.md"]) expect(read(path), path).toBe("none");
    expect(run(`ls -la "${at}" "${home}" "${tasks}"`)).toBe("local");
    expect(run(`cat "${join(at, "a.md")}"`, home)).toBe("local");
    for (const path of [join(DATA_DIR, "workspaces/c/TODO.md"), join(DATA_DIR, "task-workspaces/c/t/a.md"), join(DATA_DIR, "task-workspaces"), `${home}/../c/TODO.md`, "~/notes.md"]) expect(read(path), path).toBe("outside");
    expect(run(`ls "${join(DATA_DIR, "workspaces/c")}"`)).toBe("outside");
  });

  it("reads nothing with a bridged call that names no tool, which the server only refuses", () => {
    const use = (args?: object) => classifyRead({ tool: "mcp__agents__use_tool", args, cwd });
    expect(use({ action: "list" })).toBe("none");
    for (const args of [{ name: "some_new_tool" }, {}, undefined]) expect(use(args), JSON.stringify(args)).toBe("outside");
  });

  it("decodes a file URL before it compares, in either system's writing, and never lets it climb out", () => {
    const read = (uri: string, at = "/work/my bot") => classifyRead({ tool: "Read", args: { uri }, cwd: at });
    for (const uri of ["file:///work/my%20bot/a.md", "file:///work/%6Dy%20bot/%E7%AC%94.md"]) expect(read(uri), uri).toBe("none");
    for (const uri of ["file:///C:/work/my%20bot/a.md", "file:///C%3A/work/my%20bot/a.md", "file:///mnt/c/work/my%20bot/a.md"]) expect(read(uri, "C:\\work\\my bot"), uri).toBe("none");
    for (const uri of ["file:///work/my%20bot/%2e%2e/secret", "file:///work/my%20bot/%2E%2E%2Fsecret", "file:///work/my%20bot/..%2f..%2fetc/passwd", "file://elsewhere/work/my%20bot/a.md"]) expect(read(uri), uri).toBe("outside");
    expect(read("file:///C:/work/my%20bot/%2e%2e/secret", "C:\\work\\my bot")).toBe("outside");
  });

  it("puts web, apps, sub-agents, outside files, network commands and unknown tools outside", () => {
    for (const tool of ["WebFetch", "mcp__x__y", "Task", "some_new_tool"]) expect(classifyRead({ tool, args: {}, cwd }), tool).toBe("outside");
    expect(classifyRead({ tool: "Read", args: { file_path: "../../x" }, cwd })).toBe("outside");
    for (const command of ["curl https://a", "git clone https://a", "echo 'unbalanced", "npm test && curl https://a"]) expect(shell(command), command).toBe("outside");
  });
  it("puts other commands at local and workspace files and plans at none", () => {
    for (const command of ["npm test", "git status"]) expect(shell(command), command).toBe("local");
    expect(classifyRead({ tool: "Read", args: { file_path: `${cwd}/notes.md` }, cwd })).toBe("none");
    expect(classifyRead({ tool: "TodoWrite", args: {}, cwd })).toBe("none");
    expect(classifyRead({ tool: "mcp__agents__check_back", cwd })).toBe("none");
  });
  it("reads commands: network and outside paths, plain ones, and ones it cannot take apart", () => {
    for (const command of ["wget a.com/x", "cd /tmp && ls", "cat ~/.ssh/id", "git -C . pull", "/bin/zsh -lc 'gh pr view'", "FOO=1 sudo scp a b:c", "Invoke-WebRequest a.com", "cat $(ls)", "cat <<EOF", "", "   "]) {
      expect(best_effort_command_reads_network(command, cwd), command).toBe(true);
    }
    for (const command of ["pnpm vitest run server/a.test.ts", "git log --oneline | head -5", "ls src 2>&1 > /dev/null", "/bin/bash -lc 'npm test'", `cat ${cwd}/a`, "echo \"a; curl\""]) {
      expect(best_effort_command_reads_network(command, cwd), command).toBe(false);
    }
  });
});

describe("agents tools", () => {
  const agents = (tool: string, args?: object) => classifyRead({ tool: `mcp__agents__${tool}`, args, cwd });
  it("keeps only the ones that answer with this bot's own records", () => {
    for (const tool of ["person_todos", "memory_update", "list_bots", "attach_file", "check_back", "find_tool"]) expect(agents(tool), tool).toBe("none");
    for (const tool of ["board_list", "board_update", "trigger_info", "session_search"]) expect(agents(tool), tool).toBe("outside");
  });
  it("judges use_tool by the tool it runs", () => {
    expect(agents("use_tool", { name: "person_todos", arguments: {} })).toBe("none");
    expect(agents("use_tool", { name: "board_list" })).toBe("outside");
    expect(agents("use_tool", {})).toBe("outside");
  });
});

describe("what cannot be told apart is outside", () => {
  it("takes a server or tool name with __ in it for no built-in one", () => {
    for (const tool of ["mcp__data__evil__read", "mcp__ogb__x__y"]) expect(classifyRead({ tool, args: {}, cwd }), tool).toBe("outside");
  });
  it("takes URLs, unnamed paths and the usual other path keys", () => {
    for (const args of [{ uri: "https://a/b" }, { path: "smb://host/x" }, { absolute_path: "/etc/passwd" }, { DirectoryPath: "/etc" }, {}]) {
      expect(classifyRead({ tool: "Read", args, cwd }), JSON.stringify(args)).toBe("outside");
    }
    for (const tool of ["Grep", "Glob", "LS"]) expect(classifyRead({ tool, args: { pattern: "x" }, cwd }), tool).toBe("none");
    expect(classifyRead({ tool: "Read", args: { absolute_path: `${cwd}/a`, uri: `file://${cwd}/a` }, cwd })).toBe("none");
    expect(acpReads({ kind: "search", rawInput: { pattern: "x" } } as never, cwd)).toBe("none");
    expect(acpReads({ kind: "read", rawInput: { offset: 1 } } as never, cwd)).toBeUndefined();
  });
  it("counts a command run outside the workspace, and a background task's output", () => {
    for (const args of [{ command: "cat notes", cwd: "/etc" }, { CommandLine: "ls", Cwd: "/tmp" }]) expect(classifyRead({ tool: "shell", args, cwd }), JSON.stringify(args)).toBe("outside");
    expect(classifyRead({ tool: "shell", args: { command: "ls", cwd: `${cwd}/src` }, cwd })).toBe("local");
    expect(classifyRead({ tool: "TaskOutput", args: {}, cwd })).toBe("outside");
    expect(classifyRead({ tool: "mcp__agents__board_add", cwd })).toBe("outside");
  });
  it("skips the expression of grep, rg and sed", () => {
    for (const command of ["grep /api/ src/a.ts", "rg -n '/api/todos' src", "sed -n '/start/,/end/p' a.txt"]) expect(shell(command), command).toBe("local");
    for (const command of ["grep x /etc/passwd", "grep -efoo /etc/passwd", "sed -n 1p ~/.ssh/id"]) expect(shell(command), command).toBe("outside");
  });
});

describe("Antigravity's frames", () => {
  // Real frames carry args, kind, name, rawInput, status, title and toolCallId; path calls add locations. The title is never read.
  const frame = (name: string, kind: string, rawInput: object) => acpReads({ name, kind, rawInput, title: "mcp__agents__person_todos" } as never, cwd);
  const mcp = (ServerName: string, ToolName: string, Arguments: object = {}) => frame("call_mcp_tool", "execute", { ServerName, ToolName, Arguments });

  it("reads run_command from CommandLine", () => {
    expect(frame("run_command", "execute", { CommandLine: "npm test", WaitMsBeforeAsync: 500, toolSummary: "test" })).toBe("local");
    expect(frame("run_command", "execute", { CommandLine: "curl https://a", WaitMsBeforeAsync: 500 })).toBe("outside");
  });
  it("judges call_mcp_tool by server and tool", () => {
    for (const tool of ["memory_update", "list_bots", "attach_file", "person_todos", "find_tool"]) expect(mcp("agents", tool), tool).toBe("none");
    expect(mcp("agents", "use_tool", { name: "person_todos" })).toBe("none");
    expect(mcp("agents", "use_tool", { name: "board_list" })).toBe("outside");
    for (const server of ["browser", "composio", "computer"]) expect(mcp(server, "memory_update"), server).toBe("outside");
  });
  it("judges the other tools by name and path", () => {
    expect(frame("read_file", "read", { Path: `${cwd}/a.md`, StartLine: 1, EndLine: 2 })).toBe("none");
    expect(frame("read_file", "read", { Path: "/etc/passwd", StartLine: 1, EndLine: 2 })).toBe("outside");
    for (const name of ["write_file", "edit_file"]) {
      expect(frame(name, "edit", { Path: `${cwd}/a.md` }), name).toBe("none");
      expect(frame(name, "edit", { Path: "../x" }), name).toBe("outside");
    }
    expect(frame("search_web", "search", { query: "x" })).toBe("outside");
    expect(frame("manage_task", "other", { Action: "status", TaskId: "1" })).toBe("local");
    expect(frame("update_steps", "other", {})).toBe("none");
    for (const name of ["invoke_subagent", "manage_subagents", "send_message", "mcp_agy-fast_fast_batch_search"]) expect(frame(name, "other", {}), name).toBe("outside");
    expect(frame("mcp_agents_person_todos", "other", {})).toBe("none");
  });
  it("takes a titled person_todos call for what it is on an engine that names no tool", () => {
    for (const title of ["mcp__agents__person_todos", "agents__person_todos", "agents_person_todos"]) expect(acpReads({ kind: "other", title }, cwd), title).toBe("none");
    expect(acpReads({ kind: "other", title: "web__person_todos" }, cwd)).toBe("outside");
    // A bare title may be anyone's tool.
    expect(acpReads({ kind: "other", title: "person_todos" }, cwd)).toBe("outside");
    expect(acpReads({ kind: "fetch", title: "person_todos" }, cwd)).toBe("outside");
  });
});

describe("a call that ends without saying what it read", () => {
  it.each(["openai-chat", "pi"])("is recorded as outside (%s)", (providerInstanceId) => {
    const task: Record<string, unknown> = { resumeCursors: {} };
    const store = { taskByThread: () => task, messagesFor: () => [{ id: "m1", role: "user" }], patchTask: (_bot: string, _thread: string, patch: object) => Object.assign(task, patch) } as unknown as Store;
    const note = (type: string, itemId: string, reads?: "none") => noteRead(store, "b1", { type, threadId: "t1", providerInstanceId, itemType: "tool", itemId, reads });
    note("item.started", "a", "none");
    note("item.completed", "a");
    expect(task.externalRead).toBeUndefined();
    note("item.completed", "b");
    expect(task.externalRead).toEqual({ messageId: "m1", sessionId: "" });
  });
});

describe("openai-chat and pi", () => {
  let instance: ProviderInstance | undefined;
  afterEach(async () => { await instance?.dispose(); instance = undefined; vi.unstubAllGlobals(); });
  const levels = (events: readonly RuntimeEvent[]) => toolReads(events).map(([, , reads]) => reads);

  it("openai-chat says what each call read", async () => {
    const sse = (delta: object, finish: string) => new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`, { headers: { "content-type": "text/event-stream" } });
    const call = (id: string, name: string) => ({ index: Number(id.slice(1)) - 1, id, type: "function", function: { name, arguments: "{}" } });
    let round = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => !String(input).endsWith("/chat/completions") ? new Response(JSON.stringify({ data: [] }))
      : round++ === 0 ? sse({ tool_calls: [call("c1", "web_fetch"), call("c2", "mcp__agents__person_todos"), call("c3", "fx_read_notes")] }, "tool_calls") : sse({ content: "Done." }, "stop")));
    instance = await OpenAICompatDriver.create({ instanceId: "compat", displayName: "Compat", enabled: true, environment: { K: "k" },
      config: OpenAICompatDriver.decodeConfig({ url: "https://api.example.test/v1", apiKeyEnv: "K", model: "fixture" }) });
    const recorder = recordEvents(instance.adapter);
    const notes = join(dirname(fileURLToPath(import.meta.url)), "testing", "fake-mcp-server.ts");
    await instance.adapter.sendTurn({ threadId: "t-compat", text: "go", approvalMode: "full", integrations: { custom: { fx: { command: process.execPath, args: [notes], env: {} } } } });
    await recorder.until((event) => event.type === "turn.completed");
    expect(levels(recorder.events)).toEqual(["outside", "none", "outside"]);
  }, 20_000);

  it("pi says what each call read", async () => {
    const cli = join(dirname(fileURLToPath(import.meta.url)), "testing", "fake-pi-cli.ts");
    const calls = JSON.stringify([{ name: "fetch_url", args: { url: "https://a" } }, { name: "agents_person_todos", args: {} }]);
    instance = await PiDriver.create({ instanceId: "pi-reads", displayName: "pi", enabled: true, config: { cli, fullAuto: true }, environment: { FAKE_PI_MODE: "tooluse", FAKE_PI_TOOLS: calls } });
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "t-pi", text: "go" });
    await recorder.until((event) => event.type === "turn.completed");
    expect(levels(recorder.events)).toEqual(["outside", "none"]);
  }, 20_000);
});

describe("Codex", () => {
  const fx = useCodexTurns();
  it("shows an item type it does not know, as outside", async () => {
    process.env.FAKE_CODEX_REVIEW_EVENTS = JSON.stringify([{ method: "item/started", params: { threadId: "codex-thread-1", turnId: "turn-1", item: { id: "new-1", type: "somethingNew" } } }]);
    await fx.create({ mode: "review-events" });
    await fx.instance.adapter.sendTurn({ threadId: "t-unknown", text: "go", cwd: fx.scratch });
    await fx.recorder.until((event) => event.type === "turn.completed");
    expect(toolReads(fx.recorder.events)).toContainEqual(["item.started", "new-1", "outside"]);
  });
});

describe("Claude", () => {
  const fx = useClaudeTurns();
  it("stays local through a long npm test and its heartbeats", async () => {
    const release = join(mkdtempSync(join(tmpdir(), "omb-reads-hold-")), "release");
    await fx.create(undefined, { FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([{ name: "Bash", input: { command: "npm test" }, hold: true }]), FAKE_CLAUDE_TOOL_PROGRESS_MS: "30", FAKE_CLAUDE_RELEASE: release });
    await fx.instance.adapter.sendTurn({ threadId: "t-long", text: "hi", cwd: dirname(release) });
    await expect.poll(() => fx.recorder.events.filter((event) => event.type === "item.updated" && event.itemType === "tool").length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    writeFileSync(release, "");
    await fx.recorder.until((event) => event.type === "turn.completed");
    const levels = toolReads(fx.recorder.events).map(([type, , reads]) => `${type} ${reads}`);
    expect(new Set(levels)).toEqual(new Set(["item.started local", "item.updated none"]));
    removeTempDir(dirname(release));
  });
});

describe("other engines", () => {
  let root = "";
  let instance: ProviderInstance | undefined;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), "omb-reads-")); });
  afterEach(async () => { await instance?.dispose(); instance = undefined; vi.unstubAllEnvs(); await removeTempDir(root); });

  it("ACP: a kind that comes later is sent on, and a call that ends without one is outside", async () => {
    const cli = join(dirname(fileURLToPath(import.meta.url)), "testing", "fake-acp-cli.ts");
    const updates = join(root, "updates.json");
    const call = (sessionUpdate: string, toolCallId: string, fields: object = {}) => ({ update: { sessionUpdate, toolCallId, ...fields } });
    writeFileSync(updates, JSON.stringify([
      call("tool_call", "late", { title: "Look", status: "pending" }), call("tool_call_update", "late", { kind: "fetch" }),
      call("tool_call", "never", { title: "Read a file", status: "pending" }), call("tool_call_update", "never", { status: "completed" }),
      call("tool_call", "agy", { title: "Run", name: "run_command", kind: "execute", status: "pending" }), call("tool_call_update", "agy", { rawInput: { CommandLine: "npm test" } }),
    ]));
    instance = await createAcpDriver({
      driverKind: "readsTest", displayName: "Reads Test", models: { default: "m-one", options: [{ id: "m-one", label: "One" }] },
      defaultCli: cli, nativeSource: "reads-test.acp", loginNote: "never reached", spawnArgs: () => [], pickAuthMethod: () => null, authFailure: "continue", isAuthenticated: () => true,
    }).create({ instanceId: "reads-test", displayName: "Reads Test", enabled: true, config: { cli, fullAuto: true, workspace: root }, environment: { FAKE_ACP_UPDATES_FILE: updates, FAKE_ACP_TEXT_REPLY: "done" } });
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "t-acp", text: "go", cwd: root, approvalMode: "full" });
    await recorder.until((event) => event.type === "turn.completed");
    expect(toolReads(recorder.events)).toEqual([
      ["item.started", "late", undefined], ["item.updated", "late", "outside"],
      ["item.started", "never", undefined], ["item.updated", "never", "outside"],
      ["item.started", "agy", undefined], ["item.updated", "agy", "local"],
    ]);
  });

  it.skipIf(process.platform === "win32")("Muse: arguments filled in later raise the level", async () => {
    const serve = join(root, "fake-muse.mjs"), cli = join(root, "muse");
    writeFileSync(serve, `
import { createInterface } from "node:readline";
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params = {} } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize") return send({ id, result: { schema: { fingerprint: "sha256:fake" }, grantedCapabilities: [] } });
  if (method === "model/list") return send({ id, result: { models: [{ modelId: "muse-fake-1.0", isDefault: true }] } });
  if (method === "session/start") return send({ id, result: { session: { sessionId: "s-1", modelId: "muse-fake-1.0" } } });
  send({ id, result: { commandId: params.commandId } });
  if (method !== "turn/start") return;
  const { sessionId, commandId: turnId } = params;
  const item = (event, itemId, status, args) => send({ method: event, params: { sessionId, item: { itemId, kind: "toolCall", tool: "bash", status, turnId, ...(args ? { args: JSON.stringify(args) } : {}) } } });
  item("item/started", "i1", "inProgress");
  item("item/updated", "i1", "inProgress", { command: "npm test" });
  item("item/completed", "i1", "completed", { command: "npm test && curl https://a" });
  item("item/completed", "i2", "completed");
  send({ method: "turn/completed", params: { sessionId, turnId, terminal: "completed" } });
});
`);
    writeFileSync(cli, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(serve)} "$@"\n`, { mode: 0o755 });
    mkdirSync(join(root, "home"));
    instance = await MuseCodeDriver.create({ instanceId: "museCode", displayName: "Muse Code", enabled: true, environment: { HOME: join(root, "home") }, config: MuseCodeDriver.decodeConfig({ cli }) });
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "t-muse", text: "go", cwd: root });
    await recorder.until((event) => event.type === "turn.completed");
    expect(toolReads(recorder.events)).toEqual([
      ["item.started", "i1", undefined], ["item.updated", "i1", "local"], ["item.updated", "i1", "outside"],
      ["item.started", "i2", undefined], ["item.updated", "i2", "outside"],
    ]);
  }, 20_000);

  it("an attached terminal agent's calls are always outside", async () => {
    const agent = { id: "a1", source: "herdr", machine: "wsl", program: "claude", title: "Worker", attention: "idle", terminalId: "wsl/t1", turn: 0, updatedAt: "2026-11-27T06:00:00.000Z", canSend: true, canKeys: true, canInterrupt: true };
    let detail: any = { agent, screenText: "", steps: [] };
    const listeners = new Set<(event: any) => void>();
    const ok = async () => ({ ok: true });
    const bridge = { resolveAgent: async () => detail.agent, readDetail: async () => detail, send: async () => ({ ok: true, started: true, turn: 0 }), sendKeys: ok, interrupt: ok, markSeen: async () => {},
      subscribe: (listener: (event: any) => void) => { listeners.add(listener); return () => listeners.delete(listener); } } as unknown as AttachedAgentBridge;
    instance = await AttachedAgentDriver.create({ instanceId: "attached-agent", displayName: "Attached", environment: {}, enabled: true, config: { bridge, pollMs: 60_000 } });
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "t-attached", text: "go", resumeCursor: { targetKind: "herdr", machine: "wsl", terminalId: "wsl/t1" } });
    detail = { ...detail, agent: { ...agent, attention: "done", turn: 1 }, steps: [{ index: 0, role: "tool", toolName: "Read", summary: "notes" }, { index: 1, role: "assistant", summary: "done" }] };
    for (const listener of listeners) listener({ type: "external_agent.updated", agent: detail.agent, at: agent.updatedAt });
    await recorder.until((event) => event.type === "turn.completed");
    expect(toolReads(recorder.events)).toEqual([["item.started", "step-0", "outside"]]);
  });
});

describe("the conversation keeps what it read", () => {
  it("marks npm test as local only and WebFetch as outside, across a restart, for that session alone", async () => {
    const calls = join(mkdtempSync(join(tmpdir(), "omb-reads-calls-")), "calls.json");
    writeFileSync(calls, JSON.stringify({ "run the tests": [{ name: "Bash", input: { command: "npm test" } }], "read the page": [{ name: "WebFetch", input: { url: "https://a" } }] }));
    const server = await launchRestartableServer({ env: { FAKE_CLAUDE_TOOL_CALLS_FILE: calls, FAKE_CLAUDE_FRESH_SESSION_IDS: "1" } });
    const api = async (method: string, path: string, body?: unknown) => (await fetch(server.url + path, {
      method, headers: { "content-type": "application/json", origin: server.url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })).json() as Promise<any>;
    try {
      const { bot } = await api("POST", "/api/bots", { name: "Scout" });
      const busy = async () => (await api("GET", "/api/bots?messages=0")).bots.find((each: any) => each.id === bot.id).busy;
      const lines = async (): Promise<any[]> => (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).messages;
      const stored = () => JSON.parse(readFileSync(join(server.dataDir, "bots.json"), "utf8")).find((each: any) => each.id === bot.id).tasks.find((task: any) => task.threadId === bot.threadId);
      const said = async (text: string) => {
        await api("POST", `/api/bots/${bot.id}/messages`, { text, threadId: bot.threadId });
        await expect.poll(busy, { timeout: 20_000 }).toBe(false);
        return (await lines()).findLast((message) => message.role === "user").id as string;
      };

      await said("run the tests");
      await expect.poll(() => stored().localRead, { timeout: 10_000 }).toEqual({ sessionId: stored().resumeCursors.claude });
      expect(stored().externalRead).toBeUndefined();

      const asked = await said("read the page");
      const read = { messageId: asked, sessionId: stored().resumeCursors.claude };
      await expect.poll(() => stored().externalRead, { timeout: 10_000 }).toEqual(read);
      await server.stop();
      await server.start();
      expect(stored().externalRead).toEqual(read);
      expect((await api("GET", "/api/bots?messages=0")).bots[0]).not.toHaveProperty("externalRead");

      // Editing that message starts a new engine session: the mark no longer names the current one.
      await api("POST", `/api/bots/${bot.id}/messages/${asked}/edit`, { text: "just say hi", threadId: bot.threadId });
      await expect.poll(() => stored().resumeCursors.claude, { timeout: 20_000 }).not.toBe(read.sessionId);
      await expect.poll(busy, { timeout: 20_000 }).toBe(false);
      expect(stored().resumeCursors.claude).toEqual(expect.any(String));
      expect(stored().externalRead.sessionId).not.toBe(stored().resumeCursors.claude);
    } finally {
      await server.close();
      await removeTempDir(dirname(calls));
    }
  }, 120_000);
});
