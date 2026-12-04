// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { expect, it } from "vitest";

import { hiddenRanges, livePreview } from "./kb-live-preview";
import { kbMarkdown } from "./kb-syntax";

const DOC = "# 标题\n**粗体** 和 [链接](https://x.com)";
const ranges = (doc: string, head: number) => hiddenRanges(EditorState.create({ doc, selection: { anchor: head }, extensions: [kbMarkdown] }));
const second = DOC.indexOf("\n") + 1;

it("hides the heading marker when the cursor is on another line, and nothing on the cursor line", () => {
  const found = ranges(DOC, DOC.length);
  expect(found).toContainEqual({ from: 0, to: 2 });
  expect(found.every((range) => range.to <= DOC.indexOf("\n"))).toBe(true);
});

it("hides the emphasis stars and the link brackets and address on the other line only", () => {
  const found = ranges(DOC, 0);
  expect(found.every((range) => range.from >= second)).toBe(true);
  const link = DOC.indexOf("[");
  expect(found).toEqual([
    { from: second, to: second + 2 },
    { from: second + 4, to: second + 6 },
    { from: link, to: link + 1 },
    { from: DOC.indexOf("]"), to: DOC.length },
  ]);
});

it("hides nothing inside a code block", () => {
  const doc = "```\n# 不是标题\n```";
  expect(ranges(doc, 0)).toEqual([]);
  expect(ranges(doc, doc.length)).toEqual([]);
});

it("hides both bracket pairs of a wiki link away from the cursor line", () => {
  const doc = "见 [[grinder-choice]] 与 [[a|别名]]\n末行";
  expect(ranges(doc, doc.length)).toEqual([{ from: 2, to: 4 }, { from: 18, to: 20 }, { from: 23, to: 27 }, { from: 29, to: 31 }]);
  expect(ranges(doc, 0)).toEqual([]);
});

const LIVE = "# 标题\n\n**粗体** 正文";
const mount = (head: number) => new EditorView({ state: EditorState.create({ doc: LIVE, selection: { anchor: head }, extensions: [kbMarkdown, livePreview] }), parent: document.body });
const decorations = (view: EditorView) => view.state.facet(EditorView.decorations).map((source) => (typeof source === "function" ? source(view) : source));
const atoms = (view: EditorView) => {
  const found: { from: number; to: number }[] = [];
  for (const source of view.state.facet(EditorView.atomicRanges)) source(view).between(0, view.state.doc.length, (from, to) => { found.push({ from, to }); });
  return found;
};

it("makes only the hidden markers atomic, so the cursor can enter styled text", () => {
  const view = mount(LIVE.length);
  expect(atoms(view)).toEqual(hiddenRanges(view.state));
  expect(atoms(view).some((r) => r.from <= LIVE.indexOf("标题") && r.to > LIVE.indexOf("标题"))).toBe(false);
  expect(atoms(view).some((r) => r.from <= LIVE.indexOf("粗体") && r.to > LIVE.indexOf("粗体"))).toBe(false);
  view.destroy();
});

it("keeps the decoration set while the cursor moves inside a line and rebuilds it when the line changes", () => {
  const view = mount(LIVE.length);
  const first = decorations(view);
  const lineStart = LIVE.lastIndexOf("\n") + 1;
  view.dispatch({ selection: { anchor: lineStart } });
  expect(decorations(view).every((set, i) => set === first[i])).toBe(true);
  view.dispatch({ selection: { anchor: 0 } });
  expect(decorations(view).some((set, i) => set !== first[i])).toBe(true);
  view.destroy();
});
