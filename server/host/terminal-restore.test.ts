import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import type { Conversation } from "./agent-resume.ts";
import type { HerdrChangeEvent, HerdrTerminal } from "./herdr-client.ts";
import { createTerminalRestore } from "./terminal-restore.ts";

vi.mock("node:timers/promises", () => ({ setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)) }));

const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
type Program = "claude" | "codex" | "antigravity";
const YOLO = "--dangerously-skip-permissions";

interface Process { ppid: number; /** Of another process; its own when left out. */ group?: number; start: number; argv: string[]; talk?: { program: Program; id: string; said?: boolean } }
interface Terminal { pid: number | null; created: number; /** The shell has reached its prompt. */ ready: boolean; typed: number; keep: boolean; labels: Record<string, string>; turn: number; state: string }

/** A WSL machine and its herdr: what `terminal-restore` reads of it, and what it types and closes there. */
class Machine {
  boot = "boot1"; bootedAt = Date.now() - 3_600_000; pids = 1000; reachable = true; connected = true;
  processes = new Map<number, Process>(); terminals = new Map<string, Terminal>();
  typed: Array<[string, string]> = []; closed: string[] = [];
  /** The terminals the person put side by side. */
  split: string[] = [];
  /** What a line typed at a prompt does; by default the program it names takes the conversation up. */
  runs: (id: string, line: string) => void = (id, line) => {
    const program = line.includes("command codex") ? "codex" : line.includes("command agy") ? "antigravity" : "claude";
    this.agent(id, program, line.match(/[0-9a-f]{8}-[0-9a-f-]{27}/)![0], line.split("command ")[1]!.split(" "));
  };
  listener: (change: HerdrChangeEvent) => void = () => {};

  spawn(ppid: number, argv: string[], talk?: Process["talk"]) {
    this.processes.set(++this.pids, { ppid, start: Math.round((Date.now() - this.bootedAt) / 10), argv, talk });
    return this.pids;
  }
  open(id: string, labels: Record<string, string> = {}) {
    this.terminals.set(id, { pid: this.spawn(1, ["/bin/bash"]), created: Date.now(), ready: true, typed: 0, keep: true, labels, turn: 0, state: "live" });
  }
  kids = (pid: number): number[] => [...this.processes].flatMap(([kid, { ppid }]) => (ppid === pid ? [kid] : []));
  front(id: string) { const pid = this.terminals.get(id)!.pid!; return this.kids(pid).filter((kid) => this.processes.get(kid)!.group !== pid).at(-1) ?? pid; }
  /** The person, or a line typed for them, starts an agent at the prompt. */
  agent(id: string, program: Program, talk: string, argv: string[] = [{ claude: "claude", codex: "codex", antigravity: "agy" }[program], YOLO], said = true) {
    const terminal = this.terminals.get(id)!;
    terminal.typed++; terminal.turn++;
    this.spawn(terminal.pid!, argv, { program, id: talk, said });
  }
  /** A terminal started from a template: `sh -c` runs the agent, and is what herdr has in front. */
  template(id: string, talk: string, argv: string[], said = true) {
    this.open(id);
    const terminal = this.terminals.get(id)!, own = this.processes.get(terminal.pid!)!;
    Object.assign(own, { argv: ["sh", "-c", `bash -lic 'exec ${argv.join(" ")}'`] });
    Object.assign(terminal, { ready: false, turn: Number(said) });
    this.processes.get(this.spawn(terminal.pid!, argv, { program: "antigravity", id: talk, said }))!.group = terminal.pid!;
  }
  /** herdr puts a new shell where a kept terminal's own process was killed, in a while. */
  kills(pids: number[]) {
    for (const pid of pids) this.processes.delete(pid);
    for (const terminal of this.terminals.values()) if (terminal.keep && pids.includes(terminal.pid!)) {
      terminal.pid = null;
      setTimeout(() => { Object.assign(terminal, { pid: this.spawn(1, ["/bin/bash"]), ready: true, typed: 0 }); this.tell(); }, 2_500);
    }
    this.tell();
  }
  /** Something ends and the prompt is back. */
  exits(id: string) { this.processes.delete(this.front(id)); }
  /** herdr, or all of WSL, is lost: what ran is gone and nothing answers. */
  goes() { this.processes.clear(); for (const terminal of this.terminals.values()) terminal.pid = null; }
  /** Kept terminals come back as empty shells. `boot` for a new WSL, whose process ids start over. */
  comes({ boot = false } = {}) {
    if (boot) { this.boot += "+"; this.bootedAt = Date.now(); this.pids = 1000; }
    for (const terminal of this.terminals.values()) Object.assign(terminal, { pid: this.spawn(1, ["/bin/bash"]), ready: true, typed: 0 });
  }
  restarts(how?: { boot?: boolean }) { this.goes(); this.tell(); this.comes(how); this.tell(); }

