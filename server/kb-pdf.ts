// Page-by-page text of a PDF. The packaged app ships no node_modules, so the worker, cMaps and standard fonts
// come from a pdfjs/ folder beside the bundle (scripts/bundle-server.mjs); from source they come from node_modules.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export class KbPdfError extends Error {
  readonly code: "not-pdf";
  constructor(code: "not-pdf", message: string) {
    super(message);
    this.name = "KbPdfError";
    this.code = code;
  }
}

function assets(): { dir: string; worker: string } {
  const packed = fileURLToPath(new URL("./pdfjs/", import.meta.url));
  if (existsSync(packed)) return { dir: packed, worker: join(packed, "pdf.worker.mjs") };
  const pkg = dirname(createRequire(import.meta.url).resolve("pdfjs-dist-server/package.json"));
  return { dir: pkg, worker: join(pkg, "legacy", "build", "pdf.worker.mjs") };
}

// Unicode's EquivalentUnifiedIdeograph.txt for U+2E80..U+2EF3, in code point order; Kangxi radicals fold with NFKC.
const RADICAL_SUPPLEMENT = [..."⺀厂乛乚乙亻冂𠘨刀刂卜㔾小小兀尣尢𡯂巳幺彑𫜹忄心扌攵⺚旡日月歺母民氵氺灬爫爫丬牛犭王𤴔目示礻𥫗糹纟罓罒㓁冗𦉫羊𦍌𦍋耂肀聿肉𦥑艹艹艹虎衤覀西见角𧢲讠贝𧾷车辶辶辶邑钅長镸长门𨸏阝雨青韦页风飞食𩙿飠饣𩠐马骨鬼鱼鸟卤麦黄黾斉齐歯齿竜龙龜亀龟"];

/** Chromium-printed PDFs map many ordinary characters to radical code points, which no search would match. */
const foldRadicals = (text: string): string =>
  text.replace(/[\u2E80-\u2EF3\u2F00-\u2FD5]/g, (c) =>
    c < "\u2F00" ? RADICAL_SUPPLEMENT[c.charCodeAt(0) - 0x2e80]! : c.normalize("NFKC"));

export async function extractPdfPages(file: string): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist-server/legacy/build/pdf.mjs");
  const { dir, worker } = assets();
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(readFileSync(file)),
    cMapUrl: join(dir, "cmaps") + "/",
    cMapPacked: true,
    standardFontDataUrl: join(dir, "standard_fonts") + "/",
    wasmUrl: join(dir, "wasm") + "/",
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      pages.push(foldRadicals(items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("")).trim());
    }
    return pages;
  } catch (error) {
    if ((error as Error).name === "InvalidPDFException") throw new KbPdfError("not-pdf", `${file} is not a PDF`);
    throw error;
  } finally {
    await task.destroy();
  }
}

export const pagesMarkdown = (pages: string[]): string =>
  pages.map((text, i) => `## 第 ${i + 1} 页\n\n${text}\n`).join("\n");
