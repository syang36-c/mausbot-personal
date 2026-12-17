import { appendFileSync, mkdirSync, readdirSync, readFileSync, readSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs, EVENTS_DIR, NATIVE_DIR } from "./config.ts";
import type { RuntimeEvent } from "./contracts.ts";
import { appendNative, drainNativeLogs, flushNativeLog } from "./drivers/native.ts";
import { EventBus } from "./harness/bus.ts";
import { bindThreadLogCapProvider, capThreadLog, clearInterruptedTrims, currentThreadLogCap } from "./thread-log-rotation.ts";
import { readThreadEvents } from "./thread-events.ts";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, open: vi.fn(fs.open) };
});
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, readSync: vi.fn(fs.readSync) };
});

const THREAD = "t-rotate";
const stamp = (i: number) => `2026-01-01T00:00:${String(i).padStart(4, "0")}.000Z`;
const log = (i: number) =>
  JSON.stringify({ eventId: `ev-${i}`, provider: "fake", threadId: THREAD, createdAt: stamp(i), type: "turn.started" }) + "\n";
const busEvent = (i: number): RuntimeEvent =>
  ({
    eventId: `ev-${i}`,
    provider: "fake",
    threadId: THREAD,
    createdAt: stamp(i),
    type: "turn.started",
  }) as RuntimeEvent;

