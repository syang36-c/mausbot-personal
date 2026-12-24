// The cards in messages.db: made when a report or a bot's reply leaves the person something, changed only by them.
import { LEARN_DAYS, openChoice, type CardChange, type CardKind, type CardsView, type PendingCard } from "../../shared/cards.ts";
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

/** A report's items: one for each numbered heading when it has several, else the whole report under `title`. Words
 * before the first item go with it; a heading with no number is part of the item it stands in. */
export function reportItems(note: string, title: string): CardText[] {
  const blocks = cardBlocks(note);
  const starts = blocks.flatMap((block, at) => (block.kind === "heading" && NUMBERED.test(words(block)) ? [at] : []));
  if (starts.length < 2) return [{ title, blocks }];
  return starts.map((start, at) => {
    const heading = words(blocks[start]!).replace(NUMBERED, ""), [, headline = heading, story] = TOLD.exec(heading) ?? [];
    return {
      title: headline,
      blocks: [...(at ? [] : blocks.slice(0, start)), ...(story ? [{ kind: "text" as const, parts: [{ text: story }] }] : []), ...blocks.slice(start + 1, starts[at + 1])],
    };
  });
}

/** "Keep: <for what>" is answered by words that start as it does, any other choice by itself. */
const answers = (said: string, choice: string): boolean => {
  const open = openChoice(choice);
  return open === null ? said === choice : said.length > open.length && said.startsWith(open);
};

type Row = Record<string, string | number | null>;
const cardOf = (row: Row): PendingCard => ({
  id: String(row.id), kind: row.kind as CardKind, from: String(row.origin), botId: String(row.bot_id), threadId: String(row.thread_id),
  ...(row.message_id && { messageId: String(row.message_id) }), ...(row.automation && { automationId: String(row.automation) }), title: String(row.title),
  blocks: JSON.parse(String(row.blocks)) as TodoReportBlock[], choices: JSON.parse(String(row.choices)) as string[],
  state: row.state as PendingCard["state"], createdAt: Number(row.created_at),
  ...(row.show_at && { showAt: Number(row.show_at) }), ...(row.saved_at && { savedAt: Number(row.saved_at) }),
});

export function createCards(deps: { now: () => number; newId: () => string; changed: () => void }) {
  // A learning card put off past its week still comes back for the day it was put off to.
  const live = "state = 'open' AND (kind <> 'learn' OR max(created_at, coalesce(show_at, 0)) > ?)";
  const since = () => deps.now() - LEARN_DAYS * DAY;
  const write = (sql: string, ...values: Array<string | number | null>): boolean => {
    const wrote = durableTransaction((db) => Number(db.prepare(sql).run(...values).changes) > 0);
    if (wrote) deps.changed();
    return wrote;
  };
  return {
    view: (): CardsView => durableTransaction((db) => ({
      cards: (db.prepare(`SELECT * FROM cards WHERE ${live} ORDER BY kind, created_at DESC, no`).all(since()) as Row[]).map(cardOf),
      reports: Object.fromEntries((db.prepare(`SELECT message_id, count(*) AS total, sum(${live}) AS open FROM cards WHERE message_id IS NOT NULL GROUP BY message_id`).all(since()) as Row[])
        .map((row) => [String(row.message_id), { total: Number(row.total), left: Number(row.open) }])),
    })),
    /** `asks`: a question the bot waits on, so one of its answers written in that chat closes it. */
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
        case "done": case "todo": case "deleted": return write("UPDATE cards SET state = ?, closed_at = ? WHERE id = ?", change.action, deps.now(), id);
        case "reopen": return write("UPDATE cards SET state = 'open', closed_at = NULL, show_at = NULL WHERE id = ?", id);
        case "later": return write("UPDATE cards SET show_at = ? WHERE id = ? AND state = 'open'", change.until, id);
        case "saved": return write("UPDATE cards SET saved_at = ? WHERE id = ?", deps.now(), id);
      }
    },
    /** They wrote `words` in the chat: the newest question there that they answer is settled. Anything else, a question
     * about it or about another card, leaves it for Done. False when a question there is left waiting. */
    answered(threadId: string, words: string): boolean {
      const asked = durableTransaction((db) => db.prepare("SELECT id, choices FROM cards WHERE thread_id = ? AND asks = 1 AND state = 'open' ORDER BY no DESC").all(threadId) as Array<{ id: string; choices: string }>);
      const hit = asked.find((card) => (JSON.parse(card.choices) as string[]).some((choice) => answers(words.trim(), choice)));
      if (hit) write("UPDATE cards SET state = 'done', closed_at = ? WHERE id = ?", deps.now(), hit.id);
      return Boolean(hit) || !asked.length;
    },
    /** The chat was deleted, and what was said in it goes too. */
    forget(threadId: string): void { write("DELETE FROM cards WHERE thread_id = ?", threadId); },
  };
}
