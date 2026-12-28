// What a Linux machine tells of its terminals: which process runs, which conversation it holds open, and whether anyone typed.
import { z } from "zod";

import { keptArgs, type Conversation, type ResumableProgram } from "./agent-resume.ts";
import type { HerdrClient } from "./herdr-client.ts";
import type { HerdrLane } from "./herdr-connections.ts";

/** Prints the facts, one a line; its arguments are the process ids of the terminals' own processes. After `under` it
 * looks at those and what runs below them alone, and leaves out typing.
 * Claude Code keeps `sessions/<pid>.json` while it runs. Codex holds `thread-writer-locks/<id>.lock` open and
 * Antigravity `presence/<id>.lock` (codex-cli 0.180, agy 1.6), though not before anything was said in it. A tty's access time moves past its creation when
 * something reads what was typed, in steps of 8 seconds. A shell that edits its line, as bash does at its prompt, has turned
 * the tty's own line editing and echo off; a program it runs gets them back. */
export const MACHINE_FACTS_SCRIPT = String.raw`
claude=$CLAUDE_CONFIG_DIR
[ -n "$claude" ] || claude=$HOME/.claude
echo "B $(cat /proc/sys/kernel/random/boot_id)"
echo "N $(date +%s) $(cut -d' ' -f1 /proc/uptime)"
under=
if [ "$1" = under ]; then
  under=1; procs=; shift
  while [ $# -gt 0 ]; do
    procs="$procs $*"; next=
    for p in "$@"; do for t in /proc/$p/task/*/children; do kids=; read -r kids <"$t"; next="$next $kids"; done; done 2>/dev/null
    set -- $next
  done
else procs=$(cd /proc && echo [0-9]*); fi
cat $(printf '/proc/%s/stat ' $procs) 2>/dev/null | sed 's/^/S /'
pids=
for p in $procs; do
  f=$claude/sessions/$p.json
  [ -f "$f" ] || continue
  printf 'J %s\n' "$(tr -d '\n' <"$f")"
  for id in $(grep -o '"sessionId":"[^"]*"' "$f" | cut -d'"' -f4 | sort -u); do
    for t in "$claude"/projects/*/"$id".jsonl; do [ -s "$t" ] && echo "X $id"; done
  done
  pids="$pids $p"
done
open=$(find $(printf '/proc/%s/fd ' $procs) -maxdepth 1 \( -lname '*/thread-writer-locks/*.lock' -o -lname '*/antigravity-cli/presence/*.lock' -o -lname '*/sessions/*/rollout-*.jsonl' \) -printf '%p %l\n' 2>/dev/null)
if [ -n "$open" ]; then
  printf '%s\n' "$open" | sed 's/^/L /'
  stat -L -c 'M %n %.Y' $(printf '%s\n' "$open" | cut -d' ' -f1) 2>/dev/null
  # By its own path: a descriptor may have become a pipe since, and reading that would wait.
  printf '%s\n' "$open" | sed -n 's/^[^ ]* \(.*\.jsonl\)$/\1/p' | sort -u | while IFS= read -r file; do
    head -n 1 "$file" | grep -q '"source":{"subagent"' && echo "U $file"
  done 2>/dev/null
fi
for p in $pids $( (printf '%s\n' "$open"; grep -lsx agy $(printf '/proc/%s/comm ' $procs)) | cut -d/ -f3 | sort -u); do
  echo "A $p $(base64 -w0 <"/proc/$p/cmdline") $(readlink "/proc/$p/cwd")"
done 2>/dev/null
[ -n "$under" ] && exit 0
for p in "$@"; do
  tty=$(readlink "/proc/$p/fd/0")
  case "$(stty -a -F "$tty" | tr ' ;\n' ',,,')," in *,-icanon,*,-echo,*) edits=1 ;; *) edits=0 ;; esac
  echo "T $p $(stat -c '%X %Z' "$tty") $edits"
done 2>/dev/null
exit 0
`;

