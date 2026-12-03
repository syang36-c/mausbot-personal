/**
 * What Antigravity's swarm pane (2.37, `hive.js` `toModel`) shows for a swarm without a narrator: the goal and
 * threads from the coordinator's plan.json, one task per worker, each member's state worked out from the board.
 * Pure functions, so the views and the graph replay share one reading of the swarm.
 */
import type { AgySwarmEvent, AgySwarmMember, AgySwarmSnapshot } from "../../shared/external-agents";

export type SwarmMemberStatus = "working" | "parked" | "waiting_on";
export type WorkstreamState = "queued" | "active" | "review" | "done" | "blocked";
export type TaskState = "done" | "running" | "blocked" | "queued";
export type ThreadState = "waiting" | "running" | "queued" | "done";

/** A board post as the views read it: sender and names keyed (`coordinator` for the lead), `*` for `@all`. */
export interface SwarmPost { s: number; a: string; t: number; to: string[]; done: boolean; ask: boolean }

export interface SwarmMemberView {
  key: string;
  name: string;
  role: "coordinator" | "worker";
  title: string;
  model: string;
  status: SwarmMemberStatus;
  waitingOn?: string;
  killed: boolean;
  posts: number;
  last?: { seq: number; time?: string; text: string };
  /** What it last said, names and `[done]` stripped; `暂无动态` before its first post. */
  now: string;
}

export interface Workstream { id: string; title: string; owners: string[]; state: WorkstreamState; seq: number }

export interface ThreadRow {
  id: string;
  title: string;
  goal: string;
  ws: Workstream[];
  n: Record<TaskState, number>;
  state: ThreadState;
  waiters: string[];
}

export interface SwarmModel {
  title: string;
  goal?: { title?: string; line?: string };
  finished: boolean;
  lead: string;
  members: Record<string, SwarmMemberView>;
  workstreams: Workstream[];
  threads: ThreadRow[];
  totals: Record<TaskState, number>;
  posts: SwarmPost[];
}


export const postTimeMs = (time: string | undefined): number => {
  if (!time) return NaN;
  // Antigravity writes local wall time as `YYYY-MM-DD HH:MM:SS`.
  return Date.parse(time.includes("T") ? time : time.replace(" ", "T"));
};

/** A post's body without the names it opens with, as the board shows it under its `@a → @b` line. */
export function stripLeadingMentions(text: string): string {
  const rest = text.replace(/^(\s*@[A-Za-z0-9_.-]+[,:]?)+\s*/, "");
  return rest || text;
}

