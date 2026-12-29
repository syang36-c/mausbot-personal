import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import type { AgyDesktopAdapter } from "./adapters/agy-desktop.ts";
import { createClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import { createExternalAgentsHost } from "./external-agents-host.ts";
import { createHerdrClient, type HerdrTerminal } from "./herdr-client.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const LEAD = "herdr:wsl:t1", NEXT = "herdr:wsl:t9";
const ai = (address: string, app: string, state: string, more: Partial<HerdrTerminal> = {}): HerdrTerminal =>
  ({ address, state: "live", cwd: "/work/shop", argv: [app], turn: 3, status: { app, state }, ...more, labels: { "herdr.space": "sp1", ...more.labels } }) as HerdrTerminal;
const lead = (more: Partial<HerdrTerminal> = {}) => ai("t1", "claude", "idle", { ...more, labels: { "herdr.role": "coordinator", "herdr.engine": "claude", ...more.labels } });
const pane = (id: string) => ({ id: `tb-${id}`, name: "", root: { id: `tb-${id}`, type: "row", children: [{ id: `p-${id}`, type: "block", content: { terminal: id } }] } });

/** A herdr-core whose space `sp1` has coordinator t1, and the host over it. A terminal it starts is t9, a Codex still loading. */
async function space(...terminals: HerdrTerminal[]) {
  const core = { terminals, killed: [] as string[], sent: [] as [string, string][], closed: [] as string[], refuses: new Set<string>(), unkillable: false, said: "", seq: 1,
    doc: { spaces: [{ id: "sp1", name: "", folder: "/work/shop", tabs: [pane("t1")] }] } as { spaces: { id: string; name: string; folder: string; tabs: { root: unknown }[] }[] } };
  const lines = new Set<(line: string) => void>();
  const find = (address: unknown) => core.terminals.find((each) => each.address === address);
  const event = (terminal: string, type: string, data: unknown) => { for (const deliver of lines) deliver(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { seq: ++core.seq, type, terminal, data } })); };
  const answer = (method: string, params: Record<string, unknown>): unknown => {
    const terminal = find(params.terminal);
    switch (method) {
      case "hello": return { generation: 1, version: "0.1.22", core: { id: "c", name: "c" }, framed: false, methods: [], features: [] };
      case "events.subscribe": return { seq: core.seq, terminals: core.terminals };
      case "terminal.read": return { text: core.said, complete: true, how: "screen" };
      case "terminal.send":
        if (core.refuses.has(String(params.terminal))) throw new Error("its message box is taken");
        core.sent.push([String(params.terminal), String(params.text)]);
        return { turn: terminal?.turn ?? 0 };
      case "terminal.label": {
        const labels = { ...terminal!.labels, ...params.labels as Record<string, string> };
        terminal!.labels = Object.fromEntries(Object.entries(labels).filter(([, value]) => value));
        return terminal;
      }
      case "terminal.run":
        core.terminals.push({ address: "t9", state: "live", turn: 0, cwd: params.cwd, labels: params.labels, template: (params.argv as string[])[0], argv: ["sh", "-c", "exec codex"] } as HerdrTerminal);
        return find("t9");
      case "terminal.kill": if (core.unkillable) throw new Error("the machine did not answer"); core.killed.push(String(params.terminal)); Object.assign(terminal!, { state: "finished", reason: "killed", finished_ms: 1_800_000_000_000 }); event(String(params.terminal), "finished", terminal); return terminal;
      case "terminal.rm": core.closed.push(String(params.terminal)); core.terminals = core.terminals.filter((each) => each !== terminal); return { removed: params.terminal };
      case "doc.get": return { value: core.doc, version: 1 };
      case "doc.set": core.doc = params.value as typeof core.doc; return { version: 2 };
      case "machine.exec": return { code: 1, stdout: "" };
      default: return terminal ?? {};
    }
  };
  const herdr = createHerdrClient({
    endpoint: { kind: "command", command: "fake", args: [], hostKind: "wsl-local" }, autoEnsureDaemon: false,
    openTransport: () => {
      let deliver = (_line: string) => {};
      return {
        writeLine: (line) => {
          const { id, method, params } = JSON.parse(line);
          queueMicrotask(() => {
            try { deliver(JSON.stringify({ jsonrpc: "2.0", id, result: answer(method, params) })); }
            catch (error) { deliver(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: (error as Error).message, data: { kind: "busy" } } })); }
          });
        },
        onLine: (listener) => { deliver = listener; lines.add(listener); }, onClose: () => {}, close: () => {},
      };
    },
  });
  const dataDir = mkdtempSync(join(tmpdir(), "handover-"));
  const sessions = createClaudeCodexSessionsAdapter({ wslHomeDir: dataDir, winHomeDir: dataDir });
  const agy = { listAgents: async () => ({ connected: false, agents: [], projects: [] }), correlateWslCliSession: async () => null, close: async () => {} } as unknown as AgyDesktopAdapter;
  const host = createExternalAgentsHost({ herdr, agy, sessions, dataDir, pollMs: 0 });
  cleanups.push(() => removeTempDir(dataDir), () => host.close());
  await host.start();
  const change = (address: string, type: string, more: Partial<HerdrTerminal>, data: unknown = more) => { Object.assign(find(address)!, more); event(address, type, data); };
  return {
    core, host, agent: (id: string) => herdr.getAgent(id), labels: (address: string) => find(address)?.labels ?? {},
    told: (address: string) => core.sent.filter(([to]) => to === address).map(([, text]) => text),
    /** What herdr reports of a terminal: its state, and one more ended turn when it stops. */
    reports: (address: string, state: string, ended = false) => {
      const turn = (find(address)!.turn ?? 0) + Number(ended), status = { app: address === "t9" ? "codex" : "claude", state };
      if (ended) change(address, "turn", { turn });
      change(address, "status", { status, reported: true });
    },
    label: (address: string, labels: Record<string, string>) => change(address, "labels", { labels: { ...find(address)!.labels, ...labels } }),
    foreground: (address: string, argv: string[]) => { const foreground = { pid: 7, name: argv[0]!, argv, cwd: "/work/shop" }; change(address, "foreground", { foreground }, foreground); },
    exits: (address: string) => change(address, "finished", { state: "finished", reason: "exited" } as Partial<HerdrTerminal>),
  };
}
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

