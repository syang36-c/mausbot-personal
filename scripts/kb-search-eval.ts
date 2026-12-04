// Private corpus copy only; questions live in <root>/.eval/questions.json as [{ "q": "...", "expected": ["wiki/a.md"] }].
//   node --experimental-strip-types scripts/kb-search-eval.ts <kb-root>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

import { createKbIndex } from "../server/kb-index.ts";
import { execKbQmd, kbQmdNames, kbQmdWslRoot, queryKbQmd, type KbQmdRun } from "../server/kb-qmd.ts";
import { createKbStore } from "../server/kb-store.ts";
import { evaluateKbSearch, type KbEvalQuestion } from "../server/kb-search-eval.ts";

export async function runKbSearchEval({ root, run, now = () => performance.now() }: { root: string; run: KbQmdRun; now?: () => number }) {
  const questions = JSON.parse(readFileSync(join(root, ".eval", "questions.json"), "utf8")) as KbEvalQuestion[];
  const index = createKbIndex(createKbStore(root));
  const report = await evaluateKbSearch({
    questions,
    keyword: (q) => index.search(q).map((hit) => hit.path),
    deep: async (q) => (await queryKbQmd({ run, root, q })).map((hit) => hit.path),
    now,
  });
  // Without WSL the deep search has already failed every question and the report says why it stays off.
  return { ...kbQmdNames(root), wslRoot: await kbQmdWslRoot(run, root).catch(() => null), ...report };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await runKbSearchEval({ root: process.argv[2]!, run: execKbQmd }), null, 2));
}
