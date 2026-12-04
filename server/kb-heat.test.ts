import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createKbHeat } from "./kb-heat.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-03T00:00:00Z");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function heatAt(now: { at: number }) {
  const dir = mkdtempSync(join(tmpdir(), "omb-kb-heat-"));
  dirs.push(dir);
  const file = join(dir, "kb-heat.json");
  return { file, make: () => createKbHeat({ file, now: () => now.at }) };
}

describe("the heat score of a page", () => {
  it("follows the formula for pages that were never opened, opened and confirmed, and opened long ago", () => {
    const now = { at: NOW };
    const { make } = heatAt(now);
    const heat = make();
    expect(heat.score("wiki/cold.md", NOW - 365 * DAY).toFixed(3)).toBe("0.310");

    for (let i = 0; i < 10; i += 1) heat.opened("wiki/hot.md");
    heat.confirmed("wiki/hot.md");
    expect(heat.score("wiki/hot.md", NOW - 400 * DAY).toFixed(3)).toBe("1.500");

    now.at = NOW - 90 * DAY;
    for (let i = 0; i < 5; i += 1) heat.opened("wiki/old.md");
    now.at = NOW;
    expect(heat.score("wiki/old.md", NOW - 400 * DAY).toFixed(3)).toBe("0.671");
  });

  it("stays within 0.3 and 1.5 for any input", () => {
    const now = { at: NOW };
    const heat = heatAt(now).make();
    for (let i = 0; i < 50; i += 1) heat.opened("wiki/a.md");
    heat.confirmed("wiki/a.md");
    expect(heat.score("wiki/a.md", NOW + 400 * DAY)).toBe(1.5);
    expect(heat.score("wiki/never.md", NOW + 400 * DAY)).toBeLessThanOrEqual(1.5);
    expect(heat.score("wiki/never.md", -1e15)).toBeGreaterThanOrEqual(0.3);
    expect(heat.score("wiki/never.md", Number.NaN)).toBeGreaterThanOrEqual(0.3);
  });

  it("remembers an open and a confirmation across a restart, and starts empty from a broken file", () => {
    const now = { at: NOW };
    const { make, file } = heatAt(now);
    make().opened("wiki/a.md");
    const again = make();
    expect(again.score("wiki/a.md", NOW - 100 * DAY)).toBeGreaterThan(again.score("wiki/b.md", NOW - 100 * DAY));
    again.confirmed("wiki/c.md");
    expect(make().score("wiki/c.md", NOW - 400 * DAY)).toBeGreaterThan(0.9);
    writeFileSync(file, "{not json");
    expect(make().score("wiki/a.md", NOW).toFixed(3)).toBe("0.900");
  });
});
