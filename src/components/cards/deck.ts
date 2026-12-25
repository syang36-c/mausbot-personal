// What the deck shows and sends: the server's cards, the questions and approvals waiting on the person, and the talk
// about the one on top.
import { useEffect, useMemo, useRef, useState } from "react";

import type { InboxView } from "../../../shared/inbox";
import { openChoice, type PendingCard } from "../../../shared/cards";
import { branchPath } from "../../../shared/conversation-branch";
import type { TodoReportBlock } from "../../../shared/todo";
import { composeMessage } from "@/lib/composer-attachments";
import { citationAttachment } from "@/lib/citations";
import { listenLiveFrames } from "@/lib/live-events";
import { choiceIsSelected, modelChoices, modelSelectionForPick } from "@/lib/model-choices";
import { modelOptionLabel } from "@/lib/model-label";
import { configuredModelInstances, engineDisplayName } from "@/lib/engine-rail";
import { randomUuid } from "@/lib/random-uuid";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { InstanceInfo, Message, ModelSelection, Task } from "@/state/store";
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

type Doing = Pick<Task, "threadId" | "busy" | "activity" | "turnStartedAt" | "waitingForTeammates">;
/** One card's own conversation as the server has it, and what its bot is saying now. */
interface Conversation { messages: Message[]; /** The last message of the version shown: an edited one starts another. */ leaf?: string | null; task?: Doing; streaming: string; failed: boolean }
export interface Talk extends Conversation { threadId?: string; /** Said here, not in the conversation yet. */ sending: Array<{ id: string; text: string; queued?: true }> }
const EMPTY: Conversation = { messages: [], streaming: "", failed: false };

const quoted = (item: DeckItem) => citationAttachment(
  { ownerType: "bot", ownerId: item.botId, threadId: item.threadId, messageId: item.card?.messageId ?? item.id },
  { text: [`${item.from}：${item.title}`, plainText(item)].filter(Boolean).join("\n\n").slice(0, 4_000), start: 0, end: 0, prefix: "", suffix: "" });
const withRow = <T extends Pick<Conversation, "messages" | "leaf">>(talk: T, row: Message): T =>
  (talk.messages.some((one) => one.id === row.id) ? { ...talk, messages: talk.messages.map((one) => (one.id === row.id ? { ...one, ...row } : one)) }
    : { ...talk, messages: [...talk.messages, row], leaf: (row.parentId ?? null) === (talk.leaf ?? null) ? row.id : talk.leaf });

/** What was said about each card, in a conversation of that card's own: read when the card comes up, live after that. */
export function useTalks(item: DeckItem | undefined) {
  const [talks, setTalks] = useState<Record<string, Conversation>>({});
  const [sending, setSending] = useState<Record<string, Talk["sending"]>>({});
  /** The conversations followed, and by card the one begun here before the list says so. */
  const followed = useRef(new Map<string, string>()), begun = useRef(new Map<string, string>());
  /** The reading under way: one begun before frames were missed says nothing any more. */
  const round = useRef(0);
  /** By card: its last send, which the next waits for, and the conversations already given the card. */
  const sent = useRef(new Map<string, Promise<unknown>>()), told = useRef(new Set<string>());
  const change = (threadId: string, next: (talk: Conversation) => Conversation) => setTalks((all) => ({ ...all, [threadId]: next(all[threadId] ?? EMPTY) }));
  const load = (threadId: string, botId: string) => {
    const now = round.current;
    void Promise.all([api<{ messages: Message[]; activeLeafId?: string | null }>(`/api/threads/${encodeURIComponent(threadId)}/messages?limit=200`), api<{ bot: { tasks?: Doing[] } }>(`/api/bots/${encodeURIComponent(botId)}?messages=0`)])
      // What came live meanwhile is newer than what was read.
      .then(([page, { bot }]) => { if (now === round.current) change(threadId, (was) => ({ ...was, ...was.messages.reduce(withRow, { messages: page.messages, leaf: page.activeLeafId }), task: was.task ?? bot.tasks?.find((task) => task.threadId === threadId) })); }, () => {});
  };
  const follow = (threadId: string, botId: string) => { if (!followed.current.has(threadId)) { followed.current.set(threadId, botId); load(threadId, botId); } };
  useEffect(() => listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind === "bot") {
        for (const task of (frame.bot.tasks ?? []) as Doing[]) if (followed.current.has(task.threadId)) change(task.threadId, (talk) => ({ ...talk, task }));
        return;
      }
      if (frame.kind === "thread") { if (followed.current.has(frame.threadId)) change(frame.threadId, (talk) => ({ ...talk, leaf: frame.activeLeafId })); return; }
      const threadId = frame.kind === "runtime" ? frame.event.threadId : frame.kind === "message" || frame.kind === "message.patch" ? frame.threadId : undefined;
      if (!threadId || !followed.current.has(threadId)) return;
      if (frame.kind === "message" || frame.kind === "message.patch") {
        const row = frame.message as Message;
        change(threadId, (talk) => ({ ...withRow(talk, row), ...(row.role === "bot" && row.kind === "text" && { streaming: "" }) }));
      } else if (frame.kind === "runtime") {
        const event = frame.event;
        if (event.type === "content.delta" && event.streamKind === "assistant_text") change(threadId, (talk) => ({ ...talk, streaming: talk.streaming + event.delta }));
        else if (event.type === "turn.started") change(threadId, (talk) => ({ ...talk, streaming: "", failed: false }));
        else if (event.type === "turn.completed") change(threadId, (talk) => ({ ...talk, streaming: "", failed: !event.ok && !talk.streaming }));
      }
    },
    onMissedFrames: () => { round.current++; setTalks({}); for (const [threadId, botId] of followed.current) load(threadId, botId); },
  }), []);
  const threadOf = (one: DeckItem) => one.card?.talkThreadId ?? begun.current.get(one.id);
  const threadId = item && threadOf(item), botId = item?.botId;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (threadId && botId) follow(threadId, botId); }, [threadId, botId]);
  // The list knows it now; deleted later, the next words begin another.
  useEffect(() => { if (item?.card?.talkThreadId) begun.current.delete(item.id); }, [item]);

  /** The card's conversation, begun when it has none. */
  const open = async (one: DeckItem): Promise<string> => {
    const has = threadOf(one);
    if (has) return has;
    const { threadId: made } = await api<{ threadId: string }>(`/api/cards/${encodeURIComponent(one.id)}/talk`, { method: "POST" });
    begun.current.set(one.id, made);
    follow(made, one.botId);
    return made;
  };
  const say = async (one: DeckItem, words: string): Promise<void> => {
    const id = randomUuid(), set = (next: (lines: Talk["sending"]) => Talk["sending"]) => setSending((all) => ({ ...all, [one.id]: next(all[one.id] ?? []) }));
    set((lines) => [...lines, { id, text: words }]);
    const before = sent.current.get(one.id), { promise: over, resolve } = Promise.withResolvers<void>();
    sent.current.set(one.id, over);
    try {
      await before;
      const to = await open(one), first = !told.current.has(to) && !talks[to]?.messages.some((message) => message.role === "user");
      const got = await api<{ queued?: boolean; message?: Message }>(`/api/bots/${encodeURIComponent(one.botId)}/messages`,
        { method: "POST", body: JSON.stringify({ text: composeMessage(words, first ? [quoted(one)] : []), threadId: to, sendId: id }), timeoutMs: 30_000 });
      told.current.add(to);
      if (got.message) change(to, (talk) => withRow(talk, got.message!));
      set((lines) => (got.queued ? lines.map((line) => (line.id === id ? { ...line, queued: true } : line)) : lines.filter((line) => line.id !== id)));
    } catch (error) {
      set((lines) => lines.filter((line) => line.id !== id));
      throw error;
    } finally { resolve(); }
  };
  const talk = useMemo((): Talk | undefined => {
    if (!item) return undefined;
    const own = (threadId && talks[threadId]) || EMPTY, came = new Set(own.messages.map((message) => message.sendId));
    // Queued words it did not come to were taken back in the chat.
    return { ...own, ...(own.leaf && { messages: branchPath(own.messages, own.leaf) }), threadId, sending: (sending[item.id] ?? []).filter((line) => !came.has(line.id) && !(line.queued && own.task && !own.task.busy)) };
  }, [item, threadId, talks, sending]);
  return { talk, say, open };
}

