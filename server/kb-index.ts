// Parses every wiki page once into properties, title and links; tables, backlinks, the graph and search read this one list.
import { posix } from "node:path";

import { fromMarkdown } from "mdast-util-from-markdown";
import { parse as parseYaml } from "yaml";

import type { KbStore } from "./kb-store.ts";

export type KbPage = {
  path: string;
  title: string;
  props: Record<string, unknown>;
  propsError?: true;
  links: string[];
  deadLinks: string[];
  mtimeMs: number;
};

export type KbHit = { path: string; title: string; snippets: { text: string; start: number; end: number }[]; score: number };

const SNIPPET_CONTEXT = 40;
const MAX_SNIPPETS = 3;
const MAX_BODY_SCORE = 9;

type Node = { type: string; value?: string; url?: string; depth?: number; children?: Node[] };
/** What one file says about its links, before they are matched against the other pages. */
type Target = { wiki: string } | { relative: string };
type Parsed = { props: Record<string, unknown>; propsError?: true; heading?: string; targets: Target[]; body: string };

export const FRONT_MATTER = /^---[ \t]*\r?\n(?:---[ \t]*(?:\r?\n|$)|([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$))/;
const WIKILINK = /\[\[([^[\]]+?)\]\]/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const plainText = (node: Node): string => node.value ?? (node.children ?? []).map(plainText).join("");

function parsePage(text: string): Parsed {
  const front = FRONT_MATTER.exec(text);
  let props: Record<string, unknown> = {};
  let propsError: true | undefined;
  if (front) {
    try {
      const value: unknown = parseYaml(front[1] ?? "");
      if (value && typeof value === "object" && !Array.isArray(value)) props = value as Record<string, unknown>;
      else if (value != null) propsError = true;
    } catch {
      propsError = true;
    }
  }
  const targets: Target[] = [];
  let heading: string | undefined;
  const walk = (node: Node) => {
    if (node.type === "code" || node.type === "inlineCode") return;
    if (node.type === "heading" && node.depth === 1) heading ??= plainText(node).trim();
    if (node.type === "text") {
      for (const match of (node.value ?? "").matchAll(WIKILINK)) {
        const name = match[1].split("|")[0].split("#")[0].trim();
        if (name) targets.push({ wiki: name });
      }
    }
    if (node.type === "link" && node.url && !SCHEME.test(node.url) && !node.url.startsWith("#") && !node.url.startsWith("/")) {
      let url = node.url.split("#")[0];
      try {
        url = decodeURIComponent(url);
      } catch {
        // an undecodable link is matched as written
      }
      if (url.endsWith(".md")) targets.push({ relative: url });
    }
    node.children?.forEach(walk);
  };
  const body = front ? text.slice(front[0].length) : text;
  walk(fromMarkdown(body) as Node);
  return { props, propsError, heading, targets, body };
}

export function createKbIndex(store: KbStore) {
  const cache = new Map<string, { mtimeMs: number; parsed: Parsed }>();

  function listPages(dir: string): { path: string; mtimeMs: number }[] {
    return store.listTree(dir).flatMap((entry) => (entry.kind === "dir" ? listPages(entry.path) : entry.name.endsWith(".md") ? [entry] : []));
  }

  // shortcut: every page is stat-ed and, when changed, re-parsed on each call; build an inverted index past ~5000 pages.
  function pages(): KbPage[] {
    const files = listPages("wiki").sort((a, b) => (a.path < b.path ? -1 : 1));
    const byName = new Map<string, string>();
    for (const { path } of files) {
      const stem = path.slice(path.lastIndexOf("/") + 1, -3).normalize("NFC").toLowerCase();
      if (!byName.has(stem)) byName.set(stem, path);
    }
    const known = new Set(files.map((file) => file.path));
    cache.forEach((_, path) => known.has(path) || cache.delete(path));
    return files.map(({ path, mtimeMs }) => {
      let entry = cache.get(path);
      if (entry?.mtimeMs !== mtimeMs) {
        entry = { mtimeMs, parsed: parsePage(store.readDoc(path).text) };
        cache.set(path, entry);
      }
      const { props, propsError, heading, targets } = entry.parsed;
      const links = new Set<string>();
      const deadLinks = new Set<string>();
      for (const target of targets) {
        if ("wiki" in target) {
          const found = byName.get(target.wiki.normalize("NFC").toLowerCase());
          if (found) links.add(found);
          else deadLinks.add(target.wiki);
        } else {
          const resolved = posix.normalize(posix.join(posix.dirname(path), target.relative));
          if (known.has(resolved)) links.add(resolved);
        }
      }
      const title = typeof props.title === "string" && props.title ? props.title : heading || path.slice(path.lastIndexOf("/") + 1, -3);
      return { path, title, props, ...(propsError && { propsError }), links: [...links], deadLinks: [...deadLinks], mtimeMs };
    });
  }

  /** Substring match without regard to case; an empty query lists the pages the filters keep, and nothing without filters. */
  function search(q: string, options: { filters?: Record<string, string> } = {}): KbHit[] {
    const filters = Object.entries(options.filters ?? {});
    const needle = q.toLowerCase();
    if (!needle && !filters.length) return [];
    const hits: (KbHit & { mtimeMs: number })[] = [];
    for (const page of pages()) {
      const keep = filters.every(([key, want]) => {
        const have = page.props[key];
        return Array.isArray(have) ? have.map(String).includes(want) : have != null && String(have) === want;
      });
      if (!keep) continue;
      // pages() has just parsed every page it lists.
      const { body } = cache.get(page.path)!.parsed;
      const lower = body.toLowerCase();
      const snippets: KbHit["snippets"] = [];
      let count = 0;
      for (let at = needle ? lower.indexOf(needle) : -1; at !== -1; at = lower.indexOf(needle, at + needle.length)) {
        count++;
        if (snippets.length < MAX_SNIPPETS) {
          const from = Math.max(0, at - SNIPPET_CONTEXT);
          snippets.push({ text: body.slice(from, at + needle.length + SNIPPET_CONTEXT), start: at - from, end: at - from + needle.length });
        }
      }
      const titleHit = needle !== "" && page.title.toLowerCase().includes(needle);
      if (needle && !titleHit && !count) continue;
      hits.push({ path: page.path, title: page.title, snippets, score: (titleHit ? 10 : 0) + Math.min(count, MAX_BODY_SCORE), mtimeMs: page.mtimeMs });
    }
    return hits.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs).map(({ mtimeMs, ...hit }) => hit);
  }

  return { pages, search };
}
