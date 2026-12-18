import { describe, expect, it } from "vitest";
import { extractExplicitHtmlAnchor, isClosingAnchorTag, slugifyHeading } from "./markdown-anchors";

describe("slugifyHeading", () => {
  it("normalizes ASCII, punctuation, and spaces like GitHub headings", () => {
    expect(slugifyHeading("Hello, World!")).toBe("hello-world");
    expect(slugifyHeading("Step 1: Intro & Setup")).toBe("step-1-intro--setup");
    expect(slugifyHeading("  Trim_Me-Now  ")).toBe("trim_me-now");
  });

  it("keeps CJK and mixed Unicode headings searchable", () => {
    expect(slugifyHeading("目录")).toBe("目录");
    expect(slugifyHeading("周期 DFT 评测题库（阅读版）")).toBe("周期-dft-评测题库阅读版");
    expect(slugifyHeading("PB01 泡沫铜与碳毡电极上的锌成核亲和力 (P16, 1轮)")).toBe("pb01-泡沫铜与碳毡电极上的锌成核亲和力-p16-1轮");
  });
});

describe("extractExplicitHtmlAnchor", () => {
  it("accepts minimal single-attribute id or name anchor tags", () => {
    expect(extractExplicitHtmlAnchor('<a id="pb01"></a>')).toEqual({ id: "pb01", tag: "a", selfClosed: true });
    expect(extractExplicitHtmlAnchor('<a name="pb01"></a>')).toEqual({ id: "pb01", tag: "a", selfClosed: true });
    expect(extractExplicitHtmlAnchor("<span id='pb01'></span>")).toEqual({ id: "pb01", tag: "span", selfClosed: true });
    expect(extractExplicitHtmlAnchor('<a id="pb01" />')).toEqual({ id: "pb01", tag: "a", selfClosed: true });
    expect(extractExplicitHtmlAnchor("<div name=top></div>")).toEqual({ id: "top", tag: "div", selfClosed: true });
    expect(extractExplicitHtmlAnchor('<a id="pb01">')).toEqual({ id: "pb01", tag: "a", selfClosed: false });
  });

  it("rejects tags with extra attributes, event handlers, inner content, or empty ids", () => {
    expect(extractExplicitHtmlAnchor('<a id="pb01" onclick="alert(1)"></a>')).toBeNull();
    expect(extractExplicitHtmlAnchor('<img src=x onerror="alert(1)">')).toBeNull();
    expect(extractExplicitHtmlAnchor('<div id="x">text</div>')).toBeNull();
    expect(extractExplicitHtmlAnchor('<a id="   "></a>')).toBeNull();
    expect(extractExplicitHtmlAnchor('<a id="pb01" /></a>')).toBeNull();
  });

  it("matches closing tags only for the matching anchor tag name", () => {
    expect(isClosingAnchorTag("</a>", "a")).toBe(true);
    expect(isClosingAnchorTag(" </span> ", "SPAN")).toBe(true);
    expect(isClosingAnchorTag("</div>", "a")).toBe(false);
  });
});
