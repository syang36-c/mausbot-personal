// What a Linux machine tells of its terminals: which process runs, which conversation it holds open, and whether anyone typed.
import { z } from "zod";

import { keptArgs, type Conversation, type ResumableProgram } from "./agent-resume.ts";

/** Prints the facts, one a line; its arguments are the process ids of the terminals' own processes.
 * Claude Code keeps `sessions/<pid>.json` while it runs. Codex holds `thread-writer-locks/<id>.lock` open and
 * Antigravity `presence/<id>.lock` (codex-cli 0.180, agy 1.6). A tty's access time moves past its creation when
 * something reads what was typed, in steps of 8 seconds. */
export const MACHINE_FACTS_SCRIPT = String.raw`
claude=$CLAUDE_CONFIG_DIR
[ -n "$claude" ] || claude=$HOME/.claude
echo "B $(cat /proc/sys/kernel/random/boot_id)"
echo "N $(date +%s) $(cut -d' ' -f1 /proc/uptime)"
cat /proc/[0-9]*/stat 2>/dev/null | sed 's/^/S /'
pids=
for p in $(ls "$claude/sessions" 2>/dev/null | sed -n 's/^\([0-9]*\)\.json$/\1/p'); do
  [ -d "/proc/$p" ] || continue
  f=$claude/sessions/$p.json
  printf 'J %s\n' "$(tr -d '\n' <"$f")"
  id=$(sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p' "$f")
  for t in "$claude"/projects/*/"$id".jsonl; do [ -s "$t" ] && echo "X $id"; done
  pids="$pids $p"
done
locks=$(find /proc/[0-9]*/fd -maxdepth 1 \( -lname '*/thread-writer-locks/*.lock' -o -lname '*/antigravity-cli/presence/*.lock' \) -printf '%p %l\n' 2>/dev/null)
[ -n "$locks" ] && printf '%s\n' "$locks" | sed 's/^/L /'
for p in $pids $(printf '%s\n' "$locks" | cut -d/ -f3 | sort -u); do
  echo "A $p $(base64 -w0 <"/proc/$p/cmdline") $(readlink "/proc/$p/cwd")"
done 2>/dev/null
for p in "$@"; do echo "T $p $(stat -c '%X %Z' "$(readlink "/proc/$p/fd/0")")"; done 2>/dev/null
exit 0
`;

const TICKS_A_SECOND = 100;
const claudeSchema = z.object({ pid: z.number(), sessionId: z.string(), cwd: z.string(), procStart: z.string(), kind: z.literal("interactive") });

export interface HeldConversation extends Conversation { process: string }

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
  const open: Array<{ pid: number; program: ResumableProgram; id: string; cwd?: string }> = [];
  const said = new Set(lines("X"));
  for (const line of lines("J")) {
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { continue; }
    const claude = claudeSchema.safeParse(raw).data;
    // The file of a killed Claude stays, and its process id may be another program's since.
    if (claude && said.has(claude.sessionId) && processes.get(claude.pid)?.start === Number(claude.procStart)) open.push({ pid: claude.pid, program: "claude", id: claude.sessionId, cwd: claude.cwd });
  }
  for (const line of lines("L")) {
    const lock = /^\/proc\/(\d+)\/fd\/\d+ .*\/(thread-writer-locks|presence)\/([\w-]+)\.lock$/.exec(line);
    if (lock) open.push({ pid: Number(lock[1]), program: lock[2] === "presence" ? "antigravity" : "codex", id: lock[3]! });
  }
  const typed = new Map(lines("T").map((line) => line.split(" ").map(Number)).map(([pid, read, made]) => [pid, read! > made! ? read : undefined]));

  return {
    /** The process with this id, by a key no other process on the machine ever has. */
    process(pid: number): { key: string; startedMs: number } | undefined {
      const process = processes.get(pid);
      return process && { key: keyOf(pid), startedMs: (now - uptime + process.start / TICKS_A_SECOND) * 1000 };
    },
    alive: (key: string): boolean => alive.has(key),
    hasChildren: (pid: number): boolean => children(pid).length > 0,
    isOpen: (program: ResumableProgram, id: string): boolean => open.some((held) => held.program === program && held.id === id),
    /** The conversation a terminal's process holds, itself or nearest below it; one in front before one suspended. */
    conversationUnder(root: number): HeldConversation | undefined {
      let behind: HeldConversation | undefined;
      for (let level = [root]; level.length; level = level.flatMap(children)) {
        for (const pid of level) {
          const held = open.find((conversation) => conversation.pid === pid), command = commands.get(pid);
          const args = held && command && keptArgs(held.program, command.argv);
          if (!args) continue;
          const conversation = { program: held.program, id: held.id, process: keyOf(pid), cwd: held.cwd ?? command.cwd, args };
          if (processes.get(pid)?.group === processes.get(root)?.front) return conversation;
          behind ??= conversation;
        }
      }
      return behind;
    },
    /** When what was typed in a terminal was last read, or undefined when nothing was. */
    typedAt: (pid: number): number | undefined => typed.get(pid),
  };
}
export type MachineFacts = ReturnType<typeof parseMachineFacts>;