const stripLead = (s: string) => s.replace(/^(@#?[A-Za-z0-9_-]+[\s,:–—-]*)+/, "")
  .replace(/^(?:\*\*|\*|`|_)*\[(?:done|stall)\](?:\*\*|\*|`|_)*[\s:,–—-]*/i, "");

export function clipWords(s: string, n: number): string {
  const text = String(s || "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  const words = text.split(" ");
  return words.length > n ? `${words.slice(0, n).join(" ").replace(/[,;:.]$/, "")}…` : text.replace(/\.$/, "");
}

export function firstClause(s: string): string {
  return String(s || "").split(/(?<=[.!?])\s+(?=[A-Z])|;\s|\s[–—-]\s/)[0] ?? "";
}

/** Antigravity strips the model's effort suffix in the member list: `gemini-4-neon-high` → `gemini-4-neon`. */
export const shortModel = (model: string) => model.replace(/-(?:dropdown|high|medium)$/i, "");

/** A worker's job from the coordinator's brief to it, when the plan names none (Antigravity's `briefOf`). */
function briefTitle(name: string, brief: string): string {
  let s = brief.replace(/^@\S+[\s,:]*/, "").replace(/\*\*([^*]+)\*\*/g, "$1").split(/(?<=[.!?])\s|\n/)[0] ?? "";
  s = s.replace(/\s*\((?:you\b|your\b)[^)]*\)/gi, "").replace(/\s*\((?:you\b|your\b)[^)]*$/gi, "");
  s = s.replace(/^(?:you\s+(?:are|own|handle|drive|run|lead|manage)|your\s+(?:role|job|task|assignment|goal|focus)\s+is(?:\s+to)?|assignment\s*:|role\s*:|task\s*:)\s*/i, "");
  const nm = name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  s = s.replace(new RegExp(`^[\`'"*]*@?${nm}(?![\\w-])[\`'"*]*\\s*(?:[,:–—-]|\\bis\\b)?\\s*`, "i"), "").replace(/\*\*|__|`/g, "");
  s = s.replace(/^(?:the|a|an|this\s+swarm's)\s+/i, "");
  const words = s.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  s = words.length > 16 ? `${words.slice(0, 16).join(" ").replace(/[,;:.]+$/, "")}…` : words.join(" ").replace(/[.:]+$/, "");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

const isRoleMember = (m: AgySwarmMember | undefined) => m?.role === "monitor";

/** Board posts the views count: the monitor's are left out, and a post names no one it is from. */
export function swarmPosts(swarm: AgySwarmSnapshot): SwarmPost[] {
  const byName = new Map(swarm.members.map((m) => [m.name, m]));
  const lead = swarm.members.find((m) => m.role === "coordinator")?.name ?? "coordinator";
  const key = (n: string) => (n === lead ? "coordinator" : n);
  return swarm.events
    .filter((e: AgySwarmEvent) => !isRoleMember(byName.get(e.agent)))
    .map((e) => ({
      s: e.seq, a: key(e.agent), t: postTimeMs(e.time),
      to: e.all ? ["*"] : e.to.filter((n) => n !== e.agent && !isRoleMember(byName.get(n))).map(key),
      done: Boolean(e.done), ask: Boolean(e.ask),
    }));
}

export function buildSwarmModel(swarm: AgySwarmSnapshot): SwarmModel {
  const leadMember = swarm.members.find((m) => m.role === "coordinator");
  const lead = leadMember?.name ?? "coordinator";
  const key = (n: string) => (n === lead ? "coordinator" : n);
  const team = swarm.members.filter((m) => m.role !== "monitor");
  const posts = swarmPosts(swarm);
  const lastBy = new Map<string, SwarmPost>();
  const maxSeqBy = new Map<string, number>();
  for (const p of posts) { lastBy.set(p.a, p); maxSeqBy.set(p.a, Math.max(maxSeqBy.get(p.a) ?? -Infinity, p.s)); }
  const lastP = posts.at(-1);
  // The coordinator closed the swarm with [done] and no one is at work.
  const finished = !team.some((m) => !m.killed && m.working) && Boolean(lastP && lastP.a === "coordinator" && lastP.done);

  const members: Record<string, SwarmMemberView> = {};
  for (const m of team) {
    const n = key(m.name);
    const lp = lastBy.get(n);
    let status: SwarmMemberStatus = m.killed ? "parked" : m.working ? "working" : "parked";
    let waitingOn: string | undefined;
    // Parked after asking someone who has not posted since: it waits on them.
    if (status === "parked" && !finished && !m.killed && lp && lp.to.length && !lp.to.includes("*") && lp.ask && m.last) {
      const target = lp.to[0]!;
      if ((maxSeqBy.get(target) ?? -Infinity) <= lp.s) { status = "waiting_on"; waitingOn = target; }
    }
    const text = m.last?.text ?? "";
    const now = (m.last ? stripLead(text) : "暂无动态").replace(/`([^`]+)`/g, "$1").slice(0, 400);
    const plan = swarm.tasks[m.name]?.trim();
    members[n] = {
      key: n, name: m.name, role: n === "coordinator" ? "coordinator" : "worker",
      title: n === "coordinator" ? "协调器" : plan ? plan.slice(0, 120) : (m.brief ? briefTitle(m.name, m.brief) : ""),
      model: m.model ?? "", status, ...(waitingOn ? { waitingOn } : {}), killed: m.killed, posts: m.posts,
      ...(m.last ? { last: m.last } : {}), now,
    };
  }
  if (!members.coordinator) {
    members.coordinator = { key: "coordinator", name: lead, role: "coordinator", title: "协调器", model: "", status: "parked", killed: false, posts: 0, now: "" };
  }

  // Without a narrator: killed, or parked after a [done] post (any post once the swarm is closed), is done;
  // parked after an interim post is in review; waiting on a peer is blocked; not started yet is queued.
  const workstreams: Workstream[] = team.filter((m) => m.role !== "coordinator").map((m) => {
    const x = members[m.name]!;
    const lp = lastBy.get(m.name);
    const state: WorkstreamState = x.killed ? "done" : x.status === "waiting_on" ? "blocked" : x.status === "working" ? "active"
      : lp ? (finished || lp.done ? "done" : "review") : "queued";
    return { id: m.name, title: swarm.tasks[m.name]?.slice(0, 120) || x.title || "任务", owners: [m.name], state, seq: lp?.s ?? 0 };
  });
  for (const x of Object.values(members)) {
    if (x.key !== "coordinator" && !x.title) {
      const own = workstreams.filter((w) => w.owners.includes(x.key));
      if (own.length) x.title = clipWords(own[own.length - 1]!.title, 7);
    }
  }

  const byId = new Map(workstreams.map((w) => [w.id, w]));
  const used = new Set<string>();
  const totals: Record<TaskState, number> = { done: 0, running: 0, blocked: 0, queued: 0 };
  const row = (id: string, title: string, goal: string, ws: Workstream[]): ThreadRow => {
    const n: Record<TaskState, number> = { done: 0, running: 0, blocked: 0, queued: 0 };
    ws.forEach((w) => { n[taskState(w, members)]++; });
    const waiters = [...new Set(ws.map((w) => waiterOf(w, members)).filter((x): x is string => Boolean(x)))];
    const state: ThreadState = waiters.length || n.blocked ? "waiting" : n.running ? "running" : n.queued && !n.done ? "queued" : n.queued ? "running" : "done";
    return { id, title, goal, ws, n, state, waiters };
  };
  const threads = swarm.threads.map((t) => {
    const ws = t.tasks.map((name) => byId.get(key(name))).filter((w): w is Workstream => Boolean(w));
    ws.forEach((w) => used.add(w.id));
    return row(t.id, t.title, t.goal ?? "", ws);
  }).filter((r) => r.ws.length);
  const rest = workstreams.filter((w) => !used.has(w.id));
  if (rest.length) threads.push(row("t-other", swarm.threads.length ? "其他" : "任务", "", rest));
  const order: Record<ThreadState, number> = { waiting: 1, running: 3, queued: 4, done: 5 };
  threads.sort((a, b) => order[a.state] - order[b.state]);
  workstreams.forEach((w) => { totals[taskState(w, members)]++; });

  return {
    title: swarm.title || "未命名 Swarm",
    ...(swarm.goal ? { goal: swarm.goal } : {}),
    finished, lead, members, workstreams, threads, totals, posts,
  };
}

const TSTATE: Record<WorkstreamState, TaskState> = { done: "done", active: "running", review: "running", blocked: "blocked", queued: "queued" };

export function taskState(w: Workstream, members: Record<string, SwarmMemberView>): TaskState {
  if (w.state !== "done" && w.state !== "blocked" && members[w.owners[0]!]?.status === "waiting_on") return "blocked";
  return TSTATE[w.state];
}

function waiterOf(w: Workstream, members: Record<string, SwarmMemberView>): string | null {
  return taskState(w, members) === "blocked" ? members[w.owners[0]!]?.waitingOn ?? null : null;
}

export const THREAD_LABEL: Record<Exclude<ThreadState, "waiting">, string> = { running: "推进中", queued: "未开始", done: "已完成" };

export function threadLabel(r: ThreadRow): string {
  if (r.state !== "waiting") return THREAD_LABEL[r.state];
  return r.waiters.length === 1 ? `等待 @${r.waiters[0]}` : r.waiters.length > 1 ? `等待 ${r.waiters.length} 个成员` : "等待中";
}

/** The coordinator's one line on the Overview: its last post's first clause, six words. */
export function memberLine(x: SwarmMemberView): string {
  return clipWords(firstClause(x.now || ""), 6);
}

/** The Members tab: coordinator, then workers at work, those standing by (newest post first), and the retired. */
export function memberGroups(model: SwarmModel): { active: SwarmMemberView[]; standby: SwarmMemberView[]; retired: SwarmMemberView[] } {
  const workers = Object.values(model.members).filter((x) => x.key !== "coordinator");
  const live = workers.filter((x) => !x.killed);
  const isActive = (x: SwarmMemberView) => !model.finished && (x.status === "working" || x.status === "waiting_on");
  const rank: Record<SwarmMemberStatus, number> = { working: 1, waiting_on: 2, parked: 3 };
  return {
    active: live.filter(isActive).sort((a, b) => rank[a.status] - rank[b.status] || b.posts - a.posts),
    standby: live.filter((x) => !isActive(x)).sort((a, b) => (b.last?.seq ?? 0) - (a.last?.seq ?? 0) || a.key.localeCompare(b.key)),
    retired: workers.filter((x) => x.killed).sort((a, b) => b.posts - a.posts),
  };
}

/** Stable per-name hue, Antigravity's palette order (`hueOf`): the coordinator is gold. */
export function swarmHue(name: string): number {
  if (name === "coordinator") return 46;
  const hash = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return [12, 150, 262, 330, 196, 228, 96, 28, 290, 175, 350, 60][hash % 12]!;
}
