// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { codeFileLanguage, isCodeFile } from "@/lib/code-file";
import CodeViewer from "./CodeViewer";

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a Python script a bot attached", () => {
  it("opens in the code viewer as Python, by its name", async () => {
    const source = "import json\n\n\ndef load(path):\n    with open(path) as handle:\n        return json.load(handle)\n";
    expect(isCodeFile("route.py")).toBe(true);
    expect(codeFileLanguage("route.py")).toBe("python");
    await act(async () => root.render(createElement(CodeViewer, { source, name: "route.py" })));
    expect(host.querySelector("[data-code-file]")?.textContent).toContain("def load(path):");
  });

  it("moves the marked line in already colored code and clears it on an unanchored open", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const source = "a = 1\nb = 2\nc = 3";
    const show = (line?: number) => act(async () => {
      root.render(createElement(CodeViewer, { source, name: "route.py", location: line ? { line } : undefined }));
    });
    await show(2);
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      expect(host.querySelector("code .line[data-code-target]")?.textContent).toBe("b = 2");
    });
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      await show(1);
      const lines = host.querySelectorAll(".line[data-code-target]");
      expect(lines).toHaveLength(1);
      expect(lines[0]?.textContent).toBe("a = 1");
      expect(scroll.mock.contexts[0]).toBe(lines[0]);
      await show();
      expect(host.querySelector("[data-code-target]")).toBeNull();
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      scroll.mockRestore();
    }
  });

  it("centers a range across plain code chunks and follows a new line in the same file", async () => {
    const source = Array.from({ length: 402 }, (_, index) => `${index + 1} ${"x".repeat(250)}`).join("\n");
    const show = (line: number, endLine?: number) => act(async () => {
      root.render(createElement(CodeViewer, { source, name: "route.py", location: { line, endLine } }));
    });
    const marked = () => [...host.querySelectorAll("[data-code-target]")].map(node => node.textContent).join("");
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      await show(400, 401);
      expect(marked()).toBe(source.split("\n").slice(399, 401).join("\n") + "\n");
      expect(scroll.mock.contexts[0]).toBe(host.querySelector("[data-code-target]"));
      expect(scroll).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
      await show(12);
      expect(marked()).toBe(source.split("\n")[11] + "\n");
      await show(403);
      expect(marked()).toBe("");
      expect(scroll).toHaveBeenCalledTimes(2);
      expect([...host.querySelectorAll("pre:not([aria-hidden])")].map(node => node.textContent).join("")).toBe(source);
    } finally {
      scroll.mockRestore();
    }
  });

  it("treats a name ending in an Object property as plain text", () => {
    for (const name of ["notes.constructor", "notes.toString", "notes.__proto__"]) {
      expect(isCodeFile(name)).toBe(false);
      expect(codeFileLanguage(name)).toBe("text");
    }
  });
});
