// After WSL or herdr restarts, herdr puts an empty shell where each kept terminal's program was. This takes the
// conversation that ran there up again, and closes the shells that had none. A shell in use, or in a split, is left as it is.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import { RESUMABLE, resumeLine, typedLine, withModel, type Conversation } from "./agent-resume.ts";
import { keysOf } from "./agy-model.ts";
import type { HerdrChangeEvent, HerdrClient } from "./herdr-client.ts";
import { pidOf, readMachineFacts, type MachineFacts, type TerminalTalk } from "./machine-facts.ts";
import { choiceLabel, nextChoice } from "./terminal-model.ts";
import { conflict } from "./terminal-panel.ts";

const SETTLE_MS = 1_000;
const STARTING_MS = 2_000;
const RETRY_MS = 30_000;
/** A program that ended this long before its shell did was ended by the person, not by the machine going down. */
const LEFT_MS = 15_000;
const RESUMED_WITHIN_MS = 30_000;
/** A shell this much younger than its terminal replaced what ran there. */
const REPLACED_AFTER_MS = 60_000;
const SHELL_START_MS = 120_000;
/** herdr-core 0.1 waits twice as long each time a program ends soon after the last: 2 s, 3 s, 6 s, 13 s. */
const REPLACED_WITHIN_MS = 60_000;
const POLL_MS = 20;
const HELD_WITHIN_MS = 5_000;
const HELD_POLL_MS = 200;

const programSchema = z.enum(["claude", "codex", "antigravity"]);
/** `id` is missing when an agent ran whose conversation could not be told, or, if `unsaid`, that had none yet. */
const conversationSchema = z.object({ program: programSchema, id: z.string().optional(), process: z.string(), cwd: z.string(), args: z.array(z.string()), startedAt: z.number().optional(), unsaid: z.literal(true).optional() });
/** `run` is the process herdr started in the terminal. `step` is how far its replacement was dealt with: none for one
 * that is only watched. It is saved as `sent` before anything is typed, so nothing is ever typed twice; `into`
 * is then the replacement's process id while its key is not known. `lost`: the one replaced. `lent`: it is kept only until its program is changed. */
const recordSchema = z.object({
  created: z.number(), run: z.string(), conversation: conversationSchema.optional(),
  step: z.enum(["waiting", "sent", "failed"]).optional(), sentAt: z.number().optional(), failure: z.string().optional(), typedAt: z.number().optional(),
  into: z.number().optional(), lost: z.string().optional(), lent: z.literal(true).optional(),
});
const fileSchema = z.record(z.string(), recordSchema);
type Kept = z.infer<typeof recordSchema>;
type Talk = z.infer<typeof conversationSchema>;
type Shown = { agent: ExternalAgentRecord; pid: number; created: number };

