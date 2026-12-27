import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import type { HerdrChangeEvent, HerdrTerminal } from "./herdr-client.ts";
import { createTerminalRestore } from "./terminal-restore.ts";

const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
const PROMPT = "me@pc:~/repo$";
type Program = "claude" | "codex" | "antigravity";
const YOLO = "--dangerously-skip-permissions";

interface Process { ppid: number; start: number; argv: string[]; talk?: { program: Program; id: string; said?: boolean } }
interface Terminal { pid: number | null; created: number; screen: string; typed: number; keep: boolean; labels: Record<string, string>; turn: number; state: string }

/** A WSL machine and its herdr: what `terminal-restore` reads of it, and what it types and closes there. */
class Machine {
  boot = "boot1"; bootedAt = Date.now() - 3_600_000; pids = 1000; reachable = true; connected = true;
  processes = new Map<number, Process>(); terminals = new Map<string, Terminal>();
  typed: Array<[string, string]> = []; closed: string[] = [];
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
    this.terminals.set(id, { pid: this.spawn(1, ["/bin/bash"]), created: Date.now(), screen: PROMPT, typed: 0, keep: true, labels, turn: 0, state: "live" });
  }
  kids = (pid: number): number[] => [...this.processes].flatMap(([kid, { ppid }]) => (ppid === pid ? [kid] : []));
  front(id: string) { const pid = this.terminals.get(id)!.pid!; return this.kids(pid).at(-1) ?? pid; }
  /** The person, or a line typed for them, starts an agent at the prompt. */
  agent(id: string, program: Program, talk: string, argv: string[] = [{ claude: "claude", codex: "codex", antigravity: "agy" }[program], YOLO], said = true) {
    const terminal = this.terminals.get(id)!;
    terminal.typed++; terminal.turn++; terminal.screen = "full screen\nof an agent";
    this.spawn(terminal.pid!, argv, { program, id: talk, said });
  }
  /** Something ends and the prompt is back. */
  exits(id: string) {
    this.processes.delete(this.front(id));
    this.terminals.get(id)!.screen = `${PROMPT} claude\nbye\n${PROMPT}`;
  }
  /** herdr, or all of WSL, is lost: what ran is gone and nothing answers. */
  goes() { this.processes.clear(); for (const terminal of this.terminals.values()) terminal.pid = null; }
  /** Kept terminals come back as empty shells. `boot` for a new WSL, whose process ids start over. */
  comes({ boot = false } = {}) {
    if (boot) { this.boot += "+"; this.bootedAt = Date.now(); this.pids = 1000; }
    for (const terminal of this.terminals.values()) Object.assign(terminal, { pid: this.spawn(1, ["/bin/bash"]), screen: PROMPT, typed: 0 });
  }
  restarts(how?: { boot?: boolean }) { this.goes(); this.tell(); this.comes(how); this.tell(); }

  program(id: string) {
    const front = this.processes.get(this.front(id))?.argv[0]?.split("/").at(-1) ?? "";
    return { claude: "claude", codex: "codex", agy: "antigravity", bash: "shell", node: "node" }[front] ?? "shell";
  }
  records = () => [...this.terminals].filter(([, { state }]) => state !== "finished").map(([id, terminal]) => ({
    id, source: "herdr", machine: "wsl", program: this.program(id), title: id, attention: "idle", turn: terminal.turn, keep: terminal.keep,
    updatedAt: "", canSend: true, canKeys: true, canInterrupt: true, ...(terminal.labels["herdr.role"] ? { coordinator: true } : {}),
  }) as ExternalAgentRecord);
  tell(change: Partial<HerdrChangeEvent> = {}) { if (this.connected) this.listener({ agents: this.records(), ...change }); }

  facts(): string {
    const lines = [`B ${this.boot}`, `N ${Math.round(Date.now() / 1000)} ${(Date.now() - this.bootedAt) / 1000}`];
    for (const [pid, { ppid, start, argv, talk }] of this.processes) {
      lines.push(`S ${pid} (${argv[0]}) S ${ppid} ${Array.from({ length: 17 }, () => 0).join(" ")} ${start} 0`);
      if (!talk) continue;
      if (talk.program === "claude") {
        lines.push(`J ${JSON.stringify({ pid, sessionId: talk.id, cwd: "/repo", procStart: String(start), kind: "interactive" })}`);
        if (talk.said) lines.push(`X ${talk.id}`);
      } else if (talk.said) lines.push(`L /proc/${pid}/fd/9 /home/me/${talk.program === "codex" ? ".codex/thread-writer-locks" : ".gemini/antigravity-cli/presence"}/${talk.id}.lock`);
      lines.push(`A ${pid} ${Buffer.from(argv.map((arg) => `${arg}\0`).join("")).toString("base64")} /repo`);
    }
    // Left by an earlier boot, for a process id something else has now.
    lines.push(`J ${JSON.stringify({ pid: 1001, sessionId: B, cwd: "/repo", procStart: "1", kind: "interactive" })}`);
    for (const { pid, typed } of this.terminals.values()) if (pid) lines.push(`T ${pid} ${500 + typed} 500`);
    return lines.join("\n");
  }

  herdr = {
    isConnected: () => this.connected,
    getAgents: () => this.records(),
    getTerminal: (id: string) => {
      const terminal = this.terminals.get(id);
      return terminal ? { address: id, state: terminal.state, pid: terminal.pid, created_ms: terminal.created, keep: terminal.keep } as HerdrTerminal : null;
    },
    resolveTerminalAddress: (id: string) => `wsl/${id}`,
    readScreen: async (id: string) => ({ text: this.terminals.get(id)!.screen, complete: true, how: "screen" }),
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
      return { code: 0, stdout: Buffer.from(this.facts()).toString("base64") };
    },
  };
  close(id: string) { this.tell({ closingId: id }); this.terminals.delete(id); this.closed.push(id); this.tell({ removedId: id }); }
}

let dataDir = "", machine: Machine, running: Array<ReturnType<typeof createTerminalRestore>> = [];
const start = () => {
  const restore = createTerminalRestore({ dataDir, herdr: machine.herdr as never, changed: () => {} });
  running.push(restore);
  machine.connected = true;
  machine.listener = restore.changed;
  machine.tell();
  return restore;
};
const quit = () => { machine.connected = false; running.splice(0).forEach((restore) => restore.close()); };
const settle = (seconds = 60) => vi.advanceTimersByTimeAsync(seconds * 1000);
const line = (id: string, args = `claude ${YOLO} --resume`) => `cd /repo && command ${args} ${id}`;

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 26) }); dataDir = mkdtempSync(join(tmpdir(), "omb-terminal-restore-")); machine = new Machine(); });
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
  machine.terminals.get("t")!.screen = "";
  machine.spawn(machine.terminals.get("t")!.pid!, ["node"]);
  await settle(30);
  machine.reachable = true;
  await settle(70);
  expect(machine.typed).toEqual([]);
  machine.processes.delete(machine.front("t"));
  machine.terminals.get("t")!.screen = PROMPT;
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
  ["something was typed and run", (t: Terminal) => { t.typed = 1; t.screen = `${PROMPT} ls\na b\n${PROMPT}`; }],
  ["the screen was cleared after typing", (t: Terminal) => { t.typed = 1; }],
  ["a line is half typed", (t: Terminal) => { t.screen = `${PROMPT} git com`; }],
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
  machine.runs = (id) => { machine.terminals.get(id)!.screen = `${PROMPT} …\nNo conversation found\n${PROMPT}`; };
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
