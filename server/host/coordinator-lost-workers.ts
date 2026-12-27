// Remembers the named workers each space's coordinator had, so that one that is gone is still told of until the coordinator
// has written its list again: what is being done is read off the terminals, and a terminal that is gone says nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { coordinatorWorkers } from "../../shared/coordinator-overview.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { HerdrClient } from "./herdr-client.ts";

const SAVED = z.record(z.string(), z.record(z.string(), z.object({ name: z.string(), goneAt: z.number().optional() })));
/** The gone workers remembered for one space. */
const KEEP = 50;

export function createLostWorkers({ dataDir, herdr, now = Date.now }: { dataDir: string; herdr: Pick<HerdrClient, "getAgents" | "isConnected">; now?: () => number }) {
  const file = join(dataDir, "coordinator-workers.json");
  let spaces: z.infer<typeof SAVED> = {};
  try { spaces = SAVED.parse(JSON.parse(readFileSync(file, "utf8"))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`coordinator workers: ${file} is unreadable; starting fresh`); }
  let saved = JSON.stringify(spaces);
  const save = () => {
    const next = JSON.stringify(spaces);
    if (next === saved) return;
    try { writeFileAtomic(file, `${next}\n`, { mode: 0o600 }); saved = next; }
    catch (error) { console.warn(`coordinator workers: could not save ${file}: ${String(error)}`); }
  };

  return {
    /** The terminals changed. */
    changed(): void {
      // What was last heard of the terminals does not say which of them are gone.
      if (!herdr.isConnected()) return;
      const agents = herdr.getAgents();
      for (const lead of agents) {
        if (!lead.coordinator || !lead.space) continue;
        const seen = spaces[lead.space] ??= {}, open = new Set<string>(), live = new Set(agents.map(({ id }) => id));
        for (const { worker, task } of coordinatorWorkers(lead, agents)) {
          if (!task || !worker.named) continue;
          open.add(worker.id);
          seen[worker.id] = { name: worker.title.trim() };
        }
        // One that is still open only stopped being this coordinator's worker: it took over as coordinator, or lost its name.
        for (const id of Object.keys(seen)) if (!open.has(id) && live.has(id)) delete seen[id];
        const gone = Object.entries(seen).filter(([id]) => !open.has(id));
        for (const [, entry] of gone) entry.goneAt ??= now();
        for (const [id] of gone.sort(([, a], [, b]) => b.goneAt! - a.goneAt!).slice(KEEP)) delete seen[id];
      }
      save();
    },
    /** The workers of `space` that are gone, the first missed first. Those missed before `writtenAt`, when its coordinator
     * last wrote its list, are forgotten: the list was written knowing of them. */
    in(space: string, writtenAt = 0): { name: string; at: number }[] {
      const seen = spaces[space] ?? {};
      for (const [id, { goneAt }] of Object.entries(seen)) if (goneAt !== undefined && goneAt <= writtenAt) delete seen[id];
      save();
      return Object.values(seen).flatMap(({ name, goneAt }) => (goneAt === undefined ? [] : [{ name, at: goneAt }])).sort((a, b) => a.at - b.at);
    },
  };
}
