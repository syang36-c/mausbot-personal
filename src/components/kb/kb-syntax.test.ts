import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";

import { kbMarkdown } from "./kb-syntax";

function nodes(doc: string) {
  const state = EditorState.create({ doc, extensions: [kbMarkdown] });
  const found: { name: string; from: number; to: number }[] = [];
  ensureSyntaxTree(state, state.doc.length, 1e9)!.iterate({ enter: (node) => { found.push({ name: node.name, from: node.from, to: node.to }); } });
  return found;
}
const names = (doc: string) => nodes(doc).map((node) => node.name);

it("reads a leading properties block, headings and wiki links", () => {
  const found = nodes("---\ntitle: 甲\n---\n# 标题\n见 [[grinder-choice]] 与 [[a|别名]]");
  expect(found).toContainEqual({ name: "Frontmatter", from: 0, to: 16 });
  expect(found.map((node) => node.name)).toContain("ATXHeading1");
  expect(found.filter((node) => node.name === "WikiLink")).toHaveLength(2);
  expect(found.map((node) => node.name)).not.toContain("SetextHeading2");
});

it("keeps a dashed block that is not at the top as ordinary Markdown", () => {
  expect(names("正文\n\n---\ntitle: 甲\n---\n")).not.toContain("Frontmatter");
});

it("does not read a wiki link inside inline code", () => {
  expect(names("`[[代码]]`")).not.toContain("WikiLink");
});
