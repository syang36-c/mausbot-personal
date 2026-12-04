// One capture through the knowledge base steward. The result is read from the commit whose message ends with
// `capture: <id>`, never from what the steward said, so a restart can rebuild it from Git alone.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { HostTurnResult } from "./coordinator.ts";
import type { KbCapture, KbCaptureFailure, KbCaptureOutcome } from "./kb-captures.ts";

const NOT_FINISHED = "管家没有完成这次收录";

export interface KbCaptureStartOptions {
  threadId: string;
  unattended: true;
  onSettled: (result: Pick<HostTurnResult, "ok" | "text" | "stalled">) => void;
  onDispatchError: (message: string) => void;
}

export interface KbCaptureRunDeps {
  /** The steward bot's id, from the current config. */
  steward(): string | undefined;
  createTask(botId: string, title: string): Promise<{ threadId: string }>;
  bindTarget(id: string, botId: string, threadId: string): void;
  startTurn(botId: string, text: string, opts: KbCaptureStartOptions): Promise<unknown>;
  git(args: string[]): Promise<string>;
}

interface Found { sha: string; added: number; updated: number; page: string | null }

/** The newest commit whose message's last line is exactly `capture: <id>` (not `c10` for `c1`). */
function parseCommit(log: string, id: string): Found | undefined {
  for (const record of log.split("\u0001").slice(1)) {
    const [sha, body, rest = ""] = record.split("\u0002");
    if (body.trimEnd().split("\n").at(-1) !== `capture: ${id}`) continue;
    const tokens = rest.split("\0").map((t) => t.trim()).filter(Boolean);
    const wiki: Record<string, string[]> = { A: [], M: [] };
    for (let i = 0; i + 1 < tokens.length; i += 2) if (tokens[i + 1].startsWith("wiki/")) wiki[tokens[i]]?.push(tokens[i + 1]);
    return { sha, added: wiki.A.length, updated: wiki.M.length, page: wiki.A[0] ?? wiki.M[0] ?? null };
  }
  return undefined;
}

export function createKbCaptureRun(deps: KbCaptureRunDeps): (capture: KbCapture) => Promise<KbCaptureOutcome> {
  const find = async (id: string) => parseCommit(await deps.git(["log", "-z", "--no-renames", "--name-status", "--fixed-strings", `--grep=capture: ${id}`, "--format=%x01%H%x02%B%x02"]), id);

  async function backupError(sha: string): Promise<string | undefined> {
    const gitDir = (await deps.git(["rev-parse", "--absolute-git-dir"])).trim();
    const reason = await readFile(join(gitDir, "kb-push-errors", sha), "utf8").catch(() => "");
    return reason.trim() || undefined;
  }

  async function done(botId: string, threadId: string, found: Found): Promise<KbCaptureOutcome> {
    const error = await backupError(found.sha);
    return { ok: true, botId, threadId, added: found.added, updated: found.updated, page: found.page, ...(error ? { backupError: error } : {}) };
  }

  return async (capture) => {
    const fail = (reason: KbCaptureFailure, error: string, botId = capture.botId, threadId = capture.threadId): KbCaptureOutcome => ({ ok: false, reason, error, ...(botId ? { botId } : {}), ...(threadId ? { threadId } : {}) });
    try {
      const earlier = await find(capture.id);
      if (earlier) return await done(capture.botId ?? "", capture.threadId ?? "", earlier);
      let botId = capture.botId, threadId = capture.threadId;
      if (!botId || !threadId) {
        botId = deps.steward();
        if (!botId) return fail("no-steward", "还没有设置知识库管家");
        threadId = (await deps.createTask(botId, capture.title)).threadId;
        deps.bindTarget(capture.id, botId, threadId);
      }
      const target = { botId, threadId };
      // Whichever of the two callbacks or the rejected dispatch comes first decides; the rest are ignored.
      const turn = await new Promise<{ ok: true; text: string } | { ok: false; reason: KbCaptureFailure; error: string }>((resolve) => {
        deps.startTurn(botId, `把这个收录到知识库：${capture.url ?? capture.file}\n收录编号：${capture.id}。提交说明的最后一行写 capture: ${capture.id}`, {
          threadId: target.threadId,
          unattended: true,
          onSettled: (result) => { resolve(result.ok && !result.stalled ? { ok: true, text: result.text } : { ok: false, reason: "unfinished", error: result.text || NOT_FINISHED }); },
          onDispatchError: (message) => { resolve({ ok: false, reason: "error", error: message || NOT_FINISHED }); },
        }).catch((e: unknown) => { resolve({ ok: false, reason: "error", error: e instanceof Error ? e.message : String(e) }); });
      });
      if (!turn.ok) return fail(turn.reason, turn.error, target.botId, target.threadId);
      const found = await find(capture.id);
      if (found) return await done(target.botId, target.threadId, found);
      // The steward stopped short (a sign-in, a check it wants done): its own words say what to do next.
      const said = Array.from(turn.text.trim()).slice(0, 300).join("");
      return fail("unfinished", said ? `没有找到这次收录的提交：${said}` : "没有找到这次收录的提交", target.botId, target.threadId);
    } catch (e) {
      return fail("error", e instanceof Error ? e.message : String(e));
    }
  };
}
