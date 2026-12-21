// @vitest-environment happy-dom
import { EditorView } from "@codemirror/view";
import { expect, it } from "vitest";

import { livePreview } from "./kb-live-preview";
import { kbMarkdown } from "./kb-syntax";

it("formats visible blocks and references while keeping the editable Markdown intact", () => {
  const doc = "---\ntype: note\n---\n## 小节\n见 [[甲|乙]]、[1]、[^2] 和 `代码`\n\n> 摘录\n\n```txt\n# 原文\n```\n\n|甲|乙|\n|---|---|\n|1|2|\n\n[1]: a.md\n[^2]: 来源";
  const view = new EditorView({ doc, extensions: [kbMarkdown, livePreview], parent: document.body });
  try {
    const line = (text: string) => [...view.contentDOM.querySelectorAll(".cm-line")].find((el) => el.textContent === text);
    expect(view.contentDOM.classList.contains("chat-md")).toBe(true);
    expect(line("type: note")?.className).toContain("text-ink-secondary");
    expect(line("小节")?.className).toContain("text-[17px]");
    expect(view.contentDOM.querySelector(".cm-live-link.decoration-1.font-medium")?.textContent).toBe("乙");
    expect([...view.contentDOM.querySelectorAll(".cm-live-link.tabular-nums")].map((el) => el.textContent)).toEqual(["1", "2"]);
    expect(view.contentDOM.querySelector(".cm-live-code.ui-code-chip")?.textContent).toBe("代码");
    expect(line("> 摘录")?.className).toContain("text-ink-secondary");
    expect(line("# 原文")?.className).toContain("font-mono");
    expect(line("|1|2|")?.className).toContain("tabular-nums");
    view.dispatch({ selection: { anchor: doc.indexOf("小节") } });
    expect(line("## 小节")?.className).toContain("text-[17px]");
    view.dispatch({ selection: { anchor: doc.indexOf("见") } });
    expect(line("见 [[甲|乙]]、[1]、[^2] 和 `代码`")).toBeDefined();
    expect(view.state.doc.toString()).toBe(doc);
  } finally {
    view.destroy();
  }
});

it("keeps a literal caret in a normal link and reveals both heading styles on their source lines", () => {
  const doc = "开头\n\n小节\n---\n\n### 标题 ###\n\n[^链接](https://example.com)\n\n***";
  const view = new EditorView({ doc, extensions: [kbMarkdown, livePreview], parent: document.body });
  try {
    expect(view.contentDOM.querySelector(".cm-live-h2")?.textContent).toBe("小节");
    expect(view.contentDOM.textContent).not.toContain("#");
    expect(view.contentDOM.querySelector(".cm-live-link")?.textContent).toBe("^链接");
    view.dispatch({ selection: { anchor: doc.indexOf("小节") } });
    expect(view.contentDOM.textContent).toContain("---");
    view.dispatch({ selection: { anchor: doc.indexOf("标题") } });
    expect(view.contentDOM.textContent).toContain("### 标题 ###");
  } finally {
    view.destroy();
  }
});
