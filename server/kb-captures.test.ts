import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createKbCaptures, type KbCapture, type KbCaptureOutcome } from "./kb-captures.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(initial?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "omb-kb-captures-"));
  dirs.push(dir);
  const file = join(dir, "kb-captures.json");
  if (initial) writeFileSync(file, JSON.stringify(initial));
  const pending: Array<{ id: string; settle: (o: KbCaptureOutcome) => void }> = [];
  const run = vi.fn((c: KbCapture) => new Promise<KbCaptureOutcome>((settle) => { pending.push({ id: c.id, settle }); }));
  const events: string[] = [];
  const base = { root: "/kb" };
  const make = () => createKbCaptures({ file, root: () => base.root, run, changed: (c) => events.push(`${c.id} ${c.state}`), now: () => 1000 });
  const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as KbCapture[];
  return { make, run, pending, events, onDisk, base };
}
const ids = (run: { mock: { calls: unknown[][] } }) => run.mock.calls.map((c) => (c[0] as KbCapture).id);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("capture queue", () => {
  it("reuses active file captures only within this base and retries a failure", async () => {
    const t = setup(), q = t.make();
    const file = { file: "raw/inbox/a.pdf", source: "page" } as const;
    const first = q.enqueue(file);
    expect(q.enqueue(file).id).toBe(first.id);
    q.start();
    expect(q.enqueue(file).id).toBe(first.id);
    t.base.root = "/other";
    expect(q.enqueue(file).id).not.toBe(first.id);
    t.base.root = "/kb";
    t.pending[0]!.settle({ ok: false, reason: "error", error: "failed" });
    await flush();
    expect(q.enqueue(file).id).not.toBe(first.id);
  });

  it("runs one capture at a time and starts the next when one ends", async () => {
    const t = setup();
    const q = t.make();
    q.start();
    q.enqueue({ id: "c1", url: "https://a.example/1", source: "shortcut" });
    q.enqueue({ id: "c2", url: "https://a.example/2", source: "shortcut" });
    expect(ids(t.run)).toEqual(["c1"]);
    expect(q.list().map((c) => `${c.id}: ${c.state}`)).toEqual(["c1: running", "c2: queued"]);
    t.pending[0].settle({ ok: true, botId: "b", threadId: "t", added: 2, updated: 1, page: "wiki/a.md" });
    await flush();
    expect(q.list()[0]).toMatchObject({ id: "c1", state: "done", botId: "b", threadId: "t", added: 2, updated: 1, page: "wiki/a.md" });
    expect(ids(t.run)).toEqual(["c1", "c2"]);
    expect(t.events).toEqual(["c1 queued", "c1 running", "c2 queued", "c1 done", "c2 running"]);
  });

  it("runs a capture that was running at restart first, and keeps 200 finished ones", async () => {
    const mk = (id: string, state: string, extra = {}) => ({ id, root: "/kb", title: id, source: "page", state, at: 1, ...extra });
    const t = setup([mk("c1", "running", { botId: "b9", threadId: "t9" }), mk("c2", "queued")]);
    t.make().start();
    expect(ids(t.run)).toEqual(["c1"]);
    t.pending[0].settle({ ok: true, botId: "b9", threadId: "t9", added: 0, updated: 0, page: null });
    await flush();
    expect(ids(t.run)).toEqual(["c1", "c2"]);

    const many = setup([...Array.from({ length: 201 }, (_, i) => mk(`d${i}`, "done")), mk("q", "queued", { botId: "bb", threadId: "tt" })]);
    many.make().enqueue({ id: "new", url: "https://a.example/n", source: "page" });
    const saved = many.onDisk();
    expect(saved.filter((c) => c.state === "done")).toHaveLength(200);
    expect(saved.find((c) => c.id === "q")).toMatchObject({ botId: "bb", threadId: "tt" });
  });

  it("keeps a capture that was running at restart in its place in the list", () => {
    const mk = (id: string, state: string) => ({ id, root: "/kb", title: id, source: "page", state, at: 1 });
    const t = setup([mk("d1", "done"), mk("c1", "running"), mk("c2", "queued")]);
    const q = t.make();
    q.start();
    expect(q.list().map((c) => c.id)).toEqual(["d1", "c1", "c2"]);
    expect(ids(t.run)).toEqual(["c1"]);
  });

  it("returns the original for a repeated id and records a failure", async () => {
    const t = setup();
    const q = t.make();
    const first = q.enqueue({ id: "c1", url: "https://a.example/1", source: "extension" });
    const again = q.enqueue({ id: "c1", url: "https://a.example/1", source: "extension" });
    expect(q.list()).toHaveLength(1);
    expect(again.at).toBe(first.at);
    q.start();
    t.pending[0].settle({ ok: false, error: "x", reason: "unfinished" });
    await flush();
    expect(q.list()[0]).toMatchObject({ state: "failed", error: "x", reason: "unfinished" });
    expect(t.onDisk()[0]).toMatchObject({ state: "failed", reason: "unfinished" });
    expect(t.make().list()[0]).toMatchObject({ state: "failed", reason: "unfinished" });
  });

  it("records a run that throws as an error", async () => {
    const t = setup();
    t.run.mockRejectedValueOnce(new Error("boom"));
    const q = t.make();
    q.start();
    q.enqueue({ id: "c1", url: "https://a.example/1", source: "page" });
    await flush();
    expect(q.list()[0]).toMatchObject({ state: "failed", reason: "error", error: "boom" });
  });

  it("tells whether a conversation is running a capture, so its turn end does not notify twice", async () => {
    const t = setup();
    const q = t.make();
    q.start();
    q.enqueue({ id: "c1", url: "https://a.example/1", source: "shortcut" });
    q.bindTarget("c1", "b", "t1");
    expect([q.collecting("t1"), q.collecting("t2")]).toEqual([true, false]);
    t.pending[0].settle({ ok: true, botId: "b", threadId: "t1", added: 1, updated: 0, page: "wiki/a.md" });
    await flush();
    expect(q.collecting("t1")).toBe(false);
  });

  it("answers a new capture as queued even when it starts at once, and starts the next after a failure", async () => {
    const t = setup();
    const q = t.make();
    q.start();
    expect(q.enqueue({ id: "c1", url: "https://a.example/1", source: "shortcut" }).state).toBe("queued");
    q.enqueue({ id: "c2", url: "https://a.example/2", source: "shortcut" });
    t.pending[0].settle({ ok: false, error: "x", reason: "error" });
    await flush();
    expect(q.list().map((c) => `${c.id}: ${c.state}`)).toEqual(["c1: failed", "c2: running"]);
    expect(t.events.filter((e) => e === "c1 failed")).toHaveLength(1);
  });

  it("runs and lists a capture only while the base it was captured into is the one configured", async () => {
    const t = setup();
    const q = t.make();
    q.start();
    q.enqueue({ id: "a1", url: "https://a.example/1", source: "shortcut" });
    q.enqueue({ id: "a2", url: "https://a.example/2", source: "shortcut" });
    t.base.root = "/other";
    t.pending[0].settle({ ok: true, botId: "b", threadId: "t", added: 1, updated: 0, page: "wiki/a.md" });
    await flush();
    expect(ids(t.run)).toEqual(["a1"]);
    expect(q.list()).toEqual([]);
    q.enqueue({ id: "b1", url: "https://b.example/1", source: "shortcut" });
    expect(ids(t.run)).toEqual(["a1", "b1"]);
    expect(q.list().map((c) => c.id)).toEqual(["b1"]);
    t.pending[1].settle({ ok: true, botId: "b", threadId: "t2", added: 1, updated: 0, page: "wiki/b.md" });
    await flush();
    t.base.root = "/kb";
    q.rootChanged();
    expect(ids(t.run)).toEqual(["a1", "b1", "a2"]);
    expect(q.list().map((c) => c.id)).toEqual(["a1", "a2"]);
  });

  it("keeps the first bound target", () => {
    const t = setup();
    const q = t.make();
    q.enqueue({ id: "c1", url: "https://a.example/1", source: "page" });
    q.bindTarget("c1", "b1", "t1");
    q.bindTarget("c1", "b2", "t2");
    expect(t.onDisk()[0]).toMatchObject({ botId: "b1", threadId: "t1", title: "a.example" });
  });
});
