/** Chief-only external_agents MCP tool definition and proxy caller. */
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const EXTERNAL_AGENTS_TOOL = "external_agents";

export const EXTERNAL_AGENTS_TOOL_DEFINITION = {
  name: EXTERNAL_AGENTS_TOOL,
  description:
    "Steer external CLI sub-agents (Claude Code, Codex, Antigravity, shells) on WSL and Windows. After send or spawn with text, the watch wakes this conversation when the sub-agent finishes or blocks: do not poll.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "read", "send", "keys", "interrupt", "spawn", "close", "prune", "label"],
        description: "read: screen and steps; keys: TUI keys; prune: remove finished terminals; label: set title, space or keep.",
      },
      agent_id: { type: "string", description: "Sub-agent id from list. Required for read, send, keys and interrupt." },
      machine: { type: "string", enum: ["wsl", "win32"], description: "list: filter by host. spawn: host (default wsl)." },
      active_only: { type: "boolean", description: "list: live sub-agents only (default true)." },
      lines: { type: "number", description: "read: trailing lines, 10-200 (default 80)." },
      text: { type: "string", description: "send: text to send. spawn: first task, sent once ready." },
      submit: { type: "boolean", description: "send: press Enter (default true)." },
      force: { type: "boolean", description: "send: even while the sub-agent is busy." },
      keys: { type: "array", items: { type: "string" }, description: "keys: key names in order, e.g. ['Down', 'Enter']." },
      program: { type: "string", enum: ["claude", "codex", "agy", "shell"] },
      cwd: { type: "string", description: "spawn: working folder on that host." },
      space: { type: "string", description: "spawn or label: workspace group." },
      title: { type: "string", description: "spawn or label: display title." },
      keep: { type: "boolean", description: "spawn or label: keep the terminal after exit." },
      watch: { type: "boolean", description: "send or spawn with text: wake this conversation when the sub-agent settles (default true)." },
      done_when: { type: "string", maxLength: 1000, description: "What done looks like, echoed back when the watch wakes this conversation." },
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
