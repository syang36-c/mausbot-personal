import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ANDROID_APP_SRC = join(ROOT, "android/app/src/main/kotlin");

const PURE_SYMBOL_OR_NUMBER = /^[\s0-9•·:/×+\-()%.,#!?<>=|~`[\]{}_—–…]+$/;

// Brand names and example endpoint hints intentionally stay identical in EN and ZH.
const EXEMPT_LITERALS = new Set<string>([
  "OpenMausBot",
  "ELEVENLABS",
  "https://mac.example or 192.168.1.42:8810",
]);

interface KnownI18nDebt {
  file: string;
  needle: string;
  reason: string;
  expires: string;
}

// Only for pre-existing debt in a file currently modified in a concurrent task; remove once fixed.
const KNOWN_DEBT: readonly KnownI18nDebt[] = [];

function collectKotlinFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectKotlinFiles(full));
    else if (entry.endsWith(".kt")) out.push(full);
  }
  return out.sort();
}

function lineOf(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

export function findAndroidI18nViolations(filePath: string, source: string): string[] {
  const violations: string[] = [];
  const patterns: Array<{ kind: string; regex: RegExp }> = [
    { kind: "Text", regex: /\bText\s*\(\s*(?:text\s*=\s*)?"([^"$\n]{2,})"/g },
    { kind: "contentDescription", regex: /\bcontentDescription\s*=\s*"([^"$\n]{2,})"/g },
  ];

  for (const { kind, regex } of patterns) {
    for (const match of source.matchAll(regex)) {
      const value = match[1]!;
      if (PURE_SYMBOL_OR_NUMBER.test(value) || EXEMPT_LITERALS.has(value)) continue;
      const line = lineOf(source, match.index ?? 0);
      violations.push(
        `${filePath}:${line}: ${kind}="${value}" — Route :app UI strings through lang.pick(en = ..., zh = ...) (LocalAppStrings.current.lang) instead of hardcoded literals.`,
      );
    }
  }

  for (const match of source.matchAll(/\blang\.pick\s*\([^)]*\bja\s*=/g)) {
    const line = lineOf(source, match.index ?? 0);
    violations.push(
      `${filePath}:${line}: residual ja= parameter in lang.pick(...) — Android :app supports en and zh only (remove ja=).`,
    );
  }

  return violations;
}

describe("Android :app UI string localization guard", () => {
  it("flags hardcoded Text, contentDescription, and residual ja= parameters", () => {
    const synthetic = [
      "Text(\"Hello\")",
      "Icon(Icons.Default.Close, contentDescription = \"Close\")",
      "Text(lang.pick(en = \"Hi\", ja = \"やあ\", zh = \"你好\"))",
    ].join("\n");
    const hits = findAndroidI18nViolations("FakeScreen.kt", synthetic);
    expect(hits).toHaveLength(3);
    expect(hits[0]).toContain("lang.pick(en = ..., zh = ...)");
    expect(hits[1]).toContain('contentDescription="Close"');
    expect(hits[2]).toContain("ja=");
  });

  it("routes every :app UI string through lang.pick(en = ..., zh = ...)", () => {
    const files = collectKotlinFiles(ANDROID_APP_SRC);
    expect(files.length).toBeGreaterThan(20);

    const activeDebt = KNOWN_DEBT.map((debt) => ({ ...debt, matched: false }));
    const unexpected: string[] = [];

    for (const fullPath of files) {
      const rel = relative(ROOT, fullPath).replaceAll("\\", "/");
      const source = readFileSync(fullPath, "utf8");
      for (const hit of findAndroidI18nViolations(rel, source)) {
        const debtEntry = activeDebt.find((d) => d.file === rel && hit.includes(d.needle));
        if (debtEntry) {
          debtEntry.matched = true;
          continue;
        }
        unexpected.push(hit);
      }
    }

    const staleDebt = activeDebt.filter((d) => !d.matched).map((d) => `${d.file} (${d.needle})`);
    expect(unexpected).toEqual([]);
    expect(staleDebt).toEqual([]);
  });
});
