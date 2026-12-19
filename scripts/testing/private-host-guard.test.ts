import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LOCAL_PHONE_ROUTE_REL = "docs/phone-route.local.md";
const LOCAL_PHONE_ROUTE_DOC = join(ROOT, LOCAL_PHONE_ROUTE_REL);

// SHA-256 of the personal base domain removed in commit f529f1dd5b. Never store plaintext hostnames here.
const REDACTED_PERSONAL_HOST_SHA256 = new Set<string>([
  "85545d8030cb79e93e5a652b88d7760f74e790a720ca579c69265855f6266048",
]);

const PUBLIC_ALLOWED_BASES = new Set<string>([
  "example.net",
  "example.com",
  "example.org",
  "github.com",
  "githubusercontent.com",
  "openmausbot.com",
  "mausbot.com",
  "cloudflare.com",
  "tailscale.com",
]);

const HOST_TLDS = new Set<string>([
  "net", "com", "org", "io", "cn", "xyz", "top", "me", "dev", "app", "cloud", "cc", "ai", "tv", "co", "us", "uk",
]);

const BINARY_EXTENSIONS = new Set<string>([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".icns", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".pdf", ".zip", ".gz", ".tar", ".jar", ".apk", ".aab",
  ".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".webm",
  ".node", ".so", ".dll", ".dylib", ".exe", ".bin", ".jks", ".keystore",
]);

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function isNonPublicIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && c === 2) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function extractLocalPrivateHashes(localDocPath: string): Set<string> {
  const hashes = new Set<string>(REDACTED_PERSONAL_HOST_SHA256);
  if (!existsSync(localDocPath)) return hashes;
  const text = readFileSync(localDocPath, "utf8");

  for (const match of text.matchAll(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/gi)) {
    const host = match[1]!.toLowerCase();
    const labels = host.split(".");
    const tld = labels.at(-1) ?? "";
    if (!HOST_TLDS.has(tld) || labels.length < 2) continue;
    const base = labels.slice(-2).join(".");
    if (PUBLIC_ALLOWED_BASES.has(base)) continue;
    hashes.add(sha256(host));
    hashes.add(sha256(base));
  }

  for (const match of text.matchAll(/(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g)) {
    const ip = match[1]!;
    if (isNonPublicIpv4(ip)) hashes.add(sha256(ip));
  }

  return hashes;
}

export function findBlockedHostReferences(
  file: string,
  content: string,
  blockedHashes: ReadonlySet<string>,
): string[] {
  const hits: string[] = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/gi)) {
      const host = match[1]!.toLowerCase();
      const labels = host.split(".");
      const base = labels.length >= 2 ? labels.slice(-2).join(".") : host;
      const digest = blockedHashes.has(sha256(host))
        ? sha256(host)
        : blockedHashes.has(sha256(base))
          ? sha256(base)
          : null;
      if (digest) {
        hits.push(
          `${file}:${index + 1}: leaked private host (sha256:${digest.slice(0, 12)}) — use RFC 2606 example.net/example.com in tracked code/tests and keep machine routes in gitignored docs/phone-route.local.md.`,
        );
      }
    }

    for (const match of line.matchAll(/(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g)) {
      const ip = match[1]!;
      const digest = sha256(ip);
      if (blockedHashes.has(digest)) {
        hits.push(
          `${file}:${index + 1}: leaked private IPv4 (sha256:${digest.slice(0, 12)}) — use RFC 2606/5737 test fixtures instead.`,
        );
      }
    }
  });

  return hits;
}

describe("private host and local route leak guard", () => {
  it("flags synthetic hosts matching a blocked SHA-256 digest while allowing example.net", () => {
    const blocked = new Set<string>([sha256("private-gateway.test")]);
    const bad = findBlockedHostReferences(
      "server/sample.test.ts",
      'const url = "wss://phone.private-gateway.test:8813/v1/e2e";',
      blocked,
    );
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain("example.net");
    expect(bad[0]).toContain("docs/phone-route.local.md");
    expect(bad[0]).not.toContain("private-gateway.test");

    const ok = findBlockedHostReferences(
      "server/sample.test.ts",
      'const url = "wss://phone.example.net:8813/v1/e2e";',
      blocked,
    );
    expect(ok).toEqual([]);
  });

  it("keeps tracked files free of *.local.md files and private hostnames/IPs", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
      .split("\0")
      .filter(Boolean);

    const trackedLocalDocs = tracked.filter((file) => file.endsWith(".local.md"));
    expect(
      trackedLocalDocs,
      "*.local.md files hold owner-local routes and must stay gitignored",
    ).toEqual([]);

    const blockedHashes = extractLocalPrivateHashes(LOCAL_PHONE_ROUTE_DOC);
    const leaks: string[] = [];

    for (const file of tracked) {
      if (file.startsWith("third_party/")) continue;
      if (BINARY_EXTENSIONS.has(extname(file).toLowerCase())) continue;
      const content = readFileSync(join(ROOT, file), "utf8");
      if (content.includes("\0")) continue;
      leaks.push(...findBlockedHostReferences(file, content, blockedHashes));
    }

    expect(leaks).toEqual([]);
  });
});
