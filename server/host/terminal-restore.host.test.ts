import { mkdtempSync, rmSync } from "node:fs";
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
    boot: 1, seq: 1, resumes: true, claude: { argv: ["claude", "--dangerously-skip-permissions"], startedAt: created }, calls: [] as Array<[string, Record<string, unknown>]>, push: (_message: object) => {},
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
        return status ? [stat, `J ${JSON.stringify({ pid, sessionId: TALK, cwd: "/repo", procStart: String(core.boot), kind: "interactive", startedAt: core.claude.startedAt })}`, `X ${TALK}`,
          `A ${pid} ${Buffer.from(core.claude.argv.map((word) => `${word}\0`).join("")).toString("base64")} /repo`] : [stat, `T ${pid} 5 5`];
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
      if (core.resumes) { core.claude = { argv: String(params.text).split("command ")[1]!.split(" "), startedAt: Date.now() }; core.find(params).status = { state: "idle", app: "claude-code" }; core.event("status", String(params.terminal), { status: core.find(params).status }); }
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

async function start(core: ReturnType<typeof herdr>, steps: ExternalAgentStep[] = [], used?: ModelSeen) {
  const client = createHerdrClient({ endpoint: { kind: "socket", path: "x", hostKind: "win32-bridge" }, openTransport: core.openTransport });
  host = createExternalAgentsHost({
    herdr: client, dataDir, pollMs: 0, platform: "linux",
    agy: { close: async () => {}, listAgents: async () => ({ connected: false, agents: [], projects: [] }) } as unknown as AgyDesktopAdapter,
    sessions: { correlateTerminal: async () => (steps.length || used ? { program: "claude", sessionId: TALK, steps, used } : null), listAgents: async () => [] } as unknown as ClaudeCodexSessionsAdapter,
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
