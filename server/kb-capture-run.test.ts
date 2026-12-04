import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createKbCaptureRun, type KbCaptureStartOptions } from "./kb-capture-run.ts";
import type { KbCapture } from "./kb-captures.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Files = Array<[string, string]>;
const commit = (sha: string, id: string, files: Files) =>
  `\u0001${sha}\u0002capture\n\ncapture: ${id}\n\u0002\0\n${files.flatMap(([status, path]) => [status, path]).join("\0")}\0`;

const capture = (patch: Partial<KbCapture> = {}): KbCapture => ({ id: "c1", root: "/kb", url: "https://a.example/1", title: "a.example", source: "shortcut", state: "running", at: 1, ...patch });
const FILES: Files = [["A", "wiki/中文.md"], ["M", "wiki/旧.md"], ["M", "index.md"], ["A", "raw/a.md"]];

function setup(opts: { steward?: string; log?: string[]; settle?: (o: KbCaptureStartOptions) => void; reject?: Error; createTask?: Error } = {}) {
  const gitDir = mkdtempSync(join(tmpdir(), "omb-kb-run-"));
  dirs.push(gitDir);
  const state = { log: opts.log ?? [] };
  const order: string[] = [];
  const git = vi.fn(async (args: string[]) => {
    if (args[0] === "rev-parse") return `${gitDir}\n`;
    order.push("git");
    return state.log.join("");
  });
  const startTurn = vi.fn(async (_bot: string, _text: string, o: KbCaptureStartOptions) => {
    order.push("startTurn");
    if (opts.reject) throw opts.reject;
    queueMicrotask(() => opts.settle?.(o));
  });
  const createTask = vi.fn(async () => {
    if (opts.createTask) throw opts.createTask;
    return { threadId: "t1" };
  });
  const bindTarget = vi.fn(() => { order.push("bind"); });
  const run = createKbCaptureRun({ steward: () => ("steward" in opts ? opts.steward : "b1"), createTask, bindTarget, startTurn, git });
  return { run, git, startTurn, createTask, bindTarget, state, gitDir, order };
}

describe("one capture through the steward", () => {
  it("binds the target before dispatch and reads the result from the numbered commit", async () => {
    const t = setup({ log: [commit("c10sha", "c10", [["A", "wiki/x.md"]])], settle: (o) => { t.state.log.push(commit("abc", "c1", FILES)); o.onSettled({ ok: true, text: "" }); } });
    const out = await t.run(capture());
    expect(out).toEqual({ ok: true, botId: "b1", threadId: "t1", added: 1, updated: 1, page: "wiki/中文.md" });
    expect(t.bindTarget).toHaveBeenCalledWith("c1", "b1", "t1");
    expect(t.order.slice(0, 3)).toEqual(["git", "bind", "startTurn"]);
    expect(t.startTurn).toHaveBeenCalledTimes(1);
    const [bot, text, opts] = t.startTurn.mock.calls[0];
    expect([bot, opts.threadId, opts.unattended]).toEqual(["b1", "t1", true]);
    expect(text).toContain("https://a.example/1");
    expect(text).toContain("c1");
  });

  it("names the stored file, not a link, for a capture that brought a file", async () => {
    const t = setup({ settle: (o) => { t.state.log.push(commit("abc", "c1", [["A", "wiki/x.md"]])); o.onSettled({ ok: true, text: "" }); } });
    await t.run(capture({ url: undefined, file: "raw/inbox/abc-报告.pdf" }));
    const text = t.startTurn.mock.calls[0][1];
    expect(text).toContain("raw/inbox/abc-报告.pdf");
    expect(text).not.toContain("undefined");
  });

  it("adds the backup error of that commit", async () => {
    const t = setup({ settle: (o) => { t.state.log.push(commit("abc", "c1", [["M", "wiki/a.md"]])); o.onSettled({ ok: true, text: "" }); } });
    mkdirSync(join(t.gitDir, "kb-push-errors"));
    writeFileSync(join(t.gitDir, "kb-push-errors", "abc"), "denied\n");
    expect(await t.run(capture())).toEqual({ ok: true, botId: "b1", threadId: "t1", added: 0, updated: 1, page: "wiki/a.md", backupError: "denied" });
  });

  it("rebuilds a finished capture from its commit without a new task or dispatch, even with no steward", async () => {
    const t = setup({ steward: undefined, log: [commit("abc", "c1", FILES)] });
    const out = await t.run(capture({ botId: "b9", threadId: "t9" }));
    expect(out).toMatchObject({ ok: true, botId: "b9", threadId: "t9", added: 1, updated: 1 });
    expect(t.createTask).not.toHaveBeenCalled();
    expect(t.startTurn).not.toHaveBeenCalled();
  });

  it("reuses the bound conversation when there is no commit yet, even after the steward changed", async () => {
    const t = setup({ steward: "b2", settle: (o) => { t.state.log.push(commit("abc", "c1", FILES)); o.onSettled({ ok: true, text: "" }); } });
    const out = await t.run(capture({ botId: "b9", threadId: "t9" }));
    expect(out).toMatchObject({ ok: true, botId: "b9", threadId: "t9" });
    expect(t.createTask).not.toHaveBeenCalled();
    expect(t.startTurn.mock.calls[0][2].threadId).toBe("t9");
  });

  it("keeps the original text of a task creation error", async () => {
    const t = setup({ createTask: new Error("ENOENT: open '/mnt/c/example/task.json'") });
    expect(await t.run(capture())).toMatchObject({ ok: false, reason: "error", error: "ENOENT: open '/mnt/c/example/task.json'" });
  });

  const failures: Array<[string, Parameters<typeof setup>[0], string, string]> = [
    ["no steward", { steward: undefined }, "还没有设置知识库管家", "no-steward"],
    ["task creation rejects", { createTask: new Error("no task") }, "no task", "error"],
    ["dispatch rejects", { reject: new Error("no dispatch") }, "no dispatch", "error"],
    ["dispatch error callback, then a settle", { settle: (o) => { o.onDispatchError("blocked"); o.onSettled({ ok: true, text: "" }); } }, "blocked", "error"],
    ["failed turn", { settle: (o) => { o.onSettled({ ok: false, text: "boom" }); } }, "boom", "unfinished"],
    ["failed turn without text", { settle: (o) => { o.onSettled({ ok: false, text: "" }); } }, "管家没有完成这次收录", "unfinished"],
    ["stalled turn", { settle: (o) => { o.onSettled({ ok: true, stalled: true, text: "" }); } }, "管家没有完成这次收录", "unfinished"],
    ["finished without a commit", { settle: (o) => { o.onSettled({ ok: true, text: "" }); } }, "没有找到这次收录的提交", "unfinished"],
    ["finished without a commit, saying why", { settle: (o) => { o.onSettled({ ok: true, text: "微信显示“环境异常”，请先去验证。" }); } }, "没有找到这次收录的提交：微信显示“环境异常”，请先去验证。", "unfinished"],
  ];
  it.each(failures)("fails once with the reason: %s", async (_name, opts, error, reason) => {
    const t = setup(opts);
    const out = await t.run(capture());
    expect(out).toMatchObject({ ok: false, error, reason });
    expect(t.startTurn.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