  program(id: string) {
    const own = this.front(id), inside = this.kids(own).find((kid) => this.processes.get(kid)!.group === own);
    const front = this.processes.get(inside ?? own)?.argv[0]?.split("/").at(-1) ?? "";
    return { claude: "claude", codex: "codex", agy: "antigravity", bash: "shell", node: "node" }[front] ?? "shell";
  }
  records = () => [...this.terminals].filter(([, { state }]) => state !== "finished").map(([id, terminal]) => ({
    id, source: "herdr", machine: "wsl", program: this.program(id), title: id, attention: "idle", turn: terminal.turn, keep: terminal.keep,
    updatedAt: "", canSend: true, canKeys: true, canInterrupt: true, ...(terminal.labels["herdr.role"] ? { coordinator: true } : {}),
  }) as ExternalAgentRecord);
  tell(change: Partial<HerdrChangeEvent> = {}) { if (this.connected) this.listener({ agents: this.records(), ...change }); }

  facts(): string {
    const lines = [`B ${this.boot}`, `N ${Math.round(Date.now() / 1000)} ${(Date.now() - this.bootedAt) / 1000}`];
    for (const [pid, { ppid, group, start, argv, talk }] of this.processes) {
      const shell = [...this.terminals].find(([, terminal]) => terminal.pid === pid);
      lines.push(`S ${pid} (${argv[0]}) S ${ppid} ${group ?? pid} 0 0 ${shell ? this.front(shell[0]) : 0} ${"0 ".repeat(13)}${start} 0`);
      if (!talk) continue;
      if (talk.program === "claude") {
        lines.push(`J ${JSON.stringify({ pid, sessionId: talk.id, cwd: "/repo", procStart: String(start), kind: "interactive" })}`);
        if (talk.said) lines.push(`X ${talk.id}`);
      } else if (talk.said) lines.push(`L /proc/${pid}/fd/9 /home/me/${talk.program === "codex" ? ".codex/thread-writer-locks" : ".gemini/antigravity-cli/presence"}/${talk.id}.lock`);
      lines.push(`A ${pid} ${Buffer.from(argv.map((arg) => `${arg}\0`).join("")).toString("base64")} /repo`);
    }
    // Left by an earlier boot, for a process id something else has now.
    lines.push(`J ${JSON.stringify({ pid: 1001, sessionId: B, cwd: "/repo", procStart: "1", kind: "interactive" })}`);
    for (const [id, { pid, typed, ready }] of this.terminals) if (pid) lines.push(`T ${pid} ${500 + typed} 500 ${Number(ready && this.front(id) === pid)}`);
    return lines.join("\n");
  }

  herdr = {
    isConnected: () => this.connected,
    getAgents: () => this.records(),
    getAgent: (id: string) => this.records().find((agent) => agent.id === id) ?? null,
    labelAgent: async (id: string, { labels = {}, keep }: { labels?: Record<string, string>; keep?: boolean }) => { const terminal = this.terminals.get(id)!; Object.assign(terminal.labels, labels); if (keep !== undefined) terminal.keep = keep; this.tell(); return null; },
    getTerminal: (id: string) => {
      const terminal = this.terminals.get(id);
      const front = terminal?.pid ? this.processes.get(this.front(id)) : undefined;
      const foreground = terminal?.pid ? { pid: this.front(id), argv: front?.argv, cwd: "/repo" } : undefined, status = front?.argv[0] === "/bin/bash" ? null : { state: "idle" };
      return terminal ? { address: id, state: terminal.state, pid: terminal.pid, foreground, status, created_ms: terminal.created, keep: terminal.keep, labels: { ...terminal.labels } } as HerdrTerminal : null;
    },
    resolveTerminalAddress: (id: string) => `wsl/${id}`,
    send: async (id: string, { text }: { text: string }) => {
      this.typed.push([id, text]);
      this.terminals.get(id)!.typed++;
      this.runs(id, text);
      this.tell();
      return { ok: true };
    },
    closeAgent: async (id: string) => { this.close(id); return { ok: true, removed: id }; },
    rpcCall: async (method: string, params: Record<string, unknown>) => {
      expect([method, params.on]).toEqual(["machine.exec", "wsl"]);
      if (!this.reachable) throw new Error("unreachable");
      const [command, , ...killed] = params.argv as string[];
      if (command === "kill") { this.kills(killed.map(Number)); return { code: 0 }; }
      return { code: 0, stdout: Buffer.from(this.facts()).toString("base64") };
    },
  };
  close(id: string) { this.tell({ closingId: id }); this.terminals.delete(id); this.closed.push(id); this.tell({ removedId: id }); }
}

