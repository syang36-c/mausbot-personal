import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { createTerminalTalks } from "./terminal-talks.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Terminals of one folder on a WSL machine, each a `sh` whose child runs the agent. */
function machine(...programs: string[]) {
  const agents = programs.map((program, i): ExternalAgentRecord => ({
    id: `herdr:wsl:t${i}`, source: "herdr", machine: "wsl", program, title: "same", attention: "idle", cwd: "/repo", turn: 1, updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
  }));
  const locks = new Map<number, string>(), pids = agents.map((_, i) => 100 + i * 10);
  const rpcCall = vi.fn(async (_method: string, { argv }: { argv: string[] }) => {
    const roots = argv.slice(argv.indexOf("under") + 1).map(Number), stat = (pid: number, parent: number) => `S ${pid} (x) S ${parent} ${"0 ".repeat(17)}5 0`;
    const lines = ["B boot", "N 1000 100", ...roots.flatMap((pid) => [stat(pid, 1), stat(pid + 1, pid)])];
    for (const [pid, lock] of locks) lines.push(`L /proc/${pid}/fd/9 /home/me/${lock}.lock`);
    return { stdout: Buffer.from(lines.join("\n")).toString("base64") };
  });
  const herdr = { getAgents: () => agents, getTerminal: (id: string) => ({ pid: pids[agents.findIndex((agent) => agent.id === id)] }), resolveTerminalAddress: (id: string) => `wsl/${id.split(":")[2]}`, rpcCall };
  return { agents, locks, pids, rpcCall, talks: createTerminalTalks(herdr as unknown as HerdrClient) };
}
const AGY = ".gemini/antigravity-cli/presence", CODEX = ".codex/thread-writer-locks";

it("gives every terminal its own conversation from one question to the machine", async () => {
  const { agents, locks, rpcCall, talks } = machine("antigravity", "antigravity", "codex", "codex", "shell");
  locks.set(101, `${AGY}/a0`).set(111, `${AGY}/a1`).set(121, `${CODEX}/x0`).set(131, `${CODEX}/x1`);
  expect((await Promise.all(agents.map(talks.of))).map((talk) => talk?.id)).toEqual(["a0", "a1", "x0", "x1", undefined]);
  expect(rpcCall).toHaveBeenCalledTimes(1);
  expect(rpcCall).toHaveBeenCalledWith("machine.exec", expect.objectContaining({ on: "wsl" }), expect.any(Number));
  locks.set(101, `${AGY}/after-clear`);
  vi.advanceTimersByTime(2_000);
  expect((await talks.of(agents[0]!))?.id).toBe("after-clear");
});

it("says a conversation cannot be told instead of giving the folder's other one, and that nothing was said yet", async () => {
  const { agents, locks, talks } = machine("codex", "codex");
  locks.set(111, `${CODEX}/another`);
  expect(await talks.of(agents[0]!)).toBeUndefined();
  expect(await talks.of({ ...agents[0]!, turn: 0 })).toBeNull();
  expect(await talks.of({ ...agents[1]!, machine: "win32" })).toBeUndefined();
});

it("keeps what it knew of the same process while the machine does not answer, and of a program that ended", async () => {
  const { agents, locks, pids, rpcCall, talks } = machine("codex");
  locks.set(101, `${CODEX}/x0`);
  await talks.of(agents[0]!);
  vi.advanceTimersByTime(2_000);
  rpcCall.mockRejectedValue(new Error("unreachable"));
  expect((await talks.of(agents[0]!))?.id).toBe("x0");
  expect((await talks.of({ ...agents[0]!, attention: "finished" }))?.id).toBe("x0");
  pids[0] = 500;
  expect(await talks.of(agents[0]!)).toBeUndefined();
});
