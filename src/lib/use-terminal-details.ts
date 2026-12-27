import { useCallback, useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { backgroundRead } from "@/lib/background-reads";
import { keepOpenedConversation, openedConversation, upsertExternalAgentSnapshot } from "@/lib/external-agents-store";
import { listenExternalAgentEvents } from "@/lib/live-events";
import { api } from "@/state/api";
import type { ExternalAgentDetail, ExternalAgentRecord } from "../../shared/external-agents";

export function resolveDetailScreenPollMs(targets: ReadonlyArray<Pick<ExternalAgentRecord, "source" | "attention">>): number {
  if (targets.length === 0) return 25_000;
  if (targets.some((a) => a.attention === "working" || a.attention === "blocked")) return 5_000;
  return targets.every((a) => a.source === "agy-desktop") ? 25_000 : 15_000;
}

interface Read { done: Promise<void>; leave: AbortController; again: boolean }

/** Keeps the conversations and screens of the terminals on the page (`ids`) read, and ends the reads of one that leaves it.
 * Gives what reads one of them now. */
export function useTerminalDetails({ ids, agentsById, setDetailsById, setFailedReads, onRead }: {
  ids: readonly string[];
  agentsById: ReadonlyMap<string, ExternalAgentRecord>;
  setDetailsById: Dispatch<SetStateAction<Record<string, ExternalAgentDetail | undefined>>>;
  setFailedReads: Dispatch<SetStateAction<ReadonlySet<string>>>;
  onRead: () => void;
}): (id: string) => Promise<void> {
  const reads = useRef(new Map<string, Read>());
  /** `opening`: first what the server has at hand, then the whole of it. */
  const readDetail = useCallback(function readDetail(id: string, opening = false): Promise<void> {
    const running = reads.current.get(id);
    if (running) {
      running.again = true;
      return running.done;
    }
    const leave = new AbortController();
    const path = `/api/external-agents/${encodeURIComponent(id)}/screen`;
    const read: Read = { leave, again: false, done: Promise.resolve() };
    read.done = (opening ? api<ExternalAgentDetail>(`${path}?quick=1`, { background: true, signal: leave.signal }) : backgroundRead<ExternalAgentDetail>(path, { signal: leave.signal }))
      .then((d) => {
        if (!d || leave.signal.aborted) return;
        onRead();
        const current = !opening && !read.again;
        if (current && d.agent) upsertExternalAgentSnapshot(d.agent);
        const held = openedConversation(id);
        const next = d.stepsUnread || (d.recentOnly && held?.steps?.length) ? { ...d, steps: held?.steps } : d;
        keepOpenedConversation(id, next);
        setDetailsById((prev) => ({ ...prev, [id]: current ? next : { ...next, screenText: prev[id]?.screenText } }));
        return Boolean(d.stepsUnread);
      }, () => true)
      .then((failed) => {
        if (leave.signal.aborted) return;
        if (!opening) setFailedReads((prev) => prev.has(id) === Boolean(failed) ? prev : new Set(failed ? [...prev, id] : [...prev].filter((each) => each !== id)));
        reads.current.delete(id);
        if (read.again || opening) return readDetail(id);
      });
    reads.current.set(id, read);
    return read.done;
  }, [onRead, setDetailsById, setFailedReads]);

  const opened = useRef(new Set<string>());
  useEffect(() => {
    for (const id of opened.current) if (!ids.includes(id)) opened.current.delete(id);
    for (const [id, { leave }] of reads.current) if (!ids.includes(id)) { leave.abort(); reads.current.delete(id); }
    for (const id of ids) if (!opened.current.has(id)) { opened.current.add(id); void readDetail(id, agentsById.get(id)?.source === "herdr"); }
  }, [ids, agentsById, readDetail]);
  useEffect(() => () => {
    for (const { leave } of reads.current.values()) leave.abort();
    reads.current.clear();
    opened.current.clear();
  }, []);

  const pollMs = useMemo(() => resolveDetailScreenPollMs(ids.flatMap((id) => agentsById.get(id) ?? [])), [ids, agentsById]);
  useEffect(() => {
    if (ids.length === 0) return;
    let left = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleNext = () => {
      timer = setTimeout(async () => {
        await Promise.all(ids.map((id) => readDetail(id)));
        if (!left) scheduleNext();
      }, pollMs);
    };
    scheduleNext();
    const unsub = listenExternalAgentEvents((ev) => {
      if (ev.agent && ids.includes(ev.agent.id)) void readDetail(ev.agent.id);
    });
    return () => { left = true; if (timer) clearTimeout(timer); unsub(); };
  }, [ids, pollMs, readDetail]);
  return readDetail;
}
