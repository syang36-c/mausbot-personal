import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { runKbSearchEval } from "../scripts/kb-search-eval.ts";
import { createKbDeepSearch, execKbQmd, kbQmdNames, kbQmdWslRoot, queryKbQmd } from "./kb-qmd.ts";
import { evaluateKbSearch, hitRate } from "./kb-search-eval.ts";

describe("hitRate", () => {
  it("counts questions whose top k holds an expected page", () => {
    expect(hitRate([["a", "b"], ["c"], []], [["b"], ["x"], ["y"]], 5)).toBeCloseTo(1 / 3);
    expect(hitRate([["a", "b"]], [["b"]], 1)).toBe(0);
    expect(hitRate([], [], 5)).toBe(0);
  });
});

/** Questions q0..; the first `keyword` are found by keywords, the first `deep` by deep search. */
function run(keyword: number, deep: number, options: { slowest?: number; fail?: number; count?: number } = {}) {
  const count = options.count ?? 20;
  const questions = Array.from({ length: count }, (_, i) => ({ q: `q${i}`, expected: [`p${i}`] }));
  let clock = 0;
  const calls = new Map<string, number>();
  return evaluateKbSearch({
    questions,
    keyword: (q) => (Number(q.slice(1)) < keyword ? [`p${q.slice(1)}`] : []),
    deep: async (q) => {
      const n = (calls.get(q) ?? 0) + 1;
      calls.set(q, n);
      clock += q === "q0" && n === 2 ? (options.slowest ?? 15000) : 100;
      if (q === `q${options.fail}`) throw new Error("boom");
      return Number(q.slice(1)) < deep ? [`p${q.slice(1)}`] : [];
    },
    now: () => clock,
  });
}

describe("evaluateKbSearch", () => {
  it("accepts a deep search that wins within the time limit", async () => {
    const report = await run(12, 13);
    expect(report).toMatchObject({ keywordRate: 0.6, deepRate: 0.65, verdict: "可接入", reasons: [] });
    expect(report.timings).toHaveLength(20);
    expect(report.timings[0]).toEqual({ q: "q0", cold: 100, warm: 15000 });
  });
  it("keeps it off when keywords hit as many", async () => {
    expect(await run(13, 13)).toMatchObject({ verdict: "保持关闭", reasons: ["深度未严格胜出"] });
  });
  it("keeps it off for a slow query, a failed call or too few questions", async () => {
    expect(await run(12, 13, { slowest: 15001 })).toMatchObject({ verdict: "保持关闭", reasons: ["有查询超过 15000 毫秒"] });
    expect(await run(12, 13, { fail: 15 })).toMatchObject({ verdict: "保持关闭", reasons: ["有查询失败"] });
    expect(await run(12, 13, { count: 19 })).toMatchObject({ verdict: "保持关闭", reasons: ["题数不足 20"] });
  });
});

