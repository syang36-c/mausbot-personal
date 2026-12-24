// What the deck shows and sends: the server's cards, the questions and approvals waiting on the person, and the talk
// about the one on top.
import { useEffect, useMemo, useRef, useState } from "react";

import type { InboxView } from "../../../shared/inbox";
import type { PendingCard } from "../../../shared/cards";
import type { TodoReportBlock } from "../../../shared/todo";
import { composeMessage } from "@/lib/composer-attachments";
import { citationAttachment } from "@/lib/citations";
import { listenLiveFrames } from "@/lib/live-events";
import { pointFrame, type PointBot, type PointLine, type PointReply } from "@/lib/point-chat";
import { randomUuid } from "@/lib/random-uuid";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { useCards, waitsNow } from "@/state/cards";
import { answerKindOf, headlineOf } from "../inbox/inbox-answer";
import { answerThread, choiceResponse, choicesOf, senderLabel, textOf } from "../inbox/inbox-view";
import type { CardResponse } from "@/lib/card-answer";

export interface DeckItem {
  id: string;
  look: "learn" | "act";
  from: string;
  botId: string;
  threadId: string;
  title: string;
  blocks: TodoReportBlock[];
  at: number;
  /** Answers a tap gives: words for the bot, or an ask's own answer. */
  picks: Array<{ label: string; answer?: CardResponse }>;
  /** The server's card; absent for a question or approval, which is answered or opened and has nothing to put off. */
  card?: PendingCard;
  requestId?: string;
}

const wordsOf = (block: TodoReportBlock) => block.parts.map((part) => (part.href && part.href !== part.text ? `${part.text} (${part.href})` : part.text)).join("");
export const plainText = (item: Pick<DeckItem, "blocks">): string => item.blocks.map(wordsOf).join("\n\n");

const fromCard = (card: PendingCard): DeckItem => ({
  id: card.id, look: card.kind, from: card.from, botId: card.botId, threadId: card.threadId, title: card.title, blocks: card.blocks, at: card.createdAt,
  picks: card.choices.map((label) => ({ label })), card,
});

/** Questions and approvals open now. One asked only in words is its report's own card already. */
export function askItems(view: InboxView | null): DeckItem[] {
  return (view?.rows ?? []).flatMap((row): DeckItem[] => {
    const kind = row.tab === "needs-you" ? answerKindOf(row) : "none";
    if (!view || kind === "none" || kind === "reply") return [];
    const text = textOf(row), title = headlineOf(row), requestId = row.card?.requestId, threadId = answerThread(view, row);
    if (!threadId) return [];
    const picks: DeckItem["picks"] = !requestId ? []
      : kind === "approval" ? [{ label: t("cards.allow"), answer: { behavior: "allow" } }, { label: t("cards.deny"), answer: { behavior: "deny" } }]
      : choicesOf(row).map((label) => ({ label, answer: choiceResponse(row, label) }));
    return [{ id: `ask:${row.id}`, look: "act", from: senderLabel(row), botId: row.origin?.botId ?? row.from.botId ?? "", threadId, title, at: row.at,
      blocks: text && text !== title ? [{ kind: "text", parts: [{ text }] }] : [], picks, ...(requestId && { requestId }) }];
  });
}

function useAsks(): DeckItem[] {
  const [view, setView] = useState<InboxView | null>(null);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => { timer = undefined; void api<InboxView>("/api/inbox").then((next) => { if (live) setView(next); }, () => {}); };
    // A bot's frame moves when what waits on the person does; several come at once.
    const soon = () => { timer ??= setTimeout(read, 400); };
    read();
    const stop = listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "bot") soon(); }, onMissedFrames: soon });
    return () => { live = false; clearTimeout(timer); stop(); };
  }, []);
  return useMemo(() => askItems(view), [view]);
}

/** Everything waiting now: asks first, then what needs them, then learning, each newest first. Null until read. */
export function useDeckItems(): DeckItem[] | null {
  const view = useCards(), asks = useAsks();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(timer); }, []);
  return useMemo(() => view && [...asks, ...view.cards.filter((card) => waitsNow(card, Math.max(now, Date.now()))).map(fromCard)], [view, asks, now]);
}

export interface Talk { lines: PointLine[]; reply: PointReply }
const QUIET: PointReply = { state: "idle", streaming: "" };

const quoted = (item: DeckItem) => citationAttachment(
  { ownerType: "bot", ownerId: item.botId, threadId: item.threadId, messageId: item.card?.messageId ?? item.id },
  { text: [item.title, plainText(item)].filter(Boolean).join("\n\n").slice(0, 4_000), start: 0, end: 0, prefix: "", suffix: "" });