it("hands a space to another AI once that one has checked, with the workers, and stops the former one", async () => {
  const s = await space(lead({ labels: { "herdr.title": "小店" } }), ai("t7", "claude", "working"), ai("t2", "codex", "working", { parent: "t1" }), ai("t3", "codex", "idle", { parent: "t1" }), ai("t4", "codex", "idle", { parent: "t2" }));
  await s.host.handOver!(LEAD, { coordinator: "codex", model: "gpt-6.3-astra", effort: "high" });
  expect(s.agent(NEXT)).toMatchObject({ successorOf: LEAD, space: "wsl/sp1", chosenModel: { model: "gpt-6.3-astra", effort: "high" } });
  expect(s.agent(NEXT)).not.toHaveProperty("coordinator");
  s.foreground("t9", ["bash", "-lic", "exec codex"]);
  await quiet();
  expect([s.core.sent, s.core.closed]).toEqual([[], []]);

  s.foreground("t9", ["codex"]);
  s.reports("t9", "idle");
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  expect(s.told("t9")[0]).toContain("herdr.handover=ready");
  s.reports("t9", "working");
  await quiet();
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
  expect([s.told("t1"), s.told("t2")]).toEqual([[], []]);

  s.label("t9", { "herdr.handover": "ready" });
  await quiet();
  expect(s.told("t9")).toHaveLength(1);
  s.reports("t9", "idle", true);
  await expect.poll(() => s.told("t9")).toHaveLength(2);
  expect(s.told("t9")[1]).toContain("t2");
  await expect.poll(() => s.labels("t9")).not.toHaveProperty("herdr.replaces");
  expect(s.agent(NEXT)).toMatchObject({ coordinator: true, coordinatorEngine: "codex", title: "小店", named: true, formers: [{ id: LEAD, program: "claude", endedAt: expect.any(String) }] });
  expect(s.agent(NEXT)).not.toHaveProperty("successorOf");
  expect(s.agent(LEAD)).toMatchObject({ attention: "finished" });
  expect(JSON.stringify(s.core.doc.spaces[0]!.tabs)).toContain('"terminal":"t9"');
  expect(JSON.stringify(s.core.doc.spaces[0]!.tabs)).not.toContain('"terminal":"t1"');
  expect(s.agent(LEAD)).not.toHaveProperty("coordinator");
  expect(["t2", "t3", "t4"].map((each) => s.agent(`herdr:wsl:${each}`)!.parent)).toEqual([NEXT, NEXT, "herdr:wsl:t2"]);
  expect(s.told("t1")).toEqual([]);
  expect(s.told("t7")).toEqual([]);
  expect(s.agent("herdr:wsl:t7")).not.toHaveProperty("parent");
  expect(s.told("t2")).toEqual([expect.stringMatching(/^<hc from="t9"[^>]*>.*<\/hc>$/s)]);
  expect(s.told("t3")).toEqual([]);
  expect(s.labels("t9")).not.toHaveProperty("herdr.handover");
  expect([s.core.killed, s.core.closed]).toEqual([["t1"], []]);
});

