import { open as openFile, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  AgySwarmBoardEntry, AgySwarmMember, AgySwarmMemberPhase, AgySwarmSnapshot, AgySwarmThread,
} from "../../../shared/external-agents.ts";

const CONV_ID_RE = /^[a-zA-Z0-9_-]+$/;
const BOARD_KEEP = 200;
const BOARD_TEXT_MAX = 4_000;
const BOARD_READ_MAX_BYTES = 8 * 1024 * 1024;
const DONE_POST_RE = /^\s*(?:@[\w.-]+[\s,]*)*\[done\]/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function phaseOf(value: unknown): AgySwarmMemberPhase {
  if (value === "RUNNING") return "running";
  if (value === "KILLED") return "killed";
  return "other";
}

export function parseAgyBoardLines(lines: readonly string[]): Array<AgySwarmBoardEntry & { kind?: string }> {
  const out: Array<AgySwarmBoardEntry & { kind?: string }> = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let rec: Record<string, unknown>;
    try { rec = record(JSON.parse(line)); } catch { continue; }
    const seq = typeof rec.seq === "number" ? rec.seq : NaN;
    const agent = text(rec.agent);
    if (!Number.isFinite(seq) || !agent || typeof rec.text !== "string") continue;
    out.push({
      seq, agent, text: rec.text,
      ...(text(rec.time) ? { time: text(rec.time) } : {}),
      ...(text(rec.kind) ? { kind: text(rec.kind) } : {}),
    });
  }
  return out;
}

/** Builds the swarm view from `members.json`, `plan.json` and the board lines Antigravity writes for a coordinator. */
export function parseAgySwarm(input: { members: unknown; plan: unknown; boardLines: readonly string[] }): AgySwarmSnapshot {
  const membersFile = record(input.members);
  const plan = record(input.plan);
  const board = parseAgyBoardLines(input.boardLines);
  const tasks = record(plan.tasks);

  const donePosters = new Set<string>();
  for (const entry of board) {
    if (entry.kind !== "brief" && DONE_POST_RE.test(entry.text)) donePosters.add(entry.agent);
  }

  const rawMembers = record(membersFile.members);
  const members: AgySwarmMember[] = [];
  for (const [name, raw] of Object.entries(rawMembers)) {
    const rec = record(raw);
    const role = rec.role === "coordinator" ? "coordinator" : name === "monitor" ? "monitor" : "worker";
    members.push({
      name,
      role,
      phase: phaseOf(rec.phase),
      done: donePosters.has(name),
      ...(text(rec.conversation_id) ? { conversationId: text(rec.conversation_id) } : {}),
      ...(text(tasks[name]) ? { task: text(tasks[name]) } : {}),
      ...(text(rec.model) ? { model: text(rec.model) } : {}),
      ...(text(rec.added_by) ? { addedBy: text(rec.added_by) } : {}),
    });
  }

  const workerNames = new Set(members.filter((m) => m.role === "worker").map((m) => m.name));
  const threads: AgySwarmThread[] = [];
  for (const raw of Array.isArray(plan.threads) ? plan.threads : []) {
    const rec = record(raw);
    const id = text(rec.id);
    if (!id) continue;
    const threadMembers = (Array.isArray(rec.tasks) ? rec.tasks : []).filter(
      (name): name is string => typeof name === "string" && workerNames.has(name),
    );
    threads.push({ id, title: text(rec.title) ?? id, ...(text(rec.goal) ? { goal: text(rec.goal) } : {}), members: threadMembers });
  }

  const goal = record(plan.goal);
  return {
    title: text(membersFile.title) ?? text(goal.title) ?? "Swarm",
    ...(text(goal.title) || text(goal.line) ? { goal: { title: text(goal.title), line: text(goal.line) } } : {}),
    members,
    threads,
    board: board.slice(-BOARD_KEEP).map(({ seq, agent, text: body, time }) => ({
      seq, agent, text: body.length > BOARD_TEXT_MAX ? `${body.slice(0, BOARD_TEXT_MAX)}…` : body, ...(time ? { time } : {}),
    })),
    boardTotal: board.length,
  };
}

async function readBoardLines(path: string): Promise<string[]> {
  let size: number;
  try { size = (await stat(path)).size; } catch { return []; }
  if (size <= BOARD_READ_MAX_BYTES) return (await readFile(path, "utf8")).split("\n");
  const fh = await openFile(path, "r");
  try {
    const buf = Buffer.allocUnsafe(BOARD_READ_MAX_BYTES);
    const { bytesRead } = await fh.read(buf, 0, BOARD_READ_MAX_BYTES, size - BOARD_READ_MAX_BYTES);
    return buf.subarray(0, bytesRead).toString("utf8").split("\n").slice(1);
  } finally {
    await fh.close().catch(() => {});
  }
}

async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}

export function agySwarmDir(agyDataDir: string, conversationId: string): string | null {
  if (!agyDataDir || !CONV_ID_RE.test(conversationId)) return null;
  return join(agyDataDir, "brain", conversationId, ".system_generated", "swarm");
}

export async function readAgySwarm(agyDataDir: string, conversationId: string): Promise<AgySwarmSnapshot | null> {
  const dir = agySwarmDir(agyDataDir, conversationId);
  if (!dir) return null;
  const members = await readJson(join(dir, "members.json"));
  if (!members) return null;
  const [plan, boardLines] = await Promise.all([readJson(join(dir, "plan.json")), readBoardLines(join(dir, "board.jsonl"))]);
  return parseAgySwarm({ members, plan, boardLines });
}