const post = (botId: string, body: object) => api(`/api/bots/${encodeURIComponent(botId)}/messages`, { method: "POST", body: JSON.stringify(body), timeoutMs: 30_000 });

/** The talk about each card, in the chat it came from. The bot is given the card with the first words about it, and
 * again when another card was talked about in that chat since. */
export function useTalks() {
  const [talks, setTalks] = useState<Record<string, Talk>>({});
  /** By conversation: the card its live lines belong to. */
  const about = useRef(new Map<string, string>());
  const change = (id: string, next: (talk: Talk) => Talk) => setTalks((all) => { const was = all[id] ?? { lines: [], reply: QUIET }, is = next(was); return is === was ? all : { ...all, [id]: is }; });
  useEffect(() => listenLiveFrames({ onFrame: (frame) => {
    const threadId = frame.kind === "runtime" ? frame.event.threadId : frame.kind === "message" || frame.kind === "message.patch" ? frame.threadId : undefined;
    const id = threadId && about.current.get(threadId);
    if (!id) return;
    change(id, (talk) => {
      const next = pointFrame(talk.lines, talk.reply, frame as Parameters<typeof pointFrame>[2], threadId);
      return next.lines === talk.lines && next.reply === talk.reply ? talk : next;
    });
  } }), []);
  const say = async (item: DeckItem, words: string): Promise<void> => {
    const sendId = randomUuid(), fresh = about.current.get(item.threadId) !== item.id;
    about.current.set(item.threadId, item.id);
    change(item.id, (talk) => ({ lines: [...talk.lines, { id: sendId, role: "user", text: words }], reply: { state: "working", streaming: "" } }));
    try {
      await post(item.botId, { text: composeMessage(words, fresh ? [quoted(item)] : []), threadId: item.threadId, sendId });
    } catch (error) {
      about.current.delete(item.threadId);
      change(item.id, (talk) => ({ lines: talk.lines.filter((line) => line.id !== sendId), reply: QUIET }));
      throw error;
    }
  };
  return { talks, say };
}

/** Sends the bot to do it in a conversation of its own, and says which. */
export async function startJob(item: DeckItem): Promise<string> {
  const made = await api<{ task?: { threadId?: string } }>(`/api/bots/${encodeURIComponent(item.botId)}/tasks`,
    { method: "POST", body: JSON.stringify({ select: false, sendId: randomUuid(), title: item.title.slice(0, 80) }), timeoutMs: 15_000 });
  const threadId = made.task?.threadId;
  if (!threadId) throw new Error("no conversation");
  await post(item.botId, { text: composeMessage(t("cards.job.ask"), [quoted(item)]), threadId, sendId: randomUuid() });
  return threadId;
}

export type JobState = "working" | "needs-you" | "done";
/** How the bot sent to do it is getting on. Null until known, or when that conversation is gone. */
export function useJob(botId: string, threadId: string | undefined): JobState | null {
  const [job, setJob] = useState<{ threadId: string; state: JobState } | null>(null);
  useEffect(() => {
    if (!threadId) return;
    let live = true;
    const read = () => void api<{ bot: PointBot }>(`/api/bots/${encodeURIComponent(botId)}?messages=0`).then(({ bot }) => {
      const task = bot.tasks?.find((each) => each.threadId === threadId);
      if (live) setJob(task ? { threadId, state: task.activity === "waiting-on-you" ? "needs-you" : task.busy ? "working" : "done" } : null);
    }, () => {});
    read();
    const stop = listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "bot" && frame.bot.id === botId) read(); }, onMissedFrames: read });
    return () => { live = false; stop(); };
  }, [botId, threadId]);
  return job && job.threadId === threadId ? job.state : null;
}

/** Answers a question or an approval where it was asked. */
export const answerAsk = (item: DeckItem, answer: CardResponse) =>
  api(`/api/threads/${encodeURIComponent(item.threadId)}/respond`, { method: "POST", body: JSON.stringify({ requestId: item.requestId, ...answer }) });

/** The card as a page in the knowledge base's inbox, its links kept. */
export const saveToKb = (item: DeckItem) => api(`/api/kb/inbox?name=${encodeURIComponent(`${item.title.replace(/[\\/:*?"<>|\n]+/g, " ").trim().slice(0, 80) || "card"}.md`)}`,
  { method: "POST", headers: { "content-type": "text/markdown" }, body: `# ${item.title}\n\n${plainText(item)}\n` });
