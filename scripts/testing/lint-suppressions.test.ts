// AGENTS.md: "Never suppress a lint rule that guards correctness."
// Enforces that source files contain no TypeScript suppression directives,
// no bare disable comments, and only reviewed suppression rules.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";
import { hostTimeout } from "../../server/testing/host-timeout.ts";

const ROOT = new URL("../../", import.meta.url);
const ROOTS = ["server", "shared", "packages", "src", "scripts", "evals", "electron", "companion", "cloudflare", "enterprise"];
const SOURCE = /\.(?:ts|tsx|mts|mjs|cjs|js|jsx)$/;
const TEST_FILE = /(?:\.test\.|\.node-test\.|\.e2e\.test\.|\/testing\/)/;
const PREFILTER = /@(?:ts-ignore|ts-nocheck)\b|(?:oxlint|eslint)-disable(?:-next-line|-line)?\b/;

/** Reviewed suppressions allowed across all files (never correctness rules). */
const ALLOWED_EVERYWHERE = new Set([
  "no-control-regex",
  "react-hooks/exhaustive-deps",
  "unicorn/no-useless-spread",
  "unicorn/no-invalid-fetch-options",
  "no-misleading-character-class",
]);

/** Extra suppressions allowed only in test files. */
const ALLOWED_IN_TESTS = new Set([
  "no-sparse-arrays",
  "eslint/no-await-in-loop",
  "typescript/no-this-alias",
  "no-eval",
]);

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.(?:mjs|cjs|js)$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function extractComments(file: string, source: string): Array<[number, string]> {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const seen = new Set<number>();
  const comments: Array<[number, string]> = [];
  const record = (ranges: ts.CommentRange[] | undefined) => {
    if (!ranges) return;
    for (const range of ranges) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const line = parsed.getLineAndCharacterOfPosition(range.pos).line + 1;
      comments.push([line, source.slice(range.pos, range.end)]);
    }
  };
  const visit = (node: ts.Node) => {
    record(ts.getLeadingCommentRanges(source, node.pos));
    record(ts.getTrailingCommentRanges(source, node.end));
    for (const child of node.getChildren(parsed)) visit(child);
  };
  visit(parsed);
  return comments.sort((a, b) => a[0] - b[0]);
}

function stripCommentBody(comment: string): string[] {
  if (comment.startsWith("//")) return [comment.slice(2).trim()];
  return comment
    .replace(/^\/\*/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim());
}

/** Returns suppression violations as `path:line: reason` for one source string. */
export function findSuppressionOffenses(file: string, source: string): string[] {
  if (!PREFILTER.test(source)) return [];
  const isTest = TEST_FILE.test(file);
  const offenses: string[] = [];
  for (const [startLine, raw] of extractComments(file, source)) {
    if (!PREFILTER.test(raw)) continue;
    const lines = stripCommentBody(raw);
    lines.forEach((lineText, offset) => {
      const line = startLine + offset;
      const tsSup = lineText.match(/^@(ts-ignore|ts-nocheck)\b/);
      if (tsSup) {
        offenses.push(`${file}:${line}: forbidden @${tsSup[1]} directive`);
      }
      const lintSup = lineText.match(/^(?:oxlint|eslint)-disable(?:-next-line|-line)?\b(.*)$/);
      if (lintSup) {
        const withoutReason = lintSup[1]!.split(/\s+--(?:\s|$)/)[0]!.trim();
        const rules = withoutReason.split(/[\s,]+/).filter(Boolean);
        if (rules.length === 0) {
          offenses.push(`${file}:${line}: bare lint disable without rule name`);
          return;
        }
        for (const rule of rules) {
          if (ALLOWED_EVERYWHERE.has(rule)) continue;
          if (isTest && ALLOWED_IN_TESTS.has(rule)) continue;
          offenses.push(`${file}:${line}: disallowed suppression for rule "${rule}"`);
        }
      }
    });
  }
  return offenses;
}

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "-z", ...ROOTS], { cwd: ROOT, encoding: "utf8" });
  return out
    .split("\0")
    .filter(Boolean)
    .filter(
      (file) =>
        SOURCE.test(file) &&
        !file.startsWith("electron/vendor/") &&
        !file.startsWith("packages/phone-protocol/src/open-bot-avatar/") &&
        !file.endsWith(".d.ts"),
    );
}

describe("lint and type suppression guard", () => {
  it("catches forbidden TS and lint directives while ignoring strings and allowing reviewed rules", () => {
    expect(findSuppressionOffenses("server/a.ts", `const msg = "// @ts-ignore";`)).toEqual([]);
    expect(findSuppressionOffenses("src/a.tsx", "export const X = () => <div>{`// eslint-disable-next-line no-eval`}</div>;")).toEqual([]);
    expect(findSuppressionOffenses("server/a.ts", "// @ts-ignore\nconst x = 1;")).toEqual([
      "server/a.ts:1: forbidden @ts-ignore directive",
    ]);
    expect(findSuppressionOffenses("server/a.ts", "/* @ts-nocheck */\nconst x = 1;")).toEqual([
      "server/a.ts:1: forbidden @ts-nocheck directive",
    ]);
    expect(findSuppressionOffenses("server/a.ts", "// oxlint-disable-next-line\nconst x = 1;")).toEqual([
      "server/a.ts:1: bare lint disable without rule name",
    ]);
    expect(findSuppressionOffenses("server/a.ts", "// oxlint-disable-next-line no-unused-vars, typescript/no-explicit-any\nconst x = 1;")).toEqual([
      'server/a.ts:1: disallowed suppression for rule "no-unused-vars"',
      'server/a.ts:1: disallowed suppression for rule "typescript/no-explicit-any"',
    ]);
    expect(findSuppressionOffenses("server/a.ts", "// oxlint-disable-next-line no-eval\neval('1');")).toEqual([
      'server/a.ts:1: disallowed suppression for rule "no-eval"',
    ]);
    expect(
      findSuppressionOffenses(
        "src/a.tsx",
        "// oxlint-disable-next-line no-control-regex -- strips control chars\nconst r = /\\x00/;\nuseEffect(() => {}, [k]); // eslint-disable-line react-hooks/exhaustive-deps -- k covers all inputs",
      ),
    ).toEqual([]);
  });

  it("finds zero unreviewed suppressions or @ts-ignore/@ts-nocheck across tracked source files", () => {
    const offenses = sourceFiles().flatMap((file) => findSuppressionOffenses(file, readFileSync(new URL(file, ROOT), "utf8")));
    expect(offenses, "Fix the underlying code instead of suppressing correctness rules").toEqual([]);
  }, hostTimeout(20_000));
});
