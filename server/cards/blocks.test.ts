import { expect, it } from "vitest";

import { cardBlocks } from "./blocks.ts";

it("lays a whole report out: bold first lines as headings, links kept, tables as rows, no markdown left", () => {
  expect(cardBlocks("**1. Opus 5.6：同价发布**\n对你有什么用：`更强` · https://x.y/z\n\n**注意** 这句是正文")).toEqual([
    { kind: "heading", parts: [{ text: "1. Opus 5.6：同价发布" }] },
    { kind: "text", parts: [{ text: "对你有什么用：" }, { text: "更强", code: true }, { text: " · " }, { text: "https://x.y/z", href: "https://x.y/z" }] },
    { kind: "text", parts: [{ text: "注意", strong: true }, { text: " 这句是正文" }] },
  ]);
  expect(cardBlocks("| 发件人 | 主题 |\n| --- | --- |\n| 王老师 | [周五开会](https://a.b) |\n\n- [本地](file:///c:/a.exe)")).toEqual([
    { kind: "text", parts: [{ text: "发件人：" }, { text: "王老师" }, { text: "\n主题：" }, { text: "周五开会", href: "https://a.b" }] },
    { kind: "item", parts: [{ text: "本地", href: "file:///c:/a.exe" }] },
  ]);
  expect(cardBlocks("")).toEqual([]);
});
