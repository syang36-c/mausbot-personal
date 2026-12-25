// The pending cards, one at a time, with the rest of the pile under it: in a window of its own, folded to a small stack
// there, or as a panel in the app.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowUp, ArrowUpRight, Check, ChevronLeft, ChevronRight, MessageCircle, Minus, PanelRight, Pin, Sparkles, Square, Undo2 } from "lucide-react";

import { answersChoice, type CardGrip, type CardWindowBridge } from "../../../shared/cards";
import type { TodoReportBlock } from "../../../shared/todo";
import { formatTime } from "@/lib/clock-time";
import { splitTranscriptCitations } from "@/lib/citations";
import { cn } from "@/lib/cn";
import { intlLocale, t } from "@/lib/i18n";
import { formatProgressSize, turnNowPhrases } from "@/lib/live-activity";
import { nowSteps } from "@/lib/now-steps";
import { randomUuid } from "@/lib/random-uuid";
import { sendsMessage, useSendKey } from "@/lib/send-key";
import { sendStop } from "@/lib/stop-turn";
import { submitTodo } from "@/lib/todos";
import { api } from "@/state/api";
import { placeCards, pressCard, reachedCardTarget, useCardsBridge, useCardsPlace, useCardTarget } from "@/state/cards";
import { useTurnLive } from "@/state/turn-status";
import { ChatMarkdown } from "../ChatMarkdown";
import { InlineFileCodeChip, WorkspaceFileContext, WorkspaceLocalFileLink } from "../herdr/UniversalFilePreview";
import { NowCard } from "../NowCard";
import { TurnPresence } from "../TurnPresence";
import { answerAsk, guessAlreadyKept, plainText, saveToKb, useDeckItems, useTalkModel, useTalks, type DeckItem, type Talk } from "./deck";
import "./card.css";

/** What is said to a bot cannot be taken back, so an answer waits this long for Undo before it goes. */
const HOLD_MS = 4_000;
const OUT = "cubic-bezier(.16,1,.3,1)";
const AWAY = { right: "translate(70%,-8%) rotate(8deg)", down: "translateY(46%) scale(.9)", next: "translateX(-9%)", prev: "translateX(9%)" } as const;
type Way = keyof typeof AWAY | "back";

type Part = TodoReportBlock["parts"][number];
const linesOf = (parts: Part[]): Part[][] => parts.reduce<Part[][]>((lines, part) => {
  part.text.split("\n").forEach((text, at) => { if (at) lines.push([]); if (text) lines.at(-1)!.push({ ...part, text }); });
  return lines;
}, [[]]).filter((line) => line.some((part) => part.text.trim()));
const BARE = /^https?:\/\//;
const site = (href: string) => href.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/s, "");

const Piece = ({ part }: { part: Part }) => {
  const text = part.code ? <InlineFileCodeChip>{part.text}</InlineFileCodeChip> : part.strong ? <b>{part.text}</b> : part.text;
  if (part.href?.startsWith("file:")) return <WorkspaceLocalFileLink shownPath={part.href} rawRef={part.href} legacyTitle={part.href}>{part.text}</WorkspaceLocalFileLink>;
  return part.href ? <a href={part.href} target="_blank" rel="noreferrer" title={part.href}>{BARE.test(part.text) ? site(part.text) : text}</a> : text;
};

/** One line as the full-screen report sets it: its opening "what it is:" is its heading, and a closing bare address
 * stands under it as the source. */
