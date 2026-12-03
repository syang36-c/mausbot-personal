import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { extractPdfPages, KbPdfError, pagesMarkdown } from "./kb-pdf.ts";

const FIXTURE = fileURLToPath(new URL("./testing/fixtures/kb-two-pages.pdf", import.meta.url));
const ENTRY = fileURLToPath(new URL("./kb-pdf-pages.ts", import.meta.url));
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "omb-kbpdf-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const cli = (pdf: string) =>
  spawnSync(process.execPath, ["--experimental-strip-types", ENTRY, pdf], { encoding: "utf8" });

describe("extractPdfPages", () => {
  // Printed by Chromium, whose font maps hand back radical code points (⼀ ⻚ ⾬) for ordinary characters.
  it("returns the ordinary characters of a Chromium-printed Chinese PDF", async () => {
    const pdf = fileURLToPath(new URL("./testing/fixtures/kb-chinese-two-pages.pdf", import.meta.url));
    expect(await extractPdfPages(pdf)).toEqual(["第一页讲露营装备清单", "第二页讲雨天安全须知"]);
  });

  it("returns one text per page in page order", async () => {
    const pages = await extractPdfPages(FIXTURE);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("alpha page one");
    expect(pages[1]).toContain("beta page two");
  });

  it("rejects a file that is not a PDF with code not-pdf", async () => {
    const file = join(tmp(), "x.pdf");
    writeFileSync(file, "hello");
    const error = await extractPdfPages(file).catch((e) => e);
    expect(error).toBeInstanceOf(KbPdfError);
    expect(error.code).toBe("not-pdf");
  });
});

describe("pagesMarkdown", () => {
  it("makes one section per page", () => {
    expect(pagesMarkdown(["甲", "乙"])).toBe("## 第 1 页\n\n甲\n\n## 第 2 页\n\n乙\n");
  });
});

describe("kb-pdf-pages entry", () => {
  it("writes the archive once, keeps the PDF and an identical archive byte for byte, and refuses a different one", () => {
    const dir = tmp();
    const pdf = join(dir, "a.pdf");
    copyFileSync(FIXTURE, pdf);
    const out = join(dir, "a.pages.md");

    const first = cli(pdf);
    expect(first.status).toBe(0);
    expect(first.stdout.trim()).toBe(out);
    const archive = readFileSync(out);
    expect(archive.toString()).toContain("## 第 2 页");

    expect(cli(pdf).status).toBe(0);
    expect(readFileSync(out)).toEqual(archive);
    expect(readFileSync(pdf)).toEqual(readFileSync(FIXTURE));

    writeFileSync(out, "other");
    const clash = cli(pdf);
    expect(clash.status).toBe(1);
    expect(readFileSync(out, "utf8")).toBe("other");
  });
});
