import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { stepSpeaker, type ExternalAgentStep } from "../../shared/external-agents.ts";
import { collectHerdrLeafPanes } from "../../shared/herdr-workspace-types.ts";
import type { AgyDesktopAdapter } from "./adapters/agy-desktop.ts";
import type { ModelSeen } from "./adapters/agy-transcript.ts";
import type { ClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import { createExternalAgentsHost, type ExternalAgentsHost } from "./external-agents-host.ts";
import { createHerdrClient, HerdrRpcError, type HerdrTerminal, type HerdrTransport } from "./herdr-client.ts";

vi.mock("node:timers/promises", () => ({ setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)) }));

const TALK = "aaaaaaaa-0000-4000-8000-000000000001";
const RESUME = `cd /repo && command claude --dangerously-skip-permissions --resume ${TALK}`;
let dataDir = "", host: ExternalAgentsHost | undefined;
beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 26) }); dataDir = mkdtempSync(join(tmpdir(), "omb-restore-host-")); });
afterEach(async () => { await host?.close(); vi.useRealTimers(); rmSync(dataDir, { recursive: true, force: true }); });

/** herdr in Windows with a WSL machine: t1 runs the coordinator's Claude beside the empty t2, and t3 fills a tab alone. */
function herdr() {
  const created = Date.now() - 3_600_000;
  const pane = (terminal: string) => ({ id: `pane-${terminal}`, type: "block", content: { terminal } });
  const core = {
    boot: 1, seq: 1, resumes: true, talks: {} as Record<number, string>, claude: { argv: ["claude", "--dangerously-skip-permissions"], startedAt: created }, calls: [] as Array<[string, Record<string, unknown>]>, push: (_message: object) => {},
    terminals: ["t1", "t2", "t3"].map((id, i) => ({
      address: `wsl/${id}`, state: "live", keep: true, created_ms: created, pid: 10 + i, foreground: { pid: 10 + i }, argv: ["/bin/bash"], title: id, turn: i ? 0 : 3,
      labels: { "herdr.space": "s", ...(i ? {} : { "herdr.role": "coordinator" }) } as Record<string, string>,
      ...(i ? {} : { status: { state: "idle", app: "claude-code" } }),
    })) as HerdrTerminal[],
    doc: { version: 1, value: { spaces: [{ id: "s", folder: "/repo", tabs: [
      { id: "split", root: { id: "row", type: "row", children: [pane("t1"), pane("t2")] } }, { id: "alone", root: pane("t3") },
    ] }] } as unknown },
    event(type: string, terminal: string, data: object = {}): void { core.push({ method: "event", params: { seq: ++core.seq, type, terminal, data } }); },
    restart(): void {
      core.boot++;
      for (const terminal of core.terminals) core.event("lost", terminal.address, { reason: "holder_lost" });
      for (const terminal of core.terminals) { Object.assign(terminal, { pid: terminal.pid! + 100, foreground: { pid: terminal.pid! + 100 }, status: null }); core.event("restarted", terminal.address, terminal); }
    },
    find(params: Record<string, unknown>): HerdrTerminal {
      const terminal = core.terminals.find(({ address }) => address === params.terminal);
      if (!terminal) throw new HerdrRpcError("not_found", { kind: "not_found" });
      return terminal;
    },
    facts: (): string => [
      `B ${core.boot}`, `N ${Date.now() / 1000} 1000`,
      ...core.terminals.flatMap(({ pid, status }) => {
        const stat = `S ${pid} (x) S 1 ${"0 ".repeat(17)}${core.boot} 0`;
        return status ? [stat, `J ${JSON.stringify({ pid, sessionId: core.talks[pid!] ?? TALK, cwd: "/repo", procStart: String(core.boot), kind: "interactive", startedAt: core.claude.startedAt })}`, `X ${core.talks[pid!] ?? TALK}`,
          `A ${pid} ${Buffer.from(core.claude.argv.map((word) => `${word}\0`).join("")).toString("base64")} /repo`] : [stat, `T ${pid} 5 5 1`];
      }),
    ].join("\n"),
    answer: {} as Record<string, (params: Record<string, unknown>) => unknown>,
    openTransport: (): HerdrTransport => {
      let deliver = (_line: string) => {};
      return {
        writeLine(text: string) {
          const { id, method, params } = JSON.parse(text) as { id: number; method: string; params: Record<string, unknown> };
          core.calls.push([method, params]);
          if (method === "events.subscribe") core.push = (message) => deliver(JSON.stringify({ jsonrpc: "2.0", ...message }));
          const result = core.answer[method]?.(params) ?? {}, reply = (value: unknown) => deliver(JSON.stringify({ jsonrpc: "2.0", id, result: value }));
          if (result instanceof Promise) void result.then(reply); else reply(result);
        },
        onLine(listener: (line: string) => void) { deliver = listener; }, onClose() {}, close() {},
      };
    },
  };
  Object.assign(core.answer, {
    hello: () => ({ generation: 1, version: "0.1.22", core: { id: "win", name: "pc" }, framed: false, methods: ["machine.list"], features: [] }),
    "machine.list": () => ({ machines: [{ name: "wsl", target: "wsl.exe", id: "w", host: "pc", version: "0.1.22", state: "connected", via: true }] }),
    "events.subscribe": () => ({ seq: core.seq, terminals: core.terminals }),
    "terminal.list": () => ({ terminals: core.terminals }),
    "terminal.read": () => ({ text: "me@pc:~/repo$", complete: true, how: "screen" }),
    "machine.exec": () => ({ code: 0, stdout: Buffer.from(core.facts()).toString("base64") }),
    "terminal.send": (params: Record<string, unknown>) => {
      if (core.resumes) { const line = String(params.text).split("&& command ")[1]; if (line) core.claude = { argv: line.split(" "), startedAt: Date.now() }; core.find(params).status = { state: "idle", app: "claude-code" }; core.event("status", String(params.terminal), { status: core.find(params).status }); }
      return { turn: 3 };
    },
    "terminal.get": (params: Record<string, unknown>) => core.find(params),
    "terminal.keep": (params: Record<string, unknown>) => core.find(params),
    "terminal.kill": (params: Record<string, unknown>) => Object.assign(core.find(params), { state: "finished" }),
    "terminal.rm": (params: Record<string, unknown>) => { core.terminals = core.terminals.filter((terminal) => terminal !== core.find(params)); return { removed: params.terminal }; },
    "doc.get": (params: Record<string, unknown>) => (params.on === "wsl" ? core.doc : { version: 0, value: null }),
    "doc.set": (params: Record<string, unknown>) => { if (params.version !== core.doc.version) throw new HerdrRpcError("version conflict", { kind: "conflict" }); core.doc = { version: core.doc.version + 1, value: params.value }; return { version: core.doc.version }; },
  } satisfies typeof core.answer);
  return core;
}

