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

/** The readable article of a page as Markdown, or null when Readability finds none; images become absolute http(s) URLs. */
export function extractArticle(doc: Document, baseUrl: string): Article | null {
  // A <base> in the page decides where its images live; baseUrl is the fallback when there is none.
  const base = doc.querySelector("base[href]") ? doc.baseURI : baseUrl;
  // Readability edits the document it reads and resolves links against its base.
  const copy = doc.cloneNode(true) as Document;
  // A deep clone keeps the images in order: each copy is told which picture its original shows.
  const shown = Array.from(doc.querySelectorAll("img"), shownImage);
  copy.querySelectorAll("img").forEach((img, i) => { if (shown[i]) img.setAttribute("data-kb-shown", shown[i]); });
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
  const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
  // Tables stay tables: a quote's rows and columns are what it says.
  turndown.use(gfm);
  const markdown = turndown.turndown(body.body.innerHTML).trim();
  return markdown ? { title: article.title || doc.title, markdown, imageUrls } : null;
}
