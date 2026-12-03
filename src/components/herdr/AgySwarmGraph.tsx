import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, SkipBack } from "lucide-react";
import { SwarmBee } from "@/components/herdr/SwarmBee";
import type { SwarmModel, SwarmPost } from "@/lib/agy-swarm-model";
import { formatDuration, hiveCells, hiveStates, replayDelay, type BeeState, type HiveStates } from "@/lib/agy-swarm-replay";
import { cn } from "@/lib/cn";
import type { AgySwarmSnapshot } from "../../../shared/external-agents";

const K = Math.sqrt(3) / 2;
// Flat-top hexes, axial (q, r): one to five cells sit on chosen sides of the coordinator, more spiral out ring by ring.
const RING: Array<[number, number]> = [[0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0]];
const FEW: Record<number, number[]> = { 1: [0], 2: [5, 1], 3: [0, 2, 4], 4: [5, 1, 4, 2], 5: [5, 0, 1, 4, 2] };

function hexSlots(n: number): Array<[number, number]> {
  if (n < 1) return [];
  if (n < 6) return FEW[n]!.map((k) => RING[k]!);
  const out: Array<[number, number]> = [];
  const dirs: Array<[number, number]> = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  for (let k = 1; out.length < n; k++) {
    let q = 0; let r = -k;
    for (const [dq, dr] of dirs) for (let j = 0; j < k; j++) { out.push([q, r]); q += dq; r += dr; }
  }
  return out.slice(0, n);
}

const hexPath = (x: number, y: number, r: number, a0: number) => {
  let d = "";
  for (let k = 0; k < 6; k++) {
    const a = ((a0 + 60 * k) * Math.PI) / 180;
    d += `${k ? "L" : "M"}${(x + r * Math.cos(a)).toFixed(1)} ${(y + r * Math.sin(a)).toFixed(1)}`;
  }
  return `${d}Z`;
};

function wrapTitle(title: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of title.split(" ")) {
    if (cur && `${cur} ${w}`.length > max) { out.push(cur); cur = w; } else cur = `${cur} ${w}`.trim();
  }
  if (cur) out.push(cur);
  if (out.length > 2) { out.length = 2; out[1] = out[1]!.replace(/.$/, "…"); }
  return out;
}

interface Spot { x: number; y: number; size: number }