/** What each conversation ran on when it was lost. */
let models: Record<string, TerminalModelChoice> = {}, asked: Conversation[] = [];
let dataDir = "", machine: Machine, running: Array<ReturnType<typeof createTerminalRestore>> = [];
const start = () => {
  const restore = createTerminalRestore({ dataDir, herdr: machine.herdr as never, isInSplit: async (id) => machine.split.includes(id), runsOn: async (_agent, talk) => { asked.push(talk); return models[talk.id] ?? {}; }, changed: () => {} });
  running.push(restore);
  machine.connected = true;
  machine.listener = restore.changed;
  machine.tell();
  return restore;
};
const quit = () => { machine.connected = false; running.splice(0).forEach((restore) => restore.close()); };
const settle = (seconds = 60) => vi.advanceTimersByTimeAsync(seconds * 1000);
const line = (id: string, args = `claude ${YOLO} --resume`) => `cd /repo && command ${args} ${id}`;

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 26) }); dataDir = mkdtempSync(join(tmpdir(), "omb-terminal-restore-")); machine = new Machine(); models = {}; asked = []; });
afterEach(() => { quit(); vi.useRealTimers(); rmSync(dataDir, { recursive: true, force: true }); });

it.each([["herdr", false], ["WSL", true]])("takes the conversations up again after %s restarts, and closes the empty shells", async (_what, boot) => {
  for (const id of ["c", "x", "g", "empty"]) machine.open(id);
  machine.agent("c", "claude", A);
  machine.agent("x", "codex", B, ["/opt/codex", "--no-daemon", "--yolo", "say hi"]);
  machine.agent("g", "antigravity", A);
  start();
  await settle();
  machine.restarts({ boot });
  await settle();
  expect(machine.typed).toEqual([
    ["c", line(A)], ["x", line(B, "codex resume --no-daemon --yolo")], ["g", line(A, `agy ${YOLO} --conversation`)],
  ]);
  expect(machine.closed).toEqual(["empty"]);
  await settle(600);
  expect(machine.typed).toHaveLength(3);
});

it("takes each conversation up on the model it was changed to, and offers the same line when it cannot", async () => {
  models = { [A]: { model: "claude-opus-5-6", effort: "high" } };
  machine.open("t1");
  machine.agent("t1", "claude", A, ["claude", YOLO, "--model", "claude-fable-5-2"]);
  const restore = start(), startedAt = Date.now();
  await settle();
  machine.runs = () => {};
  machine.restarts();
  await settle();
  const resumed = line(A, `claude ${YOLO} --model claude-opus-5-6 --effort high --resume`);
  expect(machine.typed).toEqual([["t1", resumed]]);
  expect(restore.failure("t1")).toContain(resumed);
  expect(asked).toHaveLength(1);
  expect(Math.abs(asked[0]!.startedAt! - startedAt)).toBeLessThan(1_000);
});

