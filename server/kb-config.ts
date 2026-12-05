import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { z } from "zod";

/** The `kb` section of the app config: the knowledge base folder, absent meaning ~/kb. */
export const kbConfigSchema = z.object({
  root: z.string().trim().min(1).refine((v) => isAbsolute(v), "kb.root must be an absolute path").optional(),
  /** The bot that files captures into the knowledge base. */
  stewardBotId: z.string().trim().min(1).optional(),
  /** Search by meaning is on. */
  deepSearch: z.boolean().optional(),
}).strict();

export function kbRoot(cfg: { kb?: z.output<typeof kbConfigSchema> }): string {
  return cfg.kb?.root ?? join(homedir(), "kb");
}