async function start(core: ReturnType<typeof herdr>, steps: ExternalAgentStep[] | (() => ExternalAgentStep[]) = [], used?: ModelSeen) {
  const now = () => (typeof steps === "function" ? steps() : steps);
  const client = createHerdrClient({ endpoint: { kind: "socket", path: "x", hostKind: "win32-bridge" }, openTransport: core.openTransport });
  host = createExternalAgentsHost({
    herdr: client, dataDir, pollMs: 0, platform: "linux",
    agy: { close: async () => {}, readSteps: async () => ({ steps: [] }), listAgents: async () => ({ connected: false, agents: [], projects: [] }) } as unknown as AgyDesktopAdapter,
    sessions: { correlateTerminal: async () => (now().length || used ? { program: "claude", sessionId: TALK, steps: now(), used } : null), listAgents: async () => [] } as unknown as ClaudeCodexSessionsAdapter,
  });
  await host.start();
  await vi.advanceTimersByTimeAsync(5_000);
  return host;
}
const typed = (core: ReturnType<typeof herdr>) => core.calls.flatMap(([method, params]) => (method === "terminal.send" ? [[params.terminal, params.text]] : []));

it("takes the conversation up in its own terminal, clears an empty one that had a tab alone and leaves the split as the person arranged it", async () => {
  const core = herdr(), running = await start(core);
  core.restart();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(typed(core)).toEqual([["wsl/t1", RESUME]]);
  const { agents } = await running.list();
  expect(agents.map(({ id, program, coordinator, attention }) => ({ id, program, coordinator, attention }))).toEqual([
    { id: "herdr:wsl:t1", program: "claude", coordinator: true, attention: "idle" }, { id: "herdr:wsl:t2", program: "shell", coordinator: undefined, attention: "idle" },
  ]);
  const [space] = (await running.listSpaces()).spaces;
  expect(space!.tabs.map((tab) => collectHerdrLeafPanes(tab.root).map(({ terminalId }) => terminalId))).toEqual([["wsl/t1", "wsl/t2"]]);
});

it("takes a conversation up on the model picked on its page though nothing was answered on it yet, and shows that one before and after", async () => {
  const core = herdr(), used = { model: "claude-fable-5-2", name: "Fable 5.2", effort: "medium", at: Date.now() - 60_000 };
  core.terminals[0]!.labels!["herdr.model"] = `claude-opus-5-6 high 3 ${Date.now()}`;
  const running = await start(core, [], used);
  const shown = async () => { const { model, effort, modelUnknown } = (await running.readDetail("herdr:wsl:t1"))!; return { model, effort, modelUnknown }; };
  expect(await shown()).toEqual({ model: "Opus 5.6", effort: "high" });
  core.restart();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(typed(core)).toEqual([["wsl/t1", RESUME.replace("--resume", "--model claude-opus-5-6 --effort high --resume")]]);
  expect(await shown()).toEqual({ model: "Opus 5.6", effort: "high" });

  core.claude = { argv: ["claude", "--resume", TALK], startedAt: Date.now() };
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await shown()).toEqual({ modelUnknown: true });
});

