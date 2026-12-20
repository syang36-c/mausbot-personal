import type { DatabaseSync } from "node:sqlite";

import { branchPath } from "../shared/conversation-branch.ts";

export interface SearchHit {
  threadId: string;
  messageId: string;
  at: number;
  role: string;
  kind: string;
  snippet: string;
  matchStart: number;
  matchLength: number;
  /** The message is on its conversation's current branch. */
  onActivePath: boolean;
  from?: string;
}

/** The ids on a conversation's current branch, read from ids and parents alone. A row stored without a parentId chains
 * onto the row before it; with no stored leaf, the newest row is the leaf. */
function activePathIds(database: DatabaseSync, threadId: string): Set<string> {
  const rows = database.prepare(
    "SELECT id, json_type(json, '$.parentId') AS parent_type, json_extract(json, '$.parentId') AS parent_id FROM messages WHERE thread_id = ? ORDER BY rowid",
  ).all(threadId) as Array<{ id: string; parent_type: string | null; parent_id: string | null }>;
  let previous: string | null = null;
  const chain = rows.map((row) => {
    const message = { id: row.id, parentId: row.parent_type === null ? previous : row.parent_type === "text" ? row.parent_id : null };
    previous = row.id;
    return message;
  });
  const stored = (database.prepare("SELECT active_leaf_id FROM thread_state WHERE thread_id = ?").get(threadId) as { active_leaf_id: string | null } | undefined)?.active_leaf_id;
  return new Set(branchPath(chain, stored || previous).map((message) => message.id));
}

function matchSpan(text: string, needle: string): { start: number; length: number } | null {
  const folded = text.toLowerCase();
  const hit = folded.indexOf(needle);
  if (hit < 0) return null;
  if (folded.length === text.length) return { start: hit, length: needle.length };
  let at = 0, foldedAt = 0, start: number | undefined;
  for (const character of text) {
    const next = at + character.length;
    const foldedNext = foldedAt + character.toLowerCase().length;
    if (start === undefined && hit < foldedNext) start = at;
    if (hit + needle.length <= foldedNext) return { start: start!, length: next - start! };
    at = next;
    foldedAt = foldedNext;
  }
  return null;
}

function splitsCharacter(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1), after = text.charCodeAt(at);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/** `before`: only rows at or before this time, to read the next page of older matches (the row at that time may repeat). `activity: false`: tool-call names are not searched. */
export interface SearchScope { before?: number; activity?: boolean }

export function searchMessagesInDatabase(database: DatabaseSync, query: string, limit = 40, threadId?: string, scope: SearchScope = {}): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  // SQLite's built-in lower() folds ASCII only; match the query and snippet's Unicode lowercase rules.
  database.function("omb_search_lower", { deterministic: true }, (value) => typeof value === "string" ? value.toLowerCase() : null);
  const pattern = `%${needle.replace(/([\\%_])/g, "\\$1")}%`;
  const matches = ["(kind = 'text' AND text IS NOT NULL AND omb_search_lower(text) LIKE ? ESCAPE '\\')"];
  if (scope.activity !== false) matches.push("(kind = 'activity' AND tool_name IS NOT NULL AND omb_search_lower(tool_name) LIKE ? ESCAPE '\\')");
  const statement = database.prepare(
    "SELECT thread_id, id, at, role, kind, text, json_extract(json, '$.tool.name') AS tool_name, json_extract(json, '$.from.name') AS from_name FROM messages " +
      `WHERE ${threadId ? "thread_id = ? AND " : ""}${scope.before === undefined ? "" : "at <= ? AND "}(${matches.join(" OR ")}) ` +
      "ORDER BY at DESC LIMIT ?",
  );
  const rows = statement.all(...(threadId ? [threadId] : []), ...(scope.before === undefined ? [] : [scope.before]), ...matches.map(() => pattern), limit) as Array<{
    thread_id: string;
    id: string;
    at: number;
    role: string;
    kind: string;
    text: string | null;
    tool_name: string | null;
    from_name: string | null;
  }>;
  const paths = new Map<string, Set<string>>();
  const onActivePath = (thread: string, id: string): boolean => {
    let ids = paths.get(thread);
    if (!ids) paths.set(thread, (ids = activePathIds(database, thread)));
    return ids.has(id);
  };
  return rows.map((row) => {
    const haystack = row.kind === "activity" ? (row.tool_name ?? "") : (row.text ?? "");
    const hit = matchSpan(haystack, needle) ?? { start: 0, length: 0 };
    let start = Math.max(0, hit.start - 60);
    let end = Math.min(haystack.length, hit.start + hit.length + 90);
    if (splitsCharacter(haystack, start)) start--;
    if (splitsCharacter(haystack, end)) end++;
    const head = start > 0 ? "…" : "";
    const body = haystack.slice(start, end).replace(/\s+/g, " ").trim();
    const snippet = head + body + (end < haystack.length ? "…" : "");
    const folded = needle.replace(/\s+/g, " ");
    const match = matchSpan(snippet, folded);
    return {
      threadId: row.thread_id,
      messageId: row.id,
      at: row.at,
      role: row.role,
      kind: row.kind,
      snippet,
      matchStart: match?.start ?? head.length,
      matchLength: match?.length ?? 0,
      onActivePath: onActivePath(row.thread_id, row.id),
      ...(row.from_name ? { from: row.from_name } : {}),
    };
  });
}