/** Runs the script on the machine a terminal is on. */
export async function readMachineFacts(herdr: Pick<HerdrClient, "resolveTerminalAddress" | "rpcCall">, agentId: string, args: readonly string[], lane?: HerdrLane): Promise<MachineFacts> {
  const [on, local] = herdr.resolveTerminalAddress(agentId).split("/");
  const { stdout } = await herdr.rpcCall<{ stdout?: string }>(
    "machine.exec", { ...(local === undefined ? {} : { on }), argv: ["sh", "-c", MACHINE_FACTS_SCRIPT, "sh", ...args], timeout: 10 }, 12_000, ...(lane ? [{ lane }] : []));
  return parseMachineFacts(Buffer.from(stdout ?? "", "base64").toString("utf8"));
}

const TICKS_A_SECOND = 100;
const claudeSchema = z.object({ pid: z.number(), sessionId: z.string(), cwd: z.string(), procStart: z.string(), startedAt: z.number().optional(), kind: z.literal("interactive") });

export interface HeldConversation extends Conversation { process: string }
/** The conversation a program is in. `said`: its log is on file; Codex and Antigravity do not tell. `startedAt`: when the program itself was started, with the options `args`. */
export interface TerminalTalk { program: ResumableProgram; id: string; cwd?: string; startedAt?: number; said?: boolean; args?: string[] }

/** The process id in a process's key. */
export const pidOf = (key: string): number => Number(key.split(":")[1]);

