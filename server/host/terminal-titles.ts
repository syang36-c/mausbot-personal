// Remembers the title each terminal was started or renamed with, so that a letter it sent still names it once it is gone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { ExternalAgentStep } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { HerdrClient } from "./herdr-client.ts";

const KEEP = 2_000;
/** How `hc send` opens a message: the sending terminal's address and name. */
const SENDER = /^((?:<pasted_content id="[^"]*">\s*)?<hc from=")([^" ]+)[^"]*/;

export function createTerminalTitles({ dataDir, herdr }: { dataDir: string; herdr: Pick<HerdrClient, "getAgents" | "getTerminal" | "resolveTerminalAddress"> }) {
  const file = join(dataDir, "terminal-titles.json");
  let titles = new Map<string, string>();
  try { titles = new Map(Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(file, "utf8"))))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`terminal titles: ${file} is unreadable; starting fresh`); }

  return {
    /** The terminals, or what is known of one, changed. */
    changed() {
      let news = false;
      for (const { id } of herdr.getAgents()) {
        const terminal = herdr.getTerminal(id), title = terminal?.labels?.["herdr.title"]?.replace(/\s+/g, " ").replaceAll('"', "”").trim();
        if (!terminal || !title || titles.get(terminal.address) === title) continue;
        titles.set(terminal.address, title);
        news = true;
      }
      if (!news) return;
      titles = new Map([...titles].slice(-KEEP));
      try { writeFileAtomic(file, `${JSON.stringify(Object.fromEntries(titles))}\n`, { mode: 0o600 }); }
      catch (error) { console.warn(`terminal titles: could not save ${file}: ${String(error)}`); }
    },
    /** The steps of terminal `id`, with the letters in them signed by title. */
    signed(id: string, steps: ExternalAgentStep[]): ExternalAgentStep[] {
      const machine = /^[^/]+\//.exec(herdr.resolveTerminalAddress(id))?.[0] ?? "";
      return steps.map((step) => {
        const [opening, before, address = ""] = step.role === "user" && step.content ? SENDER.exec(step.content) ?? [] : [];
        const title = opening && titles.get(address.includes("/") ? address : machine + address);
        return title ? { ...step, content: `${before}${address} ${title}${step.content!.slice(opening.length)}` } : step;
      });
    },
  };
}
