import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowRight, Check, ChevronDown, ListFilter, Search, X } from "lucide-react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { AgySwarmGraph } from "@/components/herdr/AgySwarmGraph";
import { SwarmBeeTile } from "@/components/herdr/SwarmBee";
import {
  buildSwarmModel, clipWords, memberGroups, memberLine, postTimeMs, shortModel, stripLeadingMentions, taskState, threadLabel,
  type SwarmMemberView, type SwarmModel, type TaskState, type ThreadRow,
} from "@/lib/agy-swarm-model";
import { cn } from "@/lib/cn";
import { failureText } from "@/lib/failure-text";
import { t } from "@/lib/i18n";
import { backgroundRead } from "@/lib/background-reads";
import type { AgySwarmMessage, AgySwarmSnapshot } from "../../../shared/external-agents";

type SwarmTab = "overview" | "board" | "members" | "graph";

/** Antigravity polls its swarm pane every 1.5 s; the board is a local file, so a few seconds keeps it live. */
const POLL_MS = 3_000;

export function formatSwarmClock(ms: number, now = new Date()): string {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

const STATE_DOT: Record<string, string> = {
  done: "bg-success", running: "bg-accent", waiting: "bg-warning", queued: "bg-ink/25", blocked: "bg-warning",
};

export function AgySwarmView({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const [tab, setTab] = useState<SwarmTab>("overview");
  const [swarm, setSwarm] = useState<AgySwarmSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const next = await backgroundRead<AgySwarmSnapshot>(`/api/external-agents/${encodeURIComponent(agentId)}/swarm`);
        if (!alive) return;
        setSwarm(next);
        setError(null);
      } catch (err) {
        if (alive) setError(failureText(err));
      }
      if (alive) timer = setTimeout(() => void load(), POLL_MS);
    };
    void load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [agentId]);

  const model = useMemo(() => (swarm ? buildSwarmModel(swarm) : null), [swarm]);
  const liveCount = model ? Object.values(model.members).filter((x) => !x.killed).length : undefined;
  const tabs: Array<{ id: SwarmTab; label: string; count?: number }> = [
    { id: "overview", label: "概览" },
    { id: "board", label: "看板", count: swarm?.events.length },
    { id: "members", label: "成员", count: liveCount },
    { id: "graph", label: "关系图" },
  ];

  return (
    <section data-testid="agy-swarm-view" aria-label="蜂群" className="flex min-h-0 min-w-0 flex-1 flex-col bg-app text-ink">
      <div className="shrink-0 border-b border-hairline">
        <div className="mx-auto flex w-full max-w-[792px] items-center justify-between gap-3 px-4 pt-3">
          <h2 dir="auto" className="min-w-0 truncate text-[16px] font-semibold leading-6">{model?.title ?? "蜂群"}</h2>
          <div className="flex shrink-0 items-center gap-2">
            {model && !model.finished && (
              <span className="flex items-center gap-1.5 text-[13px] text-ink-secondary">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />实时
              </span>
            )}
            <button type="button" onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className="ui-icon-button size-7 min-h-0 rounded-md p-1">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div role="tablist" aria-label="蜂群" className="mx-auto flex w-full max-w-[792px] items-center gap-6 px-4">
          {tabs.map((item) => (
            <button
              key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}
              className={cn("-mb-px flex h-10 items-center gap-1.5 border-b-2 text-[14px] transition-colors", tab === item.id ? "border-ink font-medium text-ink" : "border-transparent text-ink-secondary hover:text-ink")}
            >
              {item.label}
              {item.count !== undefined && <span className="text-[13px] tabular-nums text-ink-tertiary">{item.count}</span>}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="mx-auto mt-3 flex w-full max-w-[760px] items-center gap-1.5 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">
          <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{error}</span>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!swarm && !error && (
          <div role="status" className="py-12 text-center text-[13px] text-ink-tertiary">{t("externalAgents.swarm.loading")}</div>
        )}
        {swarm && model && (
          tab === "overview" ? <SwarmOverview model={model} />
            : tab === "board" ? <SwarmBoard swarm={swarm} model={model} />
              : tab === "members" ? <SwarmMembers model={model} />
                : <AgySwarmGraph swarm={swarm} model={model} />
        )}
      </div>
    </section>
  );
}