it("shows an Antigravity coordinator as starting, not as gone, while its conversation is opened again on another model", async () => {
  const core = herdr(), lead = core.terminals[0]!, says = (type: string, data?: object) => core.event(type, lead.address, data);
  // It says it is ready a second before it holds its conversation.
  let argv = ["agy", "--model", "gemini-helium", "--effort", "low"], holds = true;
  lead.status = { state: "idle", app: "antigravity" };
  core.facts = () => [
    "B 1", `N ${Date.now() / 1000} 1000`, ...core.terminals.map(({ pid }) => `S ${pid} (x) S 1 ${"0 ".repeat(17)}1 0`), ...core.terminals.map(({ pid }) => `T ${pid} 5 5 1`),
    ...(holds ? [`L /proc/${lead.pid}/fd/9 /home/me/.gemini/antigravity-cli/presence/${TALK}.lock`, `A ${lead.pid} ${Buffer.from(argv.join("\0")).toString("base64")} /repo`] : []),
  ].join("\n");
  Object.assign(core.answer, {
    "terminal.label": ({ labels }: { labels: Record<string, string> }) => { Object.assign(lead.labels!, labels); return lead; },
    "machine.exec": ({ argv: [command] }: { argv: string[] }) => {
      if (command !== "kill") return { code: 0, stdout: Buffer.from(core.facts()).toString("base64") };
      Object.assign(lead, { pid: 50, foreground: { pid: 50 }, status: null });
      holds = false;
      says("lost", { reason: "killed" });
      setTimeout(() => says("restarted", lead), 2_500);
      return { code: 0 };
    },
    "terminal.send": ({ text }: { text: string }) => { argv = text.split("command ")[1]!.split(" "); setTimeout(() => { lead.status = { state: "idle", app: "antigravity" }; says("status", { status: lead.status }); setTimeout(() => { holds = true; }, 1_000); }, 1_500); return { turn: 3 }; },
  });
  const running = await start(core), seen = new Set<string>(), unknown: unknown[] = [];
  running.subscribe(({ agent }) => { if (agent) void running.readDetail(agent.id).then((detail) => { if (agent.id === "herdr:wsl:t1" && detail?.conversationUnknown) unknown.push(detail); }); });
  const changed = running.switchModel!("herdr:wsl:t1", { model: "gemini-4-hydrogen", effort: "high" });
  for (let i = 0; i < 40; i++) {
    await vi.advanceTimersByTimeAsync(250);
    const { program, starting, canSend } = (await running.list()).agents[0]!;
    seen.add(JSON.stringify({ program, starting, canSend }));
  }
  await changed;
  expect([...seen].sort()).toEqual([JSON.stringify({ program: "antigravity", canSend: true }), JSON.stringify({ program: "antigravity", starting: true, canSend: true })]);
  expect(unknown).toEqual([]);
  expect(typed(core)).toEqual([["wsl/t1", `cd /repo && command agy --model gemini-4-hydrogen --effort high --conversation ${TALK}`]]);
  expect(await running.readDetail("herdr:wsl:t1")).toMatchObject({ model: "Gemini Hydrogen", effort: "high" });
});

it("shows on the terminal why its conversation did not come back", async () => {
  const core = herdr(), running = await start(core), told: unknown[] = [];
  core.resumes = false;
  core.restart();
  running.subscribe(({ agent }) => { if (agent?.attention === "error") told.push(agent.statusMessage); });
  await vi.advanceTimersByTimeAsync(90_000);
  const failure = { attention: "error", statusMessage: `没能自动恢复这里原来的 Claude 对话。可以在这里自己运行：${RESUME}` };
  expect((await running.list()).agents).toMatchObject([{ id: "herdr:wsl:t1", program: "shell", canSend: false, ...failure }, { id: "herdr:wsl:t2", attention: "idle" }]);
  expect(told).toContain(failure.statusMessage);
  expect(typed(core)).toHaveLength(1);
});

it("brings nothing back of a space or a terminal the person closed", async () => {
  const core = herdr(), running = await start(core);
  await running.deleteSpace("wsl/s", { closeTerminals: true });
  expect(core.terminals).toEqual([]);
  core.restart();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(typed(core)).toEqual([]);
  expect((await running.listSpaces()).spaces).toEqual([]);
  expect(core.calls.filter(([method]) => method === "terminal.run")).toEqual([]);
});

it("does not take up a conversation whose terminal was closed while WSL was down", async () => {
  const core = herdr(), running = await start(core);
  const { "terminal.keep": keep, "terminal.kill": kill, "terminal.rm": rm } = core.answer;
  const down = () => { throw new Error("unreachable"); };
  Object.assign(core.answer, { "terminal.keep": down, "terminal.kill": down, "terminal.rm": down });
  await expect(running.closeAgent("herdr:wsl:t1")).rejects.toThrow();
  Object.assign(core.answer, { "terminal.keep": keep, "terminal.kill": kill, "terminal.rm": rm });
  core.terminals[0]!.labels = { "herdr.space": "s" };
  core.restart();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(typed(core)).toEqual([]);
  expect(core.terminals.map(({ address }) => address)).toEqual(["wsl/t2"]);
});

it("starts nothing in a space that is being deleted, however long its first terminal takes to close", async () => {
  const core = herdr();
  core.terminals[1]!.status = { state: "idle", app: "claude-code" };
  const running = await start(core), { "terminal.keep": keep } = core.answer;
  core.restart();
  let closeFirst = () => {};
  core.answer["terminal.keep"] = (params) => (params.terminal === "wsl/t1" ? new Promise((resolve) => { closeFirst = () => resolve(keep!(params)); }) : keep!(params));
  const deleted = running.deleteSpace("wsl/s", { closeTerminals: true });
  await vi.advanceTimersByTimeAsync(4_000);
  expect(typed(core)).toEqual([]);
  closeFirst();
  await vi.advanceTimersByTimeAsync(1_000);
  await deleted;
  expect(typed(core)).toEqual([]);
  expect(core.terminals).toEqual([]);
});

it("keeps the task name on a worker's letter once the worker is gone, also after a restart", async () => {
  const core = herdr(), content = 'The page is done: <hc from="t9">', letter = `<hc from="t9 about-page">${content}</hc>`;
  const steps = [letter, `<pasted_content id="1">\n${letter}\n</pasted_content id="1">`, '<hc from="t8 other">hello</hc>', content].map((text, index): ExternalAgentStep => ({ index, role: "user", summary: text, content: text }));
  core.terminals.push({ address: "wsl/t9", state: "live", name: "about-page", parent: "wsl/t1", created_ms: Date.now(), turn: 1, labels: { "herdr.space": "s", "herdr.title": '关于"我们"页面' } } as unknown as HerdrTerminal);
  const speakers = async (running: ExternalAgentsHost) => (await running.readDetail("herdr:wsl:t1"))!.steps!.map((step) => { const speaker = stepSpeaker(step); return speaker.by === "terminal" ? speaker.from : speaker.by; });
  const running = await start(core, steps);
  await running.closeAgent("herdr:wsl:t9");
  expect(await speakers(running)).toEqual(["t9 关于”我们”页面", "t9 关于”我们”页面", "t8 other", "person"]);
  await running.close();
  expect(await speakers(await start(core, steps))).toEqual(["t9 关于”我们”页面", "t9 关于”我们”页面", "t8 other", "person"]);
});

