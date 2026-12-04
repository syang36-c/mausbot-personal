import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";

export type Article = { title: string; markdown: string; imageUrls: string[] };

const LAZY = ["data-actualsrc", "data-original", "data-src", "src"];

/** The readable article of a page as Markdown, or null when Readability finds none; images become absolute http(s) URLs. */
export function extractArticle(doc: Document, baseUrl: string): Article | null {
  // A <base> in the page decides where its images live; baseUrl is the fallback when there is none.
  const base = doc.querySelector("base[href]") ? doc.baseURI : baseUrl;
  // Readability edits the document it reads and resolves links against its base.
  const copy = doc.cloneNode(true) as Document;
  const baseEl = copy.createElement("base");
  baseEl.href = base;
  copy.head.prepend(baseEl);
  const article = new Readability(copy).parse();
  if (!article?.content) return null;
  const body = new DOMParser().parseFromString(article.content, "text/html");
  const imageUrls: string[] = [];
  for (const img of Array.from(body.querySelectorAll("img"))) {
    const raw = LAZY.map((name) => img.getAttribute(name)).find((value) => value && !value.startsWith("data:"));
    const url = raw && URL.canParse(raw, base) ? new URL(raw, base) : null;
    if (url && /^https?:$/.test(url.protocol)) {
      img.setAttribute("src", url.href);
      if (!imageUrls.includes(url.href)) imageUrls.push(url.href);
    } else img.remove();
  }
  const markdown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" }).turndown(body.body.innerHTML).trim();
  return markdown ? { title: article.title || doc.title, markdown, imageUrls } : null;
}