const COLUMN = "mx-auto w-full max-w-[792px] px-4";

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-3 mt-8 text-[15px] font-semibold leading-5">{children}</h3>;
}

function ProgressRing({ totals }: { totals: Record<TaskState, number> }) {
  const sum = totals.done + totals.running + totals.blocked + totals.queued;
  if (sum > 0 && totals.done === sum) {
    return <span aria-hidden="true" className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-success/20 text-success"><Check size={13} strokeWidth={2.5} /></span>;
  }
  const C = 2 * Math.PI * 8;
  let off = 0;
  const segs = (["done", "running", "blocked"] as const).map((k) => {
    if (!totals[k]) return null;
    const len = (totals[k] / (sum || 1)) * C;
    const el = <circle key={k} cx="11" cy="11" r="8" fill="none" strokeWidth="2.6" stroke={k === "done" ? "var(--color-success)" : k === "running" ? "var(--color-accent)" : "var(--color-warning)"} strokeDasharray={`${len} ${C}`} strokeDashoffset={-off} transform="rotate(-90 11 11)" />;
    off += len;
    return el;
  });
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="shrink-0">
      <circle cx="11" cy="11" r="8" fill="none" strokeWidth="2.6" className="stroke-ink/10" />{segs}
    </svg>
  );
}

function MiniBar({ n }: { n: Record<TaskState, number> }) {
  return (
    <span aria-hidden="true" className="flex h-1 w-9 overflow-hidden rounded-full bg-ink/10">
      {(["done", "running", "blocked", "queued"] as const).map((k) => n[k] ? <i key={k} style={{ flex: n[k] }} className={cn("block h-full", k === "done" ? "bg-success" : k === "running" ? "bg-accent" : k === "blocked" ? "bg-warning" : "bg-ink/20")} /> : null)}
    </span>
  );
}

function TaskMark({ state }: { state: TaskState }) {
  if (state === "done") return <Check size={12} aria-label="已完成" className="shrink-0 text-success" strokeWidth={2.5} />;
  return <span aria-label={state} className={cn("size-2 shrink-0 rounded-full", state === "running" ? "bg-accent" : state === "blocked" ? "bg-warning" : "border border-ink/30")} />;
}

function OwnerChips({ owners, model }: { owners: string[]; model: SwarmModel }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {owners.slice(0, 2).map((n) => {
        const m = model.members[n];
        return (
          <span key={n} title={`@${n}`} className="flex h-6 items-center gap-1 rounded-full bg-ink/[0.05] pe-2 ps-0.5 text-[12px] text-ink-secondary">
            <SwarmBeeTile name={n} size={20} beeSize={15} landed={model.finished || !m || m.killed || m.status !== "working"} className="rounded-full" />
            <span className="max-w-[120px] truncate">{n}</span>
          </span>
        );
      })}
    </span>
  );
}