const LIST = "- [等你定] 端口放开吗？ · #官网\n- [等你定] 出英文名？\n- [已完成 12-26] 选域名 · #官网\n";
/** A coordinator with four workers, one of which reviews another, and the list it keeps. */
async function withWorkers() {
  const core = herdr(), shell = { list: LIST as string | null, writtenAt: Date.UTC(2026, 11, 26) - 60_000, moved: [] as string[], steps: [] as ExternalAgentStep[], unreadable: false, items: undefined as string | undefined }, created = Date.now() - 600_000;
  core.terminals.splice(1);
  const add = (id: string, pid: number, title: string, labels: Record<string, string> = {}, more: object = {}) => {
    core.talks[pid] = `aaaaaaaa-0000-4000-8000-0000000000${pid}`;
    const terminal = { address: `wsl/${id}`, state: "live", keep: false, name: `w-${id}`, parent: "wsl/t1", created_ms: created, pid, foreground: { pid }, argv: ["claude-worker"], title: id, turn: 2, cwd: "/repo",
      labels: { "herdr.space": "s", "herdr.title": title, ...labels }, status: { state: "working", app: "claude-code" }, ...more } as unknown as HerdrTerminal;
    core.terminals.push(terminal);
    return terminal;
  };
  add("t5", 50, "换图", { "herdr.topic": "官网" });
  add("t6", 60, "评审：换图", { "herdr.for": "t5", "herdr.topic": "官网" });
  add("t7", 70, "收工了的"); add("t8", 80, "自己崩掉的"); add("t9", 90, "做完退出的");
  const facts = core.answer["machine.exec"]!;
  core.answer["machine.exec"] = (params) => {
    const [, , script = "", , ...args] = params.argv as string[], reply = (code: number, stdout = "") => ({ code, stdout: Buffer.from(stdout).toString("base64") });
    if (!script.includes("herdr-coordinator")) return facts(params);
    if (script.includes("ln ")) { shell.moved.push(args.join("|")); shell.list = args[1] ? LIST : null; return reply(0); }
    if (script.includes(".items.json")) return shell.items === undefined ? reply(44) : reply(0, shell.items);
    if (script.includes("stat -c")) return shell.list === null ? reply(44) : reply(0, `${shell.writtenAt / 1000}\n\n${shell.list}`);
    return reply(0, "- [已完成 12-20] 老早的事 · #官网\n");
  };
  core.answer["terminal.label"] = (params) => { const terminal = core.find(params); terminal.labels = { ...terminal.labels, ...params.labels as Record<string, string> }; return terminal; };
  core.answer["terminal.run"] = (params) => ({ ...add(`n${core.calls.length}`, 200 + core.calls.length, String((params.labels as Record<string, string>)["herdr.title"]), params.labels as Record<string, string>), argv: params.argv, status: { state: "idle", app: "claude-code" }, created_ms: Date.now() });
  const running = await start(core, () => { if (shell.unreadable) throw new Error("busy"); return shell.steps; });
  const end = (id: string, reason: string, more: object = {}) => {
    const data = { reason, exit_code: null, signal: null, finished_ms: Date.now(), ...more };
    Object.assign(core.find({ terminal: `wsl/${id}` }), data, { state: "finished", status: null });
    core.event("finished", `wsl/${id}`, data);
  };
  const rows = async () => (await running.readOverview!("herdr:wsl:t1"))!.rows.map(({ state, trouble, name, gone, resumable }) => [state, trouble, name, gone, resumable].filter(Boolean));
  return { core, shell, running, end, rows };
}
const at = (id: string) => `herdr:wsl:${id}`;

it("tells workers a restart stopped or that crashed from those someone closed, by what herdr recorded, and opens their conversations again", async () => {
  const { core, running, end, rows } = await withWorkers();
  end("t7", "killed", { signal: 1 }); end("t8", "exited", { exit_code: 1 }); end("t9", "exited", { exit_code: 0 });
  end("t5", "stopped_by_restart"); end("t6", "stopped_by_restart");
  const questions = [["decide", "端口放开吗？"], ["decide", "出英文名？"]], done = ["done", "选域名"];
  expect(await rows()).toEqual([...questions, ["stopped", "restart", "换图", [at("t5"), at("t6")], [at("t5"), at("t6")]], ["stopped", "crash", "自己崩掉的", [at("t8")], [at("t8")]], done]);
  await running.close();
  const again = await start(core), result = (await again.actOnOverview!(at("t1"), { action: "resume", gone: [at("t5"), at("t6")] }))!;
  expect(result).not.toHaveProperty("failed");
  const runs = core.calls.filter(([method]) => method === "terminal.run").map(([, params]) => params);
  expect(runs.map(({ argv, cwd, keep, name, on }) => ({ argv, cwd, keep, name, on }))).toEqual([50, 60].map((pid, index) => ({
    argv: ["bash", "-lic", 'exec "$@"', "omb", "claude", "--dangerously-skip-permissions", "--resume", `aaaaaaaa-0000-4000-8000-0000000000${pid}`], cwd: "/repo", keep: false, name: `w-t${5 + index}`, on: "wsl",
  })));
  const [main, review] = result.overview.rows.filter(({ state }) => state === "review" || state === "doing").map(({ worker }) => core.terminals.find(({ address }) => at(address.slice(4)) === worker)!);
  expect(main!.labels).toMatchObject({ "herdr.space": "s", "herdr.title": "换图", "herdr.topic": "官网", "herdr.lead": "wsl/t1" });
  expect(review, "its review is one of its helpers again").toBeUndefined();
  expect(result.overview.rows.find(({ name }) => name === "换图")).toMatchObject({ helpers: 1 });
  expect(typed(core).at(-1)).toEqual(["wsl/t1", expect.stringMatching(/^<hc>用户在页面上恢复了这些停掉的工人：换图（n\d+）、评审：换图（n\d+）。/)]);
  expect(result.overview.rows.filter(({ state }) => state === "stopped").map(({ name }) => name)).toEqual(["自己崩掉的"]);
});

