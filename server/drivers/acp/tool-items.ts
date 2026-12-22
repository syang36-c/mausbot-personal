import { extractMcpImages, isOwnScreenToolName } from "../../mcp-tool-images.ts";
import { commandSummary, toolDetailPreview, toolTitleSummary } from "../../tool-summary.ts";
import { classifyRead, PATH_KEYS, type ToolReads } from "../../tool-reads.ts";
import type { ToolCallFields } from "./tool-call-details.ts";
import { SERVER_PREFIXES } from "../agents-bridge.ts";

export interface AcpToolDetailFields {
  title: string;
  summary?: string;
  input?: string;
  /** Absent while the call has not said enough to tell. */
  reads?: ToolReads;
}

export type AcpToolUpdateEvent = {
  type: "item.updated";
  itemType: "tool";
  itemId: string;
} & AcpToolDetailFields;

function firstLocationPath(fields: ToolCallFields): string | undefined {
  if (Array.isArray(fields.locations)) {
    for (const loc of fields.locations as Array<{ path?: unknown } | null>) {
      if (typeof loc?.path === "string" && loc.path.trim()) return loc.path;
    }
  }
  if (Array.isArray(fields.content)) {
    for (const part of fields.content as Array<{ type?: unknown; path?: unknown } | null>) {
      if (part?.type === "diff" && typeof part.path === "string" && part.path.trim()) return part.path;
    }
  }
  return undefined;
}