/** One bend in a line between two spots, trimmed clear of both bees. */
function curve(a: Spot, b: Spot): string | null {
  const dx = b.x - a.x; const dy = b.y - a.y; const len = Math.hypot(dx, dy) || 1;
  const pa = a.size / 2 + 2; const pb = b.size / 2 + 2;
  if (len < pa + pb + 6) return null;
  const vx = dx / len; const vy = dy / len;
  const x1 = a.x + vx * pa; const y1 = a.y + vy * pa; const x2 = b.x - vx * pb; const y2 = b.y - vy * pb;
  const bend = Math.min(26, (len - pa - pb) * 0.2);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${((x1 + x2) / 2 - vy * bend).toFixed(1)} ${((y1 + y2) / 2 + vx * bend).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

const BEE_FLIES: ReadonlySet<BeeState> = new Set(["working"]);

function Bee({ spot, name, st, box }: { spot: Spot; name: string; st: BeeState; box: { w: number; h: number } }) {
  if (st === "unborn") return null;
  return (
    <span
      title={`@${name}`}
      className={cn("pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-500", st === "retired" && "opacity-35 grayscale", st === "done" && "opacity-80")}
      style={{ left: `${(spot.x / box.w) * 100}%`, top: `${(spot.y / box.h) * 100}%` }}
    >
      <SwarmBee name={name} size={spot.size} landed={!BEE_FLIES.has(st)} />
      {st === "wait" && <i aria-hidden="true" className="absolute -end-1 -top-1 size-2 rounded-full bg-warning ring-2 ring-card" />}
    </span>
  );
}

function HiveMap({ model, threadOrder, hs, live }: { model: SwarmModel; threadOrder: string[]; hs: HiveStates; live: boolean }) {
  const cells = hiveCells(model, threadOrder, hs, live);
  const slots = hexSlots(cells.length);
  // shortcut: one cell size, scaled with the pane; a swarm with dozens of threads gets small text. Add zoom if one shows up.
  const R = 96; const G = R + 4;
  const ux = (q: number) => 1.5 * q; const uy = (q: number, r: number) => 2 * K * (r + q / 2);
  const xs = [0, ...slots.map(([q]) => ux(q))]; const ys = [0, ...slots.map(([q, r]) => uy(q, r))];
  const minX = Math.min(...xs) - 1; const maxX = Math.max(...xs) + 1; const minY = Math.min(...ys) - K; const maxY = Math.max(...ys) + K;
  const box = { w: (maxX - minX) * G + 16, h: (maxY - minY) * G + 16 };
  const ox = -minX * G + 8; const oy = -minY * G + 8;
  const spots: Record<string, Spot> = { coordinator: { x: ox, y: oy - R * 0.12, size: 64 } };
  const allTot = cells.reduce((a, c) => a + c.total, 0); const allDone = cells.reduce((a, c) => a + c.done, 0);
  const extra: React.ReactNode[] = [];

  const cellEls = cells.map((c, k) => {
    const [q, r] = slots[k]!;
    const x = ox + ux(q) * G; const y = oy + uy(q, r) * G;
    const lines = wrapTitle(c.title, 15);
    const ty = y - K * R + (lines.length > 1 ? 22 : 28);
    const rank = (n: string) => ({ wait: 0, working: 1 } as Record<string, number>)[hs.st[n]?.st ?? ""] ?? 2;
    const born = c.bees.filter((n) => hs.st[n]?.st !== "unborn").sort((a, b) => rank(a) - rank(b));
    const per = 3; const cap = per * 2;
    const show = born.length > cap ? born.slice(0, cap - 1) : born;
    const rows = show.length > per ? [show.slice(0, per), show.slice(per)] : [show];
    const sw = 46; const rg = 40;
    const top = ty + lines.length * 15 + 8; const bot = y + K * R - 8;
    const y0 = (top + bot) / 2 - ((rows.length - 1) * rg) / 2;
    rows.forEach((row, ri) => row.forEach((n, j) => { spots[n] = { x: x + (j - (row.length - 1) / 2) * sw, y: y0 + ri * rg, size: 30 }; }));
    if (show.length < born.length) {
      const last = rows[rows.length - 1]!;
      const px = x + ((last.length + 1) / 2) * sw - sw / 2 + 4; const py = y0 + (rows.length - 1) * rg;
      extra.push(<text key={`more-${c.id}`} x={px} y={py + 4} className="fill-ink-secondary text-[12px]" textAnchor="middle">+{born.length - show.length}</text>);
    }
    const f = c.total ? c.done / c.total : 0;
    return (
      <g key={c.id}>
        <path d={hexPath(x, y, R, 0)} className={cn("stroke-hairline", f >= 1 ? "fill-success/[0.07]" : "fill-card")} strokeWidth={1.2}>
          <title>{`${c.title} · ${c.done}/${c.total}${c.bees.length ? ` · ${c.bees.slice(0, 6).map((n) => `@${n}`).join(", ")}` : ""}`}</title>
        </path>
        {f > 0 && <path d={hexPath(x, y, R - 2, -120)} pathLength={1} strokeDasharray={`${Math.min(1, f).toFixed(3)} 1`} fill="none" strokeWidth={3} className="stroke-success" />}
        {lines.map((l, j) => <text key={j} x={x} y={ty + j * 15} textAnchor="middle" className="fill-ink text-[13px] font-semibold">{l}</text>)}
        <text x={x} y={ty + lines.length * 15} textAnchor="middle" className="fill-ink-tertiary text-[12px] tabular-nums">{c.done}/{c.total}</text>
      </g>
    );
  });

  const waits: React.ReactNode[] = [];
  for (const [n, s] of Object.entries(hs.st)) {
    if (s.st !== "wait" || !s.who || !spots[n] || !spots[s.who]) continue;
    const d = curve(spots[n]!, spots[s.who]!);
    if (d) waits.push(<path key={`w-${n}`} d={d} fill="none" strokeWidth={1.6} strokeDasharray="5 4" markerEnd="url(#hv-arrow)" className="stroke-warning" />);
  }
  const beam = hs.beam;
  const beams = beam && spots[beam.a] ? beam.to.filter((n) => n !== "*" && spots[n]).map((n) => {
    const d = curve(spots[beam.a]!, spots[n]!);
    return d ? (
      <g key={`b-${beam.s}-${n}`}>
        <path d={d} fill="none" strokeWidth={1.8} className="stroke-accent/70" />
        <circle r={3} className="fill-accent">
          <animateMotion dur="0.7s" fill="freeze" path={d} />
        </circle>
      </g>
    ) : null;
  }) : [];

  return (
    <div className="relative mx-auto w-full" style={{ maxWidth: box.w }}>
      <svg viewBox={`0 0 ${box.w} ${box.h}`} className="block h-auto w-full" role="img" aria-label="蜂巢">
        <defs>
          <marker id="hv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10Z" className="fill-warning" />
          </marker>
        </defs>
        <path d={hexPath(ox, oy, R, 0)} className="fill-card stroke-hairline" strokeWidth={1.2} />
        {allDone > 0 && <path d={hexPath(ox, oy, R - 2, -120)} pathLength={1} strokeDasharray={`${(allDone / (allTot || 1)).toFixed(3)} 1`} fill="none" strokeWidth={3} className="stroke-success" />}
        <text x={ox} y={oy + R * 0.44} textAnchor="middle" className="fill-ink text-[13px] font-semibold">协调器</text>
        <text x={ox} y={oy + R * 0.44 + 15} textAnchor="middle" className="fill-ink-tertiary text-[12px] tabular-nums">{allDone}/{allTot} 已完成</text>
        {cellEls}
        {extra}
        {waits}
        {beams}
      </svg>
      <div className="pointer-events-none absolute inset-0">
        {Object.entries(spots).map(([n, spot]) => <Bee key={n} name={n} spot={spot} st={hs.st[n]?.st ?? "idle"} box={box} />)}
      </div>
    </div>
  );
}

/** Who @mentions whom: members on an ellipse, one line per sender → receiver pair, thicker the more posts. */
function MentionMap({ model, posts, hs }: { model: SwarmModel; posts: SwarmPost[]; hs: HiveStates }) {
  const W = 760;
  const edges = new Map<string, number>();
  const seen = new Set(["coordinator"]);
  for (const p of posts) {
    seen.add(p.a);
    for (const n of p.to) if (n !== "*" && model.members[n]) { seen.add(n); edges.set(`${p.a}>${n}`, (edges.get(`${p.a}>${n}`) ?? 0) + 1); }
  }
  // The coordinator at the top, so worker-to-worker lines are chords rather than running through it.
  const nodes = ["coordinator", ...Object.keys(model.members).filter((n) => n !== "coordinator" && seen.has(n))];
  const n = nodes.length;
  const ry = n <= 2 ? 60 : Math.min(240, Math.max(110, n * 16)); const rx = W / 2 - 90;
  const cx = W / 2; const cy = ry + 40; const H = cy + ry + 40;
  const pos = new Map(nodes.map((id, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [id, { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a), size: 26 }] as const;
  }));
  const max = Math.max(1, ...edges.values());
  const beam = hs.beam;
  return (
    <div className="relative mx-auto w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="提及">
        {[...edges].map(([k, count]) => {
          const [from, to] = k.split(">") as [string, string];
          const d = curve(pos.get(from)!, pos.get(to)!);
          const hot = beam && beam.a === from && beam.to.includes(to);
          return d ? <path key={k} d={d} fill="none" strokeWidth={1 + (3 * count) / max} className={hot ? "stroke-accent" : "stroke-ink/15"}><title>{`@${from} → @${to} · ${count}`}</title></path> : null;
        })}
        {nodes.map((id) => {
          const p = pos.get(id)!;
          return <text key={id} x={p.x} y={p.y + 26} textAnchor="middle" className="fill-ink-secondary text-[12px]">@{id}</text>;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0">
        {nodes.map((id) => <Bee key={id} name={id} spot={pos.get(id)!} st={hs.st[id]?.st ?? "idle"} box={{ w: W, h: H }} />)}
      </div>
    </div>
  );
}

const SELECT = "h-8 rounded-lg border border-hairline bg-card px-2 text-[13px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-focus";

export function AgySwarmGraph({ swarm, model }: { swarm: AgySwarmSnapshot; model: SwarmModel }) {
  const posts = model.posts;
  const [view, setView] = useState<"hive" | "mentions">("hive");
  const [idx, setIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [timing, setTiming] = useState<"even" | "real">("even");
  const [speed, setSpeed] = useState(1);
  const total = posts.length;
  const upto = idx ?? total;
  const threadOrder = useMemo(() => [...swarm.threads.map((t) => t.id), "t-other"], [swarm.threads]);
  const hs = useMemo(() => hiveStates(model, idx), [model, idx]);

  useEffect(() => {
    if (!playing || idx === null) return;
    if (idx >= total) { setPlaying(false); return; }
    const timer = setTimeout(() => setIdx(idx + 1), idx === 0 ? 300 : replayDelay(posts, idx, timing, speed));
    return () => clearTimeout(timer);
  }, [playing, idx, total, posts, timing, speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, select, textarea")) return;
      if (e.key === "ArrowLeft") { setPlaying(false); setIdx((i) => Math.max(0, (i ?? total) - 1)); }
      else if (e.key === "ArrowRight") setIdx((i) => (i === null ? null : Math.min(total, i + 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total]);

  const toggle = () => {
    if (playing) { setPlaying(false); return; }
    if (!total) return;
    if (idx === null || idx >= total) setIdx(0);
    setPlaying(true);
  };
  const seek = (next: number) => { setPlaying(false); setIdx(Math.max(0, Math.min(total, next))); };
  const current = idx !== null && idx > 0 ? posts[idx - 1] : null;
  const message = current ? swarm.messages.find((m) => m.seq === current.s) : null;
  const t0 = posts[0]?.t ?? 0;
  const label = idx === null
    ? <><b className="font-semibold text-ink">{swarm.events.length} 条动态</b>{total > 1 ? ` over ${formatDuration((posts.at(-1)?.t ?? t0) - t0)}` : ""}</>
    : <><b className="font-semibold text-ink">{idx}</b> / {total}{current ? ` · #${current.s} (+${formatDuration(current.t - t0)})` : ""}</>;
  const shown = view === "mentions" ? posts.slice(0, upto) : posts;

  return (
    <div className="mx-auto w-full max-w-[792px] px-4 pb-10 pt-4">
      <div className="flex items-center justify-between gap-3">
        <div role="radiogroup" aria-label="图谱视图" className="flex rounded-lg bg-ink/[0.05] p-0.5 text-[13px]">
          {([["hive", "蜂巢", "以蜂巢格展示线程及各成员工作位置"], ["mentions", "提及", "展示成员间的 @mention 协作关系"]] as const).map(([id, text, title]) => (
            <button key={id} type="button" role="radio" aria-checked={view === id} title={title} onClick={() => setView(id)} className={cn("h-7 rounded-md px-3", view === id ? "bg-card font-medium text-ink shadow-sm" : "text-ink-secondary hover:text-ink")}>{text}</button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="回放节奏" value={timing} onChange={(e) => setTiming(e.target.value as "even" | "real")} className={SELECT}>
            <option value="even">均匀节奏</option>
            <option value="real">真实时间间隔</option>
          </select>
          <select aria-label="回放速度" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className={SELECT}>
            {[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-hairline bg-card p-4">
        {view === "hive"
          ? <HiveMap model={model} threadOrder={threadOrder} hs={hs} live={idx === null} />
          : <MentionMap model={model} posts={shown} hs={hs} />}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[12.5px] text-ink-secondary">
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="size-2.5 rounded-sm border-2 border-success" />已完成任务</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="size-2 rounded-full bg-accent" />刚发送的消息</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="w-4 border-t-2 border-dashed border-warning" />等待中</span>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2" aria-label="回放">
        <button type="button" onClick={() => seek(0)} disabled={idx === 0} aria-label="跳至开头" title="跳至开头" className="ui-icon-button size-8 min-h-0 rounded-lg disabled:opacity-40"><SkipBack size={15} aria-hidden="true" /></button>
        <button type="button" onClick={() => seek(upto - 1)} disabled={upto <= 0} aria-label="上一条动态" title="上一条动态 (←)" className="ui-icon-button size-8 min-h-0 rounded-lg disabled:opacity-40"><ChevronLeft size={16} aria-hidden="true" /></button>
        <button type="button" onClick={toggle} aria-label={playing ? "暂停回放" : "播放回放"} title={playing ? "暂停回放" : "播放回放"} className="flex size-9 items-center justify-center rounded-full bg-ink text-app hover:opacity-90">
          {playing ? <Pause size={15} aria-hidden="true" fill="currentColor" /> : <Play size={15} aria-hidden="true" fill="currentColor" className="ms-0.5" />}
        </button>
        <button type="button" onClick={() => seek(upto + 1)} disabled={idx === null || upto >= total} aria-label="下一条动态" title="下一条动态 (→)" className="ui-icon-button size-8 min-h-0 rounded-lg disabled:opacity-40"><ChevronRight size={16} aria-hidden="true" /></button>
        <input
          type="range" min={0} max={total} value={upto} aria-label="回放进度"
          onChange={(e) => seek(Number(e.target.value))}
          className="mx-2 h-1 min-w-0 flex-1 cursor-pointer accent-[var(--color-ink)]"
        />
        <button type="button" onClick={() => { setPlaying(false); setIdx(null); }} aria-pressed={idx === null} title="显示全部并实时跟随" className={cn("h-7 rounded-full px-2.5 text-[12.5px]", idx === null ? "bg-success/15 text-success" : "text-ink-secondary hover:text-ink")}>实时</button>
      </div>
      <div className="mt-1.5 text-[12.5px] tabular-nums text-ink-tertiary">{label}</div>

      {current && (
        <div className="mt-3 rounded-xl border border-hairline bg-card px-4 py-3">
          <div className="flex items-baseline gap-2 text-[13.5px]">
            <b className="font-semibold">@{message?.agent ?? current.a}</b>
            {current.to.length > 0 && <span className="flex items-baseline gap-1.5 text-ink-tertiary"><ArrowRight size={12} aria-hidden="true" className="self-center" />{current.to.map((n) => <span key={n}>@{n === "*" ? "all" : n}</span>)}</span>}
            <span className="ms-auto font-mono text-[12px] text-ink-tertiary">#{current.s}</span>
          </div>
          {message && <p dir="auto" className="mt-1 line-clamp-4 whitespace-pre-wrap text-[13.5px] leading-5 text-ink-secondary">{message.text}</p>}
        </div>
      )}
    </div>
  );
}
