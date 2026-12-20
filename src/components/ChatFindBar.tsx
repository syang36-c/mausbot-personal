import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";

import { landOnSearchHit } from "@/lib/focus-message";
import { t } from "@/lib/i18n";
import { imeComposing } from "@/lib/send-key";
import type { SearchHit } from "@/lib/search-hit";
import { api, type Message } from "@/state/store";
import { quietRow } from "./chat-bubble";
import { roomActivityVisible } from "@/lib/room-activity";
import { useStoreRef } from "@/state/store-ref";

const FIND_PAGE = 100, MAX_FIND_PAGES = 10;

export function ChatFindBar({ threadId, onClose, inForkPanel = false, messages, showToolCalls, hasMore }: {
  threadId: string; onClose: () => void; inForkPanel?: boolean; messages: Message[]; showToolCalls: boolean; hasMore?: boolean;
}) {
  const storeRef = useStoreRef();
  const dispatch = storeRef.dispatch;
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [next, setNext] = useState("");
  const seen = useRef(new Set<string>());

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const visibleHits = useEffectEvent((results: SearchHit[]) => {
    const older = hasMore || (inForkPanel && Boolean(storeRef.state().forkPanel?.olderPending));
    const rows = new Map(messages.map((m) => [m.id, m]));
    return results.filter((hit) => {
      if (!hit.onActivePath || hit.threadId !== threadId) return false;
      const row = rows.get(hit.messageId);
      if (!row) return older && hit.at <= messages[0]?.at && (hit.kind !== "activity" || showToolCalls);
      return hit.groupId && row.kind === "activity" ? roomActivityVisible(row, showToolCalls) : !quietRow(row, showToolCalls);
    });
  });

  // The server caps a page before this panel drops what it does not draw, so older pages are read until enough visible matches are in.
  // `next` is where the following page starts, or "" once every match is in.
  const readPages = useEffectEvent(async (trimmed: string, request: number, from: string) => {
    const kept: SearchHit[] = [];
    let before = from;
    for (let page = 0; page < MAX_FIND_PAGES; page++) {
      const body = await api(`/api/search?q=${encodeURIComponent(trimmed)}&limit=${FIND_PAGE}&threadId=${encodeURIComponent(threadId)}${before}`);
      if (request !== requestRef.current) return null;
      const rows: SearchHit[] = Array.isArray(body?.hits) ? body.hits : [];
      const fresh = rows.filter((hit) => !seen.current.has(hit.messageId));
      kept.push(...visibleHits(fresh));
      for (const hit of fresh) seen.current.add(hit.messageId);
      if (rows.length < FIND_PAGE || fresh.length === 0) return { kept, next: "" };
      before = `&before=${rows.at(-1)!.at}`;
      if (kept.length >= FIND_PAGE) break;
    }
    return { kept, next: before };
  });

  useEffect(() => {
    const trimmed = query.trim();
    const request = ++requestRef.current;
    seen.current = new Set();
    setNext("");
    if (!trimmed) {
      setHits([]);
      setIndex(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      void readPages(trimmed, request, "")
        .then((found) => {
          if (!found) return;
          setHits(found.kept);
          setNext(found.next);
          land(0, found.kept);
        })
        .catch((error) => {
          if (request !== requestRef.current) return;
          setHits([]);
          dispatch({ type: "error", message: error instanceof Error ? error.message : t("chat.find.failed") });
        })
        .finally(() => {
          if (request === requestRef.current) setLoading(false);
        });
    }, 180);
    return () => { window.clearTimeout(timer); requestRef.current += 1; };
  }, [dispatch, query, threadId]);

  const land = (at: number, list = hits) => {
    const hit = list[at];
    if (!hit) return;
    setIndex(at);
    const currentState = storeRef.state();
    const panel = currentState.forkPanel;
    const landing = inForkPanel
      ? (async () => {
        if (panel?.threadId !== hit.threadId) throw new Error(t("chat.find.unavailable"));
        dispatch({ type: "focusMessage", threadId: hit.threadId, messageId: hit.messageId,
          matchText: hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength) });
      })()
      : landOnSearchHit(hit, currentState, dispatch);
    void landing.catch((error) =>
      dispatch({ type: "error", message: error instanceof Error ? error.message : t("chat.find.unavailable") }),
    );
  };
  const move = (delta: number) => {
    if (!hits.length) return;
    if (delta > 0 && index === hits.length - 1 && next) {
      const request = requestRef.current;
      void readPages(query.trim(), request, next).then((found) => {
        if (!found) return;
        setNext(found.next);
        if (found.kept.length) {
          const all = [...hits, ...found.kept];
          setHits(all);
          land(hits.length, all);
        } else land(0);
      }).catch((error) => dispatch({ type: "error", message: error instanceof Error ? error.message : t("chat.find.failed") }));
      return;
    }
    land((index + delta + hits.length) % hits.length);
  };

  return (
    <div className="w-full px-5 pb-2">
      <div className="flex items-center gap-1.5 rounded-xl border border-hairline/50 bg-panel px-2 py-1.5 shadow-sm focus-within:border-focus">
        <Search size={15} className="shrink-0 text-ink-secondary" />
        <input
          ref={inputRef}
          dir="auto"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (imeComposing(event.nativeEvent)) { event.stopPropagation(); return; }
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "Enter") {
              event.preventDefault();
              move(event.shiftKey ? -1 : 1);
            }
          }}
          placeholder={t("chat.find.placeholder")}
          aria-label={t("chat.find.placeholder")}
          className="min-w-0 flex-1 bg-transparent px-1 text-[13px] text-ink outline-none placeholder:text-ink-tertiary"
        />
        <span className="min-w-[58px] text-right text-[12px] tabular-nums text-ink-secondary">
          {loading
            ? t("chat.find.searching")
            : query.trim()
              ? hits.length
                ? t("chat.find.position", { index: index + 1, count: next ? `${hits.length}+` : hits.length })
                : t("chat.find.noResults")
              : ""}
        </span>
        <button
          type="button"
          onClick={() => move(-1)}
          disabled={!hits.length}
          aria-label={t("chat.find.previous")}
          className="rounded-md p-1 text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-30"
        >
          <ChevronUp size={15} />
        </button>
        <button
          type="button"
          onClick={() => move(1)}
          disabled={!hits.length}
          aria-label={t("chat.find.next")}
          className="rounded-md p-1 text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-30"
        >
          <ChevronDown size={15} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("chat.find.close")}
          className="rounded-md p-1 text-ink-secondary hover:bg-raised hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
