import { useEffect, useState } from "react";
import { AlertCircle, Check, X } from "lucide-react";
import { AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { AgySwarmMember, AgySwarmSnapshot } from "../../../shared/external-agents";

type SwarmTab = "overview" | "board" | "members";

const LIVE_POLL_MS = 5_000;

export interface SwarmProgressGroup {
  id: string;
  title: string;
  members: AgySwarmMember[];
  done: number;
}

/** What the overview counts, as Antigravity's swarm view does: workers only, the monitor left out. */
export function summarizeSwarm(swarm: AgySwarmSnapshot): {
  workers: AgySwarmMember[]; done: number; running: number; groups: SwarmProgressGroup[];
} {
  const workers = swarm.members.filter((m) => m.role === "worker");
  const byName = new Map(workers.map((m) => [m.name, m]));
  const placed = new Set<string>();
  const groups: SwarmProgressGroup[] = [];
  for (const thread of swarm.threads) {
    const members = thread.members.map((name) => byName.get(name)).filter((m): m is AgySwarmMember => Boolean(m));
    members.forEach((m) => placed.add(m.name));
    if (members.length) groups.push({ id: thread.id, title: thread.title, members, done: members.filter((m) => m.done).length });
  }
  const others = workers.filter((m) => !placed.has(m.name));
  if (others.length) groups.push({ id: "other", title: "其他", members: others, done: others.filter((m) => m.done).length });
  return {
    workers,
    done: workers.filter((m) => m.done).length,
    running: swarm.members.filter((m) => m.role !== "coordinator" && m.phase === "running").length,
    groups,
  };
}

function memberStatusLabel(member: AgySwarmMember): string {
  if (member.done) return "已完成";
  if (member.phase === "running") return "运行中";
  if (member.phase === "killed") return "已停止";
  return "等待中";
}

function MemberMark({ member }: { member: AgySwarmMember }) {
  if (member.done) return <Check size={12} aria-hidden="true" className="shrink-0 text-success" />;
  if (member.phase === "running") return <AgentStatusRing attention="working" size={12} className="shrink-0" />;
  return <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-ink/20" />;
}

export function AgySwarmPanel({ agentId, live, onClose }: { agentId: string; live: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<SwarmTab>("overview");
  const [swarm, setSwarm] = useState<AgySwarmSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const next = await api<AgySwarmSnapshot>(`/api/external-agents/${encodeURIComponent(agentId)}/swarm`, { background: true });
        if (!alive) return;
        setSwarm(next);
        setError(null);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : t("files.failed"));
      }
      if (alive && live) timer = setTimeout(() => void load(), LIVE_POLL_MS);
    };
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [agentId, live]);

  const summary = swarm ? summarizeSwarm(swarm) : null;
  const tabs: Array<{ id: SwarmTab; label: string; count?: number }> = [
    { id: "overview", label: "概览" },
    { id: "board", label: "看板", count: swarm?.boardTotal },
    { id: "members", label: "成员", count: summary?.running },
  ];

  return (
    <aside data-testid="agy-swarm-panel" aria-label="蜂群" className="flex h-full w-[420px] max-w-[50vw] shrink-0 flex-col border-s border-edge bg-panel text-ink animate-panel-beside-in motion-reduce:animate-none">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-hairline px-3">
        <span dir="auto" className="min-w-0 truncate text-[13px] font-semibold leading-[18px]">{swarm?.title ?? "蜂群"}</span>
        <div className="flex shrink-0 items-center gap-2">
          {live && (
            <span className="flex items-center gap-1 text-[11.5px] text-ink-secondary">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
              实时
            </span>
          )}
          <button type="button" onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className="ui-icon-button size-7 min-h-0 rounded-md p-1">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div role="tablist" aria-label="蜂群" className="flex shrink-0 items-center gap-4 border-b border-hairline px-3">
        {tabs.map((item) => (
          <button
            key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}
            className={cn("-mb-px flex h-9 items-center gap-1 border-b-2 text-[12.5px] transition-colors", tab === item.id ? "border-ink font-semibold text-ink" : "border-transparent text-ink-secondary hover:text-ink")}
          >
            {item.label}
            {item.count !== undefined && <span className="text-[11.5px] tabular-nums text-ink-tertiary">{item.count}</span>}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="m-3 flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] leading-4 text-danger">
          <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{error}</span>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!swarm || !summary ? null : tab === "overview" ? (
          <div className="flex flex-col gap-3">
            {swarm.goal && (
              <div>
                {swarm.goal.title && <p dir="auto" className="text-[13px] font-semibold leading-[18px]">{swarm.goal.title}</p>}
                {swarm.goal.line && <p dir="auto" className="mt-0.5 text-[12.5px] leading-[18px] text-ink-secondary">{swarm.goal.line}</p>}
              </div>
            )}
            <div className="rounded-xl border border-hairline bg-card p-3">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <span className="font-medium">Coordinator</span>
                <span className="tabular-nums text-ink-secondary">{summary.done} / {summary.workers.length} 完成</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink/[0.08]">
                <div className="h-full rounded-full bg-success" style={{ width: `${summary.workers.length ? (summary.done / summary.workers.length) * 100 : 0}%` }} />
              </div>
            </div>
            {summary.groups.map((group) => (
              <section key={group.id} className="rounded-xl border border-hairline p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 dir="auto" className="min-w-0 truncate text-[12.5px] font-semibold">{group.title}</h3>
                  <span className="shrink-0 text-[12px] tabular-nums text-ink-secondary">{group.done}/{group.members.length}</span>
                </div>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {group.members.map((m) => (
                    <li key={m.name} title={memberStatusLabel(m)} className={cn("flex h-6 items-center gap-1 rounded-full bg-ink/[0.05] px-2 text-[11.5px]", !m.done && m.phase !== "running" && "text-ink-tertiary")}>
                      <MemberMark member={m} />
                      <span className="max-w-[160px] truncate">{m.name}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : tab === "board" ? (
          <ol className="flex flex-col gap-2">
            {swarm.board.length === 0 && <li className="py-8 text-center text-[13px] text-ink-tertiary">看板还没有消息</li>}
            {[...swarm.board].reverse().map((entry) => {
              const expanded = expandedSeq === entry.seq;
              return (
                <li key={entry.seq} className="rounded-xl border border-hairline p-2.5">
                  <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                    <span className="min-w-0 truncate font-semibold text-ink">#{entry.seq} {entry.agent}</span>
                    {entry.time && <span className="shrink-0 tabular-nums text-ink-tertiary">{entry.time}</span>}
                  </div>
                  <button
                    type="button" aria-expanded={expanded} onClick={() => setExpandedSeq(expanded ? null : entry.seq)}
                    className={cn("mt-1 block w-full whitespace-pre-wrap break-words text-start text-[12.5px] leading-[18px] text-ink-secondary", !expanded && "line-clamp-4")}
                  >
                    {entry.text}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {swarm.members.map((m) => (
              <li key={m.name} className="rounded-xl border border-hairline p-2.5">
                <div className="flex items-center gap-1.5">
                  <MemberMark member={m} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{m.name}</span>
                  {m.role !== "worker" && (
                    <span className="shrink-0 rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[11px] text-ink-secondary">{m.role === "coordinator" ? "协调者" : "监控"}</span>
                  )}
                  <span className="shrink-0 text-[11.5px] text-ink-tertiary">{memberStatusLabel(m)}</span>
                </div>
                {m.task && <p dir="auto" className="mt-1 text-[12px] leading-4 text-ink-secondary">{m.task}</p>}
                {(m.model || m.addedBy) && (
                  <p className="mt-1 truncate text-[11px] text-ink-tertiary">
                    {[m.model, m.addedBy ? `由 ${m.addedBy} 加入` : null].filter(Boolean).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
