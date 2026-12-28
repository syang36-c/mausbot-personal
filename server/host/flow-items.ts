// The jobs `coord item` keeps for a space (~/.local/share/herdr-coordinator/<space>.items.json), as the pages are given them.
import { z } from "zod";

import { FLOW_STATES, type FlowItem } from "../../shared/coordinator-overview.ts";

const engine = z.enum(["claude", "agy"]);
const itemSchema: z.ZodType<FlowItem> = z.object({
  id: z.string(), title: z.string(), topic: z.string().optional(), kind: z.string(), state: z.enum(FLOW_STATES), why: z.string().optional(), waiting: z.literal("quota").optional(),
  goal: z.string(), dirs: z.array(z.string()), keep: z.string(), accept: z.string(),
  asked: z.union([z.object({ answers: z.array(z.object({ question: z.string(), answer: z.string() })) }), z.object({ why: z.string() })]).optional(),
  approved: z.string().optional(), textOnly: z.boolean(), skills: z.array(z.string()), docs: z.array(z.string()),
  writer: engine, reviewer: engine.optional(), sameEngine: z.boolean().optional(), round: z.number(), cap: z.number(),
  branch: z.string().optional(), worktree: z.string().optional(), commit: z.string().optional(),
  runs: z.array(z.object({
    n: z.number(), role: z.enum(["write", "review", "install"]), engine, terminal: z.string().optional(), state: z.enum(["running", "reported", "gone"]), at: z.number(), endedAt: z.number().optional(),
  })),
  report: z.object({ summary: z.string(), checks: z.array(z.string()), decided: z.array(z.string()), shots: z.array(z.string()), at: z.number() }).optional(),
  reviews: z.array(z.object({ verdict: z.enum(["pass", "fail"]), findings: z.string(), round: z.number(), engine, sameEngine: z.boolean().optional(), at: z.number() })),
  notes: z.array(z.string()).optional(), outside: z.array(z.string()).optional(), installNote: z.string().optional(), history: z.array(z.object({ at: z.number(), state: z.string(), note: z.string().optional() })), createdAt: z.number(), updatedAt: z.number(),
});
const fileSchema = z.object({ items: z.array(itemSchema) });

export const parseFlowItems = (text: string): FlowItem[] => fileSchema.parse(JSON.parse(text)).items;