describe("opening an Antigravity conversation again on another model", () => {
  const PICK = { model: "gemini-4-hydrogen", effort: "high" }, OLD = ["agy", YOLO, "--model", "gemini-helium", "--effort", "low"];
  const onPick = `cd /repo && command agy ${YOLO} --model gemini-4-hydrogen --effort high`;

  it.each([[true], [false]])("does it in its own terminal, with the options it had; keep: %s", async (keep) => {
    machine.open("t");
    machine.terminals.get("t")!.keep = keep;
    machine.agent("t", "antigravity", A, OLD);
    const restore = start();
    await settle();
    const done = restore.reopen("t", PICK, () => true);
    await settle(1);
    expect(restore.takenUp("t")).toMatchObject({ id: A, args: [YOLO, "--model", "gemini-4-hydrogen", "--effort", "high"] });
    await settle();
    await done;
    expect(machine.typed).toEqual([["t", `${onPick} --conversation ${A}`]]);
    expect(restore.takenUp("t")).toBeUndefined();
    await settle(600);
    expect(machine.terminals.get("t")!.keep).toBe(keep);
    expect([machine.typed.length, machine.closed, restore.failure("t")]).toEqual([1, [], undefined]);
  });

  it("only starts one again that nothing was said in", async () => {
    machine.open("t");
    machine.agent("t", "antigravity", A, OLD, false);
    machine.terminals.get("t")!.turn = 0;
    machine.runs = (id, text) => machine.agent(id, "antigravity", A, text.split("command ")[1]!.split(" "), false);
    const restore = start();
    await settle();
    const done = restore.reopen("t", PICK, () => true);
    await settle();
    await done;
    expect(machine.typed).toEqual([["t", onPick]]);
  });

  it.each([[true], [false]])("keeps what a template told it, which runs it in a shell of its own; anything said: %s", async (said) => {
    machine.template("t", A, [...OLD, "--agent", "space-coordinator"], said);
    if (!said) machine.runs = (id, text) => machine.agent(id, "antigravity", A, text.split("command ")[1]!.split(" "), false);
    const restore = start();
    await settle();
    const done = restore.reopen("t", PICK, () => true);
    await settle();
    await done;
    expect(machine.typed).toEqual([["t", `cd /repo && command agy ${YOLO} --agent space-coordinator --model gemini-4-hydrogen --effort high${said ? ` --conversation ${A}` : ""}`]]);
  });

  it("leaves the note of what is typed into the program a template started", async () => {
    machine.template("t", A, OLD);
    const { labels } = machine.terminals.get("t")!, typed = labels["herdr.typed"] = `${machine.front("t")} 5 0`;
    start();
    await settle();
    expect(labels["herdr.typed"]).toBe(typed);
  });

  it("goes on after a restart with what was picked for one a template started", async () => {
    machine.template("t", A, OLD);
    machine.terminals.get("t")!.labels["herdr.model-next"] = `gemini-4-hydrogen high ${machine.front("t")}`;
    start();
    await settle();
    machine.restarts();
    await settle();
    expect(machine.typed).toEqual([["t", `${onPick} --conversation ${A}`]]);
  });

  it("ends nothing when it cannot be told which conversation runs there", async () => {
    machine.open("t");
    machine.agent("t", "antigravity", A, OLD, false);
    const restore = start(), before = machine.front("t");
    await settle();
    await expect(restore.reopen("t", PICK, () => true)).rejects.toMatchObject({ status: 409 });
    expect([machine.front("t"), machine.typed]).toEqual([before, []]);
  });

  it("shows the line to run when its program does not come back", async () => {
    machine.open("t");
    machine.terminals.get("t")!.keep = false;
    machine.agent("t", "antigravity", A, OLD);
    const restore = start();
    await settle();
    machine.runs = () => {};
    const done = expect(restore.reopen("t", PICK, () => true)).rejects.toMatchObject({ status: 409 });
    await settle();
    await done;
    expect(restore.failure("t")).toContain(`${onPick} --conversation ${A}`);
    expect(machine.typed).toHaveLength(1);
    expect(machine.terminals.get("t")!.keep).toBe(false);
  });

  it("does not take a conversation suspended behind it for its own", async () => {
    machine.open("t");
    machine.agent("t", "antigravity", B, OLD);
    machine.agent("t", "antigravity", A, OLD, false);
    const restore = start(), before = machine.front("t");
    await settle();
    await expect(restore.reopen("t", PICK, () => true)).rejects.toMatchObject({ status: 409 });
    expect([machine.front("t"), machine.typed]).toEqual([before, []]);
  });

  it("gives back a terminal that is not kept after two changes in a row", async () => {
    machine.open("t");
    machine.terminals.get("t")!.keep = false;
    machine.agent("t", "antigravity", A, OLD);
    const restore = start();
    await settle();
    const done = restore.reopen("t", PICK, () => true).then(() => restore.reopen("t", { model: "gemini-helium" }, () => true));
    await settle();
    await done;
    await settle();
    expect([machine.typed.length, machine.terminals.get("t")!.keep]).toEqual([2, false]);
  });

  it("gives back a terminal that is not kept whose shell a person took over while the app was away", async () => {
    machine.open("t");
    machine.terminals.get("t")!.keep = false;
    machine.agent("t", "antigravity", A, OLD);
    const restore = start(), before = machine.terminals.get("t")!.pid;
    await settle();
    const kills = machine.kills.bind(machine);
    machine.kills = (pids) => { quit(); kills(pids); };
    const done = expect(restore.reopen("t", PICK, () => true)).rejects.toMatchObject({ status: 409 });
    await settle(30);
    await done;
    expect(machine.terminals.get("t")!.pid).not.toBe(before);
    start().typed("t", "echo dr");
    await settle(600);
    expect([machine.typed, machine.terminals.get("t")!.keep]).toEqual([[], false]);
  });

  it("ends nothing once it is no longer ready to be ended", async () => {
    machine.open("t");
    machine.terminals.get("t")!.keep = false;
    machine.agent("t", "antigravity", A, OLD);
    const restore = start(), before = machine.front("t");
    await settle();
    expect(await restore.reopen("t", PICK, () => false)).toBe(false);
    await settle();
    expect([machine.front("t"), machine.typed, machine.terminals.get("t")!.keep]).toEqual([before, [], false]);
  });

  it("types nothing into a program somebody started in the new shell first", async () => {
    machine.open("t");
    machine.agent("t", "antigravity", A, OLD);
    const restore = start();
    await settle();
    const kills = machine.kills.bind(machine), tell = machine.tell.bind(machine);
    machine.kills = (pids) => { kills(pids); machine.tell = (change) => { const pid = machine.terminals.get("t")!.pid; if (pid && !machine.kids(pid).length) machine.spawn(pid, ["node"]); tell(change); }; };
    const done = expect(restore.reopen("t", PICK, () => true)).rejects.toMatchObject({ status: 409 });
    await settle();
    await done;
    expect(machine.typed).toEqual([]);
  });

  /** The app ends `after` seconds into the change and is started again; the label is what the page left. */
  const endsAfter = async (after: number, said = true) => {
    machine.open("t");
    machine.terminals.get("t")!.keep = false;
    machine.agent("t", "antigravity", A, OLD, said);
    if (!said) machine.terminals.get("t")!.turn = 0;
    machine.terminals.get("t")!.labels["herdr.model-next"] = `gemini-4-hydrogen high ${machine.front("t")}`;
    const restore = start();
    await settle();
    void restore.reopen("t", PICK, () => true).catch(() => {});
    await settle(after);
    quit();
    await settle(10);
  };

  it.each([[true, `${onPick} --conversation ${A}`], [false, onPick]])("is finished by the next start when it ends in the middle; something was said: %s", async (said, line) => {
    machine.runs = (id, text) => machine.agent(id, "antigravity", A, text.split("command ")[1]!.split(" "), said);
    await endsAfter(1, said);
    expect(machine.typed).toEqual([]);
    start();
    await settle();
    expect(machine.typed).toEqual([["t", line]]);
    await settle(600);
    expect([machine.typed.length, machine.closed, machine.terminals.get("t")!.keep]).toEqual([1, [], false]);
  });

  it("is not typed a second time by the next start when the first came to nothing", async () => {
    machine.runs = () => { machine.terminals.get("t")!.typed = 0; };
    await endsAfter(4);
    expect(machine.typed).toHaveLength(1);
    const again = start();
    await settle(600);
    expect(machine.typed).toHaveLength(1);
    expect(again.failure("t")).toContain(`${onPick} --conversation ${A}`);
  });
});

