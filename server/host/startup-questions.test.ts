import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { STARTUP_SCREENS } from "../../shared/startup-screens.fixture.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import type { AgyDesktopAdapter } from "./adapters/agy-desktop.ts";
import { createClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import { createExternalAgentsHost } from "./external-agents-host.ts";
import { createHerdrClient, type HerdrTerminal } from "./herdr-client.ts";
import { createHerdrWorkspaceHost } from "./herdr-workspace.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const TEMPLATE_ARGV = ["sh", "-c", "bash -lic 'exec codex --no-daemon \"Read the brief\"'"];
const COORDINATOR = { "herdr.role": "coordinator", "herdr.space": "sp1", "herdr.engine": "codex" };
const doc = { spaces: [{ id: "sp1", name: "", folder: "/work/shop", tabs: [{ id: "tb1", name: "", root: { id: "tb1", type: "row", children: [{ id: "p1", type: "block", content: { terminal: "t1" } }] } }] }] };

/** A herdr-core with one terminal in space `sp1`. */
async function terminal(start: Partial<HerdrTerminal>, screen = "") {
  const core = { terminals: [{ address: "t1", state: "live", cwd: "/work/shop", ...start }] as HerdrTerminal[], screen, inputs: [] as unknown[], closed: [] as string[], doc: structuredClone(doc) as unknown, seq: 1 };
  const lines = new Set<(line: string) => void>();
  const answer = (method: string, params: Record<string, unknown>): unknown => {
    switch (method) {
      case "hello": return { generation: 1, version: "0.1.22", core: { id: "c", name: "c" }, framed: false, methods: [], features: [] };
      case "events.subscribe": return { seq: core.seq, terminals: core.terminals };
      case "terminal.read": return { text: core.screen, complete: true, how: "screen" };
      case "terminal.send": core.inputs.push(params.text); return { turn: 1 };
      case "terminal.keys": core.inputs.push(params.keys); return { turn: 1 };
      case "terminal.run": return core.terminals[core.terminals.push({ address: "t2", state: "live", ...params, template: (params.argv as string[])[0], argv: TEMPLATE_ARGV } as HerdrTerminal) - 1];
      case "terminal.rm": core.closed.push(String(params.terminal)); return { removed: params.terminal };
      case "doc.get": return { value: core.doc, version: 1 };
      case "doc.set": core.doc = params.value; return { version: 2 };
      case "machine.exec": return { code: 1, stdout: "" };
      default: return core.terminals.find(({ address }) => address === params.terminal) ?? {};
    }
  };
  const herdr = createHerdrClient({
    endpoint: { kind: "command", command: "fake", args: [], hostKind: "wsl-local" }, autoEnsureDaemon: false,
    openTransport: () => {
      let deliver = (_line: string) => {};
      return {
        writeLine: (line) => { const { id, method, params } = JSON.parse(line); queueMicrotask(() => deliver(JSON.stringify({ jsonrpc: "2.0", id, result: answer(method, params) }))); },
        onLine: (listener) => { deliver = listener; lines.add(listener); }, onClose: () => {}, close: () => {},
      };
    },
  });
  const dataDir = mkdtempSync(join(tmpdir(), "startup-"));
  const sessions = createClaudeCodexSessionsAdapter({ wslHomeDir: dataDir, winHomeDir: dataDir });
  const agy = { listAgents: async () => ({ connected: false, agents: [], projects: [] }), correlateWslCliSession: async () => null, close: async () => {} } as unknown as AgyDesktopAdapter;
  const host = createExternalAgentsHost({ herdr, agy, sessions, dataDir, pollMs: 0 });
  cleanups.push(() => removeTempDir(dataDir), () => host.close());
  await host.start();
  const event = (type: string, data: unknown) => { for (const deliver of lines) deliver(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { seq: ++core.seq, type, terminal: "t1", data } })); };
  return {
    core, host, herdr, event, agent: () => herdr.getAgent("t1")!,
    reports: (state: string) => event("status", { status: { app: "codex", state }, reported: true }),
    say: (text: string, force?: boolean) => host.send("herdr:wsl:t1", { text, ...(force ? { force } : {}) }),
  };
}