function Line({ parts, item }: { parts: Part[]; item: boolean }) {
  const last = parts.at(-1)!, source = last.href && BARE.test(last.text) ? last.href : null;
  const label = parts[0]!.href || parts[0]!.code ? null : /^\s*([^：:。，,\n]{2,12})(?:：|: )\s*/.exec(parts[0]!.text);
  const said = (source ? parts.slice(0, -1) : parts).map((part, at, all) => {
    const text = label && !at ? part.text.slice(label[0].length) : part.text;
    return { ...part, text: source && at === all.length - 1 ? text.replace(/\s*·\s*$/, "") : text };
  }).filter((part) => part.text).map((part, at) => <Piece key={at} part={part} />);
  return <>
    {label ? <div className="pc-part"><h2>{label[1]}</h2><p>{said}</p></div> : said.length > 0 && <p className={cn("pc-lead", item && "pc-item")}>{said}</p>}
    {source && <a className="pc-src" href={source} target="_blank" rel="noreferrer" title={source}>{site(source)}<ArrowUpRight size={14} aria-hidden /></a>}
  </>;
}

const Blocks = ({ blocks }: { blocks: TodoReportBlock[] }) => blocks.map((block, at) => block.kind === "code" ? <pre key={at}>{block.parts.map((part) => part.text).join("")}</pre>
  : block.kind === "heading" ? <div key={at} className="pc-part"><h2>{block.parts.map((part) => part.text).join("")}</h2></div>
  : linesOf(block.parts).map((parts, line) => <Line key={`${at}:${line}`} parts={parts} item={block.kind === "item"} />));

/** A title broken between words, never inside one. */
function Title({ text }: { text: string }) {
  const words = useMemo(() => [...new Intl.Segmenter(intlLocale(), { granularity: "word" }).segment(text)], [text]);
  return <h1 dir="auto">{words.map(({ segment, isWordLike }, at) => (isWordLike && at ? [<wbr key={at} />, segment] : segment))}</h1>;
}

const dayOf = (at: number) => new Date(at).toDateString();
const when = (at: number) => (dayOf(at) === dayOf(Date.now()) ? formatTime(at) : `${new Intl.DateTimeFormat(intlLocale(), { month: "numeric", day: "numeric" }).format(at)} ${formatTime(at)}`);
const morning = (days: number, hour = 9) => { const day = new Date(); day.setDate(day.getDate() + days); day.setHours(hour, 0, 0, 0); return day; };
const toMonday = () => (8 - new Date().getDay()) % 7 || 7;
const dateOf = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;

const saidBy = (message: Talk["messages"][number]) => (message.role === "user" ? splitTranscriptCitations(message.text ?? "").display : message.text ?? "");

/** What the bot is doing for them now, as its chat says it, with its last steps always open under it. */
function Working({ talk }: { talk: Talk }) {
  const live = useTurnLive(talk.threadId), { status } = live, now = turnNowPhrases(status, talk.messages.at(-1));
  const steps = nowSteps(talk.messages, status), tail = status?.activity === "command" && "tail" in status ? status.tail : undefined;
  const teammates = !talk.task?.busy && Boolean(talk.task?.waitingForTeammates);
  return <div className="pc-now">
    <TurnPresence avatar={null} visible threadId={talk.threadId} label={teammates ? t("chat.teammatesWorking") : undefined} phrases={teammates ? undefined : now?.phrases} phase={now?.phase} hover={now?.hover}
      size={status && "bytes" in status ? formatProgressSize(status.bytes) : undefined} quiet={status && "quiet" in status ? status.quiet : undefined} since={talk.task?.turnStartedAt ?? null} stepCount={live.toolSteps} />
    {(steps.length > 0 || Boolean(tail?.length)) && <NowCard steps={steps} tail={tail} />}
  </div>;
}

interface Choice { label: string; hint: string; pick: () => void }
function Menu({ choices, label, onClose }: { choices: Choice[]; label: string; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    menu.current?.querySelector("button")?.focus();
    const outside = (event: PointerEvent) => { if (!(event.target as Element).closest(".pc-acts")) onClose(); };
    window.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("pointerdown", outside); if (before?.isConnected) before.focus(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const keys = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const all = [...menu.current!.querySelectorAll("button")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + by + all.length) % all.length]!.focus();
  };
  return <div ref={menu} role="menu" aria-label={label} className="pc-menu" onKeyDown={keys}>
    {choices.map((choice) => <button key={choice.label} type="button" role="menuitem" onClick={choice.pick}>{choice.label}<span>{choice.hint}</span></button>)}
  </div>;
}

