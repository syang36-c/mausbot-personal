import { Readability } from "@mozilla/readability";
import { gfm } from "@joplin/turndown-plugin-gfm";
import TurndownService from "turndown";

export type Article = { title: string; markdown: string; imageUrls: string[] };

// A lazy image's real address comes before what the page shows now, which may be its placeholder.
const LAZY = ["data-actualsrc", "data-original", "data-src", "data-kb-shown", "src"];

/** The image the page shows where the browser chose one (srcset, <picture>), else the largest of its srcset: the clone loses the choice. */
function shownImage(img: HTMLImageElement): string | undefined {
  if (!img.hasAttribute("srcset") && img.parentElement?.tagName !== "PICTURE") return undefined;
  if (img.currentSrc && !img.currentSrc.startsWith("data:")) return img.currentSrc;
  return img.getAttribute("srcset")?.split(",").at(-1)?.trim().split(/\s+/)[0] || undefined;
}

/** Before Readability, on the copy: it strips every class, so what a class says (a code block's language) is kept in an attribute. */
function prepareCopy(root: Document | Element): void {
  const isHeading = (el: Element | null) => /^H[1-6]$/.test(el?.tagName ?? "");
  for (const a of Array.from(root.querySelectorAll("a.anchor"))) {
    const beside = isHeading(a.parentElement) || isHeading(a.previousElementSibling) || isHeading(a.nextElementSibling);
    if (beside && !a.textContent?.trim() && !a.querySelector("img")) a.remove();
  }
  // WeChat's code snippet: a line-number list beside the block, and one <code> per line inside it.
  root.querySelectorAll("ul.code-snippet__line-index").forEach((ul) => ul.remove());
  for (const pre of Array.from(root.querySelectorAll("pre"))) {
    const lines = Array.from(pre.children).filter((el) => el.tagName === "CODE");
    if (lines.length > 1) {
      lines[0].textContent = lines.map((line) => line.textContent).join("\n");
      lines.slice(1).forEach((line) => line.remove());
    }
    let code = pre.firstElementChild?.tagName === "CODE" ? pre.firstElementChild : null;
    if (!code) {
      code = pre.ownerDocument.createElement("code");
      code.append(...Array.from(pre.childNodes));
      pre.append(code);
    }
    const lang = pre.parentElement?.className.match(/highlight-(?:source|text)-(\S+)/)?.[1]
      ?? pre.className.match(/language-(\S+)/)?.[1]
      ?? code.className.match(/language-(\S+)/)?.[1]
      ?? pre.getAttribute("data-lang");
    if (lang) code.setAttribute("data-kb-lang", lang);
  }
}

/** Markdown of a prepared, already-clean element; its images become absolute http(s) URLs against base. */
function toMarkdown(root: Element, base: string): { markdown: string; imageUrls: string[] } {
  root.querySelectorAll("script, style").forEach((el) => el.remove());
  // Readability used to resolve these and unwrap script links; the WeChat path has no Readability.
  root.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href")!;
    const url = URL.canParse(href, base) ? new URL(href, base) : null;
    if (url && /^(https?|mailto):$/.test(url.protocol)) a.setAttribute("href", url.href);
    else a.replaceWith(...Array.from(a.childNodes));
  });
  const imageUrls: string[] = [];
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const raw = LAZY.map((name) => img.getAttribute(name)).find((value) => value && !value.startsWith("data:"));
    const url = raw && URL.canParse(raw, base) ? new URL(raw, base) : null;
    if (url && /^https?:$/.test(url.protocol)) {
      img.setAttribute("src", url.href);
      if (!imageUrls.includes(url.href)) imageUrls.push(url.href);
    } else img.remove();
  }
  root.querySelectorAll("code[data-kb-lang]").forEach((code) => code.classList.add(`language-${code.getAttribute("data-kb-lang")}`));
  const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
  // Tables stay tables: a quote's rows and columns are what it says.
  turndown.use(gfm);
  return { markdown: turndown.turndown(root.innerHTML).trim(), imageUrls };
}

