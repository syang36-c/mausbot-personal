// What a space's coordinator has in hand beyond its open terminals and its list: the workers whose terminals ended, which come
// from herdr's own record of why, and what the person did on the overview, which is kept here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { EndedWorker, OverviewAction, OverviewActionResult, CoordinatorOverview, OverviewFacts } from "../../shared/coordinator-overview.ts";
import { parseCoordinatorList, sameThingIn } from "../../shared/coordinator-overview.ts";
import { externalAgentMachineName, type ExternalAgentRecord, type ExternalAgentSendRequest, type TerminalModelChoice } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import { RESUMABLE, withModel, type Conversation } from "./agent-resume.ts";
import type { HerdrClient, HerdrTerminal } from "./herdr-client.ts";
import { readMachineFacts } from "./machine-facts.ts";
import { conflict } from "./terminal-panel.ts";

const deskSchema = z.object({
  answers: z.array(z.object({ question: z.string(), at: z.number() })).default([]),
  carriedOn: z.number().optional(),
  /** The keys of the `done` rows the person has looked at. */
  seen: z.array(z.string()).default([]),
  /** Ended workers no longer shown: taken up again, put away, or accounted for by a list written since. */
  settled: z.array(z.string()).default([]),
  putAway: z.object({ at: z.number(), gone: z.array(z.string()), list: z.boolean() }).optional(),
});
const fileSchema = z.record(z.string(), deskSchema);
type Desk = z.infer<typeof deskSchema>;

/** Why herdr 0.1.22 says a terminal ended, or null when someone closed it or its program was done. */
export function causeOf({ reason, exit_code }: Pick<HerdrTerminal, "reason" | "exit_code">): EndedWorker["cause"] | null {
  if (reason === "killed" || (reason === "exited" && exit_code === 0)) return null;
  if (reason === "stopped_by_restart") return "restart";
  return reason === "exited" && typeof exit_code === "number" ? "crash" : "ended";
}

const ANSWERS_KEPT = 200;
const spaceName = (space: string) => space.split("/").at(-1)!;

