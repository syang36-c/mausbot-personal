// What the deck shows and sends: the server's cards, the questions and approvals waiting on the person, and the talk
// about the one on top.
import { useEffect, useMemo, useRef, useState } from "react";

import type { InboxView } from "../../../shared/inbox";
import { openChoice, type PendingCard } from "../../../shared/cards";
import type { TodoReportBlock } from "../../../shared/todo";
import { composeMessage } from "@/lib/composer-attachments";
import { citationAttachment } from "@/lib/citations";
import { listenLiveFrames } from "@/lib/live-events";
import { turnNowPhrases } from "@/lib/live-activity";
import { choiceIsSelected, modelChoices, modelSelectionForPick } from "@/lib/model-choices";
import { modelOptionLabel } from "@/lib/model-label";
import { configuredModelInstances, engineDisplayName } from "@/lib/engine-rail";
import { pointFrame, type PointLine, type PointReply } from "@/lib/point-chat";
import { randomUuid } from "@/lib/random-uuid";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { InstanceInfo, Message, ModelSelection } from "@/state/store";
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
  /** Answers a tap gives: words for the bot, an ask's own answer, or the start of words they finish (`fill`). */
  picks: Array<{ label: string; answer?: CardResponse; fill?: string }>;
  /** The server's card; absent for a question or approval, which is answered or opened and has nothing to put off. */
  card?: PendingCard;
  requestId?: string;
}

const wordsOf = (block: TodoReportBlock) => block.parts.map((part) => (part.href && part.href !== part.text ? `${part.text} (${part.href})` : part.text)).join("");
export const plainText = (item: Pick<DeckItem, "blocks">): string => item.blocks.map(wordsOf).join("\n\n");

