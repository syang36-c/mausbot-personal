/** The models and thinking levels an AI's program offers on a machine, as that program itself lists them there. */
import { z } from "zod";
import type { TerminalModel } from "../../shared/external-agents.ts";
import { ASK, WITH_PATH, type AgentCommandsExec } from "./agent-commands.ts";

const KEPT_MS = 10 * 60_000;
const KEPT_UNANSWERED_MS = 30_000;
const ANSWER_SECONDS = 15;

/** Those a person can be told of; Codex 0.180 lists others for its own use. */
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max", "ultra"]);
const known = (efforts: readonly string[]) => efforts.filter((effort) => EFFORTS.has(effort));

const claudeAnswer = z.object({ response: z.object({ response: z.object({ models: z.array(z.object({
  value: z.string(), resolvedModel: z.string().optional(), description: z.string(), supportedEffortLevels: z.array(z.string()).default([]),
})) }) }) });
const codexAnswer = z.object({ models: z.array(z.object({
  slug: z.string(), display_name: z.string(), visibility: z.string(), supported_reasoning_levels: z.array(z.object({ effort: z.string() })).default([]),
})) });

/** `on` as herdr-core names the machine, absent for the one the core is on. */
export interface ModelsAt { program: string; on?: string }

const ASKED: Readonly<Record<string, { argv: string[]; input?: string; read(answer: string): TerminalModel[] }>> = {
  claude: {
    argv: ["bash", "-c", ASK, "ask", '"control_response"', "claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json",
      "--verbose", "--no-session-persistence", "--settings", '{"disableAllHooks":true}', "--strict-mcp-config"],
    input: '{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}\n',
    read: (answer) => claudeAnswer.parse(JSON.parse(answer)).response.response.models.filter((model) => model.value !== "default")
      .map((model) => ({ id: model.resolvedModel ?? model.value, label: model.description.split(" · ")[0]!, efforts: known(model.supportedEffortLevels) })),
  },
  codex: {
    argv: ["bash", "-c", `${WITH_PATH}; exec codex debug models`],
    read: (answer) => codexAnswer.parse(JSON.parse(answer)).models.filter((model) => model.visibility === "list")
      .map((model) => ({ id: model.slug, label: model.display_name, efforts: known(model.supported_reasoning_levels.map((level) => level.effort)) })),
  },
  agy: {
    argv: ["bash", "-c", `${WITH_PATH}; exec agy models`],
    read: (answer) => {
      const models = new Map<string, { id: string; label: string; efforts: string[] }>();
      for (const [, row, name] of answer.matchAll(/^(\S+)\t(.+)$/gm)) {
        const effort = /-(low|medium|high|xhigh|max)$/.exec(row!)?.[1];
        const id = effort ? row!.slice(0, -effort.length - 1) : row!, label = effort ? name!.replace(/ \([^()]*\)\s*$/, "") : name!.trim();
        const model = models.get(id) ?? { id, label, efforts: [] };
        models.set(id, { ...model, efforts: effort ? [...model.efforts, effort] : model.efforts });
      }
      return [...models.values()];
    },
  },
};
export const MODEL_PROGRAMS = Object.keys(ASKED);

/** Answers are kept per machine and program, and one program is asked at a time: Claude takes 300 MB to start. */
export function createTerminalModels(exec: AgentCommandsExec, now: () => number = Date.now) {
  const kept = new Map<string, { until: number; models: Promise<TerminalModel[]> }>();
  let last: Promise<unknown> = Promise.resolve();
  return ({ program, on }: ModelsAt): Promise<TerminalModel[]> => {
    const asked = ASKED[program];
    if (!asked) return Promise.resolve([]);
    const key = JSON.stringify([on, program]), hit = kept.get(key);
    if (hit && hit.until > now()) return hit.models;
    const entry = { until: Infinity, models: last.then(async () => {
      const { argv, input, read } = asked;
      const models = await exec({ argv, ...(input ? { input } : {}), ...(on ? { on } : {}), timeout: ANSWER_SECONDS }).then(read).catch(() => []);
      entry.until = now() + (models.length ? KEPT_MS : KEPT_UNANSWERED_MS);
      return models;
    }) };
    kept.set(key, entry);
    last = entry.models;
    return entry.models;
  };
}
