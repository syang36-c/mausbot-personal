import { useEffect, useRef, useState } from "react";

import { fetchTraces } from "@/lib/usage-trace";
import type { TraceList } from "../../../shared/usage-trace";

/** A period's runs, newest first, a page at a time. A page belongs to the period and cursor that asked for it: one that
 * arrives after the person chose another period, or that was asked for twice, is dropped. */
export function useTraceList(range: { from: string; to: string }, version: number) {
  const [list, setList] = useState<TraceList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${range.from}|${range.to}`;
  const current = useRef(key), asked = useRef<string | null>(null);
  current.current = key;

  useEffect(() => {
    let live = true;
    void fetchTraces(range)
      .then((next) => { if (live) { setList(next); setError(null); } })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [range.from, range.to, version]);

  const more = () => {
    const offset = list?.next;
    if (offset === undefined || asked.current === `${key}:${offset}`) return;
    asked.current = `${key}:${offset}`;
    void fetchTraces(range, offset).then((page) => {
      if (current.current === key) setList((held) => held?.next === offset ? { ...page, roots: [...held.roots, ...page.roots] } : held);
    });
  };
  return { list, error, more };
}