export function parseMachineFacts(text: string) {
  const lines = (kind: string) => text.split("\n").flatMap((line) => (line.startsWith(`${kind} `) ? [line.slice(2)] : []));
  const boot = lines("B")[0]?.trim();
  const [now, uptime] = (lines("N")[0] ?? "").split(" ").map(Number);
  if (!boot || !now || !uptime) throw new Error("the machine's facts could not be read");

  const processes = new Map<number, { parent: number; group: number; front: number; start: number }>();
  for (const line of lines("S")) {
    const pid = Number.parseInt(line, 10), rest = line.slice(line.lastIndexOf(") ") + 2).split(" ");
    if (rest.length > 19) processes.set(pid, { parent: Number(rest[1]), group: Number(rest[2]), front: Number(rest[5]), start: Number(rest[19]) });
  }
  const children = (pid: number) => [...processes].flatMap(([child, { parent }]) => (parent === pid ? [child] : []));
  const keyOf = (pid: number) => `${boot}:${pid}:${processes.get(pid)?.start}`;
  const alive = new Set([...processes.keys()].map(keyOf));

  const commands = new Map(lines("A").map((line) => {
    const [pid, argv = "", ...cwd] = line.split(" ");
    return [Number(pid), { argv: Buffer.from(argv, "base64").toString("utf8").replace(/\0$/, "").split("\0"), cwd: cwd.join(" ") }] as const;
  }));
  /** The conversation each process is in. */
  const talks = new Map<number, TerminalTalk>();
  const said = new Set(lines("X"));
  for (const line of lines("J")) {
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { continue; }
    const claude = claudeSchema.safeParse(raw).data;
    // The file of a killed Claude stays, and its process id may be another program's since.
    if (claude && processes.get(claude.pid)?.start === Number(claude.procStart)) {
      talks.set(claude.pid, { program: "claude", id: claude.sessionId, cwd: claude.cwd, startedAt: claude.startedAt, said: said.has(claude.sessionId) });
    }
  }
  const files = lines("L").flatMap((line) => {
    const [, path, pid, lock, id, rollout] = /^(\/proc\/(\d+)\/fd\/\d+) .*\/(?:(thread-writer-locks|presence)\/([\w-]+)\.lock|rollout-.*?([\da-f]{8}-[\da-f-]{27})\.jsonl)$/.exec(line) ?? [];
    return path ? [{ path, file: line.slice(path.length + 1), pid: Number(pid), lock, id: (id ?? rollout)! }] : [];
  });
  const locks = files.filter(({ lock }) => lock);
  const changed = new Map(lines("M").map((line) => line.split(" ")).map(([path, at]) => [path!, Number(at)]));
  const subagentFiles = new Set(lines("U")), subagents = new Set(files.filter(({ file }) => subagentFiles.has(file)).map(({ id }) => id));
  // Codex 0.180 also holds the lock of each subagent, and for up to a minute that of the conversation it left: the one
  // it is in was locked, or written to, last.
  const usedAt = ({ pid, id }: { pid: number; id: string }) => Math.max(0, ...files.filter((file) => file.pid === pid && file.id === id).map(({ path }) => changed.get(path) ?? 0));
  for (const held of locks.filter(({ id }) => !subagents.has(id)).sort((a, b) => usedAt(b) - usedAt(a))) {
    if (!talks.has(held.pid)) talks.set(held.pid, { program: held.lock === "presence" ? "antigravity" : "codex", id: held.id });
  }
  /** Whether a terminal shows this process or one it is run by, such as the `sh -c` of a template, and not one suspended. */
  const isInFront = (root: number, pid: number) => processes.get(pid)?.group === processes.get(root)?.front;
  /** What `pick` takes of a process and those below it, nearest first; one in front before one suspended. */
  const nearestProcess = <T>(root: number, pick: (pid: number) => T | undefined): T | undefined => {
    let behind: T | undefined;
    for (let level = [root]; level.length; level = level.flatMap(children)) {
      for (const pid of level) {
        const picked = pick(pid);
        if (!picked) continue;
        if (isInFront(root, pid)) return picked;
        behind ??= picked;
      }
    }
    return behind;
  };
  /** The same of the conversations they are in. */
  const nearest = <T>(root: number, pick: (talk: TerminalTalk, pid: number) => T | undefined) =>
    nearestProcess(root, (pid) => { const talk = talks.get(pid); return talk && pick(talk, pid); });
  const ttys = new Map(lines("T").map((line) => line.split(" ").map(Number)).map(([pid, read, made, edits]) => [pid, { typedAt: read! > made! ? read : undefined, edits: edits === 1 }]));

  const startedMs = (start: number) => (now - uptime + start / TICKS_A_SECOND) * 1000;
  return {
    /** The process with this id, by a key no other process on the machine ever has. */
    process(pid: number): { key: string; startedMs: number } | undefined {
      const process = processes.get(pid);
      return process && { key: keyOf(pid), startedMs: startedMs(process.start) };
    },
    alive: (key: string): boolean => alive.has(key),
    hasChildren: (pid: number): boolean => children(pid).length > 0,
    isOpen: (program: ResumableProgram, id: string): boolean => (program === "claude"
      ? [...talks.values()].some((talk) => talk.said && talk.id === id) : locks.some((held) => held.id === id && (held.lock === "presence") === (program === "antigravity"))),
    /** The conversation a terminal's program is in, with what it takes to take it up again. */
    conversationUnder: (root: number): HeldConversation | undefined => nearest(root, ({ program, id, cwd, said, startedAt }, pid) => {
      const command = commands.get(pid), args = said !== false && command && keptArgs(program, command.argv);
      return args ? { program, id, process: keyOf(pid), startedAt: startedAt ?? startedMs(processes.get(pid)!.start), cwd: cwd ?? command.cwd, args } : undefined;
    }),
    /** The Antigravity a terminal shows, with the conversation it is in once anything was said there. */
    antigravityInFront: (root: number): (Omit<HeldConversation, "id"> & { id?: string }) | undefined => nearestProcess(root, (pid) => {
      const command = commands.get(pid), args = isInFront(root, pid) && command?.argv[0]?.split("/").at(-1) === "agy" && keptArgs("antigravity", command.argv);
      return args ? { program: "antigravity", id: talks.get(pid)?.id, process: keyOf(pid), startedAt: startedMs(processes.get(pid)!.start), cwd: command!.cwd, args } : undefined;
    }),
    /** The conversation the `program` a terminal runs is in. */
    talkUnder: (root: number, program: string): TerminalTalk | undefined => nearest(root, (talk, pid) => (talk.program === program
      ? { ...talk, startedAt: talk.startedAt ?? startedMs(processes.get(pid)!.start), args: keptArgs(talk.program, commands.get(pid)?.argv ?? []) ?? [] } : undefined)),
    /** When what was typed in a terminal was last read, or undefined when nothing was. */
    typedAt: (pid: number): number | undefined => ttys.get(pid)?.typedAt,
    /** Whether the shell a terminal runs waits for a command at its prompt. */
    isAtPrompt: (pid: number): boolean => Boolean(ttys.get(pid)?.edits) && isInFront(pid, pid),
  };
}
export type MachineFacts = ReturnType<typeof parseMachineFacts>;
