// How lively a page is: opens, confirmations and edits decide how high a search hit on it ranks.
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "./atomic.ts";

type Use = { opens: number; openedAt?: number; confirmedAt?: number };

const DAY = 86_400_000;
export const HEAT_MIN = 0.3;
export const HEAT_MAX = 1.5;

/**
 * Only a person's opens count; a bot that reads a file directly leaves no trace.
 * Each open rewrites the whole small file: opens come at a person's pace, so there is nothing to batch.
 */
export function createKbHeat({ file, now = Date.now }: { file: string; now?: () => number }) {
  let uses: Record<string, Use> = {};
  try {
    uses = JSON.parse(readFileSync(file, "utf8")) as Record<string, Use>;
  } catch {
    // no file yet, or one that cannot be read: every page starts cold
  }
  const save = () => writeFileAtomic(file, JSON.stringify(uses));
  const days = (from: number) => Math.max(0, (now() - from) / DAY);

  return {
    opened(path: string) {
      const use = (uses[path] ??= { opens: 0 });
      use.opens += 1;
      use.openedAt = now();
      save();
    },
    confirmed(path: string) {
      (uses[path] ??= { opens: 0 }).confirmedAt = now();
      save();
    },
    score(path: string, mtimeMs: number): number {
      const use = uses[path];
      const latest = Math.max(Number.isFinite(mtimeMs) ? mtimeMs : 0, use?.openedAt ?? 0, use?.confirmedAt ?? 0);
      const confirmed = use?.confirmedAt === undefined ? 0 : 0.3 * Math.exp(-days(use.confirmedAt) / 180);
      const value = 0.3 + 0.6 * Math.exp(-days(latest) / 90) + 0.3 * Math.min(1, (use?.opens ?? 0) / 10) + confirmed;
      return Math.min(HEAT_MAX, Math.max(HEAT_MIN, value));
    },
  };
}

export type KbHeat = ReturnType<typeof createKbHeat>;
