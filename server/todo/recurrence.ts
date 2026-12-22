// What the server takes as a repeat rule, and the fixed ids of its occurrences.
import { createHash } from "node:crypto";
import { z } from "zod";

import type { Rule } from "../../shared/todo-rule.ts";

const weekday = z.number().int().min(1).max(7);
const ruleShape = z.strictObject({
  unit: z.enum(["day", "week", "month", "year"]),
  every: z.number().int().min(1).max(99),
  basis: z.enum(["schedule", "done"]),
  weekdays: z.array(weekday).min(1).optional(),
  day: z.union([z.number().int().min(1).max(31), z.literal("last")]).optional(),
  nth: z.strictObject({ n: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]), weekday }).optional(),
}) satisfies z.ZodType<Rule>;

export const parseRule = (value: unknown): Rule | null => ruleShape.safeParse(value).data ?? null;

/** UUIDv5: `name` in the namespace of `id`, so every device arrives at the same one. */
export function uuid5(id: string, name: string): string {
  const hex = id.replace(/-/g, "");
  const namespace = /^[0-9a-f]{32}$/i.test(hex) ? Buffer.from(hex, "hex") : Buffer.from(id);
  const bytes = createHash("sha1").update(namespace).update(name).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

export const occurrenceId = (seriesId: string, date: string): string => uuid5(seriesId, date);
