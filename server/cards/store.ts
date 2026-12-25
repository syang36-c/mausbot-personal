// The cards in messages.db: made when a report or a bot's reply leaves the person something, changed only by them.
import { answersChoice, LEARN_DAYS, type CardChange, type CardKind, type CardsView, type PendingCard } from "../../shared/cards.ts";
import type { TodoReportBlock } from "../../shared/todo.ts";
import { durableTransaction } from "../message-db.ts";
import { cardBlocks } from "../todo/reports.ts";

const DAY = 86_400_000;

export interface CardSource { /** Stable for one run or one call: said twice, it makes no second card. */ key: string; kind: CardKind; from: string; botId: string; threadId: string; messageId?: string; automationId?: string }
export interface CardText { title: string; blocks: TodoReportBlock[]; choices?: string[] }

const words = (block: TodoReportBlock) => block.parts.map((part) => part.text).join("").trim();
const NUMBERED = /^\d{1,2}[.、]\s*(?=\S)/;
/** A heading that says its whole story: the headline up to its colon, and more than a title has room for after it. */
const TOLD = /^(.{4,60}?)(?:：|: )\s*(.{30,})$/s;

/** A digest's closing "reply 学 1 to keep it": the cards have no numbers and take the answer themselves. */
const guessReplyHint = (block: TodoReportBlock) => block.kind === "text" && /^[^\n]*回复?\s*[「“"][^」”"\n]*\d[」”"][^\n]*$/.test(words(block));

/** A report's items: one for each numbered heading when it has several, else the whole report under `title`. Words
 * before the first item go with it; a heading with no number is part of the item it stands in. */
export function reportItems(note: string, title: string): CardText[] {
  const blocks = cardBlocks(note);
  const starts = blocks.flatMap((block, at) => (block.kind === "heading" && NUMBERED.test(words(block)) ? [at] : []));
  if (starts.length < 2) return [{ title, blocks }];
  if (guessReplyHint(blocks.at(-1)!)) blocks.pop();
  return starts.map((start, at) => {
    const links = blocks[start]!.parts.filter((part) => part.href);
    const heading = words(blocks[start]!).replace(NUMBERED, ""), [, headline = heading, story] = TOLD.exec(heading) ?? [];
    return {
      title: headline,
      blocks: [...(at ? [] : blocks.slice(0, start)), ...(story ? [{ kind: "text" as const, parts: [{ text: story }] }] : []), ...links.map((part) => ({ kind: "text" as const, parts: [part] })), ...blocks.slice(start + 1, starts[at + 1])],
    };
  });
}

type Row = Record<string, string | number | null>;
const cardOf = (row: Row): PendingCard => ({
  id: String(row.id), kind: row.kind as CardKind, from: String(row.origin), botId: String(row.bot_id), threadId: String(row.thread_id),
  ...(row.message_id && { messageId: String(row.message_id) }), ...(row.automation && { automationId: String(row.automation) }), title: String(row.title),
  blocks: JSON.parse(String(row.blocks)) as TodoReportBlock[], choices: JSON.parse(String(row.choices)) as string[],
  state: row.state as PendingCard["state"], createdAt: Number(row.created_at),
  ...(row.show_at && { showAt: Number(row.show_at) }), ...(row.saved_at && { savedAt: Number(row.saved_at) }), ...(row.talk_thread_id && { talkThreadId: String(row.talk_thread_id) }),
});

/** The last waiting card of one report was handled, or taken back (`open`). `newest`: no later report of the same
 * automation has come. */
export interface ReportLeft { automationId: string; threadId: string; messageId?: string; newest: boolean; open: boolean }

export function createCards(deps: { now: () => number; newId: () => string; changed: () => void; report?: (left: ReportLeft) => void }) {
  // A learning card put off past its week still comes back for the day it was put off to.
  const live = "state = 'open' AND (kind <> 'learn' OR max(created_at, coalesce(show_at, 0)) > ?)";
  const since = () => deps.now() - LEARN_DAYS * DAY;
  const write = (sql: string, ...values: Array<string | number | null>): boolean => {
    const wrote = durableTransaction((db) => Number(db.prepare(sql).run(...values).changes) > 0);
    if (wrote) deps.changed();
    return wrote;
  };
  const read = (id: string) => durableTransaction((db) => db.prepare("SELECT * FROM cards WHERE id = ?").get(id) as Row | undefined);
  /** A press on a card, told to its report when no other card of it waits. */
  const move = (id: string, sql: string, ...values: Array<string | number | null>): boolean => {
    const row = write(sql, ...values, id) && read(id);
    if (!row) return false;
    if (row.automation) {
      const has = (where: string, ...values: Array<string | number>) => durableTransaction((db) => Boolean(db.prepare(`SELECT 1 FROM cards WHERE automation = ? AND ${where} LIMIT 1`).get(row.automation!, ...values)));
      if (!has(`created_at = ? AND id <> ? AND ${live}`, row.created_at!, id, since())) deps.report?.({ automationId: String(row.automation), threadId: String(row.thread_id), ...(row.message_id && { messageId: String(row.message_id) }), newest: !has("created_at > ?", row.created_at!), open: row.state === "open" });
    }
    return true;
  };
  return {
    card: (id: string): PendingCard | null => { const row = read(id); return row ? cardOf(row) : null; },
    talkIn(id: string, threadId: string): void { write("UPDATE cards SET talk_thread_id = ? WHERE id = ?", threadId, id); },
    view: (): CardsView => durableTransaction((db) => ({
      cards: (db.prepare(`SELECT * FROM cards WHERE ${live} ORDER BY kind, created_at DESC, no`).all(since()) as Row[]).map(cardOf),
      reports: Object.fromEntries((db.prepare(`SELECT message_id, count(*) AS total, sum(${live}) AS open FROM cards WHERE message_id IS NOT NULL GROUP BY message_id`).all(since()) as Row[])
        .map((row) => [String(row.message_id), { total: Number(row.total), left: Number(row.open) }])),
    })),
    /** `asks`: a question the bot waits on. One with answers to pick from closes when one of them is written in that chat. */
    add(source: CardSource, items: CardText[], asks = false): void {
      const at = deps.now();
      const added = durableTransaction((db) => {
        const insert = db.prepare(`INSERT INTO cards(id, source_key, kind, origin, bot_id, thread_id, message_id, automation, title, blocks, choices, asks, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_key) DO NOTHING`);
        return items.reduce((made, item, no) => made + Number(insert.run(deps.newId(), `${source.key}:${no}`, source.kind, source.from, source.botId, source.threadId,
          source.messageId ?? null, source.automationId ?? null, item.title.slice(0, 1000), JSON.stringify(item.blocks), JSON.stringify(item.choices ?? []), Number(asks), at).changes), 0);
      });
      if (added) deps.changed();
    },
    change(id: string, change: CardChange): boolean {
      switch (change.action) {
        case "done": case "todo": case "deleted": return move(id, "UPDATE cards SET state = ?, closed_at = ? WHERE id = ?", change.action, deps.now());
        case "reopen": return move(id, "UPDATE cards SET state = 'open', closed_at = NULL, show_at = NULL WHERE id = ?");
        case "later": return write("UPDATE cards SET show_at = ? WHERE id = ? AND state = 'open'", change.until, id);
        case "saved": return write("UPDATE cards SET saved_at = ? WHERE id = ?", deps.now(), id);
      }
    },
    /** They wrote `words` in the chat: the newest question there that they answer is settled. Anything else, a question
     * about it or about another card, leaves it for Done. True when no question waited there: they mean the chat's newest report. */
    answered(threadId: string, words: string): boolean {
      const asked = durableTransaction((db) => db.prepare("SELECT id, choices FROM cards WHERE thread_id = ? AND (asks = 1 OR choices <> '[]') AND state = 'open' ORDER BY no DESC").all(threadId) as Array<{ id: string; choices: string }>);
      const hit = asked.find((card) => (JSON.parse(card.choices) as string[]).some((choice) => answersChoice(words.trim(), choice)));
      if (hit) move(hit.id, "UPDATE cards SET state = 'done', closed_at = ? WHERE id = ?", deps.now());
      return !asked.length;
    },
    /** The chat was deleted, and what was said in it goes too; a card whose own talk it was starts another. */
    forget(threadId: string): void {
      write("DELETE FROM cards WHERE thread_id = ?", threadId);
      write("UPDATE cards SET talk_thread_id = NULL WHERE talk_thread_id = ?", threadId);
    },
  };
}