it("opens a stopped worker's conversation on the model it was on, not the one it was started with", async () => {
  const { core, running, end } = await withWorkers();
  await running.close();
  const again = await start(core, [], { model: "claude-fable-5-2", name: "Fable 5.2", effort: "medium", at: Date.now() });
  core.find({ terminal: "wsl/t5" }).labels!["herdr.model"] = `claude-opus-5-6 high 9 ${Date.now() + 1}`;
  core.event("labels", "wsl/t5", { record: core.find({ terminal: "wsl/t5" }) });
  end("t5", "stopped_by_restart"); end("t6", "stopped_by_restart");
  await again.actOnOverview!(at("t1"), { action: "resume", gone: [at("t5"), at("t6")] });
  const runs = core.calls.filter(([method]) => method === "terminal.run").map(([, params]) => params as { argv: string[]; labels: Record<string, string> });
  expect(runs.map(({ argv }) => argv.slice(6, -2))).toEqual([["--model", "claude-opus-5-6", "--effort", "high"], ["--model", "claude-fable-5-2", "--effort", "medium"]]);
  expect(runs[0]!.labels, "what was picked for the old terminal is in how the new one is started").not.toHaveProperty("herdr.model");
});

it("opens a conversation once though the computer and the phone ask at the same time, and types nothing into a coordinator's empty shell", async () => {
  const { core, running, end } = await withWorkers();
  end("t5", "stopped_by_restart"); end("t6", "stopped_by_restart");
  Object.assign(core.find({ terminal: "wsl/t1" }), { status: null });
  core.event("status", "wsl/t1", { status: null });
  await vi.advanceTimersByTimeAsync(10);
  const before = typed(core).length, ask = () => running.actOnOverview!(at("t1"), { action: "resume", gone: [at("t5"), at("t6")] });
  const [first, second] = await Promise.all([ask(), ask()]);
  expect(core.calls.filter(([method]) => method === "terminal.run")).toHaveLength(2);
  expect([first!.untold, second!.untold, first!.failed, second!.failed]).toEqual([true, undefined, undefined, undefined]);
  expect(typed(core)).toHaveLength(before);
});

it("puts what a stopped worker had started under it, and leaves alone what an open one did", async () => {
  const { core, running, end } = await withWorkers();
  Object.assign(core.find({ terminal: "wsl/t6" }), { parent: "wsl/t5", labels: { "herdr.space": "s", "herdr.title": "自己开的" } });
  Object.assign(core.find({ terminal: "wsl/t8" }), { parent: "wsl/t7" });
  core.event("labels", "wsl/t6", { record: core.find({ terminal: "wsl/t6" }) }); core.event("labels", "wsl/t8", { record: core.find({ terminal: "wsl/t8" }) });
  end("t5", "stopped_by_restart"); end("t6", "stopped_by_restart"); end("t8", "exited", { exit_code: 1 });
  const stopped = (await running.readOverview!(at("t1")))!.rows.filter(({ state }) => state === "stopped");
  expect(stopped.map(({ name, gone, helpers }) => [name, gone, helpers])).toEqual([["换图", [at("t5"), at("t6")], 1]]);
  await running.actOnOverview!(at("t1"), { action: "resume", gone: stopped[0]!.resumable! });
  const [main, own] = core.terminals.filter(({ address }) => address.startsWith("wsl/n"));
  expect([main!.labels!["herdr.lead"], own!.labels!["herdr.lead"]]).toEqual(["wsl/t1", main!.address]);
});

it("does not open a conversation that is open elsewhere, nor one it has no record of, and says so", async () => {
  const { core, running, end } = await withWorkers();
  end("t5", "stopped_by_restart");
  core.talks[10] = core.talks[50]!;
  expect(await running.actOnOverview!(at("t1"), { action: "resume", gone: [at("t5"), at("t7")] })).toMatchObject({ failed: [{ id: at("t5"), reason: "这段对话已经在别的终端里开着。" }] });
  expect(core.calls.filter(([method]) => method === "terminal.run")).toEqual([]);
});

