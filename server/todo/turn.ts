// What the harness knows about a turn that reaches for the person's to-dos, from its own records only.
import { widgetActionByLabel } from "../../packages/phone-protocol/src/widget.ts";
import type { AppConfig } from "../config.ts";
import type { TodoTurn } from "../routes/todo-tool.ts";
import { workOrigin, type WorkOrigin } from "../peer-provenance.ts";
import { personKey } from "../person-key.ts";
import type { SessionRecord } from "../sessions.ts";
import type { BotRecord, Message, Store } from "../store.ts";
import { todoAdmission } from "./admission.ts";
import { shownSeq } from "./context.ts";
import { opensATurn, saidByThePerson } from "./external-reads.ts";

export interface TodoCapability { botId: string; threadId: string; generation: string; depth: number; roomHandoffId?: string }

export interface TodoTurnDeps<C extends TodoCapability> {
  store: Pick<Store, "bot" | "taskByThread" | "messagesFor" | "activePath">;
  config(): AppConfig;
  team: boolean;
  /** The bot as it runs this conversation, with the thread's own model. */
  speaking(botId: string, threadId: string): BotRecord | null | undefined;
  /** Why the person's own request is not behind this turn, by the rule a check-back is set under; null when it is. */
  refusal(capability: C): string | null;
  request(threadId: string): { messageId?: string; woken?: true; origin?: WorkOrigin } | undefined;
  /** Who pressed a card, as a session's person key; undefined at this computer. */
  cardAnswerer?(card: NonNullable<Message["card"]>): string | undefined;
  botApi(threadId: string): boolean;
  sessions(): ReadonlyArray<Pick<SessionRecord, "id" | "email" | "scopes" | "audience" | "token">>;
  /** The key an owner's own Cloud lines carry. */
  cloudOwnerKey?: string;
}

/** Words or a card's answer that reached the bot from someone other than the owner. */
function byAnother<C extends TodoCapability>(deps: TodoTurnDeps<C>, line: Message): boolean {
  if (line.card) return line.card.answeredBy?.kind === "worker" || !isOwner(deps, deps.cardAnswerer?.(line.card));
  return line.role === "user" && !line.automated && !line.peerAsk && !line.aside && !line.peopleOnly && !ownersLine(deps, line);
}

const typed = (line: Message | undefined) => line?.role === "user" && !line.automated && !line.peerAsk && !line.aside && !line.peopleOnly;

/** Security: these lines carry someone else's words (an app's, the Data result on screen), so they are never the
 * person's own, and the turn has read from outside. */
const carries = (line: Message) => Boolean(line.fromApp || line.dataContext);

const repliedTo = (lines: readonly Message[], line: Message | undefined) => (line?.replyToId ? lines.find((each) => each.id === line.replyToId) : undefined);

/** Security: a press on a widget carries the words whoever drew it chose (the bot, or a card quoting an email). */
function buttonPress(lines: readonly Message[], line: Message): boolean {
  const root = repliedTo(lines, line)?.widget?.root;
  return Boolean(root && widgetActionByLabel(root, line.text ?? ""));
}

/** Their own words, sent about something that holds someone else's: a page or file pointed at, a browser page, or a card
 * built from mail and calendar. */
const beside = (lines: readonly Message[], line: Message) => Boolean(line.pointed?.length || line.attachedPage || repliedTo(lines, line)?.serverCard);

/** What the composers (desktop `composeMessage`, the phones' `SharedMessage`) put into a line for what came with it.
 * A paste runs to the last closing tag, since pasted words may hold one. */
const IMAGE_TAG = /<attached-image\b[^\n]*\/>/g;
const FILE_TAG = /<attached-file\b[^\n]*\/>/g;
const PASTED = /<pasted-text\b[^>]*>(?:[\s\S]*<\/pasted-text>|[\s\S]*$)/g;
const QUOTED = /<!--omb-citation-v1:[\w-]+-->\n> Quoted message:(?:\n>[^\n]*)*/g;
export const typedWords = (text: string) => [PASTED, QUOTED, IMAGE_TAG, FILE_TAG].reduce((left, mark) => left.replace(mark, ""), text).trim();

/** The to-dos of the saved card the line replies to. */
function replied(lines: readonly Message[], line: Message | undefined): { replied?: string[] } {
  const card = repliedTo(lines, line)?.todo;
  return card?.kind === "saved" ? { replied: card.items.flatMap((item) => item.todoId ?? []) } : {};
}

/** The owner, by the rule of `/api/todos`. A line with no sender came over loopback: the desktop, this machine's browser
 * or the phone through the companion. */
function ownersLine<C extends TodoCapability>(deps: TodoTurnDeps<C>, line: Message): boolean {
  return !line.relayed && isOwner(deps, line.sender?.id);
}