const FILE_TARGET_KEYS = ["path", "file_path", "filePath", "target_file", "file", "uri", "filename", "notebook_path"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasFileTarget(rawInput: unknown): boolean {
  if (!isPlainObject(rawInput)) return false;
  return FILE_TARGET_KEYS.some((key) => typeof rawInput[key] === "string" && rawInput[key].trim().length > 0);
}

export function acpToolDetailFields(fields: ToolCallFields): AcpToolDetailFields {
  const summary = commandSummary(fields.rawInput) || undefined;
  const title = toolTitleSummary(fields.title, fields.rawInput);
  const locationPath = firstLocationPath(fields);
  const previewSource =
    locationPath && !hasFileTarget(fields.rawInput)
      ? isPlainObject(fields.rawInput)
        ? { ...fields.rawInput, path: locationPath }
        : fields.rawInput === undefined
          ? { path: locationPath }
          : fields.rawInput
      : fields.rawInput;
  const input = toolDetailPreview(previewSource) ?? (locationPath ? toolDetailPreview({ path: locationPath }) : undefined);
  return { title, ...(summary !== undefined ? { summary } : {}), ...(input !== undefined ? { input } : {}) };
}

const RANK = { none: 0, local: 1, outside: 2 } as const;

const PERSON_TODOS_TITLES = new Set<unknown>(SERVER_PREFIXES.filter(Boolean).map((prefix) => `${prefix}person_todos`));

/** Antigravity names the tool in a field of its own (agy_acp_server 1.4.3). */
function namedReads(name: string, args: Record<string, unknown> | undefined, cwd: string): ToolReads | undefined {
  if (name === "update_steps") return "none";
  if (name === "manage_task") return "local";
  if (name === "invoke_subagent" || name === "manage_subagents" || name === "send_message") return "outside";
  if (name === "run_command") return args?.CommandLine === undefined ? undefined : classifyRead({ tool: "shell", args, cwd });
  if (name === "call_mcp_tool") {
    const { ServerName: server, ToolName: tool, Arguments: inner } = args ?? {};
    return typeof server === "string" && typeof tool === "string" ? classifyRead({ tool, server, args: inner, cwd }) : undefined;
  }
  const own = /^mcp_(?:openmausbot_)?agents_(.+)$/.exec(name)?.[1];
  return own ? classifyRead({ tool: own, server: "agents", args, cwd }) : "outside";
}

/** By the tool's name field, the protocol's `kind`, the paths and the arguments; undefined until they say enough. The
 * title counts for one thing: the person's own todo list, on engines that name a tool nowhere else. */
export function acpReads(fields: ToolCallFields, cwd: string): ToolReads | undefined {
  const { kind } = fields;
  const args = isPlainObject(fields.rawInput) ? fields.rawInput : undefined;
  const name = typeof fields.name === "string" ? fields.name : "";
  if (/^(run_command|call_mcp_tool|update_steps|manage_task|invoke_subagent|manage_subagents|send_message|mcp_.*)$/.test(name)) return namedReads(name, args, cwd);
  if (kind === "think" || kind === "switch_mode") return "none";
  if ((kind === "other" || !kind) && PERSON_TODOS_TITLES.has(fields.title)) return "none";
  if (kind === "execute") return args && (args.command ?? args.cmd) !== undefined ? classifyRead({ tool: "shell", args, cwd }) : undefined;
  if (kind === "read" || kind === "edit" || kind === "delete" || kind === "move" || kind === "search") {
    const location = firstLocationPath(fields);
    if (!args && !location) return undefined;
    if (kind === "search" && !location && !hasFileTarget(args) && (args?.query !== undefined || args?.url !== undefined)) return "outside";
    const paths = Array.isArray(fields.locations) ? fields.locations.map((each: { path?: unknown } | null) => each?.path) : [];
    const reads = classifyRead({ tool: kind === "search" ? "grep" : "read_file", args: { ...args, paths: [...paths, location] }, cwd });
    // A later update may still name the file; a call that ends without one counts as outside.
    return kind !== "search" && !location && !PATH_KEYS.some((key) => args?.[key] !== undefined) ? undefined : reads;
  }
  return kind ? "outside" : undefined;
}

/** Tracks started ACP tool items so follow-up tool_call_update payloads enrich without downgrading or repeating after completion. */
export class AcpToolTracker {
  private readonly shown = new Map<string, AcpToolDetailFields>();

  private readonly cwd: string;
  constructor(cwd = "") { this.cwd = cwd; }

  start(itemId: string, fields: ToolCallFields): AcpToolDetailFields {
    const reads = acpReads(fields, this.cwd);
    const details = { ...acpToolDetailFields(fields), ...(reads ? { reads } : {}) };
    this.shown.set(itemId, details);
    return details;
  }

  update(itemId: string, fields: ToolCallFields, ended: ReadonlySet<string>): AcpToolUpdateEvent | null {
    if (ended.has(itemId)) return null;
    const previous = this.shown.get(itemId);
    if (!previous) return null;
    const candidate = acpToolDetailFields(fields);
    const summary = candidate.summary ?? previous.summary;
    const input = candidate.input ?? previous.input;
    const title = candidate.summary
      ? candidate.title
      : previous.summary
        ? previous.title
        : candidate.title === "tool" && previous.title !== "tool"
          ? previous.title
          : candidate.title;
    const found = acpReads(fields, this.cwd);
    const reads = found && (!previous.reads || RANK[found] > RANK[previous.reads]) ? found : previous.reads;
    if (title === previous.title && summary === previous.summary && input === previous.input && reads === previous.reads) return null;
    const next: AcpToolDetailFields = { title, ...(summary !== undefined ? { summary } : {}), ...(input !== undefined ? { input } : {}), ...(reads ? { reads } : {}) };
    this.shown.set(itemId, next);
    return { type: "item.updated", itemType: "tool", itemId, ...next };
  }

  /** A call ending before it said what it reads counts as outside. */
  unread(itemId: string): AcpToolUpdateEvent | null {
    const previous = this.shown.get(itemId);
    if (!previous || previous.reads) return null;
    const next: AcpToolDetailFields = { ...previous, reads: "outside" };
    this.shown.set(itemId, next);
    return { type: "item.updated", itemType: "tool", itemId, ...next };
  }
}

export type AcpToolEndEvent = { type: "item.completed" } & (
  | { itemType: "tool"; itemId: string | undefined; ok: boolean; output?: string }
  | { itemType: "assistant_image"; data: string; fromTool: true }
  | { itemType: "assistant_image"; data: string; alt: string }
);

/**
 * The events that end a finished tool item: its completion, then any images its result carries. An item already in
 * `ended` gets none, and an item that ends here joins it: ACP v1 lets an update name a tool call that already finished.
 * OpenMausBot's own computer/browser calls (named by this update or listed in `own.ids` when they started) add no images.
 * `made` reads the images the engine's own media tool made (the bot's, not a tool result's), counted like any it makes.
 */
export function acpToolEndEvents(
  update: { status?: unknown; rawOutput?: unknown; content?: unknown; title?: unknown },
  itemId: string | undefined,
  ended: Set<string>,
  own: { ids: Set<string>; servers: ReadonlySet<string> },
  made?: (update: { rawOutput?: unknown; content?: unknown }) => string[],
): AcpToolEndEvent[] {
  if (itemId !== undefined) {
    if (ended.has(itemId)) return [];
    ended.add(itemId);
  }
  const ownScreen = (itemId !== undefined && own.ids.delete(itemId)) || isOwnScreenToolName(update.title, own.servers);
  const madeImages = update.status === "failed" ? [] : made?.(update) ?? [];
  return [
    { type: "item.completed", itemType: "tool", itemId, ok: update.status !== "failed", output: toolDetailPreview(update.rawOutput ?? update.content) },
    ...madeImages.length
      ? madeImages.map((data): AcpToolEndEvent => ({ type: "item.completed", itemType: "assistant_image", data, alt: "Generated image" }))
      : (ownScreen ? [] : extractMcpImages(update.content ?? update.rawOutput)).map((img): AcpToolEndEvent => ({ type: "item.completed", itemType: "assistant_image", data: img.data, fromTool: true })),
  ];
}
