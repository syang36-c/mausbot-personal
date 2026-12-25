// An automation's report the person must act on is a to-do that pops up: one per automation, rung again by each new
// report until it is ticked or they answer in the chat it reports to.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import type { TodoReportBlock } from "../../shared/todo.ts";
import { durableTransaction } from "../message-db.ts";
import type { createTodos } from "./apply.ts";
import { localWall } from "./rings.ts";

const MINUTE = 60_000;

export interface TodoReport { /** The automation. */ key: string; title: string; note: string; botId: string; botName: string; threadId: string }

type Node = { type: string; value?: string; url?: string; alt?: string | null; children?: Node[] };
type Parts = TodoReportBlock["parts"];

const partsOf = (node: Node, mark: { strong?: true; href?: string } = {}): Parts => {
  if (node.type === "break") return [{ text: "\n", ...mark }];
  if (node.type === "image") return node.alt ? [{ text: node.alt, ...mark }] : [];
  if (node.value !== undefined) return [{ text: node.value, ...mark, ...(node.type === "inlineCode" && { code: true as const }) }];
  const own = node.type === "strong" ? { ...mark, strong: true as const } : node.type === "link" && /^(?:https?|file):\/\//i.test(node.url ?? "") ? { ...mark, href: node.url } : mark;
  return (node.children ?? []).flatMap((child) => partsOf(child, own));
};

function blocksOf(node: Node): TodoReportBlock[] {
  const children = node.children ?? [];
  switch (node.type) {
    case "heading": return [{ kind: "heading", parts: partsOf(node) }];
    case "paragraph": {
      // A bold first line over its text is how a bot writes a heading in a chat.
      const [first, next] = children;
      if (first?.type !== "strong" || (next && next.type !== "break" && !/^\s*\n/.test(next.value ?? ""))) return [{ kind: "text", parts: partsOf(node) }];
      const rest = partsOf({ type: "paragraph", children: children.slice(next?.type === "break" ? 2 : 1) });
      if (rest[0]) rest[0] = { ...rest[0], text: rest[0].text.trimStart() };
      return [{ kind: "heading", parts: partsOf({ type: "paragraph", children: first.children }) }, { kind: "text", parts: rest }];
    }
    case "listItem": return children.flatMap(blocksOf).map((block) => (block.kind === "text" ? { ...block, kind: "item" } : block));
    // Each row in full, a line for each cell under its column's name.
    case "table": {
      const [names, ...rows] = children.map((row) => (row.children ?? []).map((cell) => partsOf(cell)));
      return rows.map((row) => ({ kind: "text", parts: row.flatMap((cell, at) => {
        const name = names?.[at]?.map((part) => part.text).join("") ?? "";
        return cell.length ? [{ text: `${at ? "\n" : ""}${name && `${name}：`}` }, ...cell] : [];
      }) }));
    }
    case "code": case "html": return [{ kind: "code", parts: partsOf(node) }];
    default: return children.flatMap(blocksOf);
  }
}

/** A report as a card draws it, whole; a link to a file keeps its path. */
export const cardBlocks = (note: string): TodoReportBlock[] =>
  blocksOf(fromMarkdown(note, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as Node).filter((block) => block.parts.some((part) => part.text.trim()));

/** The same for the popup and phones, which open pages only. */
export const reportBlocks = (note: string): TodoReportBlock[] => cardBlocks(note).map((block) =>
  ({ ...block, parts: block.parts.map(({ href, ...part }) => (href && !/^file:/i.test(href) ? { ...part, href } : part)) }));

export function createTodoReports(deps: { todos: Pick<ReturnType<typeof createTodos>, "apply">; now: () => number; zone: () => string; newId: () => string; log?: (line: string) => void }) {
  const open = (where: string, value: string) => durableTransaction((db) =>
    db.prepare(`SELECT id FROM todos WHERE source_key LIKE 'report:%' AND state = 'open' AND deleted_at IS NULL AND ${where}`).all(value) as Array<{ id: string }>);
  const send = (kind: string, id: string, fields?: object, from: Partial<TodoReport> = {}, sourceKey?: string) => {
    const at = deps.now(), opId = deps.newId();
    const [result] = deps.todos.apply({ sentAt: at, ops: [{ opId, at, kind, target: { id }, ...(fields && { fields }) }] },
      { actor: "system", botId: from.botId, botName: from.botName, threadId: from.threadId, ...(sourceKey && { sourceKeys: { [opId]: sourceKey } }) });
    if (result?.status === "rejected") deps.log?.(`todo: report ${from.key ?? id} was refused: ${result.code}`);
  };
  return {
    arrived(report: TodoReport): void {
      // Only a ring still to come is laid out, so it rings at the next whole minute.
      const [planDate, planTime] = localWall(deps.now() + MINUTE, deps.zone()).split("T") as [string, string];
      const fields = { title: report.title.slice(0, 200), note: report.note.slice(0, 4000), planDate, planTime };
      const [held] = open("source_key LIKE ?", `report:${report.key}:%`);
      if (held) send("set", held.id, fields, report);
      else send("create", deps.newId(), fields, report, `report:${report.key}:${deps.newId()}`);
    },
    /** Its cards were all handled, or one was taken back: the automation's newest to-do is ticked or open again. */
    handled(key: string, done: boolean): void {
      const latest = durableTransaction((db) => db.prepare("SELECT id, state FROM todos WHERE source_key LIKE ? AND deleted_at IS NULL ORDER BY no DESC LIMIT 1").get(`report:${key}:%`) as { id: string; state: string } | undefined);
      if (latest?.state === (done ? "open" : "done")) send(done ? "done" : "reopen", latest.id);
    },
    /** They wrote in the chat: its newest report is what they are answering. Mail waits for its own Done. */
    answered(threadId: string): void {
      const [latest] = open("source_key NOT LIKE 'report:brief:%' AND json_extract(source, '$.thread_id') = ? ORDER BY plan_date DESC, plan_time DESC, no DESC", threadId);
      if (latest) send("done", latest.id, undefined, { threadId });
    },
  };
}
