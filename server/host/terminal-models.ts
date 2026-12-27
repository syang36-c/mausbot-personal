/** The models and thinking levels an AI's program offers on a machine, as that program itself lists them there. */
import { z } from "zod";
import type { TerminalModel, TerminalModels } from "../../shared/external-agents.ts";
import { shortModelName } from "./adapters/agy-transcript.ts";
import { ASK, WITH_PATH, type AgentCommandsExec } from "./agent-commands.ts";

const KEPT_MS = 10 * 60_000;
const KEPT_UNANSWERED_MS = 30_000;
const ANSWER_SECONDS = 15;

/** Those a person can be told of; Codex 0.180 lists others for its own use. */
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max", "ultra"]);
const known = (efforts: readonly string[]) => efforts.filter((effort) => EFFORTS.has(effort));

const claudeAnswer = z.object({ response: z.object({ response: z.object({ models: z.array(z.object({
  value: z.string(), resolvedModel: z.string().optional(), displayName: z.string(), overflow: z.boolean().optional(), supportedEffortLevels: z.array(z.string()).default([]),
})) }) }) });
const codexAnswer = z.object({ models: z.array(z.object({
  slug: z.string(), display_name: z.string(), visibility: z.string(), upgrade: z.unknown().optional(), supported_reasoning_levels: z.array(z.object({ effort: z.string() })).default([]),
})) });
const settingsFile = z.object({ model: z.string().optional(), effortLevel: z.string().optional() });

/** The first line is the program's settings file, empty where it has none. */
const settingsIn = (answer: string) => {
  try { return settingsFile.parse(JSON.parse(answer.slice(0, answer.indexOf("\n")))); } catch { return {}; }
};
/** The id tells the version, which an account's own list may leave out of the name. */
const labelOf = (id: string, name: string) => { const short = shortModelName(id); return short === id ? name : short; };
const startsOn = (label: string | undefined, effort: string | undefined): Pick<TerminalModels, "default"> =>
  label ? { default: { label, ...(effort && EFFORTS.has(effort) ? { effort } : {}) } } : {};
const AGY_LEVEL = / \((Low|Medium|High|XHigh|Max)\)$/;

/** `on` as herdr-core names the machine, absent for the one the core is on. */
export interface ModelsAt { program: string; on?: string }

const ASKED: Readonly<Record<string, { argv: string[]; input?: string; read(answer: string): TerminalModels }>> = {
  claude: {
    argv: ["bash", "-c", `tr -d '\\n' < "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json" 2>/dev/null; echo; ${ASK}`, "ask", '"control_response"', "claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json",
      "--verbose", "--no-session-persistence", "--settings", '{"disableAllHooks":true}', "--strict-mcp-config"],
    input: '{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}\n',
    read: (answer) => {
      const listed = claudeAnswer.parse(JSON.parse(answer.slice(answer.indexOf("\n") + 1))).response.response.models;
      const models = new Map<string, TerminalModel>();
      for (const { value, resolvedModel: id = value, displayName, overflow, supportedEffortLevels } of listed) {
        if (value !== "default" && !models.has(id)) models.set(id, { id, label: labelOf(id, displayName), efforts: known(supportedEffortLevels), ...(overflow ? { older: true } : {}) });
      }
      const { model = "default", effortLevel } = settingsIn(answer);
      const id = listed.find(({ value, resolvedModel }) => model === value || model === resolvedModel)?.resolvedModel ?? model;
      return { models: [...models.values()], ...startsOn(id === "default" ? undefined : models.get(id)?.label ?? shortModelName(id), effortLevel) };
    },
  },
  codex: {
    argv: ["bash", "-c", `sed '/^[[:space:]]*\\[/,$d' "\${CODEX_HOME:-$HOME/.codex}/config.toml" 2>/dev/null; echo; ${WITH_PATH}; exec codex debug models`],
    read: (answer) => {
      const at = answer.search(/^\{/m), setting = (key: string) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m").exec(answer.slice(0, at))?.[1];
      const model = setting("model");
      return {
        models: codexAnswer.parse(JSON.parse(answer.slice(at))).models.filter(({ visibility }) => visibility === "list").map(({ slug, display_name, upgrade, supported_reasoning_levels }) =>
          ({ id: slug, label: labelOf(slug, display_name), efforts: known(supported_reasoning_levels.map(({ effort }) => effort)), ...(upgrade ? { older: true as const } : {}) })),
        ...startsOn(model && shortModelName(model), setting("model_reasoning_effort")),
      };
    },
  },
  agy: {
    argv: ["bash", "-c", `tr -d '\\n' < "$HOME/.gemini/antigravity-cli/settings.json" 2>/dev/null; echo; ${WITH_PATH}; exec agy models`],
    read: (answer) => {
      const models = new Map<string, TerminalModel>(), labels = new Map<string, string>();
      for (const [, row, name] of answer.matchAll(/^(\S+)\t(.+)$/gm)) {
        const effort = /-(low|medium|high|xhigh|max)$/.exec(row!)?.[1];
        const id = effort ? row!.slice(0, -effort.length - 1) : row!, own = effort ? name!.trim().replace(AGY_LEVEL, "") : name!.trim(), label = labelOf(id, own);
        labels.set(own, label);
        const model = models.get(id) ?? { id, label, efforts: [] };
        models.set(id, { ...model, efforts: effort ? [...model.efforts, effort] : model.efforts });
      }
      const { model } = settingsIn(answer);
      return { models: [...models.values()], ...startsOn(labels.get(model?.replace(AGY_LEVEL, "") ?? ""), model && AGY_LEVEL.exec(model)?.[1]!.toLowerCase()) };
    },
  },
};
export const MODEL_PROGRAMS = Object.keys(ASKED);

/** Answers are kept per machine and program, and one program is asked at a time: Claude takes 300 MB to start. */
export function createTerminalModels(exec: AgentCommandsExec, now: () => number = Date.now) {
  const kept = new Map<string, { until: number; models: Promise<TerminalModels> }>();
  let last: Promise<unknown> = Promise.resolve();
  return ({ program, on }: ModelsAt): Promise<TerminalModels> => {
    const asked = ASKED[program];
    if (!asked) return Promise.resolve({ models: [] });
    const key = JSON.stringify([on, program]), hit = kept.get(key);
    if (hit && hit.until > now()) return hit.models;
    const entry = { until: Infinity, models: last.then(async (): Promise<TerminalModels> => {
      const { argv, input, read } = asked;
      const answer = await exec({ argv, ...(input ? { input } : {}), ...(on ? { on } : {}), timeout: ANSWER_SECONDS }).then(read).catch((): TerminalModels => ({ models: [] }));
      entry.until = now() + (answer.models.length ? KEPT_MS : KEPT_UNANSWERED_MS);
      return answer;
    }) };
    kept.set(key, entry);
    last = entry.models;
    return entry.models;
  };
}