it("keeps the coordinator there is when the other one ends before it has checked, and says why", async () => {
  const s = await space(lead());
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.core.said = "bash: codex: command not found";
  s.exits("t9");
  await expect.poll(() => s.agent(LEAD)?.handoverFailed).toContain("codex: command not found");
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
  expect([s.core.sent, s.core.closed]).toEqual([[], ["t9"]]);
  await s.host.endHandover!(LEAD);
  expect(s.agent(LEAD)).not.toHaveProperty("handoverFailed");
});

it("keeps the coordinator there is when the other one stops without taking over", async () => {
  const s = await space(lead());
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.reports("t9", "idle");
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  s.reports("t9", "working");
  s.reports("t9", "idle", true);
  await expect.poll(() => s.agent(LEAD)?.handoverFailed).toBe("它没有做完准备，也没说为什么。");
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
  await expect.poll(() => s.core.closed).toEqual(["t9"]);
});

it("hands a space to a terminal that is already in it, after what that one is doing", async () => {
  const s = await space(lead(), ai("t5", "claude", "working"), ai("t6", "claude", "idle", { labels: { "herdr.space": "sp2" } }));
  await expect(s.host.handOver!(LEAD, { agentId: "herdr:wsl:t6" })).rejects.toMatchObject({ status: 409 });
  await s.host.handOver!(LEAD, { agentId: "herdr:wsl:t5" });
  await expect(s.host.handOver!(LEAD, { coordinator: "codex" })).rejects.toMatchObject({ status: 409 });
  await quiet();
  expect(s.told("t5")).toEqual([]);
  s.reports("t5", "idle", true);
  await expect.poll(() => s.told("t5")).toHaveLength(1);
  await quiet();
  expect(s.agent(LEAD)).not.toHaveProperty("handoverFailed");
  s.label("t5", { "herdr.handover": "ready" });
  await expect.poll(() => s.agent("herdr:wsl:t5")).toMatchObject({ coordinator: true });
});

it("goes on with a handover it finds at its start, and tells the new coordinator which worker did not hear of it", async () => {
  const s = await space(lead(), ai("t2", "codex", "working", { parent: "t1" }), ai("t9", "codex", "idle", { labels: { "herdr.role": "successor", "herdr.replaces": "wsl/t1" } }));
  s.core.refuses.add("t2");
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  s.label("t9", { "herdr.handover": "ready" });
  await expect.poll(() => s.told("t9")).toHaveLength(2);
  expect(s.told("t9")[1]).toContain("t2 没收到");
});