function writeLines(dir: string, count: number) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${THREAD}.ndjson`), Array.from({ length: count }, (_, i) => log(i)).join(""));
}

function linesOf(dir: string): string[] {
  return readFileSync(join(dir, `${THREAD}.ndjson`), "utf8").split("\n").filter(Boolean);
}

describe("thread log rotation", () => {
  beforeEach(() => {
    rmSync(EVENTS_DIR, { recursive: true, force: true });
    rmSync(NATIVE_DIR, { recursive: true, force: true });
    ensureDirs();
  });
  afterEach(() => bindThreadLogCapProvider(() => null));

  it("is off until a cap is configured", async () => {
    writeLines(EVENTS_DIR, 50);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    const before = readFileSync(file, "utf8");
    expect(currentThreadLogCap()).toBeNull();
    await capThreadLog(file, null);
    await capThreadLog(join(EVENTS_DIR, "missing.ndjson"), 100);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("leaves a log at or under the cap untouched", async () => {
    writeLines(EVENTS_DIR, 3);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    const before = readFileSync(file, "utf8");
    await capThreadLog(file, before.length);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("trims an over-cap log to the newest half on line boundaries", async () => {
    writeLines(EVENTS_DIR, 80);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    const original = linesOf(EVENTS_DIR);
    await capThreadLog(file, 2000);
    const kept = linesOf(EVENTS_DIR);
    expect(statSync(file).size).toBeLessThanOrEqual(2000);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(original.length);
    expect(original.slice(-kept.length)).toEqual(kept);
  });

  it.each(["short write", "stalled write", "early EOF", "append EOF"])("protects the last record on %s", async (fault) => {
    writeLines(EVENTS_DIR, 200);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    const original = readFileSync(file, "utf8");
    const source = await open(file, "r");
    const target = await open(`${file}.trim`, "w");
    vi.mocked(open).mockResolvedValueOnce(source).mockResolvedValueOnce(target);
    const write = target.write.bind(target);
    Object.assign(target, {
      async write(chunk: Buffer, offset: number, length: number) {
        if (fault === "stalled write") return { bytesWritten: 0 };
        if (fault === "append EOF") {
          appendFileSync(file, log(200));
          vi.mocked(readSync).mockReturnValueOnce(0);
        }
        return write(chunk, offset, fault === "short write" && !offset ? length - 3 : length);
      },
    });
    if (fault === "early EOF") {
      const read = source.read.bind(source);
      Object.assign(source, { read: vi.fn(read).mockImplementationOnce(read).mockResolvedValueOnce({ bytesRead: 0, buffer: Buffer.alloc(0) }) });
    }
    await capThreadLog(file, 2000);
    const after = readFileSync(file, "utf8");
    if (fault === "short write") {
      expect(after.length).toBeLessThan(original.length);
      expect(after.endsWith(log(199))).toBe(true);
    } else {
      expect(after).toBe(original + (fault === "append EOF" ? log(200) : ""));
    }
    expect(readdirSync(EVENTS_DIR)).toEqual([`${THREAD}.ndjson`]);
  });

  it("keeps the inspector tail working across a mid-turn rotation", async () => {
    writeLines(EVENTS_DIR, 120);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    await capThreadLog(file, 2000);
    appendFileSync(file, log(1000) + log(1001));
    const linesNow = linesOf(EVENTS_DIR);
    const page = readThreadEvents({ eventsDir: EVENTS_DIR, nativeDir: NATIVE_DIR, threadId: THREAD, limit: 5 });
    expect(page.total.runtime).toBe(linesNow.length);
    const ids = page.entries.map((entry) => (entry.kind === "runtime" ? entry.data.eventId : ""));
    expect(ids.slice(-2)).toEqual(["ev-1000", "ev-1001"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("trims a large log without holding up the server", async () => {
    writeLines(EVENTS_DIR, 4000);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    let ranMeanwhile = false;
    setImmediate(() => { ranMeanwhile = true; });
    await capThreadLog(file, 100_000);
    expect(ranMeanwhile).toBe(true);
    expect(statSync(file).size).toBeLessThanOrEqual(100_000);
  });

  it("keeps every line appended while the tail is being copied", async () => {
    const big = JSON.stringify({ pad: "x".repeat(1000) }) + "\n";
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    writeFileSync(file, big.repeat(8000));
    let done = false;
    let appended = 0;
    const appendWhileTrimming = () => {
      if (done) return;
      appendFileSync(file, log(appended++));
      setImmediate(appendWhileTrimming);
    };
    setImmediate(appendWhileTrimming);
    await capThreadLog(file, 4 * 1024 * 1024);
    done = true;
    const ids = linesOf(EVENTS_DIR).filter((line) => line.includes("eventId")).map((line) => JSON.parse(line).eventId);
    expect(appended).toBeGreaterThan(1);
    expect(ids).toEqual(Array.from({ length: appended }, (_, i) => `ev-${i}`));
  });

  it("leaves one file, so delete and retention cleanup cannot orphan a fragment", async () => {
    writeLines(EVENTS_DIR, 40);
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    await capThreadLog(file, 500);
    expect(readdirSync(EVENTS_DIR)).toEqual([`${THREAD}.ndjson`]);
    unlinkSync(file);
    expect(readdirSync(EVENTS_DIR)).toEqual([]);
  });

  it("the bus caps its canonical log after appending", async () => {
    bindThreadLogCapProvider(() => 900);
    const bus = new EventBus();
    for (let i = 0; i < 30; i++) bus.publish(busEvent(i));
    await bus.flush();
    const file = join(EVENTS_DIR, `${THREAD}.ndjson`);
    const lines = linesOf(EVENTS_DIR);
    expect(statSync(file).size).toBeLessThanOrEqual(900);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(30);
    expect(lines.at(-1)).toContain('"ev-29"');
    expect(readFileSync(file, "utf8")).not.toContain('"eventId":"ev-0"');
  });

  it("clears only interrupted log copies on restart, including deleted threads", () => {
    for (const dir of [NATIVE_DIR, EVENTS_DIR]) {
      writeLines(dir, 1);
      writeFileSync(join(dir, "deleted.ndjson.trim"), log(2));
      writeFileSync(join(dir, "other.trim"), "keep");
    }
    clearInterruptedTrims(NATIVE_DIR, EVENTS_DIR);
    for (const dir of [NATIVE_DIR, EVENTS_DIR]) {
      expect(readdirSync(dir).sort()).toEqual(["other.trim", `${THREAD}.ndjson`]);
      expect(linesOf(dir)).toEqual([log(0).trim()]);
    }
  });

  it("waits for native rotation and the final buffered line on shutdown", async () => {
    bindThreadLogCapProvider(() => 900);
    writeLines(NATIVE_DIR, 40);
    appendNative(THREAD, { dir: "out", source: "test", msg: "started" });
    appendNative(THREAD, { dir: "in", source: "test", msg: "finished" });
    await drainNativeLogs();
    expect(statSync(join(NATIVE_DIR, `${THREAD}.ndjson`)).size).toBeLessThanOrEqual(900);
    expect(linesOf(NATIVE_DIR).at(-1)).toContain("finished");
    expect(readdirSync(NATIVE_DIR)).toEqual([`${THREAD}.ndjson`]);
  });

  it("the native tee caps its log after appending", async () => {
    bindThreadLogCapProvider(() => 400);
    for (let i = 0; i < 12; i++) {
      appendNative(THREAD, { dir: "in", source: "test", msg: { i } });
      flushNativeLog(THREAD);
    }
    const file = join(NATIVE_DIR, `${THREAD}.ndjson`);
    await vi.waitFor(() => expect(statSync(file).size).toBeLessThanOrEqual(400));
    const lines = linesOf(NATIVE_DIR);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(12);
    expect(lines.at(-1)).toContain('"i":11');
    expect(readFileSync(file, "utf8")).not.toContain('"i":0,');
  });
});