it("adds no permission the conversation did not have", async () => {
  machine.open("t");
  machine.agent("t", "claude", A, ["claude", "--permission-mode", "plan"]);
  start();
  await settle();
  machine.restarts();
  await settle();
  expect(machine.typed).toEqual([["t", line(A, "claude --permission-mode plan --resume")]]);
});

it("does the same when it starts after WSL is back", async () => {
  machine.open("t"); machine.open("empty");
  machine.agent("t", "claude", A);
  start();
  await settle();
  quit();
  machine.restarts({ boot: true });
  await settle(3600);
  start();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[["t", line(A)]], ["empty"]]);
});

it("waits for a machine that does not answer yet, and for a shell that is still starting", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.reachable = false;
  machine.restarts({ boot: true });
  machine.terminals.get("t")!.ready = false;
  machine.spawn(machine.terminals.get("t")!.pid!, ["node"]);
  await settle(30);
  machine.reachable = true;
  await settle(70);
  expect(machine.typed).toEqual([]);
  machine.processes.delete(machine.front("t"));
  machine.terminals.get("t")!.ready = true;
  await settle(5);
  expect(machine.typed).toEqual([["t", line(A)]]);
});

it("restores through every restart, also one that comes before the last was dealt with, once each", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.restarts({ boot: true });
  machine.restarts({ boot: true });
  await settle();
  expect(machine.typed).toHaveLength(1);
  machine.restarts({ boot: true });
  await settle();
  machine.restarts();
  await settle();
  expect(machine.typed).toEqual(Array.from({ length: 3 }, () => ["t", line(A)]));
  expect(machine.closed).toEqual([]);
});

