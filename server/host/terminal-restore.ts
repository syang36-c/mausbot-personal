// After WSL or herdr restarts, herdr puts an empty shell where each kept terminal's program was. This takes the
// conversation that ran there up again, and closes the shells that had none. A shell in use, or in a split, is left as it is.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import { RESUMABLE, resumeLine, withModel, type Conversation } from "./agent-resume.ts";
import type { HerdrChangeEvent, HerdrClient } from "./herdr-client.ts";
import { readMachineFacts, type MachineFacts } from "./machine-facts.ts";

const SETTLE_MS = 1_000;
const STARTING_MS = 2_000;
const RETRY_MS = 30_000;
/** A program that ended this long before its shell did was ended by the person, not by the machine going down. */
const LEFT_MS = 15_000;
const RESUMED_WITHIN_MS = 30_000;
/** A shell this much younger than its terminal replaced what ran there. */
const REPLACED_AFTER_MS = 60_000;
const SHELL_START_MS = 120_000;

const programSchema = z.enum(["claude", "codex", "antigravity"]);
/** `id` is missing when an agent ran whose conversation could not be told. */
const conversationSchema = z.object({ program: programSchema, id: z.string().optional(), process: z.string(), cwd: z.string(), args: z.array(z.string()), startedAt: z.number().optional() });
/** `run` is the process herdr started in the terminal. `step` is how far its replacement was dealt with: none for one
 * that is only watched. It is saved as `sent` before anything is typed, so nothing is ever typed twice. */
const recordSchema = z.object({
  created: z.number(), run: z.string(), conversation: conversationSchema.optional(),
  step: z.enum(["waiting", "sent", "failed"]).optional(), sentAt: z.number().optional(), failure: z.string().optional(), typedAt: z.number().optional(),
});
const fileSchema = z.record(z.string(), recordSchema);
type Kept = z.infer<typeof recordSchema>;
type Shown = { agent: ExternalAgentRecord; pid: number; created: number };

/** herdr 0.1.22 prints this between a lost program's screen and its new shell's, with `restore_screen` on. */
const NEW_SHELL = "-- the program above ended; this is a new shell --";
const HISTORY_LINES = 50;
/** Whether a replaced shell shows a prompt nobody used: `none` when no prompt is there yet, `used` whenever in doubt.
 * herdr gives a wrapped line as one, so what is typed stands on its prompt's line; more lines than
 * the history asked for, without the line above, do not reach back to where the shell began. A lone `>` asks for more of a command. */
