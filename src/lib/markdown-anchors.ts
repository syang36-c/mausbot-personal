type MdastNode = {
  type: string;
  value?: string;
  alt?: string;
  children?: MdastNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, string>;
    [key: string]: unknown;
  };
};

/** Parsed minimal HTML anchor tag with a single `id` or `name` attribute. */
export interface ExplicitHtmlAnchor {
  id: string;
  tag: string;
  selfClosed: boolean;
}

const EXPLICIT_ANCHOR_RE =
  /^\s*<(a|span|div)\s+(?:id|name)\s*=\s*(?:"([^"<>]+)"|'([^'<>]+)'|([^\s"'=<>`]+))\s*(?:(\/)>|>(?:\s*(<\/\1>))?)\s*$/i;
const CLOSING_ANCHOR_RE = /^\s*<\/(a|span|div)>\s*$/i;

const BLOCK_PARENTS = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);

/** Normalizes heading text into a GitHub-compatible slug. */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, "")
    .replace(/\s/g, "-");
}

/** Recognizes only attribute-minimal anchor tags with one `id` or `name` and no inner content. */
export function extractExplicitHtmlAnchor(rawHtml: string): ExplicitHtmlAnchor | null {
  const match = EXPLICIT_ANCHOR_RE.exec(rawHtml);
  if (!match) return null;
  const tag = match[1]!.toLowerCase();
  const id = (match[2] ?? match[3] ?? match[4] ?? "").trim();
  if (!id) return null;
  const selfClosed = Boolean(match[5] || match[6]);
  return { id, tag, selfClosed };
}

/** Returns true when `rawHtml` is a bare closing tag matching `tag`. */
export function isClosingAnchorTag(rawHtml: string, tag: string): boolean {
  const match = CLOSING_ANCHOR_RE.exec(rawHtml);
  return match !== null && match[1]!.toLowerCase() === tag.toLowerCase();
}

function nextUniqueSlug(base: string, used: Set<string>, counts: Map<string, number>): string {
  if (!base) return "";
  let index = counts.get(base) ?? 0;
  let candidate = index === 0 ? base : `${base}-${index}`;
  while (used.has(candidate)) {
    index += 1;
    candidate = `${base}-${index}`;
  }
  counts.set(base, index + 1);
  used.add(candidate);
  return candidate;
}

function addAnchors(node: MdastNode, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const hProperties = (node.data ??= {}).hProperties ??= {};
  const existing = hProperties["data-md-anchor"] ? hProperties["data-md-anchor"].split("\n").filter(Boolean) : [];
  hProperties["data-md-anchor"] = [...existing, ...ids].join("\n");
}

function setSlug(node: MdastNode, slug: string): void {
  if (!slug) return;
  const hProperties = (node.data ??= {}).hProperties ??= {};
  hProperties["data-md-slug"] = slug;
}

function makeAnchorNode(ids: string | readonly string[], block = false): MdastNode {
  const value = typeof ids === "string" ? ids : ids.join("\n");
  return {
    type: "markdownAnchor",
    data: {
      hName: "span",
      hProperties: {
        "data-md-anchor": value,
        "aria-hidden": "true",
        ...(block ? { className: "block h-0 overflow-hidden !mt-0" } : {}),
      },
    },
  };
}

function extractMdastText(nodes: readonly MdastNode[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "html") return "";
      if (typeof node.value === "string") return node.value;
      if (node.type === "image" && typeof node.alt === "string") return node.alt;
      return extractMdastText(node.children);
    })
    .join("");
}

function isWhitespaceNode(node: MdastNode | undefined): boolean {
  if (!node) return false;
  if (node.type === "break") return true;
  return node.type === "text" && /^\s*$/.test(node.value ?? "");
}

function extractAnchorOnlyIds(node: MdastNode): string[] | null {
  if (node.type === "html") {
    const parsed = typeof node.value === "string" ? extractExplicitHtmlAnchor(node.value) : null;
    return parsed ? [parsed.id] : null;
  }
  if (node.type !== "paragraph" || !node.children?.length) return null;
  const ids: string[] = [];
  let openTag: string | null = null;
  for (const child of node.children) {
    if (isWhitespaceNode(child)) continue;
    if (child.type !== "html" || typeof child.value !== "string") return null;
    if (openTag && isClosingAnchorTag(child.value, openTag)) {
      openTag = null;
      continue;
    }
    const parsed = extractExplicitHtmlAnchor(child.value);
    if (!parsed) return null;
    ids.push(parsed.id);
    openTag = parsed.selfClosed ? null : parsed.tag;
  }
  return ids.length > 0 ? ids : null;
}

function findClosingInlineIndex(nodes: readonly MdastNode[], openIndex: number, tag: string): number {
  let lookahead = openIndex + 1;
  while (lookahead < nodes.length && isWhitespaceNode(nodes[lookahead])) {
    lookahead += 1;
  }
  const next = nodes[lookahead];
  if (next?.type === "html" && typeof next.value === "string" && isClosingAnchorTag(next.value, tag)) {
    return lookahead;
  }
  return -1;
}

