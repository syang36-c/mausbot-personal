import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { KB_CITATION, KB_HEADING, KB_LINK } from "./kb-syntax";

type Range = { from: number; to: number };
type Styled = Range & { class: string };

const HEADING = /^(?:ATX|Setext)Heading([1-6])$/;
const INLINE: Record<string, { class: string; marker?: string }> = {
  StrongEmphasis: { class: "cm-live-strong font-semibold", marker: "EmphasisMark" },
  Emphasis: { class: "cm-live-em italic", marker: "EmphasisMark" },
  InlineCode: { class: "cm-live-code ui-code-chip", marker: "CodeMark" },
  Link: { class: `cm-live-link ${KB_LINK}`, marker: "LinkMark" },
  WikiLink: { class: `cm-live-link ${KB_LINK} font-medium`, marker: "WikiLinkMark" },
  HorizontalRule: { class: "inline-block h-px w-full overflow-hidden bg-hairline/40 align-middle" },
};
const BLOCKS: Record<string, string> = {
  Frontmatter: "text-[13px] text-ink-secondary",
  Blockquote: "bg-ink/[0.04] text-ink-secondary",
  FencedCode: "bg-ink/[0.04] font-mono text-[13px]",
  CodeBlock: "bg-ink/[0.04] font-mono text-[13px]",
  Table: "font-mono text-[13px] tabular-nums",
};

/** The markup to hide and the spans to style, for everything outside the line the cursor is on. */
function scan(state: EditorState, from = 0, to = state.doc.length) {
  const line = state.doc.lineAt(state.selection.main.head);
  const away = (from: number, to: number) => to < line.from || from > line.to;
  const hidden: Range[] = [];
  const styled: Styled[] = [];
  const lines: { from: number; class: string }[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      const heading = HEADING.exec(node.name);
      const tag = heading && `h${heading[1]}`;
      const block = BLOCKS[node.name];
      if (tag) lines.push({ from: state.doc.lineAt(node.from).from, class: `cm-live-heading ${KB_HEADING[tag]}` });
      if (block) {
        const end = Math.min(to, node.to);
        for (let at = state.doc.lineAt(Math.max(from, node.from)).from; at <= end; at = state.doc.lineAt(at).to + 1) {
          lines.push({ from: at, class: block });
        }
      }
      if (!away(node.from, node.to) && node.name !== "Document") {
        // A block that spans lines still has its other lines shown; only its markers on the cursor line stay.
        if (node.to > line.to || node.from < line.from) return;
        return false;
      }
      if (tag) {
        styled.push({ from: node.from, to: node.to, class: `cm-live-${tag} font-semibold` });
        for (const mark of node.node.getChildren("HeaderMark")) {
          hidden.push({ from: mark.from, to: Math.min(mark.to + 1, node.to) });
        }
      } else if (node.name in INLINE) {
        const { marker, class: base } = INLINE[node.name]!;
        const marks = marker ? node.node.getChildren(marker) : [];
        let style = base;
        if (node.name === "Link") {
          const label = marks[0] && marks[1]?.to === node.to ? state.sliceDoc(marks[0].to, marks[1].from) : "";
          const footnote = label.startsWith("^") && label.length > 1;
          if (footnote || /^\d+$/.test(label)) style = `cm-live-link ${KB_CITATION}`;
          if (marks[0]) hidden.push({ from: marks[0].from, to: marks[0].to + (footnote ? 1 : 0) });
          if (marks[1]) hidden.push({ from: marks[1].from, to: node.to });
        } else for (const mark of marks) hidden.push({ from: mark.from, to: mark.to });
        styled.push({ from: node.from, to: node.to, class: style });
      }
    },
  });
  // A plugin may not hide a line break: markup over several lines is hidden line by line, its breaks kept.
  return { hidden: hidden.flatMap((range) => byLine(state, range)), styled, lines };
}

function byLine(state: EditorState, { from, to }: Range): Range[] {
  const parts: Range[] = [];
  for (let at = from; at < to;) {
    const line = state.doc.lineAt(at);
    if (Math.min(to, line.to) > at) parts.push({ from: at, to: Math.min(to, line.to) });
    at = line.to + 1;
  }
  return parts;
}

export const hiddenRanges = (state: EditorState): Range[] => scan(state).hidden.sort((a, b) => a.from - b.from);

/** Styles and hidden markers for the visible part of the document; only the hidden markers are atomic. */
function build(view: EditorView): { decorations: DecorationSet; atoms: DecorationSet } {
  const ranges = view.visibleRanges;
  const { hidden, styled, lines } = ranges.length ? scan(view.state, ranges[0]!.from, ranges[ranges.length - 1]!.to) : { hidden: [], styled: [], lines: [] };
  const atoms = hidden.map(({ from, to }) => Decoration.replace({}).range(from, to));
  return {
    decorations: Decoration.set([
      ...atoms,
      ...styled.map(({ from, to, class: name }) => Decoration.mark({ class: name }).range(from, to)),
      ...lines.map(({ from, class: name }) => Decoration.line({ class: name }).range(from)),
    ], true),
    atoms: Decoration.set(atoms, true),
  };
}

/** Headings, emphasis, inline code and links read as formatted text; the line being edited shows its source. */
export const livePreview: Extension = [
  ViewPlugin.fromClass(class {
    built: ReturnType<typeof build>;
    constructor(view: EditorView) { this.built = build(view); }
    update(update: ViewUpdate) {
      const { startState, state } = update;
      const lineOf = (s: EditorState) => s.doc.lineAt(s.selection.main.head).number;
      if (update.docChanged || update.viewportChanged || syntaxTree(startState) !== syntaxTree(state) || lineOf(startState) !== lineOf(state)) this.built = build(update.view);
    }
  }, {
    decorations: (plugin) => plugin.built.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.built.atoms ?? Decoration.none),
  }),
  EditorView.contentAttributes.of({ class: "chat-md text-[15px] text-ink" }),
  EditorView.theme({
    ".cm-line.cm-live-heading:not(:first-child)": { paddingTop: "1rem" },
    ".cm-line.cm-live-heading": { paddingBottom: "0.5rem" },
  }),
];
