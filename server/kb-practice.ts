// Reads and rewrites practice.md, the ledger of each wiki page's practice status. Edits splice the source text, so every other byte stays.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import { KB_PRACTICE_STATUSES, type KbPracticeStatus } from "../shared/kb-practice.ts";
import { KbStoreError } from "./kb-store.ts";

type Node = { type: string; url?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } };
type Row = { path: string; cells: Node[] };

const NEW_LEDGER = "# 实践台账\n\n| 页面 | 绑定项目 | 首个动作（≤15 分钟） | 验收问题 | 状态 | 证据 | 更新 |\n|---|---|---|---|---|---|---|\n";
const WIKI_PAGE = /^wiki\/.+\.md$/;

/** A cell's span runs from its leading pipe, and for the last cell through the closing one; this is the text between the pipes. */
function inner(text: string, cell: Node): { start: number; end: number; text: string } {
  let start = cell.position!.start.offset!;
  let end = cell.position!.end.offset!;
  if (text[start] === "|") start += 1;
  if (end > start && text[end - 1] === "|" && text[end - 2] !== "\\") end -= 1;
  return { start, end, text: text.slice(start, end) };
}

function firstLink(node: Node): string | undefined {
  if (node.type === "link") return node.url;
  for (const child of node.children ?? []) {
    const found = firstLink(child);
    if (found !== undefined) return found;
  }
}

function pagePath(cell: Node): string | undefined {
  const url = firstLink(cell);
  if (url === undefined) return;
  try {
    const path = decodeURI(url).replace(/^\.\//, "");
    return WIKI_PAGE.test(path) ? path : undefined;
  } catch {
    return; // an undecodable address is no page
  }
}

/** The first table whose header has 页面 and 状态, with those columns' places. */
function ledger(text: string) {
  const tree = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as Node;
  for (const table of tree.children ?? []) {
    if (table.type !== "table" || !table.children?.length) continue;
    const [head, ...body] = table.children;
    const names = head!.children!.map((cell) => inner(text, cell).text.trim());
    const page = names.indexOf("页面");
    const state = names.indexOf("状态");
    if (page < 0 || state < 0) continue;
    const rows: Row[] = body.flatMap((row) => {
      const cells = row.children ?? [];
      const path = cells[page] && pagePath(cells[page]);
      return path ? [{ path, cells }] : [];
    });
    return { end: table.position!.end.offset!, columns: names.length, page, state, update: names.indexOf("更新"), rows };
  }
}

export function readPractice(text: string): Map<string, KbPracticeStatus> {
  const found = new Map<string, KbPracticeStatus>();
  const table = ledger(text);
  for (const { path, cells } of table?.rows ?? []) {
    const word = cells[table!.state] && inner(text, cells[table!.state]!).text.trim().toLowerCase();
    const status = KB_PRACTICE_STATUSES.find((candidate) => candidate === word);
    if (status && !found.has(path)) found.set(path, status);
  }
  return found;
}

/** Sets `path`'s status and update day, adding the row (or the whole ledger, for `null`) when it is missing. */
export function writePractice(text: string | null, path: string, status: KbPracticeStatus, day: string): string {
  const source = text ?? NEW_LEDGER;
  const table = ledger(source);
  if (!table) throw new KbStoreError("conflict", "practice.md has no table with 页面 and 状态 columns");
  const row = table.rows.find((candidate) => candidate.path === path);
  if (!row) {
    const name = path.slice(path.lastIndexOf("/") + 1, -3);
    const link = `[${name.replace(/[[\]|]/g, "\\$&")}](${encodeURI(path).replace(/[()[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)})`;
    const cells = Array.from({ length: table.columns }, () => "");
    cells[table.page] = link;
    cells[table.state] = status;
    if (table.update >= 0) cells[table.update] = day;
    const eol = source.includes("\r\n") ? "\r\n" : "\n";
    return `${source.slice(0, table.end)}${eol}| ${cells.join(" | ")} |${source.slice(table.end)}`;
  }
  if (!row.cells[table.state]) throw new KbStoreError("conflict", `practice.md's row for ${path} has no 状态 cell`);
  const edits = [[table.state, status], ...(table.update >= 0 ? [[table.update, day]] : [])] as [number, string][];
  let out = source;
  // Right to left, so an edit does not move the cells still to change.
  for (const [column, value] of edits.filter(([column]) => row.cells[column]).sort((a, b) => b[0] - a[0])) {
    const cell = inner(source, row.cells[column]!);
    const [, lead = "", , trail = ""] = /^(\s*)(.*?)(\s*)$/s.exec(cell.text)!;
    const padded = cell.text.trim() ? `${lead}${value}${trail}` : ` ${value} `;
    out = out.slice(0, cell.start) + padded + out.slice(cell.end);
  }
  return out;
}