it("waits for the coordinator to end its own turn, unless it is to be replaced at once", async () => {
  const s = await space(lead({ status: { app: "claude", state: "working" } }));
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.reports("t9", "idle");
  await quiet();
  expect(s.told("t9")).toEqual([]);
  s.reports("t1", "idle", true);
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  s.reports("t1", "blocked");
  s.label("t9", { "herdr.handover": "ready" });
  await quiet();
  expect(s.core.killed).toEqual([]);
  s.reports("t1", "idle", true);
  await expect.poll(() => s.core.killed).toEqual(["t1"]);

  const now = await space(lead({ status: { app: "claude", state: "working" } }));
  await now.host.handOver!(LEAD, { coordinator: "codex", now: true });
  expect(now.agent(NEXT)).toMatchObject({ successorOf: LEAD, takesOverAtOnce: true });
  now.reports("t9", "idle");
  await expect.poll(() => now.told("t9")).toHaveLength(1);
  now.label("t9", { "herdr.handover": "ready" });
  await expect.poll(() => now.core.killed).toEqual(["t1"]);
});

it("tries again to tell one that is up but does not take messages yet", async () => {
  const s = await space(lead());
  s.core.refuses.add("t9");
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.reports("t9", "idle");
  await quiet();
  expect(s.agent(LEAD)).not.toHaveProperty("handoverFailed");
  s.core.refuses.delete("t9");
  await expect.poll(() => s.told("t9"), { timeout: 5_000 }).toHaveLength(1);
}, 10_000);

it("finishes a handover a restart cut short, without losing what the former one said", async () => {
  const s = await space(lead(), ai("t2", "codex", "idle", { parent: "t1" }), ai("t9", "codex", "idle", { labels: { "herdr.role": "coordinator", "herdr.replaces": "wsl/t1" } }));
  await expect.poll(() => s.labels("t9")).not.toHaveProperty("herdr.replaces");
  expect(s.core.killed).toEqual(["t1"]);
  expect(s.agent("herdr:wsl:t2")).toMatchObject({ parent: NEXT });
  expect(s.agent(NEXT)!.formers).toMatchObject([{ id: LEAD }]);
});

it("keeps the former coordinator when the new one ended while a restart cut the handover short", async () => {
  const s = await space(lead(), ai("t9", "codex", "idle", { state: "finished", reason: "exited", labels: { "herdr.role": "coordinator", "herdr.replaces": "wsl/t1" } }));
  await expect.poll(() => s.agent(LEAD)?.handoverFailed).toBeTruthy();
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
  expect(s.agent(NEXT)?.coordinator).toBeUndefined();
  expect(s.core.killed).toEqual([]);
});

it("tells a busy worker where to report once, also when a restart cut that short", async () => {
  const s = await space(lead({ state: "finished", reason: "killed", labels: { "herdr.role": "former" } }), ai("t2", "codex", "working", { parent: "t1", labels: { "herdr.lead": "wsl/t9" } }), ai("t3", "codex", "working", { parent: "t1" }),
    ai("t9", "codex", "idle", { labels: { "herdr.role": "coordinator", "herdr.replaces": "wsl/t1" } }));
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  expect(s.told("t9")[0]).toContain("t2、t3");
  expect([s.told("t2").length, s.told("t3").length]).toEqual([0, 1]);
});

