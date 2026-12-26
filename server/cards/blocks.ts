// What a bot wrote, as the blocks a card draws.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import type { CardBlock } from "../../shared/cards.ts";

type Node = { type: string; value?: string; url?: string; alt?: string | null; children?: Node[] };
type Parts = CardBlock["parts"];

const partsOf = (node: Node, mark: { strong?: true; href?: string } = {}): Parts => {
  if (node.type === "break") return [{ text: "\n", ...mark }];
  if (node.type === "image") return node.alt ? [{ text: node.alt, ...mark }] : [];
  if (node.value !== undefined) return [{ text: node.value, ...mark, ...(node.type === "inlineCode" && { code: true as const }) }];
  const own = node.type === "strong" ? { ...mark, strong: true as const } : node.type === "link" && /^(?:https?|file):\/\//i.test(node.url ?? "") ? { ...mark, href: node.url } : mark;
  return (node.children ?? []).flatMap((child) => partsOf(child, own));
};

function blocksOf(node: Node): CardBlock[] {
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
export const cardBlocks = (note: string): CardBlock[] =>
  blocksOf(fromMarkdown(note, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as Node).filter((block) => block.parts.some((part) => part.text.trim()));