export function createCoordinatorDesk({ dataDir, herdr, conversationOf, runsOn, moveList, tell, now = Date.now }: {
  dataDir: string;
  herdr: Pick<HerdrClient, "getAgents" | "getAgent" | "getTerminal" | "resolveTerminalAddress" | "rpcCall" | "spawn">;
  /** The conversation a terminal was last seen in. */
  conversationOf(agentId: string): Conversation | undefined;
  /** What a conversation ran on, as far as that can be told. */
  runsOn(agent: ExternalAgentRecord, talk: Conversation): Promise<TerminalModelChoice>;
  /** Renames the coordinator's list to one kept beside it, or `back`. */
  moveList(options: { machine: string; space: string; stamp: number; back?: boolean }): Promise<void>;
  /** Says something to the coordinator; throws when it does not take messages now. */
  tell(agentId: string, text: string): Promise<unknown>;
  now?: () => number;
}) {
  const file = join(dataDir, "coordinator-desk.json");
  let desks: Record<string, Desk> = {};
  try { desks = fileSchema.parse(JSON.parse(readFileSync(file, "utf8"))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`coordinator desk: ${file} is unreadable; starting fresh`); }
  const deskOf = (space: string) => desks[space] ?? deskSchema.parse({});
  const change = (space: string, next: Partial<Desk>) => {
    desks = { ...desks, [space]: { ...deskOf(space), ...next } };
    writeFileAtomic(file, `${JSON.stringify(desks)}\n`, { mode: 0o600 });
  };
  const settle = (space: string, ids: readonly string[]) => { if (ids.length) change(space, { settled: [...new Set([...deskOf(space).settled, ...ids])] }); };

  const ended = (lead: ExternalAgentRecord): EndedWorker[] => {
    const space = lead.space!, { settled } = deskOf(space);
    const isFrom = (parent: string | undefined): boolean => parent !== undefined && (parent === lead.id || isFrom(herdr.getAgent(parent)?.parent));
    return herdr.getAgents({ includeFinished: true }).flatMap((agent) => {
      const { parent } = agent;
      if (agent.space !== space || agent.attention !== "finished" || !agent.named || agent.coordinator || !parent || settled.includes(agent.id)) return [];
      // What an open terminal started is that one's to look after.
      const starter = parent === lead.id ? undefined : herdr.getAgent(parent);
      if (starter && starter.attention !== "finished") return [];
      const terminal = herdr.getTerminal(agent.id)!, cause = causeOf(terminal);
      if (!cause || terminal.labels?.["herdr.role"]) return [];
      return [{
        id: agent.id, name: agent.title.trim(), cause, at: terminal.finished_ms ?? 0, resumable: conversationOf(agent.id) !== undefined,
        ...(agent.topic ? { topic: agent.topic } : {}), ...(agent.helps ? { helps: agent.helps } : starter ? { helps: starter.id } : {}), ...(isFrom(parent) ? {} : { former: true as const }),
      }];
    });
  };

  /** Opens an ended worker's conversation in a new terminal that stands in its place. */
  const reopen = async (lead: ExternalAgentRecord, id: string, model: TerminalModelChoice, reopened: ReadonlyMap<string, ExternalAgentRecord>): Promise<ExternalAgentRecord> => {
    const talk = conversationOf(id), terminal = herdr.getTerminal(id), agent = herdr.getAgent(id);
    if (!terminal || !agent || !talk) throw new Error("没有记到它是哪段对话，恢复不了。");
    const helped = agent.helps === undefined ? undefined : reopened.get(agent.helps), starter = reopened.get(agent.parent ?? "") ?? lead;
    const labels = Object.fromEntries(Object.entries(terminal.labels ?? {}).filter(([key]) => !["herdr.seen", "herdr.space", "herdr.model"].includes(key)));
    const { agent: opened } = await herdr.spawn(
      { source: "herdr", machine: lead.machine, program: talk.program, name: terminal.name ?? agent.title, cwd: talk.cwd, space: agent.space, keep: false },
      { ...labels, "herdr.title": agent.title, "herdr.lead": starter.terminalId!, ...(helped ? { "herdr.for": helped.terminalId! } : {}) }, RESUMABLE[talk.program].resume(withModel(talk.program, talk.args, model), talk.id));
    if (!opened) throw new Error("终端没有开起来。");
    return opened;
  };

  const resume = async (lead: ExternalAgentRecord, space: string, ids: readonly string[]): Promise<Omit<OverviewActionResult, "overview">> => {
    const known = new Set(ended(lead).map((each) => each.id)), failed: NonNullable<OverviewActionResult["failed"]> = [], opened = new Map<string, ExternalAgentRecord>();
    // Before the facts are read: a long conversation takes its time, and may be opened elsewhere meanwhile.
    const models = new Map(await Promise.all([...new Set(ids)].map(async (id) => {
      const agent = herdr.getAgent(id), talk = conversationOf(id);
      return [id, known.has(id) && agent && talk ? await runsOn(agent, talk) : {}] as const;
    })));
    const facts = await readMachineFacts(herdr, lead.id, []);
    for (const id of new Set(ids)) {
      if (!known.has(id)) continue;
      const talk = conversationOf(id);
      if (talk && facts.isOpen(talk.program, talk.id)) { failed.push({ id, reason: "这段对话已经在别的终端里开着。" }); continue; }
      try {
        opened.set(id, await reopen(lead, id, models.get(id)!, opened));
        settle(space, [id]);
      } catch (error) { failed.push({ id, reason: error instanceof Error ? error.message : String(error) }); }
    }
    let untold = false;
    if (opened.size) {
      const names = [...opened.values()].map(({ title, terminalId }) => `${title}（${terminalId!.split("/").at(-1)}）`).join("、");
      const text = `<hc>用户在页面上恢复了这些停掉的工人：${names}。对话都接着，但现在都停着没动。看各自做到哪：没做完的让它接着做，做完的照常验收。</hc>`;
      await tell(lead.id, text).catch(() => { untold = true; });
    }
    return { ...(failed.length ? { failed } : {}), ...(untold ? { untold } : {}) };
  };

  return {
    /** What a coordinator's overview is made of, besides its terminals. `list`: its list as it is now. */
    facts(lead: ExternalAgentRecord, list: OverviewFacts["list"]): Pick<OverviewFacts, "lost" | "answers" | "carriedOn" | "seen"> {
      const { space } = lead;
      if (!space) return { lost: [] };
      const lost = ended(lead);
      if (list) {
        const { tasks } = parseCoordinatorList(list.text), isSame = sameThingIn([...tasks, ...lost]);
        try { settle(space, lost.filter((each) => each.at <= list.writtenAt && tasks.some((task) => task.state !== "decide" && isSame(task, each))).map(({ id }) => id)); }
        catch (error) { console.warn(`coordinator desk: could not save ${file}: ${String(error)}`); }
      }
      const { answers, carriedOn, seen, settled } = deskOf(space);
      return { lost: lost.filter(({ id }) => !settled.includes(id)), answers, carriedOn, seen: new Set(seen) };
    },
    /** When the person last put something away, while that can be undone: a list written since stands. */
    putAway(space: string, writtenAt = 0): string | undefined {
      const { putAway } = deskOf(space);
      return putAway && putAway.at > writtenAt ? new Date(putAway.at).toISOString() : undefined;
    },
    /** Notes a message the person sends a coordinator from its overview; what it gives back is for one that does not go. */
    noteSent(space: string, about: NonNullable<ExternalAgentSendRequest["about"]>): () => void {
      const { answers, carriedOn } = deskOf(space);
      if ("leftover" in about) { change(space, { carriedOn: now() }); return () => change(space, { carriedOn }); }
      const answer = { question: about.question, at: now() };
      change(space, { answers: [...answers, answer].slice(-ANSWERS_KEPT) });
      return () => change(space, { answers: deskOf(space).answers.filter((each) => each !== answer) });
    },
    async act(lead: ExternalAgentRecord, request: OverviewAction, overview: CoordinatorOverview): Promise<Omit<OverviewActionResult, "overview">> {
      const space = lead.space, place = { machine: externalAgentMachineName(lead), space: spaceName(space ?? "") };
      if (!space) throw conflict("这个总协调者不在空间里。");
      if (request.action === "resume") return resume(lead, space, request.gone);
      if (request.action === "seen") {
        const looked = new Set([...deskOf(space).seen, ...request.keys]);
        change(space, { seen: overview.rows.flatMap(({ state, key }) => (state === "done" && looked.has(key) ? [key] : [])) });
      }
      else if (request.action === "putAway") {
        const { leftover } = overview, list = !request.gone && leftover?.writtenAt !== undefined, at = now();
        const shown = new Set([...overview.rows, ...leftover?.rows ?? []].flatMap(({ gone = [] }) => gone));
        const gone = (request.gone ?? leftover?.rows.flatMap((row) => row.gone ?? []) ?? []).filter((id) => shown.has(id));
        if (list) await moveList({ ...place, stamp: at });
        if (list || gone.length) change(space, { putAway: { at, gone, list }, settled: [...new Set([...deskOf(space).settled, ...gone])] });
      } else {
        const { putAway, settled } = deskOf(space);
        if (!putAway || !overview.putAway) throw conflict("清单已经重写过，放不回来了。");
        if (putAway.list) await moveList({ ...place, stamp: putAway.at, back: true });
        change(space, { putAway: undefined, settled: settled.filter((id) => !putAway.gone.includes(id)) });
      }
      return {};
    },
  };
}
