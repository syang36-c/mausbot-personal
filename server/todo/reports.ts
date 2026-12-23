// An automation's report the person must act on is a to-do that pops up: one per automation, rung again by each new
// report until it is ticked or they answer in the chat it reports to.
import { durableTransaction } from "../message-db.ts";
import type { createTodos } from "./apply.ts";
import { localWall } from "./rings.ts";

const MINUTE = 60_000;

export interface TodoReport { /** The automation. */ key: string; title: string; note: string; botId: string; botName: string; threadId: string }

const SUMMARY_LINES = 5, SUMMARY_CHARS = 90;
const plain = (line: string) => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/[*_`~]{1,3}/g, "").replace(/^[\s#>-]+/, "").replace(/\s+/g, " ").trim();
const clipped = (line: string) => (line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line);

/** A report in a few plain lines: its numbered headings when it is a list of them, else how it starts. */
export function reportSummary(note: string): string[] {
  const lines = note.split(/\r?\n/), headings = lines.filter((line) => /^\s*\*\*\d+[.、]/.test(line));
  const rows = lines.flatMap((line, at) => {
    if (!/^\s*\|/.test(line)) return [line];
    // A table's heading and the rule under it say nothing on their own.
    if (/^[\s|:-]+$/.test(line) || /^[\s|:-]+$/.test(lines[at + 1] ?? "")) return [];
    return [line.split("|").map((cell) => cell.trim()).filter(Boolean).join(" · ")];
  });
  return (headings.length > 1 ? headings : rows).map(plain).filter(Boolean).slice(0, SUMMARY_LINES).map(clipped);
}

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
    answered(threadId: string): void {
      for (const { id } of open("json_extract(source, '$.thread_id') = ?", threadId)) send("done", id, undefined, { threadId });
    },
  };
}