describe("qmd calls", () => {
  it("derives stable names from the normalized root", () => {
    expect(kbQmdNames("C:\\kb\\")).toEqual(kbQmdNames("c:/kb"));
    expect(kbQmdNames("C:\\kb").collection).not.toBe(kbQmdNames("C:\\other").collection);
  });
  it("runs qmd in the default distro with the Qwen embedding model and maps its hits to library paths", async () => {
    const calls: string[][] = [];
    const { index, collection } = kbQmdNames("C:\\kb");
    // As qmd 2.9.0 prints them under a named index.
    const run = async (file: string, args: string[]) => {
      calls.push([file, ...args]);
      return JSON.stringify([{ docid: "#0c5f13", score: 0.8, file: `qmd://${collection}/wiki/露营 清单.md?index=${index}`, title: "露营", snippet: "@@" }]);
    };
    expect(await queryKbQmd({ run, root: "C:\\kb", q: "去野外过夜" })).toEqual([{ path: "wiki/露营 清单.md" }]);
    expect(calls[0]!.slice(0, 3)).toEqual(["wsl.exe", "--exec", "sh"]);
    expect(calls[0]![4]).toContain("QMD_EMBED_MODEL=hf:Qwen/Qwen3-Embedding-0.6B-GGUF/");
    // `wsl.exe --exec` starts no login shell: qmd's `#!/usr/bin/env node` finds node only on this PATH.
    expect(calls[0]![4]).toContain('PATH="$HOME/.local/bin:$PATH"');
    // Keywords and meaning, without qmd's query expansion: a 1.7B model's cold start pushed queries past 15 s.
    expect(calls[0]!.slice(5)).toEqual(["qmd", "--index", index, "query", "lex: 去野外过夜\nvec: 去野外过夜", "-c", collection, "-n", "5", "--json"]);
  });
  it("keeps a file name with # or % whole, and the snippet without its line header", async () => {
    const { index, collection } = kbQmdNames("C:\\kb");
    const run = async () => JSON.stringify([
      { file: `qmd://${collection}/wiki/C# 入门.md?index=${index}`, snippet: "@@ -3,2 @@ (2 before, 9 after)\n先装好 SDK\n再写代码" },
      { file: `qmd://${collection}/wiki/收益率10%.md?index=${index}` },
    ]);
    expect(await queryKbQmd({ run, root: "C:\\kb", q: "入门" })).toEqual([{ path: "wiki/C# 入门.md", snippet: "先装好 SDK\n再写代码" }, { path: "wiki/收益率10%.md" }]);
  });
  it("keeps a question on one line with no quotes, as qmd's typed lines must be", async () => {
    const calls: string[][] = [];
    const run = async (_file: string, args: string[]) => { calls.push(args); return "[]"; };
    await queryKbQmd({ run, root: "C:\\kb", q: '  "天幕"\n怎么  选 ' });
    expect(calls[0]).toContain("lex: 天幕 怎么 选\nvec: 天幕 怎么 选");
  });
  it("converts the Windows root with wslpath", async () => {
    const run = async (file: string, args: string[]) => (file === "wsl.exe" && args.join(" ") === "--exec wslpath -u C:\\kb" ? "/mnt/c/kb\n" : "");
    expect(await kbQmdWslRoot(run, "C:\\kb")).toBe("/mnt/c/kb");
  });
});

describe("the evaluation script", () => {
  it("reads the questions under the root, asks both searches and names the collection", async () => {
    const root = mkdtempSync(join(tmpdir(), "kb-eval-"));
    mkdirSync(join(root, "wiki"));
    mkdirSync(join(root, ".eval"));
    writeFileSync(join(root, "wiki", "露营.md"), "# 露营\n\n周末去露营要带天幕。\n");
    writeFileSync(join(root, ".eval", "questions.json"), JSON.stringify([{ q: "露营", expected: ["wiki/露营.md"] }, { q: "去野外过夜要带什么", expected: ["wiki/露营.md"] }]));
    const { index, collection } = kbQmdNames(root);
    const run = async (_file: string, args: string[]) =>
      args.includes("wslpath") ? "/mnt/x/kb\n" : JSON.stringify([{ file: `qmd://${collection}/wiki/露营.md?index=${index}` }]);
    let clock = 0;
    const report = await runKbSearchEval({ root, run, now: () => (clock += 100) });
    expect(report).toMatchObject({ collection, wslRoot: "/mnt/x/kb", total: 2, keywordRate: 0.5, deepRate: 1, verdict: "保持关闭", reasons: ["题数不足 20"] });
    const noWsl = await runKbSearchEval({ root, run: async () => { throw new Error("wsl.exe not found"); }, now: () => (clock += 100) });
    expect(noWsl).toMatchObject({ total: 2, keywordRate: 0.5, verdict: "保持关闭", wslRoot: null });
    rmSync(root, { recursive: true, force: true });
  });
});

