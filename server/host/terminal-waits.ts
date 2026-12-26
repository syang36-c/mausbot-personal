// Tells phones that a terminal has waited a minute for the person, and that it no longer does. What was said is kept on
// disk, so a restart neither says it again nor leaves it standing.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { ServerFrame } from "../../shared/wire.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { HerdrChangeEvent } from "./herdr-client.ts";

const WAIT_MS = 60_000;
/** Ended waits a phone that was away is still told of. */
const KEEP_ENDED = 50;
const fileSchema = z.object({ said: z.record(z.string(), z.string()), ended: z.array(z.string()) });

export type TerminalWaitFrame = Extract<ServerFrame, { kind: "terminal.waits" | "notifications.read" }>;

export function createTerminalWaits({ dataDir, connected, send }: { dataDir: string; /** Whether what is known of the terminals is current. */ connected(): boolean; send(frame: TerminalWaitFrame): void }) {
  const file = join(dataDir, "terminal-waits.json");
  /** By terminal: the id its wait was said under. */
  let said = new Map<string, string>(), ended: string[] = [];
  try {
    const kept = fileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    said = new Map(Object.entries(kept.said));
    ended = kept.ended;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`terminal waits: ${file} is unreadable; starting fresh`);
  }
  /** By terminal: the minute until its wait is said, or until one said and gone from the list is taken back. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const titles = new Map<string, string>();

  const save = () => {
    try { writeFileAtomic(file, `${JSON.stringify({ said: Object.fromEntries(said), ended })}\n`, { mode: 0o600 }); }
    catch (error) { console.warn(`terminal waits: could not save ${file}: ${String(error)}`); }
  };
  const still = (agentId: string) => { clearTimeout(timers.get(agentId)); timers.delete(agentId); };
  const inAMinute = (agentId: string, act: () => void) => {
    if (timers.has(agentId)) return;
    const timer = setTimeout(() => { timers.delete(agentId); if (connected()) act(); }, WAIT_MS);
    timer.unref?.();
    timers.set(agentId, timer);
  };
  const say = (agentId: string) => {
    const id = randomUUID();
    said.set(agentId, id);
    save();
    send({ kind: "terminal.waits", id, agentId, title: titles.get(agentId)! });
  };
  const takeBack = (agentId: string) => {
    const id = said.get(agentId)!;
    said.delete(agentId);
    ended = [...ended, id].slice(-KEEP_ENDED);
    save();
    send({ kind: "notifications.read", threadId: agentId, ids: [id] });
  };

  return {
    /** Every change of the terminals, with all that run now. */
    changed({ agents, changed, removedId }: Pick<HerdrChangeEvent, "agents" | "changed" | "removedId">): void {
      const waiting = new Set<string>();
      for (const agent of agents) {
        if (agent.attention !== "blocked" || agent.parent) continue;
        waiting.add(agent.id);
        titles.set(agent.id, agent.title);
        if (said.has(agent.id)) still(agent.id);
        else inAMinute(agent.id, () => say(agent.id));
      }
      for (const agentId of titles.keys()) if (!waiting.has(agentId) && !said.has(agentId)) { still(agentId); titles.delete(agentId); }
      for (const agentId of said.keys()) {
        if (waiting.has(agentId)) continue;
        if (removedId === agentId || changed?.id === agentId || agents.some((agent) => agent.id === agentId)) { still(agentId); takeBack(agentId); }
        // Missing from a list just read, perhaps because its machine is not back yet.
        else inAMinute(agentId, () => takeBack(agentId));
      }
    },
    /** The ids of the latest waits that ended, for a stream that may have missed it. */
    ended: (): readonly string[] => ended,
  };
}
