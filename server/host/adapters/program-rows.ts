import { stripVTControlCharacters } from "node:util";

const PRINTED = "<local-command-stdout>";

/** What the person typed, from Claude Code's record of a command it runs itself. */
export function claudeLocalCommand(content: string): string {
  const name = /^<command-name>(\/[^\s<]+)<\/command-name>/.exec(content)?.[1];
  const args = /<command-args>([\s\S]*)<\/command-args>$/.exec(content)?.[1];
  return name && args !== undefined ? [name, args.trim()].filter(Boolean).join(" ") : content;
}

/** What a row says of a command Claude Code 2.1 runs itself: it records the command and what it printed as `system` rows of
 * subtype `local_command`, or as the person's with `rowSource: "local"`, and a command it does not know as `informational`. */
export function claudeLocalContent(row: Record<string, unknown>): string | undefined {
  const content = row.rowSource === "local" ? (row.message as { content?: unknown } | undefined)?.content : row.content;
  if (typeof content !== "string") return undefined;
  if (row.subtype === "local_command") return content;
  if (row.subtype === "informational") return content.startsWith("Unknown command: ") ? `${PRINTED}${content}</local-command-stdout>` : undefined;
  return row.rowSource === "local" && content.startsWith(PRINTED) ? content : undefined;
}

export function claudeLocalStep(content: string): { role: "user" | "assistant"; content: string } | undefined {
  if (content.startsWith("<command-name>")) return { role: "user", content: claudeLocalCommand(content) };
  const printed = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/.exec(content)?.[1];
  const text = stripVTControlCharacters(printed ?? "").trimEnd();
  return text.trim() ? { role: "assistant", content: text.includes("\n") ? `\`\`\`\n${text}\n\`\`\`` : text.trim() } : undefined;
}

/** The model a `/model` answer says it switched to. */
export const claudeSwitchedModel = (content: string): { model: string; effort?: string } | undefined => {
  const [, model, effort] = /^<local-command-stdout>Set model to `([^`]+?)(?: \(default\))?`(?:.*? with `?(\w+)`? effort)?/.exec(content) ?? [];
  return model ? { model, ...(effort ? { effort: effort.toLowerCase() } : {}) } : undefined;
};

/** Codex 0.180 records its own instructions to the model as the person's messages, and names what each is made of. */
export function codexAdded(payload: Record<string, unknown>): boolean {
  const kinds = (payload.internal_chat_message_metadata_passthrough as { content_item_kinds?: unknown } | undefined)?.content_item_kinds;
  return Array.isArray(kinds) && kinds.length > 0 && !kinds.some((kind) => kind === "unknown" || String(kind).startsWith("user."));
}

const CLAUDE_STOPPED = /^\[Request interrupted by user(?: for tool use)?\]$/;

/** Whether a Claude Code `user` row is its own note that the person stopped the turn. */
export function claudeStopped(content: unknown): boolean {
  const text = Array.isArray(content) && content.length === 1 ? (content[0] as { text?: unknown } | null)?.text : content;
  return typeof text === "string" && CLAUDE_STOPPED.test(text);
}

export const STOPPED = { role: "system", summary: "", stopped: true } as const;