it("types nothing twice when it is itself restarted just after typing", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.runs = () => {};
  machine.restarts();
  await settle(5);
  expect(machine.typed).toHaveLength(1);
  quit();
  start();
  await settle(600);
  expect(machine.typed).toHaveLength(1);
});

it("types nothing twice when it ends while a line is still being typed", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.herdr.send = async (id, { text }) => { machine.typed.push([id, text]); return new Promise(() => {}); };
  machine.restarts();
  await settle(5);
  quit();
  start();
  await settle(600);
  expect(machine.typed).toHaveLength(1);
});

it("gives a program that starts slowly its time, and opens its conversation nowhere else meanwhile", async () => {
  for (const id of ["one", "two"]) { machine.open(id); machine.agent(id, "claude", A); }
  const restore = start();
  await settle();
  const resume = machine.runs;
  machine.runs = (id, text) => { setTimeout(() => { resume(id, text); machine.tell(); }, 20_000); };
  machine.restarts();
  await settle(10);
  machine.terminals.get("one")!.turn++;
  machine.tell();
  await settle(5);
  expect(restore.failure("one")).toBeUndefined();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[["one", line(A)]], ["two"]]);
  expect(restore.failure("one")).toBeUndefined();
});

it("leaves a terminal alone whose program the person ended, and does not bring that conversation back later", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.exits("t");
  machine.tell();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], []]);
  quit();
  start();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], []]);
  machine.restarts();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], ["t"]]);
});

it("restores a conversation that ended only because everything was going down", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.exits("t");
  machine.tell();
  await settle(5);
  machine.restarts({ boot: true });
  await settle();
  expect(machine.typed).toEqual([["t", line(A)]]);
});

it.each([
  ["something was typed", (t: Terminal) => { t.typed = 1; }],
  ["something runs", (t: Terminal) => { machine.spawn(t.pid!, ["node"]); }],
])("neither types into nor closes a shell in use: %s", async (_what, use) => {
  machine.open("t"); machine.open("empty");
  machine.agent("t", "claude", A);
  start();
  await settle();
  quit();
  machine.restarts();
  for (const id of ["t", "empty"]) use(machine.terminals.get(id)!);
  start();
  await settle(600);
  expect([machine.typed, machine.closed]).toEqual([[], []]);
});

it.each([["words", "echo dr"], ["a line of before", "\u0010"]])("neither types into nor closes a shell into which %s went in the app before it was looked at", async (_what, data) => {
  machine.open("t"); machine.open("empty");
  machine.agent("t", "claude", A);
  const restore = start();
  await settle();
  machine.restarts();
  for (const id of ["t", "empty"]) restore.typed(id, data);
  // The app itself is started again before it looked.
  quit();
  start();
  await settle(600);
  expect([machine.typed, machine.closed]).toEqual([[], []]);
});

it("does not take what was typed into a shell before WSL restarted for something typed into the one that has its process id now", async () => {
  machine.open("t");
  const restore = start(), { pid } = machine.terminals.get("t")!;
  restore.typed("t", "claude\r");
  machine.agent("t", "claude", A);
  machine.tell();
  await settle();
  machine.goes();
  machine.tell();
  machine.runs = () => {};
  machine.comes({ boot: true });
  expect(machine.terminals.get("t")!.pid).toBe(pid);
  machine.tell();
  await settle();
  expect(machine.typed).toEqual([["t", line(A)]]);
});