export function guessPrompt(screen: string): "none" | "empty" | "used" {
  if (!screen.includes(NEW_SHELL) && screen.split("\n").length > HISTORY_LINES) return "used";
  const lines = screen.split(NEW_SHELL).at(-1)!.split("\n").map((line) => line.trimEnd()).filter(Boolean);
  const last = lines.pop() ?? "", mark = last.at(-1);
  if (!/[$#%>❯➜]/.test(last)) return "none";
  if (!/^[^$#%>❯➜]*[$#%❯➜]$/.test(last)) return "used";
  return lines.some((line) => line.startsWith(last) || `${line} `.includes(`${mark} `)) ? "used" : "empty";
}

export function createTerminalRestore({ dataDir, herdr, isInSplit, runsOn, changed: tell }: {
  dataDir: string;
  herdr: Pick<HerdrClient, "isConnected" | "getAgents" | "getTerminal" | "resolveTerminalAddress" | "readScreen" | "send" | "closeAgent" | "rpcCall">;
  /** Whether the person put the terminal in a split, which only they take apart. */
  isInSplit(agentId: string): Promise<boolean>;
  /** What a conversation that was lost ran on, as far as that can be told. */
  runsOn(agent: ExternalAgentRecord, talk: Conversation): Promise<TerminalModelChoice>;
  /** A terminal's failure came or went. */
  changed(agentId: string): void;
}) {
  const file = join(dataDir, "terminal-restore.json");
  let kept = new Map<string, Kept>();
  try { kept = new Map(Object.entries(fileSchema.parse(JSON.parse(readFileSync(file, "utf8"))))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`terminal restore: ${file} is unreadable; starting fresh`); }
  let saved = JSON.stringify(Object.fromEntries(kept));
  const save = () => {
    const next = JSON.stringify(Object.fromEntries(kept));
    if (next === saved) return;
    writeFileAtomic(file, `${next}\n`, { mode: 0o600 });
    saved = next;
  };

  /** A worker's terminal is not kept: it ends with its machine, and its conversation is noted for the person to take up. */
  const isWatched = ({ machine, keep, named, parent }: ExternalAgentRecord) => machine === "wsl" && Boolean(keep || (named && parent));
  const leftAt = new Map<string, number>();
  /** Terminals being closed: what still runs there is not to come back. */
  const closing = new Set<string>();
  /** Closed while their machine was down, and back since as an empty shell. */
  const unwanted = new Set<string>();
  let lastKey = "", timer: ReturnType<typeof setTimeout> | undefined, due = Infinity, busy = false, closed = false;

  const lookIn = (ms: number) => {
    const at = Date.now() + ms;
    if (closed || at >= due) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => { due = Infinity; void look(); }, ms);
    timer.unref?.();
  };

  const shown = (): Shown[] => herdr.getAgents().flatMap((agent) => {
    if (!isWatched(agent) || !agent.canKeys) return [];
    const terminal = herdr.getTerminal(agent.id);
    return terminal?.pid && terminal.created_ms ? [{ agent, pid: terminal.pid, created: terminal.created_ms }] : [];
  });

  const read = (agentId: string, pids: number[]): Promise<MachineFacts> => readMachineFacts(herdr, agentId, pids.map(String), "background");

  const watch = (record: Kept, conversation?: Kept["conversation"]) => {
    // When a process was started is worked out anew each time, a little off: the first answer stands.
    record.conversation = conversation && record.conversation?.process === conversation.process ? { ...conversation, startedAt: record.conversation.startedAt ?? conversation.startedAt } : conversation;
    delete record.step; delete record.sentAt; delete record.failure; delete record.typedAt;
  };
  const isBeingResumed = ({ step, sentAt = 0 }: Kept) => step === "sent" && Date.now() - sentAt < RESUMED_WITHIN_MS;
  const fail = (record: Kept, facts: MachineFacts, pid: number) => {
    const { program, ...talk } = record.conversation!;
    const { name, pick } = RESUMABLE[program];
    const line = talk.id && resumeLine({ program, ...talk, id: talk.id });
    record.step = "failed";
    record.typedAt = facts.typedAt(pid);
    record.failure = line ? `没能自动恢复这里原来的 ${name} 对话。可以在这里自己运行：${line}`
      : `重启前这里开着 ${name}，但没有记到是哪段对话，不能自动恢复。可以在这里运行 ${pick} 自己选。`;
  };

  /** Notes what runs in a terminal now, or that what ran there is lost. */
  const note = ({ agent, pid, created }: Shown, facts: MachineFacts) => {
    const run = facts.process(pid);
    if (!run) return;
    let record = kept.get(agent.id);
    if (record?.created !== created) record = undefined;
    if (record && record.run !== run.key && closing.delete(agent.id)) unwanted.add(agent.id);
    if (record ? record.run !== run.key : run.startedMs - created > REPLACED_AFTER_MS) {
      record = { created, run: run.key, ...(record?.conversation ? { conversation: record.conversation } : {}), step: "waiting" };
      leftAt.delete(agent.id);
    }
    record ??= { created, run: run.key };
    kept.set(agent.id, record);
    if (closing.has(agent.id)) { watch(record); return; }

    const talk = facts.conversationUnder(pid);
    if (talk) { watch(record, talk); leftAt.delete(agent.id); return; }
    if (record.step === "waiting") return;
    if (record.step === "sent") {
      if (isBeingResumed(record)) lookIn(RESUMED_WITHIN_MS - (Date.now() - record.sentAt!));
      else if (agent.program === "shell") fail(record, facts, pid);
      else watch(record, record.conversation);
      return;
    }
    if (record.step === "failed") {
      if (agent.program !== "shell" || facts.typedAt(pid) !== record.typedAt) watch(record);
      return;
    }
    const program = programSchema.safeParse(agent.program).data;
    // Claude's own record names its conversation, so one without a transcript has had nothing said in it.
    const untold = program && program !== "claude" && agent.turn ? { program, process: "", cwd: "", args: [] } : undefined;
    if (!record.conversation?.process) { record.conversation = untold; return; }
    if (facts.alive(record.conversation.process)) return;
    const left = leftAt.get(agent.id) ?? Date.now();
    leftAt.set(agent.id, left);
    if (Date.now() - left < LEFT_MS) { lookIn(LEFT_MS - (Date.now() - left)); return; }
    leftAt.delete(agent.id);
    record.conversation = untold;
  };

  /** Settles one replaced shell, on what is read of it alone just before. */
  const settle = async ({ agent: lost, pid }: Shown) => {
    const { id } = lost, was = kept.get(id)?.conversation;
    // Before the facts are read: a long conversation takes its time, and may be opened elsewhere meanwhile.
    const model = was?.id ? await runsOn(lost, { ...was, id: was.id }) : {};
    const [facts, inSplit] = await Promise.all([read(id, [pid]), isInSplit(id)]);
    const screen = guessPrompt((await herdr.readScreen(id, { lines: HISTORY_LINES })).text);
    // Nothing is waited for from here until it is typed into or closed.
    const agent = shown().find((terminal) => terminal.agent.id === id && terminal.pid === pid)?.agent;
    const record = kept.get(id), run = facts.process(pid), front = herdr.getTerminal(id)?.foreground?.pid;
    // herdr has yet to say what is in front: when it does, that is a change to look at.
    if (!agent || record?.step !== "waiting" || run?.key !== record.run || front === undefined) return;
    if (screen === "none" && Date.now() - run.startedMs < SHELL_START_MS) { lookIn(STARTING_MS); return; }
    if (screen !== "empty" || front !== pid || facts.typedAt(pid) !== undefined || facts.hasChildren(pid)) { watch(record); return; }

    const talk = record.conversation;
    if (talk && !talk.id) { fail(record, facts, pid); return; }
    const open = talk && (facts.isOpen(talk.program, talk.id!) || [...kept].some(([other, held]) =>
      other !== id && isBeingResumed(held) && held.conversation?.program === talk.program && held.conversation.id === talk.id));
    if (talk && !open) {
      talk.args = withModel(talk.program, talk.args, model);
      const line = resumeLine({ ...talk, id: talk.id! });
      if (!line) { watch(record, { ...talk, id: undefined }); fail(record, facts, pid); return; }
      Object.assign(record, { step: "sent", sentAt: Date.now() });
      save();
      lookIn(RESUMED_WITHIN_MS);
      console.log(`terminal restore: ${id} takes up ${talk.program} ${talk.id}`);
      // The look that follows tells whether it was taken up, whatever this said.
      await herdr.send(id, { text: line }).catch((error) => console.warn(`terminal restore: ${id}: ${String(error)}`));
    } else if (agent.coordinator || (inSplit && !unwanted.has(id))) {
      watch(record);
    } else {
      console.log(`terminal restore: ${id} is an empty shell after a restart; closing it`);
      try { await herdr.closeAgent(id); } catch (error) { closing.delete(id); throw error; }
    }
  };

  const look = async () => {
    if (busy) { lookIn(SETTLE_MS); return; }
    if (closed || !herdr.isConnected()) return;
    const terminals = shown();
    if (!terminals.length) return;
    busy = true;
    const failures = new Map([...kept].map(([id, { failure }]) => [id, failure]));
    try {
      const facts = await read(terminals[0]!.agent.id, terminals.map(({ pid }) => pid));
      // One closed while the facts were read is not noted again.
      for (const terminal of terminals) if (herdr.getTerminal(terminal.agent.id)) note(terminal, facts);
      save();
      const waiting = terminals.filter(({ agent }) => kept.get(agent.id)?.step === "waiting")
        .sort((a, b) => Number(b.agent.coordinator ?? false) - Number(a.agent.coordinator ?? false));
      for (const terminal of waiting) {
        if (closed) return;
        try {
          await settle(terminal);
          save();
        } catch (error) {
          console.warn(`terminal restore: ${terminal.agent.id}: ${String(error)}`);
          lookIn(RETRY_MS);
        }
      }
    } catch (error) {
      console.warn(`terminal restore: ${String(error)}`);
      lookIn(RETRY_MS);
    } finally {
      busy = false;
      for (const [id, { failure }] of kept) if (failures.get(id) !== failure) tell(id);
    }
  };

  const trySave = () => { try { save(); } catch (error) { console.warn(`terminal restore: could not save ${file}: ${String(error)}`); } };

  return {
    /** Every change of the terminals, with all that run now. */
    changed({ agents, closingId, removedId, resynced }: Pick<HerdrChangeEvent, "agents" | "closingId" | "removedId" | "resynced">): void {
      // Forgotten before it is closed: a terminal whose machine is down comes back when that does.
      if (closingId) {
        closing.add(closingId);
        const record = kept.get(closingId);
        if (record) { watch(record); trySave(); }
        return;
      }
      if (removedId) {
        closing.delete(removedId);
        unwanted.delete(removedId);
        if (kept.delete(removedId)) trySave();
      }
      const key = agents.filter(isWatched)
        .map(({ id, program, turn, attention }) => [id, herdr.getTerminal(id)?.foreground?.pid, herdr.getTerminal(id)?.pid, program, turn, attention].join()).join(" ");
      if (key === lastKey && !resynced) return;
      lastKey = key;
      lookIn(SETTLE_MS);
    },
    /** The conversation a terminal was last seen in, also once it ended. */
    conversationOf(agentId: string): Conversation | undefined {
      const talk = kept.get(agentId)?.conversation;
      return talk?.id ? { ...talk, id: talk.id } : undefined;
    },
    /** Why a terminal's conversation did not come back, until the person uses the terminal. */
    failure: (agentId: string): string | undefined => kept.get(agentId)?.failure,
    close(): void { closed = true; clearTimeout(timer); },
  };
}