it("puts stopped workers and an earlier coordinator's list out of sight, and back", async () => {
  const { core, shell, running, end, rows } = await withWorkers(), act = async (request: Parameters<NonNullable<typeof running.actOnOverview>>[1]) => (await running.actOnOverview!(at("t1"), request))!.overview;
  end("t5", "stopped_by_restart"); end("t8", "stopped_by_restart");
  expect((await act({ action: "putAway", gone: [at("t8"), at("t7")] })).putAway).toBeDefined();
  expect((await rows()).filter(([state]) => state === "stopped").map(([, , name]) => name)).toEqual(["换图"]);
  expect((await act({ action: "putBack" })).putAway).toBeUndefined();
  expect((await rows()).filter(([state]) => state === "stopped")).toHaveLength(2);

  Object.assign(core.find({ terminal: "wsl/t1" }).labels!, { "herdr.leads-since": String(Date.now() + 1) });
  core.event("labels", "wsl/t1", { record: core.find({ terminal: "wsl/t1" }) });
  await vi.advanceTimersByTimeAsync(10);
  const before = await running.readOverview!(at("t1"));
  expect(before!.rows.every(({ state }) => state === "doing")).toBe(true);
  expect(before!.leftover!.rows.map(({ name }) => name)).toEqual(["端口放开吗？", "出英文名？", "换图", "自己崩掉的", "选域名"]);
  const away = await act({ action: "putAway" });
  expect(away).not.toHaveProperty("leftover");
  expect(shell.moved).toEqual([`s||.${Date.parse(away.putAway!)}`]);
  expect((await act({ action: "putBack" })).leftover!.rows).toHaveLength(5);
  expect(shell.moved.at(-1)).toBe(`s|.${Date.parse(away.putAway!)}|`);
});

it("shows the jobs of a space registered for them, and says so when they cannot be read", async () => {
  const { shell, running } = await withWorkers(), overview = () => running.readOverview!(at("t1"));
  expect(await overview()).not.toHaveProperty("items");
  shell.items = JSON.stringify({ items: [] });
  expect(await overview()).toMatchObject({ items: [] });
  shell.items = "{";
  const unread = (await overview())!;
  expect(unread).toMatchObject({ itemsUnread: true });
  expect(unread).not.toHaveProperty("items");
  expect(unread, "questions can still be answered").not.toHaveProperty("unread");
  expect(unread.rows.length, "the list still stands").toBeGreaterThan(0);
});

/** A job of the flow at its first step, which the worker t5 has. */
const JOB = {
  id: "W1", title: "换图", topic: "官网", kind: "ui", state: "writing", goal: "换", dirs: ["src/"], keep: "别的", accept: "换了", textOnly: false, skills: [], docs: [], writer: "claude", round: 0, cap: 2,
  runs: [{ n: 1, role: "write", engine: "claude", terminal: "t5", state: "running", at: 1 }], reviews: [], history: [{ at: 1, state: "writing" }], createdAt: 1, updatedAt: 1,
};
async function withJob(more: object = {}) {
  const setup = await withWorkers(), { core, shell, running } = setup;
  shell.items = JSON.stringify({ items: [{ ...JOB, ...more }] });
  for (const [id, ticket] of [["t5", "W1.1"], ["t6", "W1.0"]] as const) { Object.assign(core.find({ terminal: `wsl/${id}` }).labels!, { "herdr.tickets": ticket }); core.event("labels", `wsl/${id}`, { record: core.find({ terminal: `wsl/${id}` }) }); }
  await vi.advanceTimersByTimeAsync(10);
  const job = async () => { const row = (await running.readOverview!(at("t1")))!.rows.find(({ item }) => item === "W1"); return row && [row.state, row.trouble, row.step, row.worker].filter(Boolean); };
  return { ...setup, job };
}

it("puts a job's worker that ended away and back, and takes the job up in the terminal that carries on with it", async () => {
  const { core, running, end, job } = await withJob();
  expect(await job()).toEqual(["doing", "do", at("t5")]);
  end("t5", "stopped_by_restart");
  expect(await job()).toEqual(["stopped", "restart", "do"]);
  await running.actOnOverview!(at("t1"), { action: "putAway", gone: [at("t5")] });
  expect(await job()).toBeUndefined();
  await running.actOnOverview!(at("t1"), { action: "putBack" });
  expect(await job()).toEqual(["stopped", "restart", "do"]);
  await running.actOnOverview!(at("t1"), { action: "resume", gone: [at("t5")] });
  const [opened] = core.terminals.filter(({ address }) => address.startsWith("wsl/n"));
  expect(await job()).toEqual(["doing", "do", at(opened!.address.slice(4))]);
});

it("keeps a stopped job in sight though the coordinator has written its list since", async () => {
  const { shell, end, job } = await withJob();
  end("t5", "stopped_by_restart");
  await vi.advanceTimersByTimeAsync(1_000);
  Object.assign(shell, { list: "- [排队] 换图 · #官网\n", writtenAt: Date.now() });
  expect(await job()).toEqual(["stopped", "restart", "do"]);
});

it("gives out only pictures that a job of the space names", async () => {
  const folder = join(dataDir, "shots"), at_ = (name: string) => join(folder, name), PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  mkdirSync(folder);
  for (const [name, bytes] of [["named.png", PNG], ["other.png", PNG], ["secret.png", Buffer.from("password")]] as const) writeFileSync(at_(name), bytes);
  const { shell, core, running } = await withJob({ report: { summary: "换好了", checks: [], decided: [], shots: [at_("named.png"), at_("secret.png"), at_("gone.png")], at: 1 } });
  const exec = core.answer["machine.exec"]!;
  core.answer["machine.exec"] = (params) => {
    const argv = params.argv as string[];
    if (argv[0] !== "stat" && !argv.includes(at_("named.png")) && !argv.includes(at_("secret.png"))) return exec(params);
    const { status, stdout } = spawnSync(argv[0]!, argv.slice(1));
    return { code: status, stdout: stdout.toString("base64") };
  };
  const read = (path: string, id = "t1") => running.readShot!(at(id), path);
  expect(await read(at_("named.png"))).toEqual({ bytes: PNG, mimeType: "image/png" });
  expect(await read(at_("other.png")), "a picture no job names").toBeUndefined();
  expect(await read(`${folder}/../shots/named.png`), "the same file by another path").toBeUndefined();
  expect(await read(at_("secret.png")), "named, and no picture").toBeUndefined();
  expect(await read(at_("gone.png")), "named, and no longer there").toBeUndefined();
  expect(await read(at_("named.png"), "t5"), "asked of a terminal that is no coordinator").toBeUndefined();
  shell.items = "{";
  expect(await read(at_("named.png")), "the jobs cannot be read").toBeUndefined();
});