it("keeps the coordinator's terminal with its mark, with or without a conversation", async () => {
  const labels = { "herdr.role": "coordinator", "herdr.space": "s" };
  machine.open("lead", labels); machine.open("idle", labels);
  machine.agent("lead", "claude", A);
  start();
  await settle();
  machine.restarts();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[["lead", line(A)]], []]);
  for (const id of ["lead", "idle"]) expect(machine.terminals.get(id)!.labels).toEqual(labels);
});

it("does not open a conversation that is open elsewhere, in another terminal or outside herdr", async () => {
  machine.open("one"); machine.open("two"); machine.open("out");
  machine.agent("one", "claude", A); machine.agent("two", "claude", A); machine.agent("out", "codex", B);
  start();
  await settle();
  machine.goes();
  machine.comes();
  machine.spawn(1, ["codex"], { program: "codex", id: B, said: true });
  machine.tell();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[["one", line(A)]], ["two", "out"]]);
});

it("never brings back what the person closed, whether it was running then or not", async () => {
  for (const id of ["watched", "away", "failed"]) { machine.open(id); machine.agent(id, "claude", id === "away" ? B : A); }
  start();
  await settle();
  machine.close("watched");
  // Its machine was down when it was closed, so the terminal is still there afterwards.
  machine.goes();
  machine.tell({ closingId: "failed" });
  quit();
  machine.terminals.delete("away");
  machine.comes({ boot: true });
  start();
  await settle(600);
  expect(machine.typed).toEqual([]);
  expect(machine.terminals.size).toBe(0);
});

it("says so when a conversation cannot be taken up, and tries again only after the next restart", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  const restore = start();
  await settle();
  machine.runs = () => {};
  machine.restarts();
  await settle(10);
  expect(restore.failure("t")).toBeUndefined();
  await settle(600);
  expect(machine.typed).toHaveLength(1);
  expect(restore.failure("t")).toBe(`没能自动恢复这里原来的 Claude 对话。可以在这里自己运行：${line(A)}`);
  quit();
  const again = start();
  await settle();
  expect(again.failure("t")).toBe(restore.failure("t"));
  expect([machine.typed.length, machine.closed]).toEqual([1, []]);
  machine.restarts();
  await settle();
  expect(machine.typed).toHaveLength(2);
  machine.terminals.get("t")!.typed++;
  machine.tell();
  machine.terminals.get("t")!.turn++;
  machine.tell();
  await settle();
  expect(again.failure("t")).toBeUndefined();
});

it("says so, and keeps the terminal, when it never learned which conversation ran there", async () => {
  machine.open("t");
  machine.agent("t", "codex", A, ["codex"], false);
  const restore = start();
  await settle();
  machine.restarts();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], []]);
  expect(restore.failure("t")).toBe("重启前这里开着 Codex，但没有记到是哪段对话，不能自动恢复。可以在这里运行 codex resume 自己选。");
});

it("has nothing to restore of a Claude nobody said anything to", async () => {
  machine.open("t");
  machine.agent("t", "claude", A, ["claude"], false);
  start();
  await settle();
  machine.restarts();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], ["t"]]);
});

it("leaves an empty shell in the split the person put it in, through every restart", async () => {
  machine.open("beside");
  machine.open("alone");
  machine.split = ["beside"];
  start();
  await settle();
  machine.restarts();
  await settle();
  machine.restarts({ boot: true });
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], ["alone"]]);
});

it("closes an empty shell left by a restart it did not see, and never one the person just opened", async () => {
  machine.open("old");
  await settle(600);
  machine.restarts();
  machine.open("new");
  start();
  await settle(600);
  expect([machine.typed, machine.closed]).toEqual([[], ["old"]]);
});

it("follows a terminal to another conversation, and leaves terminals without keep alone", async () => {
  machine.open("t"); machine.open("loose");
  machine.terminals.get("loose")!.keep = false;
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.processes.get(machine.front("t"))!.talk!.id = B;
  machine.terminals.get("t")!.turn++;
  machine.tell();
  await settle();
  machine.restarts();
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[["t", line(B)]], []]);
});