function isOwner<C extends TodoCapability>(deps: TodoTurnDeps<C>, person: string | undefined): boolean {
  if (!person || person === deps.cloudOwnerKey) return true;
  const theirs = deps.sessions().filter((session) => personKey(session) === person);
  return theirs.length > 0 && theirs.every((session) => !session.token && session.audience !== "guest" && session.scopes.includes("admin"));
}

export function todoTurn<C extends TodoCapability>(deps: TodoTurnDeps<C>, capability: C): TodoTurn | null {
  const sight = todoSight(deps, capability);
  return sight?.writes ? sight.turn : null;
}

/** A line the owner typed to the bot in a conversation of their own: what may press a card in words. */
export const ownersWords = <C extends TodoCapability>(deps: TodoTurnDeps<C>, line: Message): boolean => Boolean(typed(line)) && !carries(line) && !byAnother(deps, line);

/** A turn that may see the list, and whether its model was admitted to write it. */
export function todoSight<C extends TodoCapability>(deps: TodoTurnDeps<C>, capability: C): { turn: TodoTurn; writes: boolean } | null {
  const { botId, threadId, generation } = capability;
  const bot = deps.store.bot(botId), speaking = deps.speaking(botId, threadId) ?? bot;
  if (!bot || !speaking || deps.team || bot.seesTodos === false || deps.botApi(threadId) || deps.refusal(capability) !== null) return null;
  const admission = todoAdmission(deps.config(), speaking.modelSelection);

  const request = deps.request(threadId);
  const lines = deps.store.messagesFor(threadId);
  const message = lines.find((line) => line.id === request?.messageId);
  const path = deps.store.activePath(threadId);
  const asked = path.findIndex((line) => line.id === message?.id);
  // Lines that waited together start one turn, and a steered one joins it.
  let first = asked;
  while (message?.queueId && first > 0 && path[first - 1]!.role === "user" && path[first - 1]!.queueId) first--;
  const since = asked < 0 ? (message ? [message] : []) : path.slice(first);
  // Security: the list opens only to a turn an owner's line provably stands behind, and anyone else's words close it.
  // A check-back's wake names no line, and its note is whatever the turn that set it was asked: the line it was set
  // for must be here, in a conversation nobody else has ever written or answered in.
  if (request?.woken) {
    const asked = request.origin?.kind === "user" ? request.origin.request : undefined;
    if (asked === undefined || lines.some((line) => byAnother(deps, line)) || !lines.some((line) => { const origin = workOrigin(line); return typed(line) && origin.kind === "user" && origin.request === asked; })) return null;
  } else if (!typed(message) || since.some((line) => byAnother(deps, line))) return null;
  const turnLines = since.filter((line) => line === message || saidByThePerson(line));

  const own = turnLines.filter((line) => !carries(line) && !buttonPress(lines, line));
  const borrowed = own.length < turnLines.length;

  const some = (test: (line: Message) => boolean | undefined) => turnLines.some((line) => test(line));
  const marked = (mark: RegExp) => some((line) => (line.text ?? "").search(mark) >= 0);
  const via = some((line) => line.attachments?.some((each) => each.kind === "file")) || marked(FILE_TAG) ? "file" as const
    : some((line) => line.attachments?.some((each) => each.kind === "image")) || marked(IMAGE_TAG) ? "image" as const
      : marked(PASTED) || marked(QUOTED) ? "pasted" as const
        : some((line) => line.via === "call") ? "voice" as const : undefined;

  const task = deps.store.taskByThread(botId, threadId);
  const cursor = task?.resumeCursors[speaking.modelSelection.instanceId];
  // A mark made before the engine named its session cannot be told from this session's.
  const current = (mark: { sessionId: string } | undefined) => Boolean(mark && (mark.sessionId === "" || mark.sessionId === cursor));
  const previous = path.slice(0, first < 0 ? path.length : first).findLast((line) => opensATurn(line) && line.id !== message?.id);
  const external = task?.externalRead;
  const outsideNow = !admission.seesToolReads || borrowed || some((line) => beside(lines, line))
    || Boolean(external && (turnLines.some((line) => line.id === external.messageId) || (current(external) && external.messageId === previous?.id)));
  return { writes: admission.write, turn: {
    mode: request?.woken ? "view" : "write",
    botId, botName: bot.name, threadId, turnId: generation,
    ...(message ? { messageId: message.id, headId: lines.find((line) => line.role === "user" && line.parentId === message.parentId)!.id } : {}),
    said: own.map((line) => typedWords(line.text ?? "")).join("\n"),
    ...replied(lines, message),
    ...(via && !borrowed ? { input: { via, admitted: via !== "file" && admission.inputs.includes(via) } } : {}),
    reads: { outsideNow, silencesGuarded: outsideNow || current(external) || current(task?.localRead) },
    seenSeq: shownSeq(threadId, generation),
  } };
}
