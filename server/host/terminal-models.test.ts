import { expect, it, vi } from "vitest";
import type { AgentCommandsExec } from "./agent-commands.ts";
import { createTerminalModels } from "./terminal-models.ts";

const answering = (answer: string) => vi.fn<AgentCommandsExec>(async () => answer);

it("offers the models Claude Code reports on that machine, by the names it runs them under", async () => {
  const levels = { supportedEffortLevels: ["low", "max"] };
  const exec = answering(`${JSON.stringify({ type: "control_response", response: { response: { commands: [], models: [
    { value: "default", resolvedModel: "claude-opus-5-6", description: "Use the default model (currently Opus 5.6) · $4", ...levels },
    { value: "opus", resolvedModel: "claude-opus-5-6", description: "Opus 5.6 · For complex work · $4", ...levels },
    { value: "haiku", resolvedModel: "claude-haiku-5-5", description: "Haiku 5.5 · Fast" },
  ] } } })}\n`);
  expect(await createTerminalModels(exec)({ program: "claude", on: "box" })).toEqual([
    { id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["low", "max"] }, { id: "claude-haiku-5-5", label: "Haiku 5.5", efforts: [] },
  ]);
  expect(exec).toHaveBeenCalledWith(expect.objectContaining({ on: "box" }));
});

it("offers the models Codex lists, with the thinking levels each takes", async () => {
  expect(await createTerminalModels(answering(JSON.stringify({ models: [
    { slug: "gpt-6.3-astra", display_name: "GPT-6.3-Astra", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "ultra" }, { effort: "persistent" }] },
    { slug: "hidden", display_name: "Hidden", visibility: "hide", supported_reasoning_levels: [] },
  ] })))({ program: "codex" })).toEqual([{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["low", "ultra"] }]);
});

it("folds Antigravity's row per thinking level into one model", async () => {
  expect(await createTerminalModels(answering("Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-xhigh\tGemini Neon (XHigh)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n"))({ program: "agy" })).toEqual([
    { id: "gemini-4-neon", label: "Gemini Neon", efforts: ["high", "xhigh"] }, { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", efforts: [] },
  ]);
});

it("asks a machine once for a while, and again soon after one that did not answer", async () => {
  let now = 0;
  const exec = vi.fn<AgentCommandsExec>(async () => { throw new Error("offline"); });
  const models = createTerminalModels(exec, () => now);
  expect(await models({ program: "codex" })).toEqual([]);
  now = 60_000;
  exec.mockResolvedValue(JSON.stringify({ models: [{ slug: "a", display_name: "A", visibility: "list", supported_reasoning_levels: [] }] }));
  expect(await models({ program: "codex" })).toHaveLength(1);
  now = 120_000;
  await models({ program: "codex" });
  expect(exec).toHaveBeenCalledTimes(2);
  await models({ program: "codex", on: "box" });
  expect(exec).toHaveBeenCalledTimes(3);
  expect(await models({ program: "shell" })).toEqual([]);
});