it("does not call a handover done while the former one runs on or the new one has not been told", async () => {
  const s = await space(lead(), ai("t2", "codex", "working", { parent: "t1" }), ai("t9", "codex", "blocked", { labels: { "herdr.role": "coordinator", "herdr.replaces": "wsl/t1" } }));
  await expect.poll(() => JSON.stringify(s.core.doc.spaces[0]!.tabs)).toContain('"terminal":"t9"');
  expect(s.told("t2")).toHaveLength(1);
  await quiet();
  expect(s.core.killed).toEqual([]);
  expect(s.told("t9")).toEqual([]);
  expect(s.labels("t9")).toHaveProperty("herdr.replaces");
  s.reports("t9", "idle", true);
  await expect.poll(() => s.told("t9")).toHaveLength(1);
  expect(s.core.killed).toEqual(["t1"]);
  expect(s.told("t2")).toHaveLength(1);

  const stuck = await space(lead(), ai("t2", "codex", "working", { parent: "t1" }));
  stuck.core.unkillable = true;
  await stuck.host.handOver!(LEAD, { coordinator: "codex" });
  stuck.reports("t9", "idle");
  await expect.poll(() => stuck.told("t9")).toHaveLength(1);
  stuck.label("t9", { "herdr.handover": "ready" });
  await quiet();
  expect([stuck.told("t2").length, stuck.told("t9").length]).toEqual([1, 1]);
  stuck.core.unkillable = false;
  stuck.reports("t9", "idle", true);
  await expect.poll(() => stuck.told("t9")).toHaveLength(2);
  expect(stuck.told("t2")).toHaveLength(1);
});

it("asks one again to prepare when a restart came before the message went out", async () => {
  const s = await space(lead());
  s.core.refuses.add("t9");
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.reports("t9", "idle");
  await quiet();
  expect(s.labels("t9")["herdr.handover"]).toBeFalsy();
});

it("does not hand a space to a terminal that ends with its coordinator, however far down", async () => {
  const s = await space(lead(), ai("t2", "codex", "idle", { parent: "t1", die_with_parent: true }), ai("t5", "claude", "idle", { parent: "t2", die_with_parent: true }));
  await expect(s.host.handOver!(LEAD, { agentId: "herdr:wsl:t5" })).rejects.toMatchObject({ status: 409 });
});

it("lists the former coordinator whichever way its space was written down", async () => {
  const talk = JSON.stringify({ program: "claude", id: "one", cwd: "/work/shop" });
  const s = await space(lead({ state: "finished", reason: "killed", argv: ["bash"], status: undefined, labels: { "herdr.role": "former", "herdr.talk": talk } }), ai("t9", "codex", "idle", { labels: { "herdr.role": "coordinator", "herdr.space": "wsl/sp1" } }));
  expect(s.agent(NEXT)!.formers).toMatchObject([{ id: LEAD, program: "claude" }]);
});

it("gives a coordinator started in an ended one's place the workers of that one, and tells those at work", async () => {
  const s = await space(lead({ state: "finished", reason: "exited" }), ai("t2", "codex", "idle", { parent: "t1" }), ai("t3", "codex", "working", { parent: "t1" }));
  await s.host.createSpace!({ machine: "wsl", cwd: "/work/shop", coordinator: "codex" });
  expect(s.agent("herdr:wsl:t2")).toMatchObject({ parent: NEXT });
  expect([s.told("t2").length, s.told("t3").length]).toEqual([0, 1]);
});

it("hands the place of an ended coordinator to an open terminal, and starts no other meanwhile", async () => {
  const s = await space(lead({ state: "finished", reason: "exited" }), ai("t2", "codex", "working", { parent: "t1" }), ai("t5", "claude", "idle"));
  await s.host.handOver!(LEAD, { agentId: "herdr:wsl:t5" });
  await expect(s.host.createSpace!({ machine: "wsl", cwd: "/work/shop", coordinator: "codex" })).rejects.toMatchObject({ status: 409 });
  await expect(s.host.labelAgent!("herdr:wsl:t2", { labels: { "herdr.role": "coordinator" } })).rejects.toMatchObject({ status: 409 });
  await expect.poll(() => s.told("t5")).toHaveLength(1);
  expect(s.told("t5")[0]).toContain("它已经停下");
  expect(s.told("t5")[0]).not.toContain("还在当班");
  s.label("t5", { "herdr.handover": "ready" });
  await expect.poll(() => s.agent("herdr:wsl:t5")).toMatchObject({ coordinator: true });
  await expect.poll(() => s.told("t2")).toHaveLength(1);
  expect(s.core.killed).toEqual([]);
});

