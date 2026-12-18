// Guards tracked Markdown files (outside third_party/ and docs/verification/, which
// verification-docs.test.ts covers) and agent instruction docs against broken
// relative links, missing anchors, and drifted repository path citations.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const EXTERNAL_OR_LOCAL_SCHEME = /^(?:https?:|mailto:|tel:|#|data:|openmausbot:|javascript:)/i;
const AGENT_DOCS = [
  "AGENTS.md",
  "CLAUDE.md",
  "android/AGENTS.md",
  "docs/phone-app.md",
  "docs/agents/checks.md",
] as const;

const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\- ]/g, "")
    .replace(/\s+/g, "-");

/** Finds broken relative Markdown links and missing `.md#heading` anchors in one file's text. */
export function findBrokenMarkdownLinks(file: string, markdown: string, exists = (p: string) => existsSync(join(ROOT, p)), read = (p: string) => readFileSync(join(ROOT, p), "utf8")): string[] {
  const dir = dirname(file);
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, "");
  const broken: string[] = [];
  for (const match of withoutFences.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const raw = match[1]!;
    if (EXTERNAL_OR_LOCAL_SCHEME.test(raw)) continue;
    const [rawPath, anchor] = raw.split("#");
    const decoded = decodeURIComponent((rawPath ?? "").split("?")[0]!);
    if (!decoded) continue;
    const resolved = normalize(join(dir, decoded)).replaceAll("\\", "/");
    if (!exists(resolved)) {
      broken.push(`${file} -> ${raw} (missing ${resolved})`);
      continue;
    }
    if (anchor && resolved.endsWith(".md")) {
      const headings = [...read(resolved).matchAll(/^#+\s+(.+)$/gm)].map((m) => slug(m[1]!));
      if (!headings.includes(anchor.toLowerCase())) {
        broken.push(`${file} -> ${raw} (missing heading #${anchor} in ${resolved})`);
      }
    }
  }
  return broken;
}

/** Extracts repo-relative paths cited inside backticks in an agent instruction doc and returns missing ones. */
function findMissingCitedPaths(doc: string): string[] {
  const text = readFileSync(join(ROOT, doc), "utf8");
  const docDir = dirname(join(ROOT, doc));
  const pkgBase = doc.startsWith("android/") ? join(ROOT, "android") : ROOT;
  const missing: string[] = [];
  for (const span of text.matchAll(/`([^`\n]+)`/g)) {
    for (const rawToken of span[1]!.split(/\s+/)) {
      const token = rawToken.replace(/[.,;:]+$/, "");
      if (!token || /^(?:https?:|\/api\/|~\/|C:\\|%|\.\.\.|<)/.test(token)) continue;
      if (token.includes("...") || token.includes("<") || token.includes(">") || token.includes("*")) continue;
      if (token.startsWith("../")) {
        if (!existsSync(resolve(docDir, token))) missing.push(`${doc}: ${token}`);
        continue;
      }
      if (
        /^(?:scripts|server|shared|packages|companion|src|docs|android|skills|apps|enterprise)\//.test(token) ||
        /^(?:AGENTS|CLAUDE|CONTRIBUTING|DESIGN|README)\.md$/.test(token)
      ) {
        if (!existsSync(join(pkgBase, token)) && !existsSync(join(ROOT, token))) {
          missing.push(`${doc}: ${token}`);
        }
      }
    }
  }
  return missing;
}

describe("repo markdown links and agent doc references", () => {
  it("resolves all relative markdown links and heading anchors", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
      .split("\0")
      .filter((file) => /\.md$/i.test(file) && !file.startsWith("third_party/") && !file.startsWith("docs/verification/"));
    expect(tracked.length).toBeGreaterThan(20);
    const broken = tracked.flatMap((file) => findBrokenMarkdownLinks(file, readFileSync(join(ROOT, file), "utf8")));
    expect(broken).toEqual([]);
  });

  it("ignores URLs and fenced code blocks while catching missing targets or headings", () => {
    const sample = [
      "```md",
      "[ignored](missing-in-fence.md)",
      "```",
      "[ext](https://example.com/nope.md) [missing](no-such.md) [bad-head](AGENTS.md#no-such-heading)",
    ].join("\n");
    const hits = findBrokenMarkdownLinks(
      "README.md",
      sample,
      (p) => p === "AGENTS.md",
      () => "# OpenMausBot agent notes\n",
    );
    expect(hits).toEqual([
      "README.md -> no-such.md (missing no-such.md)",
      "README.md -> AGENTS.md#no-such-heading (missing heading #no-such-heading in AGENTS.md)",
    ]);
  });

  it("verifies agent instruction and contract docs cite existing paths", () => {
    const missing = AGENT_DOCS.flatMap(findMissingCitedPaths);
    expect(missing).toEqual([]);
  });

  it("verifies skills/openmausbot-docs/SKILL.md cites existing docs/*.md pages", () => {
    const skillText = readFileSync(join(ROOT, "skills/openmausbot-docs/SKILL.md"), "utf8");
    const skip = new Set(["SKILL.md", "MEMORY.md", "SOUL.md"]);
    const missing: string[] = [];
    for (const match of skillText.matchAll(/`([a-z0-9-]+\.md)`/g)) {
      const page = match[1]!;
      if (skip.has(page)) continue;
      if (!existsSync(join(ROOT, "docs", page))) missing.push(`docs/${page}`);
    }
    expect(missing).toEqual([]);
  });
});