export interface TalkModel { name: string; value: string; groups: Array<{ label: string; options: Array<{ value: string; label: string }> }>; pick: (value: string) => Promise<void> }
type Models = { modelSelection: ModelSelection; tasks?: Array<{ threadId: string; modelSelection?: ModelSelection }> };

/** The model that answers about a card, and the ones to pick instead: its own conversation's (`open`), or until that is
 * begun the one of the chat it came from. */
export function useTalkModel(botId: string, threadId: string, open: () => Promise<string>): TalkModel | null {
  const [read, setRead] = useState<{ threadId: string; instances: InstanceInfo[]; selection: ModelSelection } | null>(null);
  // Two cards from one chat share everything the memo below is made from.
  const latest = useRef(open);
  latest.current = open;
  const own = (bot: Models) => bot.tasks?.find((task) => task.threadId === threadId)?.modelSelection ?? bot.modelSelection;
  useEffect(() => {
    if (!botId) return;
    let live = true;
    void Promise.all([api<{ instances: InstanceInfo[] }>("/api/instances"), api<{ bot: Models }>(`/api/bots/${encodeURIComponent(botId)}?messages=0`)])
      .then(([{ instances }, { bot }]) => { if (live) setRead({ threadId, instances, selection: own(bot) }); }, () => {});
    // Picked in the app or on the phone, it changes here too.
    const stop = listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "bot" && frame.bot.id === botId && (!frame.tasksPartial || frame.bot.tasks?.some((task) => task.threadId === threadId))) setRead((was) => was && { ...was, selection: own(frame.bot as Models) }); }, onMissedFrames: () => {} });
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
        await api(`/api/bots/${encodeURIComponent(botId)}/tasks/${encodeURIComponent(await latest.current())}`, { method: "PATCH", body: JSON.stringify({ modelSelection }) });
        setRead((was) => was && { ...was, selection: modelSelection });
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, botId, threadId]);
}

/** Answers a question or an approval where it was asked. */
export const answerAsk = (item: DeckItem, answer: CardResponse) =>
  api(`/api/threads/${encodeURIComponent(item.threadId)}/respond`, { method: "POST", body: JSON.stringify({ requestId: item.requestId, ...answer }) });

/** Whether every page the card links to is already in the knowledge base, told by the folders the pages are in. */
export const guessAlreadyKept = (item: DeckItem) => {
  const links = item.blocks.flatMap((block) => block.parts.flatMap((part) => part.href ?? []));
  return links.length > 0 && links.every((href) => /^file:.*\/kb\/wiki\/[^/]+\.md$/.test(href));
};

/** Gives the card, with who said it and when, to the knowledge base's steward to file; its links are kept. */
export const saveToKb = (item: DeckItem) => api(`/api/kb/inbox?name=${encodeURIComponent(`${item.title.replace(/[\\/:*?"<>|\n]+/g, " ").trim().slice(0, 80) || "card"}.md`)}`,
  { method: "POST", headers: { "content-type": "text/markdown" }, body: `# ${item.title}\n\n${item.from} · ${new Date(item.at).toISOString().slice(0, 10)}\n\n${plainText(item)}\n` });
