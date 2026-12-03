/**
 * Where each bee stands at a point of the board (Antigravity's hive replay): who has turned up yet, who is at
 * work on a post naming them, who waits on an answer, who is done or retired. `upto` null is the live swarm.
 */
import type { SwarmModel, SwarmPost } from "./agy-swarm-model";

export type BeeState = "unborn" | "idle" | "working" | "wait" | "done" | "retired";
export interface BeeView { st: BeeState; who?: string }
export interface HiveStates { st: Record<string, BeeView>; done: (name: string) => boolean; beam: SwarmPost | null }

const BUSY_MS = 45 * 60_000;
const ASK_MS = 6 * 3_600_000;
const BEAM_MS = 90_000;

const targets = (p: SwarmPost) => (p.to.includes("*") ? [] : p.to);

export function hiveStates(model: SwarmModel, upto: number | null, now = Date.now()): HiveStates {
  const names = Object.keys(model.members);
  const posts = model.posts;
  const st: Record<string, BeeView> = {};
  if (upto === null) {
    for (const n of names) {
      const x = model.members[n]!;
      const own = model.workstreams.filter((w) => w.owners.includes(n));
      st[n] = x.killed ? { st: "retired" }
        : model.finished ? { st: n === "coordinator" ? "idle" : "done" }
          : x.status === "working" ? { st: "working" }
            : x.status === "waiting_on" ? { st: "wait", ...(x.waitingOn ? { who: x.waitingOn } : {}) }
              : n !== "coordinator" && own.length && own.every((w) => w.state === "done") ? { st: "done" } : { st: "idle" };
    }
    const last = posts.at(-1) ?? null;
    const done = (n: string) => st[n]?.st === "done" || st[n]?.st === "retired";
    return { st, done, beam: last && now - last.t < BEAM_MS ? last : null };
  }
  const i = upto - 1;
  const fin: Record<string, number> = {};
  posts.forEach((p, k) => { fin[p.a] = k; });
  const lastPost: Record<string, number> = {};
  const lastIn: Record<string, number> = {};
  const born = new Set(["coordinator"]);
  for (let k = 0; k <= i; k++) {
    const p = posts[k]!;
    born.add(p.a);
    lastPost[p.a] = k;
    for (const n of targets(p)) { born.add(n); lastIn[n] = k; }
  }
  const at = (k: number) => posts[k]!.t;
  const clock = i >= 0 ? at(i) : 0;
  for (const n of names) {
    const x = model.members[n]!;
    const lp = lastPost[n] ?? -1;
    const li = lastIn[n] ?? -1;
    const f = fin[n];
    let view: BeeView = { st: "idle" };
    const lpPost = lp >= 0 ? posts[lp]! : null;
    const asked = lpPost ? targets(lpPost)[0] : undefined;
    if (!born.has(n)) view = { st: "unborn" };
    else if (x.killed && (f !== undefined ? i >= f && (i > f + 8 || clock - at(f) > BUSY_MS) : i > li + 8)) view = { st: "retired" };
    else if (li > lp && clock - at(li) < BUSY_MS) view = { st: "working", who: posts[li]!.a };
    else if (lpPost && lpPost.ask && asked && clock - lpPost.t < ASK_MS && (lastPost[asked] ?? -1) <= lp) view = { st: "wait", who: asked };
    else if (lp >= 0 && f !== undefined && f <= i && n !== "coordinator") view = { st: "done" };
    else if (lpPost && i - lp < 3 && clock - lpPost.t < 4 * 60_000) view = { st: "working" };
    if (view.who === n) delete view.who;
    st[n] = view;
  }
  return { st, done: (n) => st[n]?.st === "retired" || (fin[n] !== undefined && fin[n]! <= i), beam: i >= 0 ? posts[i]! : null };
}

export interface HiveCell { id: string; title: string; bees: string[]; total: number; done: number }

/** One cell per plan thread (in the plan's order), and `其他` for workers outside every thread. */
export function hiveCells(model: SwarmModel, threadOrder: string[], hs: HiveStates, live: boolean): HiveCell[] {
  const order = (id: string) => { const k = threadOrder.indexOf(id); return k < 0 ? Infinity : k; };
  const rows = [...model.threads].sort((a, b) => order(a.id) - order(b.id));
  const wsDone = (owners: string[], state: string) => (live ? state === "done" : owners.every((o) => o === "coordinator" || hs.done(o)));
  const cells = rows.map((r) => ({
    id: r.id, title: r.title, bees: [] as string[], total: r.ws.length, done: r.ws.filter((w) => wsDone(w.owners, w.state)).length, ws: r.ws,
  }));
  for (const n of Object.keys(model.members)) {
    if (n === "coordinator") continue;
    const mine = cells.filter((c) => c.ws.some((w) => w.owners.includes(n)));
    // A bee lives in the first thread where it still has open work, else in its first thread.
    (mine.find((c) => c.ws.some((w) => w.owners.includes(n) && !wsDone(w.owners, w.state))) ?? mine[0])?.bees.push(n);
  }
  return cells.map(({ ws: _ws, ...c }) => c);
}

/** Replay pacing: even steps, or the board's real gaps at one minute per second, both scaled by speed. */
export function replayDelay(posts: SwarmPost[], idx: number, timing: "even" | "real", speed: number): number {
  if (timing === "even" || idx <= 0 || idx >= posts.length) return 1400 / speed;
  const gap = posts[idx]!.t - posts[idx - 1]!.t;
  return Math.min(4000, Math.max(250, (Number.isFinite(gap) ? gap : 0) / 60 / speed));
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}
