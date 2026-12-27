import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { MACHINE_FACTS_SCRIPT, parseMachineFacts } from "./machine-facts.ts";

const CLAUDE = "aaaaaaaa-0000-4000-8000-000000000001", CODEX = "bbbbbbbb-0000-4000-8000-000000000002", AGY = "cccccccc-0000-4000-8000-000000000003";
let home = "", children: ChildProcess[] = [];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "omb-machine-facts-")); });
afterEach(() => { children.splice(0).forEach((child) => child.kill("SIGKILL")); rmSync(home, { recursive: true, force: true }); });

/** A process that runs until the test ends, with the options and the open file given. */
async function run(options: string[], lock?: string): Promise<number> {
  const child = spawn(process.execPath, ["-e", `if (${JSON.stringify(lock ?? "")}) require("fs").openSync(${JSON.stringify(lock ?? "")}, "w"); console.log("up"); setInterval(() => {}, 1e6)`, "--", ...options], { cwd: home, stdio: ["ignore", "pipe", "ignore"] });
  children.push(child);
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  return child.pid!;
}
const folder = (...parts: string[]) => { const path = join(home, ...parts); mkdirSync(path, { recursive: true }); return path; };
const read = (...pids: number[]) => parseMachineFacts(execFileSync("sh", ["-c", MACHINE_FACTS_SCRIPT, "sh", ...pids.map(String)], { encoding: "utf8", env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: "" } }));
const startOf = (pid: number) => readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)!.split(" ")[19]!;

it.runIf(process.platform === "linux")("reads the processes and the conversations they hold from the machine itself", async () => {
  const claude = await run([]), codex = await run([], join(folder(".codex", "thread-writer-locks"), `${CODEX}.lock`));
  const agy = await run([], join(folder(".gemini", "antigravity-cli", "presence"), `${AGY}.lock`));
  const session = (pid: number, sessionId: string, procStart = startOf(pid)) => writeFileSync(join(folder(".claude", "sessions"), `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: "/a repo", procStart, kind: "interactive" }));
  session(claude, CLAUDE);
  expect(read().conversationUnder(claude)).toBeUndefined();

  writeFileSync(join(folder(".claude", "projects", "-a-repo"), `${CLAUDE}.jsonl`), "{}\n");
  const facts = read(claude);
  expect(facts.conversationUnder(claude)).toMatchObject({ program: "claude", id: CLAUDE, cwd: "/a repo" });
  expect(facts.conversationUnder(codex)).toMatchObject({ program: "codex", id: CODEX, cwd: home });
  expect(facts.conversationUnder(agy)).toMatchObject({ program: "antigravity", id: AGY, cwd: home });
  expect(facts.conversationUnder(process.pid)?.id).toBeDefined();
  expect([facts.isOpen("codex", CODEX), facts.isOpen("claude", CODEX)]).toEqual([true, false]);
  expect(facts.hasChildren(process.pid)).toBe(true);
  expect(Math.abs(facts.process(claude)!.startedMs - Date.now())).toBeLessThan(10_000);
  expect(facts.alive(facts.process(claude)!.key)).toBe(true);
  expect(facts.typedAt(claude)).toBeUndefined();

  session(claude, CLAUDE, "1");
  expect(read().isOpen("claude", CLAUDE)).toBe(false);
});

it("refuses an answer that is not the machine's facts", () => {
  expect(() => parseMachineFacts("")).toThrow();
});
