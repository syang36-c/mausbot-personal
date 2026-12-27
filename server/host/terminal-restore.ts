// After WSL or herdr restarts, herdr puts an empty shell where each kept terminal's program was. This takes the
// conversation that ran there up again, and closes the shells that had none. A shell in use is left as it is.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import { RESUMABLE, resumeLine } from "./agent-resume.ts";
import type { HerdrChangeEvent, HerdrClient } from "./herdr-client.ts";
import { MACHINE_FACTS_SCRIPT, parseMachineFacts, type MachineFacts } from "./machine-facts.ts";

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
const conversationSchema = z.object({ program: programSchema, id: z.string().optional(), process: z.string(), cwd: z.string(), args: z.array(z.string()) });
/** `run` is the process herdr started in the terminal. `step` is how far its replacement was dealt with: none for one
 * that is only watched. It is saved as `sent` before anything is typed, so nothing is ever typed twice. */
const recordSchema = z.object({
  created: z.number(), run: z.string(), conversation: conversationSchema.optional(),
  step: z.enum(["waiting", "sent", "failed"]).optional(), failure: z.string().optional(), typedAt: z.number().optional(),
});
const fileSchema = z.record(z.string(), recordSchema);
type Kept = z.infer<typeof recordSchema>;
type Shown = { agent: ExternalAgentRecord; pid: number; created: number };

/** One line that is only a prompt: a screen an unused shell shows. */
const guessEmptyPrompt = (screen: string) => /^[^\n]*[$#%>❯➜]$/.test(screen.trim());

export function createTerminalRestore({ dataDir, herdr, changed: tell }: {
  dataDir: string;
  herdr: Pick<HerdrClient, "isConnected" | "getAgents" | "getTerminal" | "resolveTerminalAddress" | "readScreen" | "send" | "closeAgent" | "rpcCall">;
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

  const leftAt = new Map<string, number>(), sentAt = new Map<string, number>();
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
    if (agent.machine !== "wsl" || !agent.keep || !agent.canSend) return [];
    const terminal = herdr.getTerminal(agent.id);
    return terminal?.pid && terminal.created_ms ? [{ agent, pid: terminal.pid, created: terminal.created_ms }] : [];
  });

  const read = async (agentId: string, pids: number[]): Promise<MachineFacts> => {
    const [on, local] = herdr.resolveTerminalAddress(agentId).split("/");
    const { stdout } = await herdr.rpcCall<{ stdout?: string }>(
      "machine.exec", { ...(local === undefined ? {} : { on }), argv: ["sh", "-c", MACHINE_FACTS_SCRIPT, "sh", ...pids.map(String)], timeout: 10 }, 12_000);
    return parseMachineFacts(Buffer.from(stdout ?? "", "base64").toString("utf8"));
  };

  const watch = (record: Kept, conversation?: Kept["conversation"]) => {
    record.conversation = conversation;
    delete record.step; delete record.failure; delete record.typedAt;
  };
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
    if (record ? record.run !== run.key : run.startedMs - created > REPLACED_AFTER_MS) {
      record = { created, run: run.key, ...(record?.conversation ? { conversation: record.conversation } : {}), step: "waiting" };
      leftAt.delete(agent.id);
    }
    record ??= { created, run: run.key };
    kept.set(agent.id, record);

    const talk = facts.conversationUnder(pid);
    if (talk) { watch(record, talk); leftAt.delete(agent.id); return; }
    if (record.step === "waiting") return;
    if (record.step === "sent") {
      const waited = Date.now() - (sentAt.get(agent.id) ?? 0);
      if (waited < RESUMED_WITHIN_MS) lookIn(RESUMED_WITHIN_MS - waited);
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

  /** Settles one replaced shell, on facts read for it alone just before. */
  const settle = async (id: string) => {
    const screen = (await herdr.readScreen(id, { lines: 50 })).text;
    const terminal = shown().find(({ agent }) => agent.id === id), record = kept.get(id);
    if (!terminal || record?.step !== "waiting") return;
    const { agent, pid } = terminal;
    const facts = await read(id, [pid]);
    const run = facts.process(pid);
    if (kept.get(id) !== record || record.step !== "waiting" || run?.key !== record.run) return;
    if (!screen.trim() && Date.now() - run.startedMs < SHELL_START_MS) { lookIn(STARTING_MS); return; }
    if (!guessEmptyPrompt(screen) || facts.typedAt(pid) !== undefined || facts.hasChildren(pid)) { watch(record); return; }

    const talk = record.conversation;
    if (talk && !talk.id) { fail(record, facts, pid); return; }
    const open = talk && (facts.isOpen(talk.program, talk.id!) || [...kept].some(([other, { step, conversation }]) =>
      other !== id && step === "sent" && conversation?.program === talk.program && conversation.id === talk.id));
    if (talk && !open) {
      const line = resumeLine({ ...talk, id: talk.id! });
      if (!line) { watch(record, { ...talk, id: undefined }); fail(record, facts, pid); return; }
      record.step = "sent";
      save();
      sentAt.set(id, Date.now());
      lookIn(RESUMED_WITHIN_MS);
      console.log(`terminal restore: ${id} takes up ${talk.program} ${talk.id}`);
      // The look that follows tells whether it was taken up, whatever this said.
      await herdr.send(id, { text: line }).catch((error) => console.warn(`terminal restore: ${id}: ${String(error)}`));
    } else if (agent.coordinator) {
      watch(record);
    } else {
      console.log(`terminal restore: ${id} is an empty shell after a restart; closing it`);
      await herdr.closeAgent(id);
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
      for (const { agent } of waiting) {
        if (closed) return;
        await settle(agent.id);
        save();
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
      const closing = closingId && kept.get(closingId);
      // Forgotten before it is closed: a terminal whose machine is down comes back when that does.
      if (closing) { watch(closing); trySave(); return; }
      if (removedId && kept.delete(removedId)) trySave();
      const key = agents.filter(({ machine, keep }) => machine === "wsl" && keep)
        .map(({ id, pid, program, turn, attention }) => [id, pid, herdr.getTerminal(id)?.pid, program, turn, attention].join()).join(" ");
      if (key === lastKey && !resynced) return;
      lastKey = key;
      lookIn(SETTLE_MS);
    },
    /** Why a terminal's conversation did not come back, until the person uses the terminal. */
    failure: (agentId: string): string | undefined => kept.get(agentId)?.failure,
    close(): void { closed = true; clearTimeout(timer); },
  };
}