describe("an AI that asks something before it takes messages", () => {
  const CODEX = { template: "coordinator-codex", argv: TEMPLATE_ARGV, labels: COORDINATOR };

  it("shows as itself, waiting for the person, though Codex reports nothing", async () => {
    const { agent, reports } = await terminal(CODEX, STARTUP_SCREENS["codex-trust"]);
    expect(agent()).toMatchObject({ program: "codex", starting: true });
    await expect.poll(agent).toMatchObject({ attention: "blocked", statusMessage: "Folder access" });
    reports("idle");
    expect(agent()).toMatchObject({ attention: "idle" });
    expect(agent()).not.toHaveProperty("starting");
  });

  it.each([undefined, true])("takes no message as the answer, and says it was not sent (force: %s)", async (force) => {
    const { core, say } = await terminal(CODEX, STARTUP_SCREENS["codex-trust"]);
    for (const text of ["给网站加一个关于我们页面", "1", "y"]) await expect(say(text, force)).rejects.toMatchObject({ status: 409, message: "它还没开始工作，在等你先回答：“Folder access”。这句话没有发送。" });
    expect(core.inputs).toEqual([]);
  });

  it("takes an option's own words, as the phone sends them", async () => {
    const { core, say } = await terminal({ argv: ["claude"], status: { app: "claude-code", state: "blocked", kind: "permission", msg: "trust this folder" } }, STARTUP_SCREENS["claude-trust"]);
    await expect(say("我信任你，开始吧", true)).rejects.toMatchObject({ status: 409 });
    await say("Yes, I trust this folder", true);
    expect(core.inputs).toEqual([["Down", "Enter"]]);
  });

  it("keeps a message back while it loads, and sends it once it is ready", async () => {
    const { core, say, reports } = await terminal({ argv: ["codex"] }, "");
    const sent = say("你好");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(core.inputs).toEqual([]);
    reports("working");
    await sent;
    expect(core.inputs).toEqual(["你好"]);
  });

  it("takes messages where the program reports nothing, once its message box shows", async () => {
    const { core, say, agent } = await terminal({ argv: ["claude"] }, `${"─".repeat(60)}\n❯ \n${"─".repeat(60)}`);
    expect(agent()).toMatchObject({ starting: true });
    await expect.poll(agent, { timeout: 13_000, interval: 200 }).not.toHaveProperty("starting");
    await say("你好");
    expect(core.inputs).toEqual(["你好"]);
  }, 15_000);

  it("does not type into a sign-in that wants a code", async () => {
    const { core, say } = await terminal({ argv: ["agy"], status: { app: "antigravity", state: "blocked", kind: "auth", msg: "Sign in required" } }, "Paste the code:");
    await expect(say("你好", true)).rejects.toMatchObject({ status: 409 });
    expect(core.inputs).toEqual([]);
  });

  it("leaves a prompt of a running conversation to its own rules", async () => {
    const { core, say, agent } = await terminal({ argv: ["codex"], status: { app: "codex", state: "blocked", kind: "question" } }, "Enter a commit message:");
    expect(agent()).not.toHaveProperty("starting");
    await say("fix: typo", true);
    expect(core.inputs).toEqual(["fix: typo"]);
  });
});

describe("a coordinator whose AI has ended", () => {
  const SHELL = { argv: ["/bin/bash"], foreground: { pid: 7, name: "bash", argv: ["/bin/bash"], cwd: "/work/shop" }, labels: COORDINATOR };

  it("types no message into the shell left of it", async () => {
    const { core, say, agent } = await terminal(SHELL, "$ ");
    expect(agent()).toMatchObject({ program: "shell", canSend: false, canKeys: true, coordinatorEngine: "codex" });
    for (const force of [undefined, true]) await expect(say("rm 掉旧首页", force)).rejects.toMatchObject({ status: 409, message: "协调者没在运行，这句话没有发送。请先重新启动协调者。" });
    expect(core.inputs).toEqual([]);
  });

  it("stays listed once it exits, unlike any other terminal", async () => {
    const { event, host, core } = await terminal({ template: "coordinator-codex", argv: TEMPLATE_ARGV, labels: COORDINATOR });
    event("finished", { reason: "exited", exit_code: 0, finished_ms: 1 });
    expect((await host.list()).agents).toMatchObject([{ id: "herdr:wsl:t1", coordinator: true, attention: "finished", canSend: false }]);
    core.terminals[0]!.labels = {};
    event("created", { ...core.terminals[0], state: "finished" });
    expect((await host.list()).agents).toEqual([]);
  });

  it.each(["shell", "finished"])("is replaced in its space by a new one, and closed (%s)", async (left) => {
    const { core, herdr, event } = await terminal(SHELL);
    if (left === "finished") event("finished", { reason: "exited", exit_code: 0, finished_ms: 1 });
    const workspace = createHerdrWorkspaceHost({ herdrClient: herdr, rpcCall: herdr.rpcCall });
    const space = await workspace.createSpace({ machine: "wsl", cwd: "/work/shop", coordinator: "codex" });
    expect(space.id).toBe("wsl/sp1");
    expect(core.closed).toEqual(["t1"]);
    expect(herdr.getAgent("t2")).toMatchObject({ coordinator: true, coordinatorEngine: "codex", program: "codex" });
  });
});
