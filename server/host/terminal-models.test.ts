import { expect, it, vi } from "vitest";
import type { AgentCommandsExec } from "./agent-commands.ts";
import { CLAUDE_MODELS } from "./terminal-models.fixture.ts";
import { createTerminalModels } from "./terminal-models.ts";

const answering = (answer: string) => vi.fn<AgentCommandsExec>(async () => answer);

const claude = (settings: string, models: unknown[]) => answering(`${settings}\n${JSON.stringify({ type: "control_response", response: { response: { commands: [], models } } })}\n`);

it("names each of Claude Code's models once, the older ones marked, and the one it starts on", async () => {
  const exec = claude("{}", CLAUDE_MODELS);
  const read = await createTerminalModels(exec)({ program: "claude", on: "box" });
  expect(read.models.map(({ label, older }) => (older ? `(${label})` : label))).toEqual(["Opus 5.6", "Fable 5.2", "Sonnet 5.6", "Haiku 5.5",
    "(Opus 5.5)", "(Sonnet 5.5)", "(Fable 5.1)", "(Haiku 4.5)", "(Sonnet 5)", "(Opus 5)", "(Fable 5)", "(Opus 4.8)", "(Opus 4.7)", "(Opus 4.6)"]);
  expect(read.models[0]).toEqual({ id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["low", "medium", "high", "xhigh", "max"] });
  expect(read.default).toEqual({ label: "Opus 5.6" });
  expect(exec).toHaveBeenCalledWith(expect.objectContaining({ on: "box" }));
});

it("tells the model the person's own Claude Code settings start on, before the account's", async () => {
  expect((await createTerminalModels(claude('{"model":"sonnet","effortLevel":"high"}', CLAUDE_MODELS))({ program: "claude" })).default).toEqual({ label: "Sonnet 5.6", effort: "high" });
});

it("names the models of an account whose list words them another way", async () => {
  const models = [{ value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)", description: "Use the default model (currently Opus 5.6) · $4" },
    { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6 · For complex work · $4" }, { value: "house", displayName: "House model", description: "Ours" }];
  expect((await createTerminalModels(claude("", models))({ program: "claude" })).models.map(({ label }) => label)).toEqual(["Opus 5.6", "House model"]);
});

it("offers the models Codex lists, with the thinking levels each takes", async () => {
  expect(await createTerminalModels(answering(`model = "gpt-6.3-astra"\nmodel_reasoning_effort = "high"\n\n${JSON.stringify({ models: [
    { slug: "gpt-6.3-astra", display_name: "GPT-6.3-Astra", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "ultra" }, { effort: "persistent" }] },
    { slug: "gpt-5.6-sol", display_name: "GPT-5.6-Sol", visibility: "list", upgrade: { model: "gpt-6-sol" }, supported_reasoning_levels: [] },
    { slug: "hidden", display_name: "Hidden", visibility: "hide", supported_reasoning_levels: [] },
  ] })}`))({ program: "codex" })).toEqual({
    models: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra", efforts: ["low", "ultra"] }, { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", efforts: [], older: true }],
    default: { label: "GPT-6.3 Astra", effort: "high" },
  });
});

it("folds Antigravity's row per thinking level into one model", async () => {
  expect(await createTerminalModels(answering("{\"model\": \"Claude Opus 5.5 (High)\"}\nFetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-xhigh\tGemini Neon (XHigh)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n"))({ program: "agy" })).toEqual({ models: [
    { id: "gemini-4-neon", label: "Gemini Neon", efforts: ["high", "xhigh"] }, { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", efforts: [] }, { id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["high"] },
  ], default: { label: "Opus 5.5", effort: "high" } });
});

it("asks a machine once for a while, and again soon after one that did not answer", async () => {
  let now = 0;
  const exec = vi.fn<AgentCommandsExec>(async () => { throw new Error("offline"); });
  const models = createTerminalModels(exec, () => now);
  expect(await models({ program: "codex" })).toEqual({ models: [] });
  now = 60_000;
  exec.mockResolvedValue(JSON.stringify({ models: [{ slug: "a", display_name: "A", visibility: "list", supported_reasoning_levels: [] }] }));
  expect((await models({ program: "codex" })).models).toHaveLength(1);
  now = 120_000;
  await models({ program: "codex" });
  expect(exec).toHaveBeenCalledTimes(2);
  await models({ program: "codex", on: "box" });
  expect(exec).toHaveBeenCalledTimes(3);
  expect(await models({ program: "shell" })).toEqual({ models: [] });
});
