export const KB_DEEP_MAX_MS = 15000;
export const KB_EVAL_MIN_QUESTIONS = 20;

/** Share of questions whose first k results hold any expected page. */
export function hitRate(results: string[][], expected: string[][], k: number) {
  if (!results.length) return 0;
  return results.filter((paths, i) => paths.slice(0, k).some((p) => expected[i]?.includes(p))).length / results.length;
}

export type KbEvalQuestion = { q: string; expected: string[] };

/** Compares keyword and deep search; each question is asked twice (cold, then immediately warm) and timed on its own. */
export async function evaluateKbSearch({ questions, keyword, deep, now }: {
  questions: KbEvalQuestion[];
  keyword: (q: string) => string[];
  deep: (q: string) => Promise<string[]>;
  now: () => number;
}) {
  const timings: { q: string; cold: number | null; warm: number | null }[] = [];
  const deepResults: string[][] = [];
  let failed = false;
  for (const { q } of questions) {
    const timing = { q, cold: null as number | null, warm: null as number | null };
    let first: string[] = [];
    for (const key of ["cold", "warm"] as const) {
      const start = now();
      try {
        const paths = await deep(q);
        timing[key] = now() - start;
        if (key === "cold") first = paths;
      } catch {
        failed = true;
      }
    }
    timings.push(timing);
    deepResults.push(first);
  }
  const expected = questions.map((x) => x.expected);
  const keywordRate = hitRate(questions.map((x) => keyword(x.q)), expected, 5);
  const deepRate = hitRate(deepResults, expected, 5);
  const slowest = Math.max(0, ...timings.flatMap((t) => [t.cold ?? 0, t.warm ?? 0]));
  const reasons = [
    ...(questions.length < KB_EVAL_MIN_QUESTIONS ? [`题数不足 ${KB_EVAL_MIN_QUESTIONS}`] : []),
    ...(failed ? ["有查询失败"] : []),
    ...(slowest > KB_DEEP_MAX_MS ? [`有查询超过 ${KB_DEEP_MAX_MS} 毫秒`] : []),
    ...(deepRate > keywordRate ? [] : ["深度未严格胜出"]),
  ];
  return { total: questions.length, keywordRate, deepRate, timings, verdict: reasons.length ? "保持关闭" : "可接入", reasons };
}
