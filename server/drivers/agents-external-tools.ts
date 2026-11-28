/** Chief-only external_agents MCP tool definition and proxy caller. */
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const EXTERNAL_AGENTS_TOOL = "external_agents";

export const EXTERNAL_AGENTS_TOOL_DEFINITION = {
  name: EXTERNAL_AGENTS_TOOL,
  description:
    "Discover, inspect, steer, interrupt, or spawn external CLI and desktop sub-agents running on WSL and Windows (Claude Code, Codex, Antigravity, terminals). Chief-only coordinator tool. When action is 'send' or 'spawn' (with text), watch defaults to true so OpenMausBot automatically wakes and resumes your conversation when the sub-agent finishes or blocks — do not poll in a loop.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "read", "send", "keys", "interrupt", "spawn", "close", "prune", "label"],
        description:
          "list: live sub-agents; read: terminal screen & steps; send: send prompt; keys: TUI keys (Enter, Up, Down, Escape); interrupt: stop turn; spawn: launch sub-agent; close: close & remove terminal; prune: remove finished terminals; label: update title/space/keep.",
      },
      agent_id: {
        type: "string",
        description:
          "Target sub-agent id from list (e.g. 'herdr:wsl:t2n' or 'agy-desktop:win32:...'). Required for read, send, keys, and interrupt.",
      },
      machine: {
        type: "string",
        enum: ["wsl", "win32"],
        description: "Filter list by host ('wsl' or 'win32'), or target host when action is 'spawn' (defaults to 'wsl').",
      },
      active_only: {
        type: "boolean",
        description:
          "For list: when true (default), omit inactive historical standalone sessions so you focus on live attachable sub-agents.",
      },
      lines: {
        type: "number",
        description: "For read: max trailing terminal lines to return (10-200, default 80).",
      },
      text: {
        type: "string",
        description: "For send: prompt or command text to send. For spawn: optional initial task sent once ready.",
      },
      submit: {
        type: "boolean",
        description: "For send: press Enter to submit (default true).",
      },
      force: {
        type: "boolean",
        description: "For send: send even if the sub-agent is currently busy or waiting at a prompt.",
      },
      keys: {
        type: "array",
        items: { type: "string" },
        description: "For keys: ordered key names such as ['Enter'], ['Down', 'Enter'], or ['Escape'].",
      },
      program: {
        type: "string",
        enum: ["claude", "codex", "agy", "shell"],
        description: "For spawn: CLI/agent program to launch.",
      },
      cwd: {
        type: "string",
        description: "For spawn: working directory path on the target machine.",
      },
      space: {
        type: "string",
        description: "For spawn or label: workspace/group label.",
      },
      title: {
        type: "string",
        description: "For label or spawn: custom display title.",
      },
      keep: {
        type: "boolean",
        description: "For label or spawn: keep terminal open after exit.",
      },
      watch: {
        type: "boolean",
        description:
          "For send and spawn (with text): arm an event-driven completion/blocked watch that auto-resumes this conversation when the sub-agent settles (default true).",
      },
      done_when: {
        type: "string",
        maxLength: 1000,
        description:
          "Optional completion check criteria echoed back when the watched sub-agent wakes this conversation.",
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
