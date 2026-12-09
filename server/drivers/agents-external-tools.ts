/** Chief-only external_agents MCP tool definition and proxy caller. */
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const EXTERNAL_AGENTS_TOOL = "external_agents";

export const EXTERNAL_AGENTS_TOOL_DEFINITION = {
  name: EXTERNAL_AGENTS_TOOL,
  description:
    "List, read, steer, interrupt or spawn the CLI and desktop sub-agents on WSL and Windows (Claude Code, Codex, Antigravity, terminals). After send or spawn with text, this conversation resumes by itself when the sub-agent finishes or blocks: do not poll.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "read", "send", "keys", "interrupt", "spawn", "close", "prune", "label"],
        description:
          "list; read (screen and steps); send (a prompt); keys (Enter, Up, Down, Escape); interrupt (stop its turn); spawn; close; prune (remove finished); label (title, space, keep).",
      },
      agent_id: {
        type: "string",
        description:
          "Sub-agent id from list (e.g. 'herdr:wsl:t2n'). For read, send, keys, interrupt.",
      },
      machine: {
        type: "string",
        enum: ["wsl", "win32"],
        description: "list: filter by host; spawn: where (default wsl).",
      },
      active_only: {
        type: "boolean",
      },
      lines: {
        type: "number",
      },
      text: {
        type: "string",
        description: "send: the text; spawn: an optional first task.",
      },
      submit: {
        type: "boolean",
      },
      force: {
        type: "boolean",
      },
      keys: {
        type: "array",
        items: { type: "string" },
        description: "keys: key names in order, e.g. ['Down', 'Enter'].",
      },
      program: {
        type: "string",
        enum: ["claude", "codex", "agy", "shell"],
      },
      cwd: {
        type: "string",
        description: "spawn: working folder on that machine.",
      },
      space: {
        type: "string",
      },
      title: {
        type: "string",
      },
      keep: {
        type: "boolean",
        description: "spawn, label: keep the terminal after exit.",
      },
      watch: {
        type: "boolean",
        description:
          "send, spawn with text: resume this conversation when it settles (default true).",
      },
      done_when: {
        type: "string",
        maxLength: 1000,
        description:
          "What done looks like, given back when it wakes this conversation.",
      },
    },
    required: ["action"],
  },
} as const;

function errorMessage(body: Record<string, unknown>, status: number): string {
  return typeof body.error === "string" && body.error ? body.error : `HTTP ${status}`;
}

export async function callExternalAgentsTool(
  args: Record<string, unknown>,
  ctx: ToolCallContext,
): Promise<ToolCallResult> {
  const r = await ctx.client.apiResponse("/api/internal/external-agents", {
    method: "POST",
    body: JSON.stringify(args ?? {}),
  });
  if (!r.ok) {
    return { text: `Error: ${errorMessage(r.body, r.status)}`, isError: true };
  }
  return { text: typeof r.body.text === "string" ? r.body.text : "Done." };
}
