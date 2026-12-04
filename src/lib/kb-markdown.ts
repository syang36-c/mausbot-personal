import { fromMarkdown } from "mdast-util-from-markdown";
import { parse as parseYaml } from "yaml";

/** The property block at the top of a page. One that never closes is page text; one that closes but is not a YAML map is dropped. */
export function splitFrontmatter(text: string): { props: Record<string, unknown>; body: string } {
  const block = /^\uFEFF?---[ \t]*\r?\n(?:---[ \t]*(?:\r?\n|$)|([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$))/.exec(text);
  if (!block) return { props: {}, body: text };
  let props: unknown;
  try { props = parseYaml(block[1] ?? ""); } catch { /* not YAML: no properties */ }
  const isMap = typeof props === "object" && props !== null && !Array.isArray(props);
  return { props: isMap ? (props as Record<string, unknown>) : {}, body: text.slice(block[0].length) };
}

export type KbTarget =
  | { kind: "page"; path: string; anchor?: string }
  | { kind: "raw"; path: string }
  | { kind: "pdf"; path: string; page: number }
  | { kind: "external"; url: string }
  | { kind: "invalid" };

const INVALID: KbTarget = { kind: "invalid" };

/** Where a link written in the page `from` leads: inside the knowledge base, out on the web, or nowhere allowed. */
export function resolveKbHref(from: string, href: string): KbTarget {
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return /^https?:/i.test(href) ? { kind: "external", url: href } : INVALID;
  const hashAt = href.indexOf("#");
  let target: string;
  let fragment: string;
  try {
    target = decodeURIComponent(hashAt < 0 ? href : href.slice(0, hashAt));
    fragment = hashAt < 0 ? "" : decodeURIComponent(href.slice(hashAt + 1));
  } catch {
    return INVALID;
  }
  if (target.startsWith("//") || target.includes("\\")) return INVALID;
  const parts = target ? from.split("/").slice(0, -1) : from.split("/");
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return INVALID;
  }
  const path = parts.join("/");
  const lower = path.toLowerCase();
  if (lower.endsWith(".md")) return fragment ? { kind: "page", path, anchor: fragment } : { kind: "page", path };
  if (lower.endsWith(".pdf")) return { kind: "pdf", path, page: Number(/^page=(\d+)/.exec(fragment)?.[1]) || 1 };
  return { kind: "raw", path };
}

export const WIKILINK = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };

/** `[[name]]` and `[[name|alias]]` become links to `#kb:<name>`; code and existing links are left as written. */
export function remarkWikilinks() {
  const visit = (node: MarkdownNode) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (!["link", "linkReference"].includes(child.type)) visit(child);
      if (child.type !== "text" || !child.value) return [child];
      const pieces: MarkdownNode[] = [];
      let end = 0;
      for (const match of child.value.matchAll(WIKILINK)) {
        if (match.index > end) pieces.push({ type: "text", value: child.value.slice(end, match.index) });
        pieces.push({ type: "link", url: `#kb:${match[1]!.trim()}`, children: [{ type: "text", value: (match[2] ?? match[1]!).trim() }] });
        end = match.index + match[0].length;
      }
      if (!pieces.length) return [child];
      if (end < child.value.length) pieces.push({ type: "text", value: child.value.slice(end) });
      return pieces;
    });
  };
  return visit;
}

type Heading = MarkdownNode & { depth?: number };
const nodeText = (node: MarkdownNode): string => node.value ?? node.children?.map(nodeText).join("") ?? "";

/** What a page is called: its `title` property, else its first level-1 heading, else its file name without the extension. */
export function docTitle(path: string, text: string): string {
  const { props, body } = splitFrontmatter(text);
  if (typeof props.title === "string" && props.title.trim()) return props.title.trim();
  const heading = (fromMarkdown(body) as MarkdownNode).children?.find((node: Heading) => node.type === "heading" && node.depth === 1);
  const heading1 = heading ? nodeText(heading).trim() : "";
  return heading1 || (path.split("/").pop() ?? path).replace(/\.[^.]*$/, "");
}

/** Leaves out a first block that is the level-1 heading `title`, which the page draws as its own title. */
export const remarkDropTitle = (title: string) => () => (tree: MarkdownNode) => {
  const [first, ...rest] = tree.children ?? [];
  if (first?.type === "heading" && (first as Heading).depth === 1 && nodeText(first).trim() === title) tree.children = rest;
};