function stripHeadingExplicitAnchors(heading: MdastNode): string[] {
  const explicitAnchors: string[] = [];
  const rawChildren = heading.children ?? [];
  const cleaned: MdastNode[] = [];
  for (let i = 0; i < rawChildren.length; i++) {
    const child = rawChildren[i]!;
    if (child.type === "html" && typeof child.value === "string") {
      const parsed = extractExplicitHtmlAnchor(child.value);
      if (parsed) {
        explicitAnchors.push(parsed.id);
        if (!parsed.selfClosed) {
          const closeIndex = findClosingInlineIndex(rawChildren, i, parsed.tag);
          if (closeIndex >= 0) i = closeIndex;
        }
        continue;
      }
    }
    if (child.children) child.children = transformInlineChildren(child.children);
    cleaned.push(child);
  }
  const last = cleaned.at(-1);
  if (last?.type === "text" && typeof last.value === "string") {
    const pattern = cleaned.length > 1 ? /(?:\s+|^)\{#([^\s{}]+)\}\s*$/ : /\s+\{#([^\s{}]+)\}\s*$/;
    const match = pattern.exec(last.value);
    if (match?.[1]) {
      explicitAnchors.push(match[1]);
      const stripped = last.value.slice(0, match.index);
      if (stripped) last.value = stripped;
      else cleaned.pop();
    }
  }
  heading.children = cleaned;
  return explicitAnchors;
}

function transformInlineChildren(nodes: MdastNode[]): MdastNode[] {
  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const child = nodes[i]!;
    if (child.type === "html" && typeof child.value === "string") {
      const parsed = extractExplicitHtmlAnchor(child.value);
      if (parsed) {
        out.push(makeAnchorNode(parsed.id));
        if (!parsed.selfClosed) {
          const closeIndex = findClosingInlineIndex(nodes, i, parsed.tag);
          if (closeIndex >= 0) i = closeIndex;
        }
        continue;
      }
    }
    if (child.children) child.children = transformInlineChildren(child.children);
    out.push(child);
  }
  return out;
}

function transformBlockChildren(nodes: MdastNode[], usedSlugs: Set<string>, slugCounts: Map<string, number>): MdastNode[] {
  const out: MdastNode[] = [];
  let pendingAnchors: string[] = [];
  const flushPending = () => {
    if (pendingAnchors.length === 0) return;
    out.push(makeAnchorNode(pendingAnchors, true));
    pendingAnchors = [];
  };

  for (const child of nodes) {
    const anchorOnlyIds = extractAnchorOnlyIds(child);
    if (anchorOnlyIds) {
      pendingAnchors.push(...anchorOnlyIds);
      continue;
    }
    if (child.type === "heading") {
      const explicitAnchors = stripHeadingExplicitAnchors(child);
      const slug = nextUniqueSlug(slugifyHeading(extractMdastText(child.children)), usedSlugs, slugCounts);
      setSlug(child, slug);
      addAnchors(child, [...pendingAnchors, ...explicitAnchors]);
      pendingAnchors = [];
      out.push(child);
      continue;
    }
    flushPending();
    if (child.children) transformChildContainer(child, usedSlugs, slugCounts);
    out.push(child);
  }
  flushPending();
  return out;
}

function transformChildContainer(node: MdastNode, usedSlugs: Set<string>, slugCounts: Map<string, number>): void {
  if (!node.children) return;
  if (BLOCK_PARENTS.has(node.type)) {
    node.children = transformBlockChildren(node.children, usedSlugs, slugCounts);
    return;
  }
  if (node.type === "list") {
    for (const item of node.children) transformChildContainer(item, usedSlugs, slugCounts);
    return;
  }
  node.children = transformInlineChildren(node.children);
}

/** Remark plugin that attaches GFM heading slugs and safe explicit HTML/{#id} anchors without raw HTML injection. */
export function remarkMarkdownAnchors() {
  return (tree: MdastNode) => {
    if (!tree.children) return;
    const usedSlugs = new Set<string>();
    const slugCounts = new Map<string, number>();
    tree.children = transformBlockChildren(tree.children, usedSlugs, slugCounts);
  };
}

/** Finds the target element matching a `#fragment` link strictly inside `root`. */
export function findMarkdownAnchorTarget(root: ParentNode, href: string): HTMLElement | null {
  if (!href.startsWith("#")) return null;
  const raw = href.slice(1);
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const trimmedDecoded = decoded.trim();
  const trimmedRaw = raw.trim();
  if (!trimmedDecoded && !trimmedRaw) return null;

  const rawLower = trimmedRaw.toLowerCase();
  const decodedLower = trimmedDecoded.toLowerCase();
  const slugQuery = slugifyHeading(trimmedDecoded);

  const anchored = [...root.querySelectorAll<HTMLElement>("[data-md-anchor]")];
  for (const el of anchored) {
    const ids = (el.dataset.mdAnchor ?? "").split("\n").filter(Boolean);
    if (ids.some((id) => id === trimmedDecoded || id === trimmedRaw)) return el;
  }
  for (const el of anchored) {
    const ids = (el.dataset.mdAnchor ?? "").split("\n").filter(Boolean);
    if (ids.some((id) => {
      const lower = id.toLowerCase();
      return lower === decodedLower || lower === rawLower;
    })) {
      return el;
    }
  }

  const headings = [...root.querySelectorAll<HTMLElement>("[data-md-slug]")];
  for (const el of headings) {
    const slug = el.dataset.mdSlug ?? "";
    if (!slug) continue;
    if (slug === decodedLower || (slugQuery && slug === slugQuery)) return el;
  }

  for (const el of headings) {
    const text = (el.textContent ?? "").trim().toLowerCase();
    if (text && text === decodedLower) return el;
  }

  if (slugQuery) {
    const prefix = `${slugQuery}-`;
    for (const el of headings) {
      const slug = el.dataset.mdSlug ?? "";
      if (slug.startsWith(prefix)) return el;
    }
  }

  return null;
}

/** Scrolls smoothly (respecting reduced motion) to a `#fragment` target within `root`. */
export function scrollToMarkdownAnchor(root: ParentNode | null | undefined, href: string): boolean {
  if (!root) return false;
  const target = findMarkdownAnchorTarget(root, href);
  if (!target) return false;
  const reducedMotion = typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView?.({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  return true;
}
