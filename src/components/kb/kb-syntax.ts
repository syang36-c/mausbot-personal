import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import { Table, type MarkdownConfig } from "@lezer/markdown";
import { WIKILINK } from "../../../shared/kb-wikilink";

export const KB_HEADING: Record<string, string> = {
  h1: "text-[20px] leading-[26px] tracking-[-0.01em]",
  h2: "text-[17px] leading-6 tracking-[-0.01em]",
  h3: "text-[15px] leading-[22px]",
  h4: "text-[14px] leading-5",
  h5: "text-[13px] leading-[18px]",
  h6: "text-[13px] leading-[18px] text-ink-secondary",
};
export const KB_LINK = "text-ink underline decoration-1 decoration-hairline/70 [@container_style(--code-color-scheme:dark)]:decoration-ink-tertiary/70 underline-offset-[3px]";
export const KB_CITATION = "rounded-md bg-ink/[0.06] px-1 text-[12px] font-medium leading-4 text-ink-secondary tabular-nums";

const WIKILINK_AT = new RegExp(`^${WIKILINK.source}`);

/** The properties block: the first line `---` to the next `---`, one node. */
const Frontmatter: MarkdownConfig = {
  defineNodes: [{ name: "Frontmatter", block: true, style: tags.meta }],
  parseBlock: [{
    name: "Frontmatter",
    before: "HorizontalRule",
    parse(cx, line) {
      if (cx.lineStart !== 0 || line.text.trimEnd() !== "---") return false;
      // Like an unclosed code fence, a block still being typed runs to the end of the text until its `---` is written.
      let to = line.text.length;
      let closed = false;
      while (!closed && cx.nextLine()) {
        to = cx.lineStart + line.text.length;
        closed = line.text.trimEnd() === "---";
      }
      cx.addElement(cx.elt("Frontmatter", 0, to));
      if (closed) cx.nextLine();
      return true;
    },
  }],
};

/** `[[target]]` or `[[target|alias]]`; the marks are the brackets and, with an alias, the target and bar. */
const WikiLink: MarkdownConfig = {
  defineNodes: [{ name: "WikiLink", style: tags.link }, { name: "WikiLinkMark", style: tags.processingInstruction }],
  parseInline: [{
    name: "WikiLink",
    before: "Link",
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
      const link = WIKILINK_AT.exec(cx.slice(pos, cx.end));
      if (!link) return -1;
      const end = pos + link[0].length;
      const open = pos + 2 + (link[2] === undefined ? 0 : link[1]!.length + 1);
      return cx.addElement(cx.elt("WikiLink", pos, end, [cx.elt("WikiLinkMark", pos, open), cx.elt("WikiLinkMark", end - 2, end)]));
    },
  }],
};

const highlight = HighlightStyle.define([
  { tag: tags.heading, class: "font-semibold" },
  { tag: tags.link, class: "text-ink" },
  { tag: tags.monospace, class: "font-mono" },
  { tag: [tags.meta, tags.quote, tags.url], class: "text-ink-secondary" },
  { tag: [tags.processingInstruction, tags.contentSeparator], class: "text-ink-tertiary" },
]);

/** Markdown as the knowledge base writes it: a properties block, wiki links, and the app's own colours. */
export const kbMarkdown: Extension = [markdown({ extensions: [Frontmatter, WikiLink, Table] }), syntaxHighlighting(highlight)];