it("goes by what the app sent for a question, keeps what was looked at, and reads what the list no longer holds", async () => {
  const { core, running } = await withWorkers(), overview = () => running.readOverview!(at("t1"));
  await running.send(at("t1"), { text: "答“端口放开吗？”：放开", about: { question: "端口放开吗？" } });
  expect((await overview())!.rows.filter(({ asks }) => asks).map(({ name, state }) => [name, state])).toEqual([["出英文名？", "decide"]]);
  core.answer["terminal.send"] = () => { throw new HerdrRpcError("unreachable", { kind: "unavailable" }); };
  const refused = running.send(at("t1"), { text: "答“出英文名？”：出", about: { question: "出英文名？" } }).catch(() => "refused");
  await vi.advanceTimersByTimeAsync(1_000);
  expect([await refused, (await overview())!.rows[0]!.name]).toEqual(["refused", "出英文名？"]);
  expect((await overview())!.rows.at(-1)).toMatchObject({ name: "选域名", at: "2026-12-26", fresh: true });
  expect((await running.actOnOverview!(at("t1"), { action: "seen", keys: ["done:unheard of"] }))!.overview.rows.at(-1), "it came after the person looked").toHaveProperty("fresh");
  expect((await running.actOnOverview!(at("t1"), { action: "seen", keys: [(await overview())!.rows.at(-1)!.key] }))!.overview.rows.at(-1)).not.toHaveProperty("fresh");
  expect(await running.readArchivedOverview!(at("t1"))).toEqual({ rows: [{ key: "archived:0", name: "老早的事", state: "done", at: "2026-12-20", topic: "官网" }], decisions: [] });
});

/** A coordinator at work, whose conversation takes in what was sent to it when the test says so, as Claude Code records it. */
async function atWork() {
  const setup = await withWorkers(), { core, shell, running } = setup;
  const turn = async (state: "working" | "idle") => { const status = { state, app: "claude-code" }; Object.assign(core.find({ terminal: "wsl/t1" }), { status, status_ms: Date.now() }); core.event("status", "wsl/t1", { status, status_ms: Date.now() }); await vi.advanceTimersByTimeAsync(10); };
  const step = (role: "user" | "tool", content: string, at = Date.now()) => { shell.steps.push({ index: shell.steps.length, role, summary: content, content, timestamp: new Date(at).toISOString() }); };
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const write = (list: string) => { shell.list = list; shell.writtenAt = Date.now(); };
  const answer = async (question: string, words: string, writtenAt?: string) => { const sent = running.send(at("t1"), { text: `答“${question}”：${words}`, about: { question, ...(writtenAt ? { writtenAt } : {}) } }).then(({ ok }) => ok, ({ message }: Error) => message); await later(10); return sent; };
  const seen = async () => { const { rows, answered = [] } = (await running.readOverview!(at("t1")))!; return { asked: rows.filter(({ asks }) => asks).map(({ name, undelivered }) => `${name}${undelivered ? "上次没送到" : ""}`), answered: answered.map(({ question, read }) => `${question}${read ? "已送到" : "排队中"}`) }; };
  await turn("working");
  return { ...setup, turn, step, later, write, answer, seen, sent: () => typed(core).filter(([, text]) => String(text).startsWith("答")) };
}
const [PORT, NAME] = ["端口放开吗？", "出英文名？"];

it("does not ask a question again because its coordinator wrote the list while the answer still waited to be read", async () => {
  const { step, later, write, answer, seen, sent } = await atWork();
  const sentAt = Date.now();
  await answer(PORT, "放开");
  await later(5_600);
  write(LIST);
  expect(await seen()).toEqual({ asked: [NAME], answered: [`${PORT}排队中`] });
  await answer(NAME, "出");
  await later(3_500);
  expect(await seen()).toEqual({ asked: [], answered: [`${PORT}排队中`, `${NAME}排队中`] });

  step("tool", "the list is written");
  step("user", `答“${PORT}”：放开`, sentAt);
  step("user", `答“${NAME}”：出`, sentAt + 5_700);
  expect(await seen()).toEqual({ asked: [], answered: [`${PORT}已送到`, `${NAME}已送到`] });
  await later(20_000);
  write(`- [等你定] ${NAME} · 换个问法`);
  expect(await seen(), "it asks again having read the answer").toEqual({ asked: [NAME], answered: [] });
  await answer(NAME, "出");
  expect(await seen(), "the same words are in the conversation from the first time").toEqual({ asked: [], answered: [`${NAME}排队中`] });
  step("user", `答“${NAME}”：出`);
  expect((await seen()).answered).toEqual([`${NAME}已送到`]);
  expect(sent()).toHaveLength(3);
});

