// Which conversation each WSL terminal's program is in, by the processes the terminal itself runs: its folder and its
// title are shared with others, so they never tell.
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { RESUMABLE } from "./agent-resume.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { readMachineFacts, type TerminalTalk } from "./machine-facts.ts";

/** One answer serves every terminal asked about for this long. */
const FRESH_MS = 2_000;

export function createTerminalTalks(herdr: Pick<HerdrClient, "getAgents" | "getTerminal" | "resolveTerminalAddress" | "rpcCall">) {
  let latest: { at: number; answered: boolean; pids: ReadonlyMap<string, number>; talks: Promise<ReadonlyMap<string, TerminalTalk>> } | undefined;
  const last = new Map<string, { pid: number; talk: TerminalTalk }>();

  const pidOf = ({ id, machine, program, pid, attention }: ExternalAgentRecord): number | undefined =>
    (machine === "wsl" && Object.hasOwn(RESUMABLE, program) && attention !== "finished" ? herdr.getTerminal(id)?.pid ?? pid : undefined);

  const readAll = (agent: ExternalAgentRecord, pid: number) => {
    const agents = [agent, ...herdr.getAgents().filter(({ id }) => id !== agent.id)];
    const pids = new Map(agents.flatMap((each) => { const own = each === agent ? pid : pidOf(each); return own ? [[each.id, own] as const] : []; }));
    const talks = readMachineFacts(herdr, agent.id, ["under", ...[...pids.values()].map(String)]).then((facts) => new Map(agents.flatMap(({ id, program }) => {
      const own = pids.get(id), talk = own && facts.talkUnder(own, program);
      if (!talk) return [];
      last.set(id, { pid: own, talk });
      return [[id, talk] as const];
    })));
    const read: NonNullable<typeof latest> = { at: Date.now(), answered: false, pids, talks };
    latest = read;
    const done = () => { read.answered = true; };
    talks.then(done, done);
    return read;
  };

  /** The conversation a coordinator was in when another took over from it. */
  const noted = (agentId: string): TerminalTalk | undefined => {
    const talk = herdr.getTerminal(agentId)?.labels?.["herdr.talk"];
    return talk ? JSON.parse(talk) as TerminalTalk : undefined;
  };

  return {
    /** Null when nothing was said in the terminal yet, undefined when its conversation cannot be told. */
    async of(agent: ExternalAgentRecord): Promise<TerminalTalk | null | undefined> {
      const pid = pidOf(agent), known = last.get(agent.id);
      if (!pid) return agent.attention === "finished" ? known?.talk ?? noted(agent.id) : undefined;
      const read = latest && latest.pids.get(agent.id) === pid && (!latest.answered || Date.now() - latest.at < FRESH_MS) ? latest : readAll(agent, pid);
      try {
        return (await read.talks).get(agent.id) ?? (agent.turn ? undefined : null);
      } catch {
        return known?.pid === pid ? known.talk : undefined;
      }
    },
    forget(agentId: string): void { last.delete(agentId); latest = undefined; },
  };
}