export interface CardDeckProps {
  /** The card window's bridge: the deck fills that window, moves and sizes it. Absent in the app's panel. */
  window?: CardWindowBridge;
  /** Opens a conversation in the app. */
  onChat?: (botId: string, threadId: string, messageId?: string) => void;
}

export function CardDeck({ window: shell, onChat }: CardDeckProps) {
  useCardsBridge();
  const place = useCardsPlace(), target = useCardTarget();
  const read = useDeckItems();
  /** Handled here and on its way to the server. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const [menu, setMenu] = useState<"later" | "todo" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  /** Words not sent yet, by card. */
  const [drafts, setDrafts] = useState<Record<string, string>>({}), sendKey = useSendKey();
  /** Sends the answer that waits for Undo now. */
  const answer = useRef<(() => void) | null>(null), [answering, setAnswering] = useState(false);
  const [held, setHeld] = useState(false);
  const spot = useRef(0), deck = useRef<HTMLElement>(null), face = useRef<HTMLDivElement>(null), fly = useRef<HTMLDivElement>(null), ask = useRef<HTMLTextAreaElement>(null), body = useRef<HTMLDivElement>(null);

  /** How far the talk was scrolled down for them; null until they say something, and past it only they scroll. */
  const reached = useRef<number | null>(null);

  const items = (read ?? []).filter((item) => !gone.has(item.id));
  const found = items.findIndex((item) => item.id === current);
  const at = found >= 0 ? found : Math.min(spot.current, Math.max(items.length - 1, 0));
  const item = items[at];
  const { talk, say, open } = useTalks(item);
  const card = item?.card, model = useTalkModel(card?.botId ?? "", card?.talkThreadId ?? card?.threadId ?? "", () => open(item!));
  const draft = (item && drafts[item.id]) ?? "", setDraft = (id: string, words: string) => setDrafts((all) => ({ ...all, [id]: words }));
  const needsYou = talk?.task?.activity === "waiting-on-you", busyTalk = Boolean(talk?.task?.busy) && !needsYou, working = busyTalk || (Boolean(talk?.task?.waitingForTeammates) && !needsYou);
  const said = [...(talk?.messages ?? []).filter((message) => message.kind === "text" && saidBy(message).trim()).map((message) => ({ id: message.id, mine: message.role === "user", text: saidBy(message), queued: undefined })),
    ...(talk?.sending ?? []).map(({ id, text, queued }) => ({ id, mine: true, text, queued }))];
  const answered = said.some((line) => line.mine && card?.choices.some((choice) => answersChoice(line.text.trim(), choice)));
  useEffect(() => { spot.current = at; if (item) setCurrent(item.id); }, [at, item]);
  useEffect(() => { setMenu(null); reached.current = null; if (body.current) body.current.scrollTop = 0; }, [item?.id]);
  // Down to the start of what was said last, never past it, and never again once they scrolled up.
  useLayoutEffect(() => {
    const view = body.current, last = view?.querySelector<HTMLElement>(".pc-talk > :nth-last-child(1 of .pc-me, .pc-bot)");
    if (!view || !last || reached.current === null || view.scrollTop < reached.current - 8) return;
    view.scrollTop = Math.max(view.scrollTop, last.offsetTop - 12);
    reached.current = view.scrollTop;
  }, [talk]);
  useEffect(() => { if (!note) return; const timer = setTimeout(() => setNote(null), 7_000); return () => clearTimeout(timer); }, [note]);
  useEffect(() => {
    if (!target || !read) return;
    const to = read.find((one) => (target.cardId ? one.id === target.cardId : target.messageId ? one.card?.messageId === target.messageId : target.automationId && one.card?.automationId === target.automationId));
    if (to) setCurrent(to.id);
    reachedCardTarget();
  }, [target, read]);
  const stacked = place.where === "stack";
  // Emptied just now, the open card says so while the last one can be taken back, and goes.
  const count = items.length, wanted = read !== null && (count > 0 || (note !== null && !stacked));
  useEffect(() => { shell?.wanted(wanted); }, [shell, wanted]);

  const openChat = (one: DeckItem, own = one.id === item?.id ? talk?.threadId : undefined) => (shell ? shell.openChat(one.botId, own ?? one.threadId) : onChat?.(one.botId, own ?? one.threadId, own ? undefined : one.card?.messageId));

  /** One card leaves and the one under it comes up. */
  const turn = (way: Way, change: () => void) => {
    const old = way === "back" ? null : (face.current?.cloneNode(true) as HTMLElement | undefined), top = body.current?.scrollTop ?? 0;
    flushSync(change);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !face.current?.animate) return;
    const big = way === "right" || way === "down";
    if (old && way !== "back") {
      old.inert = true;
      old.ariaHidden = "true";
      old.classList.add("pc-gone");
      fly.current?.append(old);
      const scrolled = old.querySelector(".pc-body");
      if (scrolled) scrolled.scrollTop = top;
      void old.animate([{ transform: "none", opacity: 1 }, { opacity: big ? 1 : 0, offset: big ? 0.45 : 1 }, { transform: AWAY[way], opacity: 0 }], { duration: big ? 420 : 170, easing: OUT }).finished.finally(() => old.remove());
    }
    face.current.animate(way === "back" ? [{ transform: AWAY.right, opacity: 0 }, { transform: "none", opacity: 1 }]
      : big ? [{ transform: "translateY(9px) scale(.965)" }, { transform: "none" }] : [{ transform: `translateX(${way === "next" ? 3 : -3}%)` }, { transform: "none" }],
    { duration: big || way === "back" ? 340 : 200, easing: OUT });
  };
  const go = (by: number) => { if (count > 1) turn(by > 0 ? "next" : "prev", () => { setNote(null); setCurrent(items[(at + by + count) % count]!.id); }); };
  const failed = () => setNote({ text: t("cards.failed") });
  const without = (id: string) => (set: ReadonlySet<string>) => new Set([...set].filter((one) => one !== id));

  /** The card goes at once; when the server says no it comes back. */
  const leave = (one: DeckItem, way: "right" | "down", text: string, send: () => Promise<unknown>, undo?: () => Promise<unknown>) => {
    answer.current?.();
    const back = () => turn("back", () => { setNote(null); setGone(without(one.id)); setCurrent(one.id); });
    turn(way, () => {
      setMenu(null);
      setGone((set) => new Set(set).add(one.id));
      setCurrent(items[at + 1]?.id ?? items[at - 1]?.id ?? null);
      setNote({ text, ...(undo && { undo: () => { void sent.then(undo).then(back, failed); } }) });
    });
    const sent = send();
    sent.catch(() => { back(); failed(); });
  };
  const reopen = (one: DeckItem) => () => pressCard(one.id, { action: "reopen" });
  const done = (one: DeckItem) => leave(one, "right", t("cards.done.said"), () => pressCard(one.id, { action: "done" }), reopen(one));
  const remove = (one: DeckItem) => leave(one, "down", t("cards.deleted"), () => pressCard(one.id, { action: "deleted" }), reopen(one));
  // Put off, it comes back under the same id at its time.
  const later = (one: DeckItem, until: Date) => leave(one, "down", t("cards.later.said", { when: when(+until) }),
    () => pressCard(one.id, { action: "later", until: +until }).then(() => { setGone(without(one.id)); }), reopen(one));
  const toTodo = (one: DeckItem, label: string, day?: Date) => {
    const id = randomUuid(), took = ({ status }: { status: string }) => { if (status === "rejected") throw new Error("refused"); };
    leave(one, "down", t("cards.todo.said", { when: label }),
      async () => { took(await submitTodo({ kind: "create", target: { id }, fields: { title: one.title.slice(0, 200), note: plainText(one).slice(0, 4_000), ...(day && { planDate: dateOf(day) }) } })); await pressCard(one.id, { action: "todo" }); },
      async () => { took(await submitTodo({ kind: "delete", target: { id } })); await reopen(one)(); });
  };
  const during = (run: () => Promise<unknown>) => { setBusy(true); setNote(null); void run().catch(failed).finally(() => setBusy(false)); };
  const tell = (one: DeckItem, words: string) => {
    reached.current = body.current?.scrollTop ?? 0;
    say(one, words).catch(() => { setDrafts((all) => ({ ...all, [one.id]: [words, all[one.id]].filter(Boolean).join("\n") })); failed(); });
  };
  const send = (one: DeckItem) => { const words = draft.trim(); if (words && !answering) { setDraft(one.id, ""); tell(one, words); } };
  const hold = (one: DeckItem, words: string) => {
    answer.current?.();
    const end = () => { clearTimeout(timer); answer.current = null; setAnswering(false); setNote(null); };
    const send = () => { end(); tell(one, words); }, timer = setTimeout(send, HOLD_MS);
    answer.current = send;
    setAnswering(true);
    setNote({ text: t("cards.answering", { answer: words }), undo: end });
  };
  // Turned to another card, or closed: the answer goes now, for the card it was given on.
  useEffect(() => () => answer.current?.(), [item?.id]);
  const pick = (one: DeckItem, choice: DeckItem["picks"][number]) => {
    setMenu(null);
    if (choice.fill) { setDraft(one.id, choice.fill); ask.current?.focus(); }
    else if (choice.answer) leave(one, "right", t("cards.answered", { answer: choice.label }), () => answerAsk(one, choice.answer!));
    else hold(one, choice.label);
  };

  const keys = (event: KeyboardEvent | ReactKeyboardEvent) => {
    if (menu || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || (event.target as Element).closest?.("input, textarea, select, [role=dialog]")) return;
    if (event.key === "ArrowLeft") go(-1);
    else if (event.key === "ArrowRight") go(1);
  };
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    if (!shell) return;
    const listen = (event: KeyboardEvent) => latest.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [shell]);

  /** The pointer moves or sizes the window; a press that went nowhere is a click. */
  const grab = (grip: CardGrip, click?: () => void) => (event: ReactPointerEvent<HTMLElement>) => {
    if (!shell || event.button || (grip === "move" && !click && (event.target as Element).closest("button"))) return;
    const from = { x: event.screenX, y: event.screenY }, handle = event.currentTarget;
    let moved = false;
    handle.setPointerCapture(event.pointerId);
    shell.grab(grip);
    if (grip === "move") setHeld(true);
    handle.onpointermove = (move) => { if ((moved ||= Math.hypot(move.screenX - from.x, move.screenY - from.y) > 4)) shell.pull(); };
    handle.onpointerup = handle.onpointercancel = (end) => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      shell.drop();
      setHeld(false);
      if (!moved && end.type === "pointerup") click?.();
    };
  };

  if (read === null) return null;
  const urgent = items.some((one) => one.look === "act");
  if (shell && stacked) {
    const open = () => placeCards({ where: "card" });
    return <button type="button" className="pc pc-stack" data-look={urgent ? "act" : "learn"} data-last={count < 2 ? "" : undefined} aria-label={t("cards.stack", { count })} title={t("cards.stack", { count })}
      onPointerDown={grab("move", open)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") open(); }}><span>{count}<small>{t("cards.title")}</small></span></button>;
  }
  const icon = (label: string, press: () => void, child: ReactNode, more: { className?: string; "aria-pressed"?: boolean } = {}) =>
    <button type="button" {...more} className={cn("pc-icon", more.className)} aria-label={label} title={label} onClick={press}>{child}</button>;
  const asking = Boolean(item?.picks.length && !answered);
  const laters = (one: DeckItem): Choice[] => {
    const hour = new Date(Date.now() + 3_600_000), evening = morning(0, 20);
    return [[t("cards.later.hour"), hour], ...(+evening > Date.now() ? [[t("cards.later.evening"), evening]] : []), [t("cards.tomorrow"), morning(1)], [t("cards.monday"), morning(toMonday())]]
      .map(([label, until]) => ({ label: label as string, hint: when(+(until as Date)), pick: () => later(one, until as Date) }));
  };
  const days = (one: DeckItem): Choice[] => [[t("cards.today"), morning(0)], [t("cards.tomorrow"), morning(1)], [t("cards.monday"), morning(toMonday())], [t("cards.noDate"), undefined]]
    .map(([label, day]) => ({ label: label as string, hint: day ? new Intl.DateTimeFormat(intlLocale(), { month: "numeric", day: "numeric" }).format(day as Date) : "", pick: () => toTodo(one, label as string, day as Date | undefined) }));

  const picks = asking && <div className="pc-picks">{item.picks.map((choice) => <button key={choice.label} type="button" data-fill={choice.fill ? "" : undefined} disabled={busy || answering} onClick={() => pick(item, choice)}>{choice.label}</button>)}</div>;
  const told = note && <div className="pc-note" role="status"><span>{note.text}</span>{note.undo && <button type="button" onClick={note.undo}><Undo2 size={16} aria-hidden />{t("cards.undo")}</button>}</div>;
  return (
    <section ref={deck} data-card-deck={shell ? "window" : "panel"} data-held={held ? "" : undefined} aria-label={t("cards.title")} className={cn("pc", shell && "pc-window")} tabIndex={-1} onKeyDown={shell ? undefined : keys}>
      {[3, 2, 1].map((depth) => count > depth && <div key={depth} className="pc-edge" data-depth={depth} data-look={items[(at + depth) % count]!.look} />)}
      <div ref={face} className={cn("pc-face", !item && "pc-none")} data-look={item?.look ?? "learn"} data-card={item?.id}>
        <header className="pc-cover" onPointerDown={grab("move")}>
          <div className="pc-bar">
            {item && <div className="pc-folio" role="status" aria-label={t("cards.position", { at: at + 1, count })}><b>{at + 1}</b><small>/ {count}</small></div>}
            {count > 1 && <>{icon(t("cards.previous"), () => go(-1), <ChevronLeft size={16} className="rtl:-scale-x-100" />)}{icon(t("cards.next"), () => go(1), <ChevronRight size={16} className="rtl:-scale-x-100" />)}</>}
            <span className="flex-1" />
            {shell && icon(t("cards.pin"), () => placeCards({ pinned: !place.pinned }), <Pin size={16} />, { className: "pc-pin", "aria-pressed": place.pinned })}
            {shell ? icon(t("cards.dock"), () => placeCards({ where: "app" }), <PanelRight size={16} />) : window.ogb?.cards && icon(t("cards.undock"), () => placeCards({ where: "card" }), <PanelRight size={16} />)}
            {icon(t(shell || window.ogb?.cards ? "cards.shrink" : "cards.close"), () => placeCards({ where: "stack" }), <Minus size={16} />)}
          </div>
          <Title text={item ? item.title : t("cards.none")} />
          <p className="pc-by">{item ? [t(item.card ? (item.look === "learn" ? "cards.kind.learn" : "cards.kind.act") : "cards.kind.ask"), when(item.at), item.from].join(" · ") : t("cards.none.next")}</p>
        </header>
        {item && <>
          <div className="pc-words"><div ref={body} className="pc-body" dir="auto" tabIndex={0}><WorkspaceFileContext.Provider value={{ enabled: true, threadId: item.threadId }}>
            <Blocks blocks={item.blocks} />
            {talk && said.length > 0 && <div className="pc-talk">
              {said.map((line) => (line.mine ? <p key={line.id} className="pc-me">{line.text}{line.queued && <small>{t("cards.queued")}</small>}</p> : <div key={line.id} className="pc-bot chat-text"><ChatMarkdown text={line.text} /></div>))}
              {talk.streaming && <div className="pc-bot chat-text"><ChatMarkdown text={talk.streaming} /></div>}
              {(working || talk.sending.some((line) => !line.queued)) && <Working talk={talk} />}
              {needsYou && <p>{t("cards.needsYou")}</p>}
              {talk.failed && !working && <p>{t("cards.replyFailed")}</p>}
              {talk.threadId && <button type="button" className="pc-link" onClick={() => openChat(item)}>{t("cards.openChat")}</button>}
            </div>}
          </WorkspaceFileContext.Provider></div>
          <div className="pc-foot">
          {card && <form className="pc-ask" onSubmit={(event) => { event.preventDefault(); send(item); }}>
            <textarea ref={ask} rows={1} value={draft} onChange={(event) => setDraft(item.id, event.target.value)} onKeyDown={(event) => { if (sendsMessage(event.nativeEvent, sendKey)) { event.preventDefault(); send(item); } }} placeholder={t("cards.talk")} aria-label={t("cards.talk")} />
            {model && <label className="pc-model" title={`${t("model.simple.model")}: ${model.name}`}><Sparkles size={14} aria-hidden /><span>{model.name}</span>
              <select aria-label={t("model.simple.model")} value={model.value} disabled={busy || busyTalk} onChange={(event) => { const { value } = event.target; during(() => model.pick(value)); }}>
                {!model.value && <option value="" disabled>{model.name}</option>}
                {model.groups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</optgroup>)}
              </select></label>}
            {busyTalk && !draft.trim() ? <button type="button" className="pc-icon pc-stop" aria-label={t("cards.stop")} title={t("cards.stop")} onClick={() => void sendStop(api, { type: "interrupt", botId: item.botId, threadId: talk!.threadId }, failed)}><Square size={14} fill="currentColor" /></button>
              : <button type="submit" className="pc-icon" disabled={!draft.trim() || answering} aria-label={t("cards.send")} title={t("cards.send")}><ArrowUp size={16} /></button>}
          </form>}
          <nav className="pc-acts" aria-label={t("cards.actions")}>
            {card ? <>
              <button type="button" className="pc-main" title={t("cards.done.hint")} data-quiet={asking ? "" : undefined} onClick={() => done(item)}><Check size={16} aria-hidden />{t(item.look === "learn" ? "cards.read" : "cards.done")}</button>
              {picks}
              <button type="button" title={t("cards.later")} aria-haspopup="menu" aria-expanded={menu === "later"} onClick={() => setMenu(menu === "later" ? null : "later")}>{t("cards.later")}</button>
              <button type="button" title={t("cards.todo")} aria-haspopup="menu" aria-expanded={menu === "todo"} onClick={() => setMenu(menu === "todo" ? null : "todo")}>{t("cards.todo")}</button>
              {item.look === "learn" && !guessAlreadyKept(item) && <button type="button" title={t("cards.save.hint")} disabled={busy || Boolean(card.savedAt)} onClick={() => during(async () => { await saveToKb(item); await pressCard(item.id, { action: "saved" }); setNote({ text: t("cards.saved.said") }); })}>{t(card.savedAt ? "cards.saved" : "cards.save")}</button>}
              <button type="button" title={t("cards.delete")} onClick={() => remove(item)}>{t("common.delete")}</button>
              {menu && <Menu key={menu} label={t(menu === "later" ? "cards.later" : "cards.todo")} choices={menu === "later" ? laters(item) : days(item)} onClose={() => setMenu(null)} />}
            </> : <><button type="button" className="pc-main" data-quiet={asking ? "" : undefined} onClick={() => openChat(item)}><MessageCircle size={16} aria-hidden />{t("cards.openChat")}</button>{picks}</>}
          </nav>
          {told}
          </div></div>
        </>}
        {!item && told}
      </div>
      <div ref={fly} />
      {shell && (["l", "r", "t", "b", "lt", "rt", "lb", "rb"] as const).map((grip) => <div key={grip} className="pc-grip" data-grip={grip} onPointerDown={grab(grip)} />)}
    </section>
  );
}
