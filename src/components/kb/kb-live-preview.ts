import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

type Range = { from: number; to: number };
type Styled = Range & { class: string };

const HEADING = /^ATXHeading([1-6])$/;
const STYLES: Record<string, string> = { StrongEmphasis: "cm-live-strong", Emphasis: "cm-live-em", InlineCode: "cm-live-code", Link: "cm-live-link", WikiLink: "cm-live-link" };
const MARKS: Record<string, string> = { InlineCode: "CodeMark", Link: "LinkMark", WikiLink: "WikiLinkMark" };

/** The markup to hide and the spans to style, for everything outside the line the cursor is on. */
function scan(state: EditorState, from = 0, to = state.doc.length): { hidden: Range[]; styled: Styled[] } {
  const line = state.doc.lineAt(state.selection.main.head);
  const away = (from: number, to: number) => to < line.from || from > line.to;
  const hidden: Range[] = [];
  const styled: Styled[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (!away(node.from, node.to) && node.name !== "Document") {
        // A block that spans lines still has its other lines shown; only its markers on the cursor line stay.
        if (node.to > line.to || node.from < line.from) return;
        return false;
      }
      const heading = HEADING.exec(node.name);
      if (heading) {
        styled.push({ from: node.from, to: node.to, class: `cm-live-h${heading[1]}` });
        const mark = node.node.getChild("HeaderMark");
        if (mark) hidden.push({ from: mark.from, to: Math.min(mark.to + 1, node.to) });
      } else if (node.name in STYLES) {
        styled.push({ from: node.from, to: node.to, class: STYLES[node.name]! });
        const marks = node.node.getChildren(MARKS[node.name] ?? "EmphasisMark");
        if (node.name === "Link") {
          if (marks[0]) hidden.push({ from: marks[0].from, to: marks[0].to });
          if (marks[1]) hidden.push({ from: marks[1].from, to: node.to });
        } else for (const mark of marks) hidden.push({ from: mark.from, to: mark.to });
      }
    },
  });
  // A plugin may not hide a line break: markup over several lines is hidden line by line, its breaks kept.
  return { hidden: hidden.flatMap((range) => byLine(state, range)), styled };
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
  const { hidden, styled } = ranges.length ? scan(view.state, ranges[0]!.from, ranges[ranges.length - 1]!.to) : { hidden: [], styled: [] };
  const all = [
    ...hidden.map((range) => ({ ...range, deco: Decoration.replace({}) })),
    ...styled.map((range) => ({ ...range, deco: Decoration.mark({ class: range.class }) })),
  ].sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide);
  const builder = new RangeSetBuilder<Decoration>();
  const atoms = new RangeSetBuilder<Decoration>();
  for (const { from, to, deco } of all) {
    builder.add(from, to, deco);
    if (!deco.spec.class) atoms.add(from, to, deco);
  }
  return { decorations: builder.finish(), atoms: atoms.finish() };
}

const theme = EditorView.baseTheme({
  ".cm-live-h1": { fontSize: "1.6em", fontWeight: "700" },
  ".cm-live-h2": { fontSize: "1.4em", fontWeight: "700" },
  ".cm-live-h3": { fontSize: "1.2em", fontWeight: "700" },
  ".cm-live-h4, .cm-live-h5, .cm-live-h6": { fontWeight: "700" },
  ".cm-live-strong": { fontWeight: "700" },
  ".cm-live-em": { fontStyle: "italic" },
  ".cm-live-code": { fontFamily: "monospace" },
  ".cm-live-link": { textDecoration: "underline" },
});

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
  theme,
];
