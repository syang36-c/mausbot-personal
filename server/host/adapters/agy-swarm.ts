import { open as openFile, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  AgySwarmEvent, AgySwarmMember, AgySwarmMessage, AgySwarmPost, AgySwarmSnapshot, AgySwarmThread,
} from "../../../shared/external-agents.ts";

const CONV_ID_RE = /^[a-zA-Z0-9_-]+$/;
const MESSAGES_KEEP = 200;
const TEXT_MAX = 4_000;
const BRIEF_MAX = 600;
const BOARD_READ_MAX_BYTES = 8 * 1024 * 1024;
/** `@name` at a word start, as Antigravity's board/mentions.go matches it. */
const MENTION_RE = /(^|[^\p{L}\p{N}_-])@([\p{L}\p{N}_-]+)/gu;
/** A post that asks something, which leaves its sender waiting on whom it names (Antigravity's HV_ASK). */
const ASK_RE = /\?|could you|can you|please|ping me|waiting on/i;
const DONE_AFTER_MENTIONS_RE = /^(?:@[A-Za-z0-9_-]+[\s,:–—-]*)*(?:\*\*|\*|`|_)?\[done\]/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

interface BoardLine { seq: number; agent: string; text: string; time?: string; kind?: string }

export function parseAgyBoardLines(lines: readonly string[]): BoardLine[] {
  const out: BoardLine[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let rec: Record<string, unknown>;
    try { rec = record(JSON.parse(line)); } catch { continue; }
    const seq = typeof rec.seq === "number" ? rec.seq : NaN;
    const agent = text(rec.agent);
    if (!Number.isFinite(seq) || !agent || typeof rec.text !== "string") continue;
    out.push({ seq, agent, text: rec.text, ...(text(rec.time) ? { time: text(rec.time) } : {}), ...(text(rec.kind) ? { kind: text(rec.kind) } : {}) });
  }
  return out;
}

/** Who a post is to: every roster member it @-names anywhere (case aside), and whether it names `@all`. */
export function postMentions(body: string, roster: ReadonlyMap<string, string>): { to: string[]; all: boolean } {
  const to = new Set<string>();
  let all = false;
  for (const m of body.matchAll(MENTION_RE)) {
    const lower = m[2]!.toLowerCase();
    if (lower === "all") all = true;
    else if (roster.has(lower)) to.add(roster.get(lower)!);
  }
  return { to: [...to], all };
}

/** Builds the swarm from `members.json`, `plan.json` and the board lines Antigravity writes for a coordinator. */
export function parseAgySwarm(input: { members: unknown; plan: unknown; boardLines: readonly string[]; working?: ReadonlySet<string> }): AgySwarmSnapshot {
  const membersFile = record(input.members);
  const plan = record(input.plan);
  const board = parseAgyBoardLines(input.boardLines);

  const tasks: Record<string, string> = {};
  for (const [name, value] of Object.entries(record(plan.tasks))) {
    const title = text(value);
    if (title) tasks[name] = title;
  }

  const roster = new Map(Object.keys(record(membersFile.members)).map((n) => [n.toLowerCase(), n]));
  const posts = new Map<string, number>();
  const last = new Map<string, AgySwarmPost>();
  const briefs = new Map<string, string>();
  const events: AgySwarmEvent[] = [];
  for (const entry of board) {
    const { to, all } = postMentions(entry.text, roster);
    const done = entry.kind !== "brief" && DONE_AFTER_MENTIONS_RE.test(entry.text);
    events.push({
      seq: entry.seq, agent: entry.agent, to, ...(all ? { all: true } : {}), ...(entry.time ? { time: entry.time } : {}),
      ...(done ? { done: true } : {}), ...(ASK_RE.test(entry.text) ? { ask: true } : {}),
    });
    posts.set(entry.agent, (posts.get(entry.agent) ?? 0) + 1);
    last.set(entry.agent, { seq: entry.seq, ...(entry.time ? { time: entry.time } : {}), text: clip(entry.text, BRIEF_MAX) });
    // The coordinator's first post that opens with a member's name is that member's brief.
    const opener = /^@([\w-]+)/.exec(entry.text)?.[1];
    if (opener && roster.get(entry.agent.toLowerCase()) && record(record(membersFile.members)[entry.agent]).role === "coordinator" && !briefs.has(opener)) {
      briefs.set(opener, clip(entry.text, BRIEF_MAX));
    }
  }

  const members: AgySwarmMember[] = [];
  for (const [name, raw] of Object.entries(record(membersFile.members))) {
    const rec = record(raw);
    const role = rec.role === "coordinator" ? "coordinator" : rec.role === "monitor" || /^monitor(?:-\d+)?$/.test(name) ? "monitor" : "worker";
    const conversationId = text(rec.conversation_id);
    const killed = rec.killed === true || rec.phase === "KILLED";
    const lastPost = last.get(name);
    members.push({
      name, role, killed,
      working: !killed && Boolean(conversationId && input.working?.has(conversationId)),
      ...(conversationId ? { conversationId } : {}),
      ...(text(rec.model) ? { model: text(rec.model) } : {}),
      posts: posts.get(name) ?? 0,
      ...(lastPost ? { last: lastPost } : {}),
      ...(briefs.has(name) ? { brief: briefs.get(name) } : {}),
    });
  }

  const threads: AgySwarmThread[] = [];
  for (const raw of Array.isArray(plan.threads) ? plan.threads : []) {
    const rec = record(raw);
    const id = text(rec.id);
    const title = text(rec.title);
    if (!id || !title || !Array.isArray(rec.tasks)) continue;
    threads.push({ id, title, ...(text(rec.goal) ? { goal: text(rec.goal) } : {}), tasks: rec.tasks.filter((n): n is string => typeof n === "string") });
  }

  const messages: AgySwarmMessage[] = board.slice(-MESSAGES_KEEP).map((entry) => {
    const { to, all } = postMentions(entry.text, roster);
    return {
      seq: entry.seq, agent: entry.agent, to, ...(all ? { all: true } : {}), text: clip(entry.text, TEXT_MAX),
      ...(entry.time ? { time: entry.time } : {}), ...(entry.kind === "brief" ? { brief: true } : {}),
    };
  });

  const goal = record(plan.goal);
  return {
    title: text(membersFile.title) ?? text(goal.title) ?? "Swarm",
    ...(text(goal.title) || text(goal.line) ? { goal: { title: text(goal.title), line: text(goal.line) } } : {}),
    tasks, members, threads, messages, events,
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

/** Conversation ids of the members not killed: the ones that can be running a turn. */
function liveMemberConversations(members: unknown): string[] {
  return Object.values(record(record(members).members)).map(record)
    .filter((m) => m.killed !== true && m.phase !== "KILLED")
    .map((m) => text(m.conversation_id))
    .filter((id): id is string => Boolean(id && CONV_ID_RE.test(id)));
}

/** `working` answers which of the given conversations are running a turn now; the caller asks Antigravity's hub. */
export async function readAgySwarm(
  agyDataDir: string, conversationId: string, working?: (conversationIds: string[]) => Promise<ReadonlySet<string>>,
): Promise<AgySwarmSnapshot | null> {
  const dir = agySwarmDir(agyDataDir, conversationId);
  if (!dir) return null;
  const members = await readJson(join(dir, "members.json"));
  if (!members) return null;
  const [plan, boardLines, running] = await Promise.all([
    readJson(join(dir, "plan.json")), readBoardLines(join(dir, "board.jsonl")),
    working ? working(liveMemberConversations(members)).catch(() => undefined) : undefined,
  ]);
  return parseAgySwarm({ members, plan, boardLines, ...(running ? { working: running } : {}) });
}
