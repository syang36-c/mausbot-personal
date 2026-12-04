import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";

import { hiddenRanges } from "./kb-live-preview";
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
