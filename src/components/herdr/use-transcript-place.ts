import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import type { UnifiedTranscriptBlock } from "./UnifiedTranscriptView";

const AT_END = 24;
const FAR_FROM_END = 220;
const ABOVE_REPLY = 16;
/** What the conversation last showed, then what is on file now. */
const OPENING_READS = 2;

const boxOf = (scroller: HTMLElement, step: number) => scroller.querySelector(`[data-step="${step}"]`)?.getBoundingClientRect();

/** The steps whose replies are on screen now, on the page itself: one inside an opened run stays there. The reply above them counts too, as folding it would join the run on screen to an earlier one. */
export function repliesOnScreen(scroller: HTMLElement | null): ReadonlySet<number> {
  if (!scroller) return new Set();
  const view = scroller.getBoundingClientRect();
  const rows = [...scroller.querySelectorAll<HTMLElement>("[data-step]")].filter((row) => !row.closest("[data-auto-run]"));
  const boxes = rows.map((row) => row.getBoundingClientRect());
  const above = boxes.findLastIndex((box) => box.height > 0 && box.bottom <= view.top);
  return new Set(rows.filter((_, at) => at === above || (boxes[at]!.bottom > view.top && boxes[at]!.top < view.bottom)).map((row) => Number(row.dataset.step)));
}

/**
 * Where a terminal's conversation is scrolled to. It opens at the last thing said to the person, follows the end only
 * while the person is being answered, and otherwise stays where it is and says what is new below.
 */
export function useTranscriptPlace(scrollerRef: RefObject<HTMLDivElement | null>, { agent, steps, blocks }: {
  agent: ExternalAgentRecord; steps: readonly ExternalAgentStep[]; blocks: readonly UnifiedTranscriptBlock[];
}) {
  const stickToBottomRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState<false | "more" | "reply">(false);
  const opening = useRef<{ steps?: readonly ExternalAgentStep[]; reads: number; top: number }>({ reads: 0, top: 0 });
  const seen = useRef({ step: -1, reply: -1 });

  const asked = blocks.findLastIndex((block) => block.kind === "user");
  const answering = !(asked >= 0 || agent.coordinator) || !blocks.slice(asked + 1).some((block) => block.kind === "auto_run");
  const reply = blocks.findLast((block) => block.kind === "assistant")?.index ?? -1;
  const replied = blocks.findLastIndex((block) => block.kind === "assistant") > asked;
  const newest = steps.at(-1)?.index ?? -1;

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const box = boxOf(el, reply);
    stickToBottomRef.current = distance < AT_END;
    if (stickToBottomRef.current) seen.current = { step: newest, reply };
    else if (box && box.top < el.getBoundingClientRect().bottom - AT_END) seen.current.reply = reply;
    setShowJumpToLatest(stickToBottomRef.current ? false
      : reply > seen.current.reply ? "reply" : distance > FAR_FROM_END || newest > seen.current.step ? "more" : false);
  }, [scrollerRef, newest, reply]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const open = opening.current;
    if (el.clientHeight && steps.length && open.steps !== steps) { open.steps = steps; open.reads += 1; }
    if (open.reads > 0 && open.reads <= OPENING_READS) {
      const box = replied && !(answering && agent.attention === "working") ? boxOf(el, reply) : undefined;
      const top = box ? box.top - el.getBoundingClientRect().top + el.scrollTop - ABOVE_REPLY : Infinity;
      el.scrollTop = top < el.scrollHeight - el.clientHeight ? top : el.scrollHeight;
      open.top = el.scrollTop;
      seen.current = { step: newest, reply };
    } else if (stickToBottomRef.current && answering) el.scrollTop = el.scrollHeight;
    measure();
  }, [scrollerRef, steps, blocks, agent.attention, answering, replied, reply, newest, measure]);

  const handleScroll = useCallback(() => {
    // The person has moved: the next read no longer places the view.
    if (opening.current.reads && scrollerRef.current?.scrollTop !== opening.current.top) opening.current.reads = OPENING_READS + 1;
    measure();
  }, [scrollerRef, measure]);

  return { stickToBottomRef, showJumpToLatest, setShowJumpToLatest, handleScroll };
}