export function SwarmOverview({ model }: { model: SwarmModel }) {
  const [doneOpen, setDoneOpen] = useState(false);
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  const [who, setWho] = useState<string | null>(null);
  const filtered = (rows: ThreadRow[]) => (who ? rows.map((r) => ({ ...r, ws: r.ws.filter((w) => w.owners.includes(who)) })).filter((r) => r.ws.length) : rows);
  const threads = filtered(model.threads);
  const allWs = threads.flatMap((r) => r.ws);
  const totals: Record<TaskState, number> = { done: 0, running: 0, blocked: 0, queued: 0 };
  allWs.forEach((w) => { totals[taskState(w, model.members)]++; });
  const total = totals.done + totals.running + totals.blocked + totals.queued;
  const doneWs = allWs.filter((w) => taskState(w, model.members) === "done").sort((a, b) => b.seq - a.seq);
  const running = model.finished ? [] : allWs.filter((w) => ["running", "blocked"].includes(taskState(w, model.members)));
  const lead = model.members.coordinator!;
  const crew = Object.values(model.members).filter((x) => x.key !== "coordinator" && !x.killed)
    .sort((a, b) => ({ waiting_on: 2, working: 1, parked: 3 }[a.status] - { waiting_on: 2, working: 1, parked: 3 }[b.status]));
  const shown = crew.length > 6 ? crew.slice(0, 5) : crew;

  return (
    <div className={cn(COLUMN, "pb-10 pt-6")}>
      {model.goal?.title && (
        <section className="rounded-2xl border border-hairline bg-card px-5 py-4">
          <div className="text-[12px] font-medium text-ink-tertiary">目标</div>
          <b dir="auto" className="mt-1 block text-[17px] font-semibold leading-6">{model.goal.title}</b>
          {model.goal.line && <p dir="auto" className="mt-1.5 text-[14px] leading-5 text-ink-secondary">{model.goal.line}</p>}
        </section>
      )}

      {running.length > 0 && (
        <section className="mt-4 rounded-2xl border border-hairline bg-card px-5 py-4">
          <div className="flex items-center gap-2 text-[14px]"><span className="size-2 rounded-full bg-accent" aria-hidden="true" /><b className="font-semibold">正在运行</b><em className="not-italic tabular-nums text-ink-tertiary">{running.length}</em></div>
          <ul className="mt-3 flex flex-col gap-2.5">
            {running.map((w) => (
              <li key={w.id} className="flex items-start gap-2.5">
                <TaskMark state={taskState(w, model.members)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><b dir="auto" className="min-w-0 flex-1 truncate text-[14px] font-medium">{clipWords(w.title, 14)}</b><OwnerChips owners={w.owners} model={model} /></div>
                  <p dir="auto" className="mt-0.5 truncate text-[13px] text-ink-secondary">{model.members[w.owners[0]!]?.now}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-4 rounded-2xl border border-hairline bg-card">
        <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen((v) => !v)} className="flex w-full items-center gap-3 px-5 py-3.5 text-start">
          <ProgressRing totals={totals} />
          <span className="min-w-0 flex-1 text-[15px]"><b className="font-semibold tabular-nums">{totals.done} / {total}</b> 项任务已完成</span>
          <ChevronDown size={16} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform", doneOpen && "rotate-180")} />
        </button>
        {doneOpen && (
          <div className="border-t border-hairline px-5 py-3">
            {doneWs.length ? (
              <ul className="flex flex-col gap-2">
                {doneWs.map((w) => (
                  <li key={w.id} className="flex items-center gap-2.5">
                    <TaskMark state="done" />
                    <b dir="auto" className="min-w-0 flex-1 truncate text-[14px] font-medium">{clipWords(w.title, 14)}</b>
                    <OwnerChips owners={w.owners} model={model} />
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-ink-tertiary">暂未完成任何任务。</p>}
          </div>
        )}
      </section>

      <SectionHeading>线程</SectionHeading>
      <div className="flex flex-col gap-3">
        {threads.map((r) => {
          const open = openThreads[r.id] ?? r.state === "waiting";
          const sum = r.n.done + r.n.running + r.n.blocked + r.n.queued;
          const order: Record<TaskState, number> = { blocked: 0, running: 1, queued: 2, done: 3 };
          return (
            <section key={r.id} className="rounded-2xl border border-hairline bg-card">
              <button type="button" aria-expanded={open} onClick={() => setOpenThreads((s) => ({ ...s, [r.id]: !open }))} className="flex w-full items-center gap-2.5 px-5 pb-1.5 pt-4 text-start">
                <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", STATE_DOT[r.state])} />
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <b dir="auto" className="truncate text-[15px] font-semibold">{r.title}</b>
                  <em className="shrink-0 text-[13px] not-italic text-ink-tertiary">{threadLabel(r)}</em>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[13px] tabular-nums text-ink-secondary"><MiniBar n={r.n} />{r.n.done}/{sum}</span>
                <ChevronDown size={16} aria-hidden="true" className={cn("shrink-0 -rotate-90 text-ink-tertiary transition-transform", open && "rotate-0")} />
              </button>
              {r.goal ? <p dir="auto" className="px-5 pb-4 ps-[42px] text-[14px] leading-5 text-ink-secondary">{r.goal}</p> : <div className="pb-2.5" />}
              {open && (
                <ul className="flex flex-col gap-2 border-t border-hairline px-5 py-3">
                  {[...r.ws].sort((a, b) => order[taskState(a, model.members)] - order[taskState(b, model.members)]).map((w) => {
                    const st = taskState(w, model.members);
                    const waiting = st === "blocked" ? model.members[w.owners[0]!]?.waitingOn : undefined;
                    return (
                      <li key={w.id} className="flex items-center gap-2.5">
                        <TaskMark state={st} />
                        <span dir="auto" className="min-w-0 flex-1 truncate text-[14px]">
                          {clipWords(w.title, 14)}
                          {waiting && <span className="ms-2 text-[12px] text-warning">等待 @{waiting}</span>}
                        </span>
                        <OwnerChips owners={w.owners} model={model} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <SectionHeading>团队成员</SectionHeading>
      <div className="flex items-center gap-4 rounded-2xl border border-hairline bg-card p-3.5">
        <SwarmBeeTile name="coordinator" size={100} beeSize={64} landed={model.finished || lead.status !== "working"} />
        <div className="min-w-0">
          <b className="text-[16px] font-semibold">协调器</b>
          <p dir="auto" className="mt-1 truncate text-[14px] text-ink-secondary">{memberLine(lead)}</p>
        </div>
      </div>
      {crew.length > 0 && (
        <div role="group" aria-label="按成员筛选" className="mt-3 flex flex-wrap gap-2">
          <CrewButton label="全部" pressed={!who} onClick={() => setWho(null)} title="全部成员">
            <span className="flex size-16 items-center justify-center rounded-xl border-2 border-ink/80 bg-card">
              <span className="relative block size-11">
                {crew.slice(0, 3).map((x, i) => (
                  <span key={x.key} className="absolute" style={{ left: [0, 18, 9][i], top: [2, 0, 18][i] }}>
                    <SwarmBeeTile name={x.key} size={0} beeSize={22} className="!size-auto !bg-transparent" landed={model.finished} />
                  </span>
                ))}
              </span>
            </span>
          </CrewButton>
          {shown.map((x) => (
            <CrewButton key={x.key} label={`@${x.key}`} pressed={who === x.key} onClick={() => setWho(who === x.key ? null : x.key)} title={`${x.key}: ${memberLine(x)}`}>
              <SwarmBeeTile name={x.key} size={64} beeSize={40} landed={model.finished || x.status !== "working"} className={cn(who === x.key && "ring-2 ring-ink/80")} />
            </CrewButton>
          ))}
          {crew.length > shown.length && (
            <span className="flex w-16 flex-col items-center gap-1">
              <span className="flex size-16 items-center justify-center rounded-xl bg-ink/[0.05] text-[14px] text-ink-secondary">+{crew.length - shown.length}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function CrewButton({ label, pressed, onClick, title, children }: { label: string; pressed: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} title={title} className="flex w-[68px] flex-col items-center gap-1 rounded-xl text-[13px] text-ink-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      {children}
      <span className={cn("w-full truncate text-center", pressed && "text-ink")}>{label}</span>
    </button>
  );
}

function SearchField({ value, onChange, placeholder, children }: { value: string; onChange: (v: string) => void; placeholder: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <label className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-ink/[0.045] px-4 text-ink-tertiary">
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-tertiary focus:outline-none" />
      </label>
      {children}
    </div>
  );
}

function BoardPost({ m, model }: { m: AgySwarmMessage; model: SwarmModel }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const key = m.agent === model.lead ? "coordinator" : m.agent;
  const targets = m.to.filter((n) => n !== m.agent);
  const text = targets.length || m.all ? stripLeadingMentions(m.text) : m.text;
  useLayoutEffect(() => {
    const el = body.current;
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 4);
  }, [text, open]);
  const ms = postTimeMs(m.time);
  return (
    <article data-seq={m.seq} className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-3.5 py-4">
      <SwarmBeeTile name={key} size={44} beeSize={28} landed />
      <div className="min-w-0">
        <header className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[15px]">
            <b className="font-semibold">@{m.agent}</b>
            {(targets.length > 0 || m.all) && (
              <span className="flex min-w-0 items-baseline gap-1.5 text-ink-tertiary">
                <ArrowRight size={12} aria-hidden="true" className="shrink-0 self-center" />
                {[...targets, ...(m.all ? ["all"] : [])].map((n) => <span key={n}>@{n}</span>)}
              </span>
            )}
          </span>
          <time title={m.time} className="shrink-0 font-mono text-[13px] tabular-nums text-ink-tertiary">#{m.seq} · {formatSwarmClock(ms)}</time>
        </header>
        <div ref={body} className={cn("relative mt-1 text-[15px] leading-6", !open && "max-h-[168px] overflow-hidden", !open && overflows && "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]")}>
          <ChatMarkdown text={text} />
        </div>
        {(overflows || open) && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="mt-1 text-[13px] text-accent-text hover:underline">{open ? "显示更少" : "显示更多"}</button>
        )}
      </div>
    </article>
  );
}

export function SwarmBoard({ swarm, model }: { swarm: AgySwarmSnapshot; model: SwarmModel }) {
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [only, setOnly] = useState<ReadonlySet<string>>(() => new Set());
  const end = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const visible = swarm.messages.filter((m) => (!only.size || only.has(m.agent) || m.to.some((n) => only.has(n)))
    && (!needle || m.text.toLowerCase().includes(needle) || m.agent.toLowerCase().includes(needle)));
  const lastSeq = swarm.messages.at(-1)?.seq;
  // The board reads like a chat: newest at the bottom, scrolled there when it opens and as posts land.
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lastSeq]);
  const names = swarm.members.filter((m) => m.role !== "monitor").map((m) => m.name);
  return (
    <div className={cn(COLUMN, "pb-6")}>
      <div className="sticky top-0 z-10 bg-app pb-2 pt-4">
        <SearchField value={query} onChange={setQuery} placeholder="搜索">
          <button type="button" aria-pressed={filtersOpen || only.size > 0} onClick={() => setFiltersOpen((v) => !v)} title="筛选" aria-label="筛选" className={cn("ui-icon-button size-9 min-h-0 rounded-lg", only.size > 0 && "text-accent-text")}>
            <ListFilter size={17} aria-hidden="true" />
          </button>
        </SearchField>
        {filtersOpen && (
          <div role="group" aria-label="按成员筛选" className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {names.map((n) => {
              const on = only.has(n);
              return (
                <button key={n} type="button" aria-pressed={on} onClick={() => setOnly((s) => { const next = new Set(s); if (on) next.delete(n); else next.add(n); return next; })} className={cn("flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[13px]", on ? "border-ink/60 text-ink" : "border-hairline text-ink-secondary")}>
                  @{n}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {swarm.events.length > swarm.messages.length && !needle && !only.size && (
        <p className="py-3 text-center text-[13px] text-ink-tertiary">更早的 {swarm.events.length - swarm.messages.length} 条动态未显示</p>
      )}
      {visible.length === 0 ? <p className="py-10 text-center text-[14px] text-ink-tertiary">暂无动态</p> : visible.map((m) => <BoardPost key={m.seq} m={m} model={model} />)}
      <div ref={end} />
    </div>
  );
}

function MemberRow({ x, model }: { x: SwarmMemberView; model: SwarmModel }) {
  const coord = x.key === "coordinator";
  const st = model.finished || x.killed ? "parked" : x.status;
  const meta = [shortModel(x.model), x.last ? `#${x.last.seq}` : x.posts ? `${x.posts} 条动态` : ""].filter(Boolean).join(" · ");
  const tag = coord ? (st === "working" ? "协调器 · 工作中" : "协调器")
    : x.killed ? (x.title || "已停用")
      : st === "working" ? "正在工作"
        : st === "waiting_on" && x.waitingOn ? `等待 @${x.waitingOn}` : x.title;
  return (
    <article className="flex gap-3.5 py-3.5">
      <SwarmBeeTile name={x.key} size={60} beeSize={38} landed={st !== "working"} dim={x.killed}>
        {(st === "working" || st === "waiting_on") && <i aria-hidden="true" className={cn("absolute -end-0.5 -top-0.5 size-2.5 rounded-full ring-2 ring-app", st === "working" ? "bg-accent" : "bg-warning")} />}
      </SwarmBeeTile>
      <div className="min-w-0 flex-1">
        <header className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2">
            <b className="shrink-0 text-[15px] font-semibold">@{coord ? "coordinator" : x.key}</b>
            {tag && <span dir="auto" className={cn("truncate text-[14px]", st === "working" ? "text-accent-text" : st === "waiting_on" ? "text-warning" : "text-ink-secondary")}>{tag}</span>}
          </span>
          {meta && <span className="shrink-0 font-mono text-[13px] text-ink-tertiary">{meta}</span>}
        </header>
        {!coord && !x.killed && st !== "parked" && x.title && <div dir="auto" className="truncate text-[13px] text-ink-secondary">{x.title}</div>}
        {x.now && <p dir="auto" className="mt-1 line-clamp-2 text-[14px] leading-5 text-ink-secondary">{x.now}</p>}
      </div>
    </article>
  );
}

export function SwarmMembers({ model }: { model: SwarmModel }) {
  const [query, setQuery] = useState("");
  const [retiredOpen, setRetiredOpen] = useState(false);
  const groups = memberGroups(model);
  const needle = query.trim().toLowerCase();
  const match = (x: SwarmMemberView) => !needle || `${x.key} ${x.title} ${x.model} ${x.now}`.toLowerCase().includes(needle);
  const group = (label: string, list: SwarmMemberView[]) => {
    const shown = list.filter(match);
    return shown.length ? (
      <section className="border-t border-hairline pt-4">
        <h3 className="flex items-baseline gap-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-ink-secondary">{label}<em className="not-italic tabular-nums text-ink-tertiary">{shown.length}</em></h3>
        <div className="divide-y divide-hairline/60">{shown.map((x) => <MemberRow key={x.key} x={x} model={model} />)}</div>
      </section>
    ) : null;
  };
  const retired = groups.retired.filter(match);
  return (
    <div className={cn(COLUMN, "pb-10 pt-4")}>
      <SearchField value={query} onChange={setQuery} placeholder="搜索成员" />
      <div className="mt-3 flex flex-col gap-3">
        {match(model.members.coordinator!) && <MemberRow x={model.members.coordinator!} model={model} />}
        {group("活跃", groups.active)}
        {group(t(model.finished ? "externalAgents.swarm.team" : "externalAgents.swarm.standingBy"), groups.standby)}
        {retired.length > 0 && (
          <section className="border-t border-hairline pt-3">
            <button type="button" aria-expanded={retiredOpen} onClick={() => setRetiredOpen((v) => !v)} className="flex w-full items-center gap-2 py-1 text-start text-[14px] text-ink-secondary">
              <span>已停用</span><em className="not-italic tabular-nums text-ink-tertiary">{retired.length}</em>
              <ChevronDown size={16} aria-hidden="true" className={cn("ms-auto text-ink-tertiary transition-transform", retiredOpen && "rotate-180")} />
            </button>
            {retiredOpen && <div className="divide-y divide-hairline/60">{retired.map((x) => <MemberRow key={x.key} x={x} model={model} />)}</div>}
          </section>
        )}
      </div>
    </div>
  );
}