it("does not make or start a second coordinator beside the one a space has", async () => {
  const s = await space(lead(), ai("t5", "claude", "idle"));
  await expect(s.host.labelAgent!("herdr:wsl:t5", { labels: { "herdr.role": "coordinator" } })).rejects.toMatchObject({ status: 409 });
  await expect(s.host.spawn({ program: "codex", template: "coordinator-codex", space: "wsl/sp1" })).rejects.toMatchObject({ status: 409 });
  await s.host.labelAgent!(LEAD, { labels: { "herdr.role": "coordinator" } });
});

it("closes the terminal it opened when the person changes their mind, and leaves one that was there open", async () => {
  const s = await space(lead(), ai("t5", "claude", "idle"));
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  await s.host.endHandover!(LEAD);
  expect(s.core.closed).toEqual(["t9"]);
  await s.host.handOver!(LEAD, { agentId: "herdr:wsl:t5" });
  await s.host.endHandover!(LEAD);
  expect(s.core.closed).toEqual(["t9"]);
  expect(s.agent("herdr:wsl:t5")).not.toHaveProperty("successorOf");
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
});

it("starts one coordinator for a space however often it is asked at once", async () => {
  const s = await space(ai("t1", "claude", "idle"));
  await Promise.all(["codex", "claude"].map((coordinator) => s.host.createSpace!({ machine: "wsl", cwd: "/work/shop", coordinator: coordinator as "codex" })));
  expect(s.core.terminals.filter(({ labels }) => labels?.["herdr.role"] === "coordinator")).toHaveLength(1);
});

it("does not overwrite ready when the successor labels ready before prepare returns", async () => {
  const s = await space(lead());
  await s.host.handOver!(LEAD, { coordinator: "codex" });
  s.label("t9", { "herdr.handover": "ready" });
  s.reports("t9", "idle");
  await expect.poll(() => s.agent(NEXT)).toMatchObject({ coordinator: true });
  expect(s.labels("t9")).not.toHaveProperty("herdr.handover-asked");
});

it("clears herdr.lead when a worker appointee takes over as coordinator", async () => {
  const s = await space(lead(), ai("t5", "claude", "idle", { parent: "t1", labels: { "herdr.lead": "wsl/t1" } }));
  await s.host.handOver!(LEAD, { agentId: "herdr:wsl:t5" });
  await expect.poll(() => s.told("t5")).toHaveLength(1);
  s.label("t5", { "herdr.handover": "ready" });
  await expect.poll(() => s.agent("herdr:wsl:t5")).toMatchObject({ coordinator: true });
  await expect.poll(() => s.labels("t5")).not.toHaveProperty("herdr.replaces");
  expect(s.labels("t5")).not.toHaveProperty("herdr.lead");
});

it("cancels an orphan handover by nextId and blocks a second coordinator while handover is active", async () => {
  const s = await space(ai("t9", "codex", "idle", { labels: { "herdr.role": "successor", "herdr.replaces": "wsl/t1" } }), ai("t5", "claude", "idle"));
  await expect(s.host.labelAgent!("herdr:wsl:t5", { labels: { "herdr.role": "coordinator" } })).rejects.toMatchObject({ status: 409 });
  await expect(s.host.spawn({ program: "codex", template: "coordinator-codex", space: "wsl/sp1" })).rejects.toMatchObject({ status: 409 });
  await s.host.endHandover!(NEXT);
  expect(s.core.closed).toEqual(["t9"]);
});

it("fails instead of promoting a finished successor even when the old coordinator is already stopped", async () => {
  const s = await space(
    lead({ state: "finished", reason: "exited" }),
    ai("t9", "codex", "idle", { state: "finished", reason: "exited", labels: { "herdr.role": "coordinator", "herdr.replaces": "wsl/t1" } }),
  );
  await expect.poll(() => s.agent(LEAD)?.handoverFailed).toBeTruthy();
  expect(s.agent(LEAD)).toMatchObject({ coordinator: true });
  expect(s.agent(NEXT)).not.toHaveProperty("coordinator");
});