it("takes one answer to a question, though two devices give theirs at once", async () => {
  const { answer, write, step, later, seen, sent } = await atWork();
  const [first, other, same] = await Promise.all([answer(PORT, "放开"), answer(PORT, "先别放开"), answer(PORT, "放开")]);
  expect([first, other, same]).toEqual([true, `这个问题已经答过了：答“${PORT}”：放开。这一条没有发送。`, true]);
  expect(sent()).toEqual([["wsl/t1", `答“${PORT}”：放开`]]);
  step("user", `答“${PORT}”：放开`);
  await later(1_000);
  write(`- [等你定] ${NAME}`);
  expect(await answer(PORT, "先别放开"), "from a page that has not seen the list since").toMatch(/^这个问题已经答过了/);
  expect(await seen()).toEqual({ asked: [NAME], answered: [] });
  expect(sent()).toHaveLength(1);
});

it("does not take an answer to a question as it was asked before for one to how it is asked now", async () => {
  const { answer, write, step, later, seen, sent, running } = await atWork();
  const before = (await running.readOverview!(at("t1")))!.writtenAt;
  await answer(PORT, "放开", before);
  step("user", `答“${PORT}”：放开`);
  await seen();
  await later(1_000);
  write(`- [等你定] ${PORT} · 只放开一个`);
  expect(await answer(PORT, "先别放开", before)).toMatch(/^这个问题已经答过了/);
  expect((await seen()).asked).toEqual([PORT]);
  expect(await answer(PORT, "先别放开", (await running.readOverview!(at("t1")))!.writtenAt)).toBe(true);
  expect(sent()).toHaveLength(2);
});

it("asks again for good when an answer never got to a coordinator, and holds none for sent that could not be noted", async () => {
  const { turn, step, later, answer, seen, sent } = await atWork();
  await turn("idle");
  await later(20_000);
  step("tool", "an earlier turn");
  await answer(PORT, "放开");
  expect(await seen()).toEqual({ asked: [NAME], answered: [`${PORT}排队中`] });
  await later(20_000);
  expect((await seen()).asked, "it rests, and the answer is not in its conversation").toEqual([`${PORT}上次没送到`, NAME]);
  await turn("working");
  expect((await seen()).asked, "it works on something else").toEqual([`${PORT}上次没送到`, NAME]);
  await answer(PORT, "放开");
  expect((await seen()).asked).toEqual([NAME]);
  expect(sent()).toHaveLength(2);

  const file = join(dataDir, "coordinator-desk.json");
  rmSync(file);
  mkdirSync(file);
  await answer(NAME, "出");
  expect((await seen()).asked).toEqual([NAME]);
  expect(sent()).toHaveLength(2);
  rmSync(file, { recursive: true });
  expect(await answer(NAME, "出")).toBe(true);
  expect(sent()).toHaveLength(3);
});

it("holds an answer for given while the terminal holds it back, and while the conversation cannot be read", async () => {
  const { core, shell, turn, step, later, write, answer, seen, sent } = await atWork();
  await turn("idle");
  await later(20_000);
  const deliver = core.answer["terminal.send"]!;
  core.answer["terminal.send"] = (params) => new Promise((resolve) => setTimeout(() => resolve(deliver(params)), 40_000));
  const first = answer(PORT, "放开");
  await later(15_000);
  expect((await seen()).asked).toEqual([NAME]);
  const second = answer(PORT, "放开");
  await later(27_000);
  expect((await seen()).asked, "it was only now delivered").toEqual([NAME]);
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(sent()).toHaveLength(1);

  write(LIST);
  shell.unreadable = true;
  step("user", `答“${PORT}”：放开`);
  await later(60_000);
  expect((await seen()).asked).toEqual([NAME]);
  shell.unreadable = false;
  expect((await seen()).answered).toEqual([`${PORT}已送到`]);
});

it("does not take what stood in the conversation before for a first answer", async () => {
  const { step, later, write, answer, seen } = await atWork();
  step("user", `答“${PORT}”：放开`);
  await later(1_000);
  write(LIST);
  await answer(PORT, "放开");
  expect((await seen()).answered).toEqual([`${PORT}排队中`]);
});

it("tells an answer from the same words given before, though it was not noted where those were read", async () => {
  const { core, shell, running, step, later, write, answer, seen } = await atWork();
  await answer(PORT, "放开");
  step("user", `答“${PORT}”：放开`);
  await seen();
  await running.close();
  const file = join(dataDir, "coordinator-desk.json");
  writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, "utf8")), (key, value) => (key === "step" ? undefined : value)));
  const again = await start(core, () => shell.steps);
  await later(1_000);
  write(LIST);
  const sent = again.send(at("t1"), { text: `答“${PORT}”：放开`, about: { question: PORT } });
  await later(10);
  expect(await sent).toMatchObject({ ok: true });
  expect((await again.readOverview!(at("t1")))!.answered).toEqual([{ question: PORT, text: `答“${PORT}”：放开` }]);
});

it("remembers through a restart that an answer was read, and asks again when it was lost", async () => {
  const { core, shell, running, turn, step, later, write, answer, seen } = await atWork();
  await answer(PORT, "放开");
  step("user", `答“${PORT}”：放开`);
  expect((await seen()).answered).toEqual([`${PORT}已送到`]);
  await answer(NAME, "出");
  await later(1_000);
  await turn("idle");
  await later(30_000);
  expect(await seen(), "it stopped, and the second answer is not in its conversation").toEqual({ asked: [`${NAME}上次没送到`], answered: [`${PORT}已送到`] });
  await running.close();
  shell.steps = [];
  const again = await start(core, () => shell.steps);
  write(LIST);
  expect((await again.readOverview!(at("t1")))!.rows.filter(({ asks }) => asks).map(({ name }) => name)).toEqual([PORT, NAME]);
});