/** "Keep: <for what>" is an answer they have to finish. */
const pickOf = (label: string): DeckItem["picks"][number] => {
  const fill = openChoice(label);
  return fill ? { label: `${fill.replace(/[\s:：]+$/, "")}…`, fill } : { label };
};
const fromCard = (card: PendingCard): DeckItem => ({
  id: card.id, look: card.kind, from: card.from, botId: card.botId, threadId: card.threadId, title: card.title, blocks: card.blocks, at: card.createdAt,
  picks: card.choices.map(pickOf), card,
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

export interface Talk { lines: PointLine[]; reply: PointReply; /** When they last wrote, and the last step the bot said it took since. */ since: number; step?: string }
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
  const change = (id: string, next: (talk: Talk) => Talk) => setTalks((all) => { const was = all[id] ?? { lines: [], reply: QUIET, since: 0 }, is = next(was); return is === was ? all : { ...all, [id]: is }; });
  useEffect(() => listenLiveFrames({ onFrame: (frame) => {
    const threadId = frame.kind === "runtime" ? frame.event.threadId : frame.kind === "message" || frame.kind === "message.patch" ? frame.threadId : undefined;
    const id = threadId && about.current.get(threadId);
    if (!id) return;
    const row = frame.kind === "message" || frame.kind === "message.patch" ? frame.message : undefined;
    // A finished step stays up until the next one: they come seconds apart and are often over at once.
    const step = row?.kind === "activity" && row.tool ? turnNowPhrases(null, { ...row, tool: { ...row.tool, ok: undefined } } as Message)?.phrases[0] : undefined;
    if (step) change(id, (talk) => ({ ...talk, step }));
    change(id, (talk) => {
      const next = pointFrame(talk.lines, talk.reply, frame as Parameters<typeof pointFrame>[2], threadId);
      return next.lines === talk.lines && next.reply === talk.reply ? talk : { ...talk, ...next };
    });
  } }), []);
  const say = async (item: DeckItem, words: string): Promise<void> => {
    const sendId = randomUuid(), fresh = about.current.get(item.threadId) !== item.id;
    about.current.set(item.threadId, item.id);
    change(item.id, (talk) => ({ lines: [...talk.lines, { id: sendId, role: "user", text: words }], reply: { state: "working", streaming: "" }, since: Date.now() }));
    try {
      await post(item.botId, { text: composeMessage(words, fresh ? [quoted(item)] : []), threadId: item.threadId, sendId });
    } catch (error) {
      about.current.delete(item.threadId);
      change(item.id, (talk) => ({ ...talk, lines: talk.lines.filter((line) => line.id !== sendId), reply: QUIET }));
      throw error;
    }
  };
  return { talks, say };
}

export interface TalkModel { name: string; value: string; groups: Array<{ label: string; options: Array<{ value: string; label: string }> }>; pick: (value: string) => Promise<void> }
type Models = { modelSelection: ModelSelection; tasks?: Array<{ threadId: string; modelSelection?: ModelSelection }> };

/** The model that answers in a conversation, and the ones to pick instead: the conversation's own, as in its chat. */
export function useTalkModel(botId: string, threadId: string): TalkModel | null {
  const [read, setRead] = useState<{ threadId: string; instances: InstanceInfo[]; selection: ModelSelection } | null>(null);
  const own = (bot: Models) => bot.tasks?.find((task) => task.threadId === threadId)?.modelSelection ?? bot.modelSelection;
  useEffect(() => {
    if (!botId) return;
    let live = true;
    void Promise.all([api<{ instances: InstanceInfo[] }>("/api/instances"), api<{ bot: Models }>(`/api/bots/${encodeURIComponent(botId)}?messages=0`)])
      .then(([{ instances }, { bot }]) => { if (live) setRead({ threadId, instances, selection: own(bot) }); }, () => {});
    // Picked in the app or on the phone, it changes here too.
    const stop = listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "bot" && frame.bot.id === botId) setRead((was) => was && { ...was, selection: own(frame.bot as Models) }); }, onMissedFrames: () => {} });
    return () => { live = false; stop(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [botId, threadId]);
  return useMemo(() => {
    if (!read || read.threadId !== threadId) return null;
    const { instances, selection } = read;
    const listed = configuredModelInstances(instances, selection.instanceId).filter((one) => !one.policy && one.snapshot.state === "available" && one.snapshot.authenticated !== false)
      .map((instance) => ({ instance, choices: modelChoices(instance, instance.models.options).filter((one) => !one.orgBlocked && one.needsCliUpdate === undefined) }));
    const groups = listed.filter(({ choices }) => choices.length).map(({ instance, choices }) => ({ label: engineDisplayName(instance), options: choices.map((one) => ({ value: JSON.stringify([instance.instanceId, one.id]), label: modelOptionLabel(one) })) }));
    const now = listed.find(({ instance }) => instance.instanceId === selection.instanceId)?.choices.find((one) => choiceIsSelected(one, selection));
    return {
      name: now ? modelOptionLabel(now) : selection.model, value: now ? JSON.stringify([selection.instanceId, now.id]) : "", groups,
      pick: async (value) => {
        const [instanceId, id] = JSON.parse(value) as [string, string];
        const { instance, choices } = listed.find((one) => one.instance.instanceId === instanceId)!, choice = choices.find((one) => one.id === id)!;
        const modelSelection = { ...modelSelectionForPick(selection, instance, choice.nativeModel ?? choice.id), ...(choice.variant && { variant: choice.variant }) };
        const { bot } = await api<{ bot: Models }>(`/api/bots/${encodeURIComponent(botId)}/tasks/${encodeURIComponent(threadId)}`, { method: "PATCH", body: JSON.stringify({ modelSelection }) });
        setRead((was) => was && { ...was, selection: own(bot) });
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, botId, threadId]);
}

/** Answers a question or an approval where it was asked. */
export const answerAsk = (item: DeckItem, answer: CardResponse) =>
  api(`/api/threads/${encodeURIComponent(item.threadId)}/respond`, { method: "POST", body: JSON.stringify({ requestId: item.requestId, ...answer }) });

/** The card as a page in the knowledge base's inbox, its links kept. */
export const saveToKb = (item: DeckItem) => api(`/api/kb/inbox?name=${encodeURIComponent(`${item.title.replace(/[\\/:*?"<>|\n]+/g, " ").trim().slice(0, 80) || "card"}.md`)}`,
  { method: "POST", headers: { "content-type": "text/markdown" }, body: `# ${item.title}\n\n${plainText(item)}\n` });