describe("qmd collection and time limits", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "kb-deep-"));
    mkdirSync(join(root, "wiki"));
    const calls: { verb: string; timeoutMs?: number }[] = [];
    let addError: (Error & { stderr?: string }) | undefined;
    const run = async (_file: string, args: string[], options?: { timeoutMs?: number }) => {
      if (args.includes("wslpath")) return "/mnt/x/kb\n";
      const verb = ["add", "update", "embed", "query"].find((v) => args.includes(v))!;
      calls.push({ verb, timeoutMs: options?.timeoutMs });
      if (verb === "add" && addError) throw addError;
      return verb === "query" ? "[]" : "";
    };
    return { root, calls, run, failAdd: (stderr?: string) => { addError = stderr === undefined ? undefined : Object.assign(new Error("exit 1"), { stderr }); } };
  };

  it("takes an already existing collection as made, and gives each qmd call its own limit", async () => {
    const { root, calls, run, failAdd } = setup();
    failAdd("Collection 'omb-kb-x' already exists.\n");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deep = createKbDeepSearch({ run, root });
    await deep.reindex();
    await deep.reindex();
    await deep.search("露营");
    expect(calls.filter((c) => c.verb === "add")).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.verb === "update" || c.verb === "embed").map((c) => c.timeoutMs)).toEqual([600000, 600000, 600000, 600000]);
    expect(calls.find((c) => c.verb === "query")!.timeoutMs).toBe(15000);
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("finds five kept pages by meaning even when the ones qmd ranks first are filtered out", async () => {
    const root = mkdtempSync(join(tmpdir(), "kb-deep-"));
    mkdirSync(join(root, "wiki"));
    const names = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, "0")}`);
    // qmd ranks the six superseded pages first; the six after them are what a reader may see.
    names.forEach((name, i) => writeFileSync(join(root, "wiki", `${name}.md`), `---\ntitle: ${name}\n${i < 6 ? "status: superseded\n" : ""}---\n露营\n`));
    const run = async (_file: string, args: string[]) => {
      if (args.includes("wslpath")) return "/mnt/x/kb\n";
      const n = Number(args[args.indexOf("-n") + 1]);
      return JSON.stringify(names.slice(0, n).map((name) => ({ file: `qmd://c/wiki/${name}.md?index=i` })));
    };
    const hits = await createKbDeepSearch({ run, root }).search("露营");
    expect(hits.map((hit) => hit.path)).toEqual(["p06", "p07", "p08", "p09", "p10"].map((name) => `wiki/${name}.md`));
    rmSync(root, { recursive: true, force: true });
  });

  it("tries to add the collection again on the next reindex after another failure, and logs one line", async () => {
    const { root, calls, run, failAdd } = setup();
    failAdd("boom");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deep = createKbDeepSearch({ run, root });
    await deep.reindex();
    expect(warn).toHaveBeenCalledTimes(1);
    failAdd();
    await deep.reindex();
    await deep.reindex();
    expect(calls.filter((c) => c.verb === "add")).toHaveLength(2);
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const exists = ["-e", "process.stderr.write(\"Collection 'x' already exists.\\n\"); process.exit(1)"];

  it("the production runner's rejection carries the child's stderr", async () => {
    await expect(execKbQmd(process.execPath, exists)).rejects.toMatchObject({ stderr: "Collection 'x' already exists.\n" });
  });

  it("adds the collection once when a real failing child says it exists", async () => {
    const { root, calls, run } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real: (file: string, args: string[], options?: { timeoutMs?: number }) => Promise<string> = (file, args, options) => (args.includes("add") ? execKbQmd(process.execPath, exists) : run(file, args, options));
    const deep = createKbDeepSearch({ run: real, root });
    await deep.reindex();
    await deep.reindex();
    expect(calls.filter((c) => c.verb === "update")).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("runs no update or embed in a round whose collection add failed, and limits wslpath and add", async () => {
    const { root, calls, run, failAdd } = setup();
    failAdd("boom");
    const limits: Record<string, number | undefined> = {};
    const timed: typeof run = (file, args, options) => {
      if (args.includes("wslpath")) limits.wslpath = options?.timeoutMs;
      if (args.includes("add")) limits.add = options?.timeoutMs;
      return run(file, args, options);
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await createKbDeepSearch({ run: timed, root }).reindex();
    expect(calls.map((c) => c.verb)).toEqual(["add"]);
    expect(limits).toEqual({ wslpath: 60000, add: 60000 });
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });
});
