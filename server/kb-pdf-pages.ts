// The command the knowledge base rules call: `node kb-pdf-pages.js <PDF>` writes the page text beside the PDF.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extractPdfPages, pagesMarkdown } from "./kb-pdf.ts";

/** Creates `<name>.pages.md` next to the PDF; an existing identical one is returned as is, a different one is an error. */
export async function writePagesFile(pdf: string): Promise<string> {
  const out = join(dirname(pdf), `${basename(pdf).replace(/\.pdf$/i, "")}.pages.md`);
  const text = pagesMarkdown(await extractPdfPages(pdf));
  if (!existsSync(out)) writeFileSync(out, text, { flag: "wx" });
  else if (readFileSync(out, "utf8") !== text) throw new Error(`${out} already exists with different content`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pdf = process.argv[2];
  if (!pdf) {
    console.error("usage: kb-pdf-pages <PDF absolute path>");
    process.exit(2);
  }
  writePagesFile(pdf).then(
    (out) => console.log(out),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
