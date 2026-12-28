import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MACHINE_FACTS_SCRIPT, parseMachineFacts } from "./machine-facts.ts";

const CLAUDE = "aaaaaaaa-0000-4000-8000-000000000001", CODEX = "bbbbbbbb-0000-4000-8000-000000000002", AGY = "cccccccc-0000-4000-8000-000000000003";
let home = "", children: ChildProcess[] = [], ends: Array<() => void> = [];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "omb-machine-facts-")); });
afterEach(() => { ends.splice(0).forEach((end) => end()); children.splice(0).forEach((child) => child.kill("SIGKILL")); rmSync(home, { recursive: true, force: true }); });

/** A process that runs until the test ends, with the options and the open file given. */
async function run(options: string[], ...held: string[]): Promise<number> {
  const child = spawn(process.execPath, ["-e", `for (const path of ${JSON.stringify(held)}) require("fs").openSync(path, "a"); console.log("up"); setInterval(() => {}, 1e6)`, "--", ...options], { cwd: home, stdio: ["ignore", "pipe", "ignore"] });
  children.push(child);
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  return child.pid!;
}
const folder = (...parts: string[]) => { const path = join(home, ...parts); mkdirSync(path, { recursive: true }); return path; };
const read = (...args: Array<number | "under">) => parseMachineFacts(execFileSync("sh", ["-c", MACHINE_FACTS_SCRIPT, "sh", ...args.map(String)], { encoding: "utf8", env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: "" } }));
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

const onLinux = it.runIf(process.platform === "linux");

onLinux("gives each terminal its own conversation though all run in one folder, under the shell a template starts them with", async () => {
  const presence = folder(".gemini", "antigravity-cli", "presence"), locks = folder(".codex", "thread-writer-locks");
  const wrapped = async (lock: string) => {
    const child = spawn("sh", ["-c", `"${process.execPath}" -e 'require("fs").openSync("${lock}", "a"); console.log("up"); setInterval(() => {}, 1e6)'; true`], { cwd: home, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    ends.push(() => process.kill(-child.pid!, "SIGKILL"));
    await new Promise((resolve) => child.stdout!.once("data", resolve));
    return child.pid!;
  };
  const agy = [await wrapped(join(presence, "agy-one.lock")), await wrapped(join(presence, "agy-two.lock"))];
  const codex = [await wrapped(join(locks, "codex-one.lock")), await wrapped(join(locks, "codex-two.lock"))];
  const facts = read("under", ...agy, ...codex);
  expect(agy.map((pid) => facts.talkUnder(pid, "antigravity")?.id)).toEqual(["agy-one", "agy-two"]);
  expect(codex.map((pid) => facts.talkUnder(pid, "codex")?.id)).toEqual(["codex-one", "codex-two"]);
  expect(facts.talkUnder(agy[0]!, "codex")).toBeUndefined();
  const child = spawn("sh", ["-c", `exec 9>>"${join(presence, "agy-three.lock")}"; echo up; read x`, "agy", "--model", "gemini-helium"], { cwd: home, stdio: ["pipe", "pipe", "ignore"] });
  children.push(child);
  await new Promise((resolve) => child.stdout.once("data", resolve));
  const talk = read("under", child.pid!).talkUnder(child.pid!, "antigravity")!;
  expect(talk.args).toEqual(["--model", "gemini-helium"]);
  expect(Math.abs(talk.startedAt! - Date.now())).toBeLessThan(10_000);
  expect(facts.process(process.pid)).toBeUndefined();
});

onLinux("tells the conversation a Codex is in from its subagents' and from the one it left", async () => {
  const OLD = "01a2b6e2-88de-73c2-9aab-37d900005505", NEW = "01a2b6e3-7a1b-7652-aaaf-feb09a6fb7d8", SUBAGENT = "01a2b6e3-88ea-71d3-a3cb-f88f795df22c";
  const locks = folder(".codex", "thread-writer-locks"), day = folder(".codex", "sessions", "2026", "12", "27");
  const file = (path: string, at: number, text = "") => { writeFileSync(path, text); utimesSync(path, at, at); return path; };
  const lock = (id: string, at: number) => file(join(locks, `${id}.lock`), at);
  const rollout = (id: string, at: number, source: unknown = "cli") => file(join(day, `rollout-2026-12-27T01-43-49-${id}.jsonl`), at, `${JSON.stringify({ type: "session_meta", payload: { id, cwd: "/repo", source, base_instructions: "x".repeat(40_000) } })}\n{}\n`);
  const pid = await run([], lock(OLD, 100), rollout(OLD, 150), lock(NEW, 200), lock(SUBAGENT, 300), rollout(SUBAGENT, 400, { subagent: { thread_spawn: { parent_thread_id: OLD } } }));
  for (const facts of [read(), read("under", pid)]) expect(facts.talkUnder(pid, "codex")?.id).toBe(NEW);
  expect(read().conversationUnder(pid)?.id).toBe(NEW);
  rollout(OLD, 500);
  expect(read("under", pid).talkUnder(pid, "codex")?.id).toBe(OLD);
});

onLinux("follows Claude into a new conversation, before and after something is said in it", async () => {
  const claude = await run([]), projects = folder(".claude", "projects", "-a-repo"), OLD = CLAUDE.replace(/1$/, "9");
  writeFileSync(join(projects, `${OLD}.jsonl`), "{}\n");
  writeFileSync(join(folder(".claude", "sessions"), `${claude}.json`), JSON.stringify({ pid: claude, sessionId: CLAUDE, cwd: "/a repo", startedAt: 7, procStart: startOf(claude), kind: "interactive", formerNames: [{ name: "x", sessionId: OLD }] }));
  expect(read("under", claude).talkUnder(claude, "claude")).toEqual({ program: "claude", id: CLAUDE, cwd: "/a repo", startedAt: 7, said: false, args: [] });
  expect(read().conversationUnder(claude)).toBeUndefined();
  writeFileSync(join(projects, `${CLAUDE}.jsonl`), "{}\n");
  expect(read("under", claude).talkUnder(claude, "claude")).toMatchObject({ id: CLAUDE, said: true });
  expect(read().conversationUnder(claude)?.id).toBe(CLAUDE);
});

onLinux("tells a shell at its prompt from one that starts or runs something", async () => {
  // `script` gives bash a tty of its own; its answer is read off /proc, never off the screen.
  const child = spawn("script", ["-qfc", "exec bash --norc -i", "/dev/null"], { cwd: home, stdio: ["pipe", "ignore", "ignore"] });
  children.push(child);
  const shell = () => Number(readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, "utf8").split(" ")[0]);
  await vi.waitFor(() => expect(read(shell()).isAtPrompt(shell())).toBe(true), 5_000);
  child.stdin!.write("sleep 30\r");
  await vi.waitFor(() => { const facts = read(shell()); expect([facts.isAtPrompt(shell()), facts.hasChildren(shell())]).toEqual([false, true]); }, 5_000);
  child.stdin!.write("\u0003");
  await vi.waitFor(() => expect(read(shell()).isAtPrompt(shell())).toBe(true), 5_000);
});

it("refuses an answer that is not the machine's facts", () => {
  expect(() => parseMachineFacts("")).toThrow();
});