it("leaves a shell alone in which something starts while the machine is on its way to say what runs", async () => {
  machine.open("t"); machine.open("empty");
  machine.agent("t", "claude", A);
  start();
  await settle();
  const { rpcCall } = machine.herdr;
  machine.herdr.rpcCall = async (name, params) => {
    const facts = await rpcCall(name, params), pids = (params.argv as string[]).slice(4), pid = Number(pids[0]);
    if (pids.length === 1 && !machine.kids(pid).length) machine.spawn(pid, ["python3"]);
    return facts;
  };
  machine.restarts();
  await settle(600);
  expect([machine.typed, machine.closed]).toEqual([[], []]);
});

it.each(["the first", "a later"])("forgets a closed terminal's conversation although %s look at it was still under way", async (which) => {
  machine.open("t");
  machine.agent("t", "claude", A);
  const { rpcCall } = machine.herdr;
  let answer = () => {};
  const hold = () => { machine.herdr.rpcCall = async (method, params) => { const facts = await rpcCall(method, params); await new Promise<void>((resolve) => { answer = resolve; }); return facts; }; };
  if (which === "the first") hold();
  start();
  await settle();
  if (which === "a later") { hold(); machine.terminals.get("t")!.turn++; machine.tell(); await settle(5); }
  machine.tell({ closingId: "t" });
  machine.herdr.rpcCall = rpcCall;
  answer();
  await settle(5);
  // Another look finds it still running: closing it takes its time, or failed.
  machine.terminals.get("t")!.turn++;
  machine.tell();
  await settle();
  machine.restarts({ boot: true });
  await settle();
  expect([machine.typed, machine.closed]).toEqual([[], ["t"]]);
});

it("restores what ran in front, not what was suspended behind it", async () => {
  machine.open("t");
  machine.agent("t", "claude", A);
  machine.agent("t", "claude", B);
  start();
  await settle();
  machine.restarts({ boot: true });
  await settle();
  expect(machine.typed).toEqual([["t", line(B)]]);
});

it("restores a conversation that was once being opened in a terminal gone since", async () => {
  machine.open("gone"); machine.open("t");
  machine.agent("gone", "claude", A);
  start();
  await settle();
  const { runs } = machine;
  machine.runs = () => {};
  machine.terminals.get("t")!.keep = false;
  machine.restarts();
  await settle(5);
  expect(machine.typed).toEqual([["gone", line(A)]]);
  quit();
  machine.terminals.delete("gone");
  machine.terminals.get("t")!.keep = true;
  machine.agent("t", "claude", A);
  machine.runs = runs;
  await settle(60);
  start();
  await settle();
  machine.restarts({ boot: true });
  await settle();
  expect([machine.typed.slice(1), machine.closed]).toEqual([[["t", line(A)]], []]);
});

it("opens a conversation nowhere else after its own restart while the first terminal still has time", async () => {
  for (const id of ["one", "two"]) { machine.open(id); machine.agent(id, "claude", A); }
  start();
  await settle();
  machine.runs = () => {};
  machine.herdr.closeAgent = async () => new Promise(() => {});
  machine.restarts();
  await settle(3);
  quit();
  start();
  await settle(600);
  expect(machine.typed).toEqual([["one", line(A)]]);
});

it("waits for the prompt of a shell that is slow to start", async () => {
  machine.open("t"); machine.open("empty");
  machine.agent("t", "claude", A);
  start();
  await settle();
  machine.goes();
  machine.comes();
  for (const terminal of machine.terminals.values()) terminal.ready = false;
  machine.tell();
  await settle(60);
  expect([machine.typed, machine.closed]).toEqual([[], []]);
  for (const terminal of machine.terminals.values()) terminal.ready = true;
  await settle(5);
  expect([machine.typed, machine.closed]).toEqual([[["t", line(A)]], ["empty"]]);
});

it("deals with the other terminals when one cannot be read, and with that one once it can", async () => {
  for (const id of ["stuck", "t", "empty"]) machine.open(id);
  machine.agent("stuck", "claude", B);
  machine.agent("t", "claude", A);
  start();
  await settle();
  const { rpcCall } = machine.herdr;
  machine.herdr.rpcCall = async (method, params) => { if ((params.argv as string[]).slice(4).join() === String(machine.terminals.get("stuck")!.pid)) throw new Error("machine.exec timed out"); return rpcCall(method, params); };
  machine.restarts();
  await settle(20);
  expect([machine.typed, machine.closed]).toEqual([[["t", line(A)]], ["empty"]]);
  machine.herdr.rpcCall = rpcCall;
  await settle();
  expect(machine.typed).toEqual([["t", line(A)], ["stuck", line(B)]]);
});
