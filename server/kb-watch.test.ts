import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { watchKb } from "./kb-watch.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("watching the knowledge base", () => {
  it("reports three quick writes once, and nothing after close", async () => {
    const root = mkdtempSync(join(tmpdir(), "omb-kb-watch-"));
    dirs.push(root);
    mkdirSync(join(root, "wiki"));
    const onChange = vi.fn();
    const watcher = watchKb(root, onChange);
    for (let i = 0; i < 3; i++) {
      writeFileSync(join(root, "wiki", "a.md"), `v${i}`);
      await sleep(30);
    }
    await sleep(900);
    expect(onChange).toHaveBeenCalledTimes(1);
    watcher.close();
    writeFileSync(join(root, "wiki", "a.md"), "after");
    await sleep(500);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("calls onError when the watcher fails", () => {
    const handlers: Record<string, () => void> = {};
    const fake = { on: (event: string, handler: () => void) => { handlers[event] = handler; return fake; }, close: vi.fn() };
    const onError = vi.fn();
    watchKb("C:\\kb", vi.fn(), { watch: (() => fake) as never, onError });
    handlers.error();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("reads Windows event paths: git internals are ignored, the backup marker is not", () => {
    vi.useFakeTimers();
    const events = new EventEmitter();
    const fake = { on: () => fake, close: vi.fn() };
    const onChange = vi.fn();
    watchKb("C:\\kb", onChange, { watch: ((_root: string, _options: unknown, listener: (event: string, name: string) => void) => { events.on("e", listener); return fake; }) as never });
    for (const name of [".git\\index.lock", ".git\\objects\\ab", ".GIT\\HEAD", ".git"]) events.emit("e", "change", name);
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();
    for (const event of ["rename", "change", "rename"]) {
      events.emit("e", event, ".git\\kb-push-failed");
      vi.advanceTimersByTime(1000);
    }
    expect(onChange).toHaveBeenCalledTimes(3);
    events.emit("e", "change", "wiki\\露营.md");
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenCalledTimes(4);
  });
});