export function createTerminalRestore({ dataDir, herdr, isInSplit, runsOn, changed: tell }: {
  dataDir: string;
  herdr: Pick<HerdrClient, "isConnected" | "getAgents" | "getTerminal" | "getAgent" | "resolveTerminalAddress" | "send" | "closeAgent" | "labelAgent" | "rpcCall">;
  /** Whether the person put the terminal in a split, which only they take apart. */
  isInSplit(agentId: string): Promise<boolean>;
  /** What a conversation that was lost ran on, as far as that can be told. */
  runsOn(agent: ExternalAgentRecord, talk: Conversation): Promise<TerminalModelChoice>;
  /** A terminal's failure came or went, or its conversation was taken up again. */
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

  /** The shell a person typed into in the app's own view, by its process id, as `herdr.shell-typed` has it too. */
  const touched = new Map<string, number>();
  const isTouched = (id: string, pid: number) => touched.get(id) === pid || Number(herdr.getTerminal(id)?.labels?.["herdr.shell-typed"]?.split(" ")[0]) === pid;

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
    delete record.step; delete record.sentAt; delete record.failure; delete record.typedAt; delete record.into; delete record.lost;
  };
  const isBeingResumed = ({ step, sentAt = 0 }: Kept) => step === "sent" && Date.now() - sentAt < RESUMED_WITHIN_MS;
  /** What takes a conversation up again, or starts an Antigravity again that had none yet. */
  const lineFor = ({ id, ...talk }: Talk): string | null => (id ? resumeLine({ ...talk, id }) : talk.unsaid ? typedLine(talk.cwd, ["agy", ...talk.args]) : null);
  const fail = (record: Kept, facts: MachineFacts, pid: number) => {
    const { name, pick } = RESUMABLE[record.conversation!.program], line = lineFor(record.conversation!);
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
    if (record?.into === pid) { record.run = run.key; delete record.into; }
    if (record && record.run !== run.key && closing.delete(agent.id)) unwanted.add(agent.id);
    if (record ? record.run !== run.key : run.startedMs - created > REPLACED_AFTER_MS) {
      record = { created, run: run.key, ...(record ? { lost: record.run } : {}), ...(record?.lent ? { lent: true } : {}), ...(record?.conversation ? { conversation: record.conversation } : {}), step: "waiting" };
      leftAt.delete(agent.id);
    }
    record ??= { created, run: run.key };
    kept.set(agent.id, record);
    if (closing.has(agent.id)) { watch(record); return; }

    // What was typed into a shell counts until it is known what becomes of it: process ids start over with the machine.
    if (record.step !== "waiting" && isTouched(agent.id, pid)) {
      touched.delete(agent.id);
      herdr.labelAgent(agent.id, { labels: { "herdr.shell-typed": "" } }).catch((error) => console.warn(`terminal restore: ${agent.id}: ${String(error)}`));
    }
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
    const { id } = lost, { conversation: was, lost: ran } = kept.get(id) ?? {};
    // Before the facts are read: a long conversation takes its time, and may be opened elsewhere meanwhile.
    const next = herdr.getTerminal(id)?.labels?.["herdr.model-next"];
    // herdr names what a template runs by the `sh -c` around it, which is the terminal's own process.
    const picked = was?.process ? nextChoice(next, pidOf(was.process)) ?? (ran ? nextChoice(next, pidOf(ran)) : undefined) : undefined;
    const model = picked ?? (was?.id ? await runsOn(lost, { ...was, id: was.id }) : {});
    const [facts, inSplit] = await Promise.all([read(id, [pid]), isInSplit(id)]);
    // Nothing is waited for from here until it is typed into or closed.
    const agent = shown().find((terminal) => terminal.agent.id === id && terminal.pid === pid)?.agent;
    const record = kept.get(id), run = facts.process(pid), front = herdr.getTerminal(id)?.foreground?.pid;
    // herdr has yet to say what is in front: when it does, that is a change to look at.
    if (!agent || record?.step !== "waiting" || run?.key !== record.run || front === undefined) return;
    const used = facts.typedAt(pid) !== undefined || isTouched(id, pid);
    if (!used && !facts.isAtPrompt(pid) && Date.now() - run.startedMs < SHELL_START_MS) { lookIn(STARTING_MS); return; }
    if (used || !facts.isAtPrompt(pid) || front !== pid || facts.hasChildren(pid)) { watch(record); return; }

    const talk = record.conversation;
    if (talk && !talk.id && !talk.unsaid) { fail(record, facts, pid); return; }
    const open = talk?.id && (facts.isOpen(talk.program, talk.id) || [...kept].some(([other, held]) =>
      other !== id && isBeingResumed(held) && held.conversation?.program === talk.program && held.conversation.id === talk.id));
    if (talk && !open) {
      talk.args = withModel(talk.program, talk.args, model);
      const line = lineFor(talk);
      if (!line) { watch(record, { ...talk, id: undefined, unsaid: undefined }); fail(record, facts, pid); return; }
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
    const shownOf = ({ failure, step }: Kept) => failure ?? (step === "sent" ? step : undefined);
    const before = new Map([...kept].map(([id, record]) => [id, shownOf(record)]));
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
      for (const { agent } of terminals) {
        const record = kept.get(agent.id);
        if (!record?.lent || record.step === "waiting" || record.step === "sent" || closing.has(agent.id)) continue;
        if (agent.keep) await herdr.labelAgent(agent.id, { keep: false });
        delete record.lent;
        save();
      }
    } catch (error) {
      console.warn(`terminal restore: ${String(error)}`);
      lookIn(RETRY_MS);
    } finally {
      busy = false;
      for (const [id, record] of kept) if (before.get(id) !== shownOf(record)) tell(id);
    }
  };

  const reopening = new Map<string, TerminalTalk | null>();
  const until = async (met: () => boolean, within: number): Promise<boolean> => {
    for (const end = Date.now() + within; !met(); await delay(POLL_MS)) if (closed || Date.now() >= end) return false;
    return true;
  };

  /** Ends an Antigravity terminal's program, whose turn is over, and starts it again on `choice` in the shell herdr puts in its
   * place, in the conversation it was in. Each step is on file before it is taken, so that a restart in the middle is made good. */
  const reopen = async (id: string, choice: TerminalModelChoice, ready: () => boolean): Promise<boolean> => {
    const agent = herdr.getAgent(id), terminal = herdr.getTerminal(id), pid = terminal?.pid, created = terminal?.created_ms, front = terminal?.foreground;
    if (!agent || !pid || !created || !front?.pid) throw conflict("这个终端已经退出，没有换模型。");
    const facts = await read(id, [pid]), run = facts.process(pid), talk = facts.antigravityInFront(pid);
    // One nothing was said in has no conversation on file, and is only started again.
    const was: Talk | undefined = talk?.id ? talk : talk && !agent.turn ? { ...talk, unsaid: true } : undefined;
    if (!run || !was) throw conflict("没有记到这里是哪段对话，没有换模型。");
    const next = { ...was, args: withModel(was.program, was.args, choice), startedAt: Date.now() }, line = lineFor(next);
    if (!line) throw conflict("这段对话重开不了，没有换模型。");

    kept.set(id, { created, run: run.key, conversation: was, ...(agent.keep && !kept.get(id)?.lent ? {} : { lent: true }) });
    save();
    if (!agent.keep) await herdr.labelAgent(id, { keep: true });
    if (!ready()) return false;
    const [on, local] = herdr.resolveTerminalAddress(id).split("/");
    reopening.set(id, was.id ? { ...next, id: was.id } : null);
    try {
      const { code } = await herdr.rpcCall<{ code?: number }>("machine.exec", { ...(local === undefined ? {} : { on }), argv: ["kill", "-9", ...new Set([pid, front.pid, pidOf(was.process)].map(String))], timeout: 10 }, 12_000);
      if (code) throw conflict("没能重开这段对话，没有换模型。");
      tell(id);
      const shell = () => { const now = herdr.getTerminal(id); return now?.pid && now.pid !== pid ? now : undefined; };
      if (!await until(() => Boolean(shell()), REPLACED_WITHIN_MS)) throw conflict("终端还没有回来，对话会在它回来后自动接上。");
      const { pid: into, foreground, status } = shell()!, record = kept.get(id);
      // Seen late: somebody has it already.
      if (!record || (foreground && foreground.pid !== into) || status?.state || isTouched(id, into!)) throw conflict("重开时终端里已经开了别的程序，对话没有接上。");
      Object.assign(record, { conversation: next, step: "sent", sentAt: Date.now(), into });
      save();
      console.log(`terminal restore: ${id} takes up ${was.program} ${was.id ?? ""} on ${choiceLabel(choice)}`);
      herdr.send(id, { text: line }).catch((error) => console.warn(`terminal restore: ${id}: ${String(error)}`));
      const isBack = () => herdr.getAgent(id)?.program === was.program && Boolean(herdr.getTerminal(id)?.status?.state);
      const back = await until(isBack, RESUMED_WITHIN_MS);
      if (closed) return true;
      let after = await read(id, [into!]);
      // It says it is ready a little before it holds its conversation.
      for (const end = Date.now() + HELD_WITHIN_MS; back && was.id && !after.conversationUnder(into!) && Date.now() < end; after = await read(id, [into!])) await delay(HELD_POLL_MS);
      record.run = after.process(into!)?.key ?? record.run;
      if (back) watch(record, after.conversationUnder(into!) ?? next);
      else fail(record, after, into!);
      save();
      if (!back) throw conflict(record.failure!);
      return true;
    } finally {
      reopening.delete(id);
      tell(id);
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
    async reopen(agentId: string, choice: TerminalModelChoice, ready: () => boolean): Promise<boolean> {
      while (busy) await delay(POLL_MS);
      busy = true;
      try { return await reopen(agentId, choice, ready); } finally { busy = false; lookIn(SETTLE_MS); }
    },
    /** A person typed `data` in the app's own view of the terminal. */
    typed(agentId: string, data: string): void {
      const pid = herdr.getAgent(agentId)?.program === "shell" ? herdr.getTerminal(agentId)?.pid : undefined;
      if (!pid || !keysOf(data) || isTouched(agentId, pid)) return;
      touched.set(agentId, pid);
      herdr.labelAgent(agentId, { labels: { "herdr.shell-typed": `${pid} ${Date.now()} 0` } }).catch((error) => console.warn(`terminal restore: ${agentId}: ${String(error)}`));
    },
    /** Whether its program is being changed for another, on the model picked. */
    isReopening: (agentId: string): boolean => reopening.has(agentId),
    /** The conversation being taken up in a terminal whose program does not hold it yet: null for a new one, undefined when none is. */
    takenUp(agentId: string): TerminalTalk | null | undefined {
      const record = kept.get(agentId), talk = record && isBeingResumed(record) ? record.conversation : undefined;
      return reopening.has(agentId) ? reopening.get(agentId) : talk?.id ? { ...talk, id: talk.id } : undefined;
    },
    close(): void { closed = true; clearTimeout(timer); },
  };
}
