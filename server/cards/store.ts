// The cards in messages.db: made when a report or a bot's reply leaves the person something, changed only by them.
import { answersChoice, CARD_DAYS, linesOf, siteOf, type CardBlock, type CardChange, type CardKind, type CardsView, type PendingCard } from "../../shared/cards.ts";
import { durableTransaction } from "../message-db.ts";
import { cardBlocks } from "./blocks.ts";

const DAY = 86_400_000;

export interface CardSource { /** Stable for one run or one call: said twice, it makes no second card. */ key: string; kind: CardKind; from: string; botId: string; threadId: string; messageId?: string; automationId?: string; /** An older open card of this automation goes when this one comes. */ only?: true }
export interface CardText { title: string; blocks: CardBlock[]; choices?: string[] }

const words = (block: CardBlock) => block.parts.map((part) => part.text).join("").trim();
const NUMBERED = /^\d{1,2}[.、]\s*(?=\S)/;
/** A heading that says its whole story: the headline up to its colon, and more than a title has room for after it. */
const TOLD = /^(.{4,60}?)(?:：|: )\s*(.{30,})$/s;

/** A digest's closing "reply 学 1 to keep it": the cards have no numbers and take the answer themselves. */
const guessReplyHint = (block: CardBlock) => block.kind === "text" && /^[^\n]*回复?\s*[「“"][^」”"\n]*\d[」”"][^\n]*$/.test(words(block));

/** The line that says where an item comes from: "原文：[X](https://…) 中文：[IT之家](https://…)". */
const SOURCE = /^\s*(?:原文|讨论|source|discussion)\s*[:：]/i;
const MAX_LINKS = 2, MAX_NEWS = 3;

/** An item's own sources, taken out of its text and named as buttons are: "原文 · X". */
function sourced(blocks: CardBlock[]): { links: CardBlock[]; rest: CardBlock[] } {
  const links: CardBlock["parts"] = [];
  const rest = blocks.flatMap((block): CardBlock[] => {
    if (block.kind !== "text" && block.kind !== "item") return [block];
    const lines = linesOf(block.parts), kept = lines.filter((line) => {
      if (!SOURCE.test(line.map((part) => part.text).join("")) || !line.some((part) => part.href)) return true;
      let before = "";
      for (const { text, href } of line) {
        if (!href) { before += text; continue; }
        const label = /(\p{L}[\p{L} ]{0,11})\s*[:：]\s*$/u.exec(before)?.[1];
        links.push({ text: [label, text === href ? siteOf(href) : text].filter(Boolean).join(" · "), href });
        before = "";
      }
      return false;
    });
    return kept.length === lines.length ? [block] : kept.length ? [{ ...block, parts: kept.flatMap((line, at) => (at ? [{ text: "\n" }, ...line] : line)) }] : [];
  });
  return { links: links.length ? [{ kind: "links", parts: links.slice(0, MAX_LINKS) }] : [], rest };
}

/** A report's items. Something to do or learn: one for each numbered heading when it has several, else the whole report
 * under `title`; words before the first item go with it, and a heading with no number is part of the item it stands in.
 * News: one card with every item on it. What is to be learned or is news without a link to its source is left out and
 * `dropped`. */
export function reportItems(note: string, title: string, kind: CardKind, dropped: (title: string) => void = () => {}): CardText[] {
  const blocks = cardBlocks(note);
  const starts = blocks.flatMap((block, at) => (block.kind === "heading" && NUMBERED.test(words(block)) ? [at] : []));
  if (kind === "news") {
    const items = starts.flatMap((start, at) => {
      const { links, rest } = sourced(blocks.slice(start + 1, starts[at + 1]));
      if (links.length) return [[blocks[start]!, ...rest, ...links]];
      dropped(words(blocks[start]!));
      return [];
    });
    return items.length ? [{ title, blocks: items.slice(0, MAX_NEWS).flat() }] : [];
  }
  if (starts.length > 1 && guessReplyHint(blocks.at(-1)!)) blocks.pop();
  const items = starts.length < 2 ? [{ title, blocks }] : starts.map((start, at) => {
    const links = blocks[start]!.parts.filter((part) => part.href);
    const heading = words(blocks[start]!).replace(NUMBERED, ""), [, headline = heading, story] = TOLD.exec(heading) ?? [];
    return {
      title: headline,
      blocks: [...(at ? [] : blocks.slice(0, start)), ...(story ? [{ kind: "text" as const, parts: [{ text: story }] }] : []), ...links.map((part) => ({ kind: "text" as const, parts: [part] })), ...blocks.slice(start + 1, starts[at + 1])],
    };
  });
  return items.flatMap((item) => {
    const { links, rest } = sourced(item.blocks);
    if (kind === "learn" && !links.length) { dropped(item.title); return []; }
    return [{ ...item, blocks: [...links, ...rest] }];
  });
}

type Row = Record<string, string | number | null>;
const cardOf = (row: Row): PendingCard => ({
  id: String(row.id), kind: row.kind as CardKind, from: String(row.origin), botId: String(row.bot_id), threadId: String(row.thread_id),
  ...(row.message_id && { messageId: String(row.message_id) }), ...(row.automation && { automationId: String(row.automation) }), title: String(row.title),
  blocks: JSON.parse(String(row.blocks)) as CardBlock[], choices: JSON.parse(String(row.choices)) as string[],
  state: row.state as PendingCard["state"], createdAt: Number(row.created_at),
  ...(row.talk_thread_id && { talkThreadId: String(row.talk_thread_id) }),
});

/** `handled`: no card of that report waits any more. */
export function createCards(deps: { now: () => number; newId: () => string; zone: () => string; changed: () => void; handled?: (threadId: string, messageId: string) => void }) {
  const live = "state = 'open' AND (kind = 'act' OR created_at > CASE kind WHEN 'learn' THEN ? ELSE ? END)";
  const since = () => [CARD_DAYS.learn, CARD_DAYS.news].map((days) => deps.now() - days * DAY) as [number, number];
  const write = (sql: string, ...values: Array<string | number | null>): boolean => {
    const wrote = durableTransaction((db) => Number(db.prepare(sql).run(...values).changes) > 0);
    if (wrote) deps.changed();
    return wrote;
  };
  const read = (id: string) => durableTransaction((db) => db.prepare("SELECT * FROM cards WHERE id = ?").get(id) as Row | undefined);
  /** A press on a card, told to its report when no other card of it waits. */
  const move = (id: string, sql: string, ...values: Array<string | number>): boolean => {
    const row = write(sql, ...values, id) && read(id);
    if (!row) return false;
    if (row.message_id && row.state !== "open" && !durableTransaction((db) => db.prepare(`SELECT 1 FROM cards WHERE message_id = ? AND ${live} LIMIT 1`).get(row.message_id!, ...since()))) deps.handled?.(String(row.thread_id), String(row.message_id));
    return true;
  };
  return {
    card: (id: string): PendingCard | null => { const row = read(id); return row ? cardOf(row) : null; },
    talkIn(id: string, threadId: string): void { write("UPDATE cards SET talk_thread_id = ? WHERE id = ?", threadId, id); },
    view: (): CardsView => durableTransaction((db) => ({
      zone: deps.zone(),
      cards: (db.prepare(`SELECT * FROM cards WHERE ${live} ORDER BY kind, created_at DESC, no`).all(...since()) as Row[]).map(cardOf),
      reports: Object.fromEntries((db.prepare(`SELECT message_id, min(kind) AS kind, count(*) AS total, sum(${live}) AS open FROM cards WHERE message_id IS NOT NULL GROUP BY message_id`).all(...since()) as Row[])
        .map((row) => [String(row.message_id), { kind: row.kind as CardKind, total: Number(row.total), left: Number(row.open) }])),
    })),
    /** `asks`: a question the bot waits on. One with answers to pick from closes when one of them is written in that chat. */
    add(source: CardSource, items: CardText[], asks = false): void {
      const at = deps.now();
      const added = durableTransaction((db) => {
        const insert = db.prepare(`INSERT INTO cards(id, source_key, kind, origin, bot_id, thread_id, message_id, automation, title, blocks, choices, asks, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_key) DO NOTHING`);
        const made = items.reduce((made, item, no) => made + Number(insert.run(deps.newId(), `${source.key}:${no}`, source.kind, source.from, source.botId, source.threadId,
          source.messageId ?? null, source.automationId ?? null, item.title.slice(0, 1000), JSON.stringify(item.blocks), JSON.stringify(item.choices ?? []), Number(asks), at).changes), 0);
        if (made && source.only) db.prepare("UPDATE cards SET state = 'done', closed_at = ? WHERE automation = ? AND state = 'open' AND no < (SELECT max(no) FROM cards)").run(at, source.automationId!);
        return made;
      });
      if (added) deps.changed();
    },
    change(id: string, change: CardChange): boolean {
      switch (change.action) {
        case "done": case "todo": case "deleted": return move(id, "UPDATE cards SET state = ?, closed_at = ? WHERE id = ?", change.action, deps.now());
        case "reopen": return move(id, "UPDATE cards SET state = 'open', closed_at = NULL WHERE id = ?");
      }
    },
    /** They wrote `words` in the chat: the newest question there that they answer is settled. Anything else, a question
     * about it or about another card, leaves it for Done. */
    answered(threadId: string, words: string): void {
      const asked = durableTransaction((db) => db.prepare("SELECT id, choices FROM cards WHERE thread_id = ? AND (asks = 1 OR choices <> '[]') AND state = 'open' ORDER BY no DESC").all(threadId) as Array<{ id: string; choices: string }>);
      const hit = asked.find((card) => (JSON.parse(card.choices) as string[]).some((choice) => answersChoice(words.trim(), choice)));
      if (hit) move(hit.id, "UPDATE cards SET state = 'done', closed_at = ? WHERE id = ?", deps.now());
    },
    /** The chat was deleted, and what was said in it goes too; a card whose own talk it was starts another. */
    forget(threadId: string): void {
      write("DELETE FROM cards WHERE thread_id = ?", threadId);
      write("UPDATE cards SET talk_thread_id = NULL WHERE talk_thread_id = ?", threadId);
    },
  };
}
