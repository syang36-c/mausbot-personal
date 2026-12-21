import { useEffect, useRef } from "react";
import { EditorView, minimalSetup } from "codemirror";
import { Annotation, Compartment, EditorSelection, Transaction } from "@codemirror/state";
import { Decoration, keymap, lineNumbers } from "@codemirror/view";
import { useColorScheme, type ColorScheme } from "@/lib/color-scheme";
import type { WorkspaceDocItem } from "./HerdrDocumentViewer";

const fromFile = Annotation.define<boolean>();
const appearance = (scheme: ColorScheme) => EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--color-ink)", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono, monospace)", lineHeight: "20px", overflow: "auto" },
  ".cm-content": { padding: "12px 0", caretColor: "var(--color-ink)" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--color-ink-tertiary)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 16px 0 12px", minWidth: "48px" },
  ".cm-line": { padding: "0 24px 0 0" },
  ".cm-cursor": { borderLeftColor: "var(--color-ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "color-mix(in srgb, var(--color-accent) 25%, transparent)" },
}, { dark: scheme === "dark" });

/** A file's text to edit in place: `value` read from the file replaces what is shown, the edits go to `onChange`. */
export function HerdrTextEditor({ value, label, location, onChange, onSave }: {
  location?: WorkspaceDocItem["location"];
  value: string; label: string; onChange: (text: string) => void; onSave: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const themed = useRef(new Compartment());
  const highlights = useRef(new Compartment());
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };
  const scheme = useColorScheme();
  useEffect(() => {
    const editor = new EditorView({
      doc: value,
      parent: host.current!,
      extensions: [
        lineNumbers(), minimalSetup, EditorView.lineWrapping,
        keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { handlers.current.onSave(); return true; } }]),
        themed.current.of([]), highlights.current.of([]),
        EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((tr) => tr.annotation(fromFile))) {
            handlers.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
  }, []);
  useEffect(() => { view.current?.dispatch({ effects: themed.current.reconfigure(appearance(scheme)) }); }, [scheme]);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value }, annotations: [fromFile.of(true), Transaction.addToHistory.of(false)] });
    }
  }, [value]);
  useEffect(() => {
    const editor = view.current!;
    const doc = editor.state.doc;
    if (!location || location.line < 1 || location.line > doc.lines) {
      editor.dispatch({ effects: highlights.current.reconfigure([]) });
      return;
    }
    const { line, endLine = line } = location;
    const last = Math.max(line, Math.min(endLine, doc.lines));
    const range = EditorSelection.range(doc.line(line).from, doc.line(last).to);
    const mark = Decoration.line({ class: "bg-accent/15" });
    const decorations = EditorView.decorations.compute(["doc"], ({ doc }) => {
      const rows = [];
      for (let i = line; i <= Math.min(last, doc.lines); i++) rows.push(mark.range(doc.line(i).from));
      return Decoration.set(rows);
    });
    editor.dispatch({ effects: [
      highlights.current.reconfigure(decorations),
      EditorView.scrollIntoView(range, { y: "center" }),
    ] });
  }, [location]);
  return <div ref={host} dir="ltr" data-testid="herdr-doc-editor" className="min-h-0 w-full flex-1 overflow-hidden" />;
}