// WeChat media have no text of their own: each becomes a one-line placeholder.
const WECHAT_MEDIA: [string, (el: Element) => string][] = [
  ["iframe.video_iframe, mp-common-videosnap", () => "【视频】"],
  ["mpvoice, mp-common-mpaudio", (el) => el.getAttribute("name") ? `【语音：${el.getAttribute("name")}】` : "【语音】"],
  ["qqmusic, mp-common-plain-music", () => "【音乐】"],
  ["mp-weapp, mp-miniprogram", () => "【小程序】"],
  ["mp-common-profile", (el) => el.getAttribute("data-nickname") ? `【公众号名片：${el.getAttribute("data-nickname")}】` : "【公众号名片】"],
];

/** A copy of what a range selects; a range inside a code block copies only its text, so the block and the class that names its language go back around it. */
function selectedPart(range: Range): Node {
  const part = range.cloneContents();
  const start = range.commonAncestorContainer;
  // As on the whole page: each copied image is told which picture its original shows.
  const originals = start.nodeType === Node.ELEMENT_NODE ? Array.from((start as Element).querySelectorAll("img")).filter((img) => range.intersectsNode(img)) : [];
  part.querySelectorAll("img").forEach((img, i) => {
    const shown = originals[i] && shownImage(originals[i]);
    if (shown) img.setAttribute("data-kb-shown", shown);
  });
  const at = start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement;
  const pre = at?.closest("pre");
  if (!pre) return part;
  const code = at!.closest("code");
  const block = pre.cloneNode(false) as Element;
  const inner = code && pre.contains(code) ? (code.cloneNode(false) as Element) : block;
  inner.append(part);
  if (inner !== block) block.append(inner);
  // Only the parent's class (GitHub names the language there), not the parent: a list or quote around the block was not picked.
  const holder = pre.ownerDocument.createElement("div");
  holder.className = pre.parentElement?.className ?? "";
  holder.append(block);
  return holder;
}

/** The readable article of a page as Markdown, or null when Readability finds none; images become absolute http(s) URLs. */
export function extractArticle(doc: Document, baseUrl: string): Article | null {
  // A <base> in the page decides where its images live; baseUrl is the fallback when there is none.
  const base = doc.querySelector("base[href]") ? doc.baseURI : baseUrl;
  // The selection belongs to the original document, so it is read before the clone.
  const selection = doc.getSelection();
  if (selection?.rangeCount && selection.toString().trim()) {
    const box = doc.createElement("div");
    for (let i = 0; i < selection.rangeCount; i++) box.append(selectedPart(selection.getRangeAt(i)));
    prepareCopy(box);
    const { markdown, imageUrls } = toMarkdown(box, base);
    if (markdown) return { title: doc.title, markdown, imageUrls };
  }
  // Readability edits the document it reads and resolves links against its base.
  const copy = doc.cloneNode(true) as Document;
  // A deep clone keeps the images in order: each copy is told which picture its original shows.
  const shown = Array.from(doc.querySelectorAll("img"), shownImage);
  copy.querySelectorAll("img").forEach((img, i) => { if (shown[i]) img.setAttribute("data-kb-shown", shown[i]); });
  const baseEl = copy.createElement("base");
  baseEl.href = base;
  copy.head.prepend(baseEl);
  prepareCopy(copy);
  const wechat = new URL(base).hostname === "mp.weixin.qq.com" ? copy.querySelector("#js_content") : null;
  if (wechat?.textContent?.trim()) {
    const text = (selector: string) => copy.querySelector(selector)?.textContent?.trim() ?? "";
    const byline = [["公众号：", "#js_name"], ["作者：", "#js_author_name"], ["", "#publish_time"]]
      .map(([label, selector]) => text(selector) && label + text(selector)).filter(Boolean).join(" · ");
    for (const [selector, label] of WECHAT_MEDIA) {
      wechat.querySelectorAll(selector).forEach((el) => {
        const p = copy.createElement("p");
        p.textContent = label(el);
        el.replaceWith(p);
      });
    }
    const { markdown, imageUrls } = toMarkdown(wechat, base);
    return { title: text("#activity-name") || doc.title, markdown: byline ? `${byline}\n\n${markdown}` : markdown, imageUrls };
  }
  const article = new Readability(copy).parse();
  if (!article?.content) return null;
  const body = new DOMParser().parseFromString(article.content, "text/html");
  const { markdown, imageUrls } = toMarkdown(body.body, base);
  return markdown ? { title: article.title || doc.title, markdown, imageUrls } : null;
}
