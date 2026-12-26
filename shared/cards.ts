// What bots leave the person as cards: something to do, something to learn, or a day's news. The desktop's card window,
// the panel in the app and the phone's inbox draw them.

export type CardKind = /** Something to decide or do; it stays until handled. */ "act" | /** Something to learn. */ "learn" | /** One issue of news, all its items on one card; a newer issue takes its place. */ "news";
/** Days a card stays up by itself. */
export const CARD_DAYS: Record<CardKind, number> = { act: Infinity, learn: 3, news: 1 };
/** One piece of a card's text, ready to draw: no markdown is left in it. `links`: where what it says comes from. */
export interface CardBlock { kind: "heading" | "text" | "item" | "code" | "links"; parts: Array<{ text: string; strong?: true; code?: true; href?: string }> }
export type CardState = "open" | "done" | "todo" | "deleted";

export interface PendingCard {
  id: string;
  kind: CardKind;
  /** The automation or bot it is from, as the person knows it. */
  from: string;
  botId: string;
  /** The chat it was said in, and the message there. */
  threadId: string;
  messageId?: string;
  /** The automation whose report it is from. */
  automationId?: string;
  title: string;
  blocks: CardBlock[];
  /** Answers to pick from, when a pick is all it needs. */
  choices: string[];
  state: CardState;
  createdAt: number;
  /** The card's own conversation, from the first words said about it. */
  talkThreadId?: string;
}

export interface CardsView {
  /** The person's time zone, which the days and times on a card are in. */
  zone: string;
  /** Open cards: `act`, `learn`, then `news`, each newest first. */
  cards: PendingCard[];
  /** By message: the cards it became and how many are left. */
  reports: Record<string, { kind: CardKind; total: number; left: number }>;
}

/** The start of an answer they have to finish ("Keep: <for what>" gives "Keep: "), null for one that is whole. */
export const openChoice = (choice: string): string | null => /^(.+?)[<＜〈][^<>＜＞〈〉]*[>＞〉]$/.exec(choice)?.[1] ?? null;

/** `said` gives this choice: "Keep: <for what>" takes words that start as it does, any other the choice itself. */
export const answersChoice = (said: string, choice: string): boolean => {
  const open = openChoice(choice);
  return open === null ? said === choice : said.length > open.length && said.startsWith(open);
};

/** Where the cards are on the desktop: a window of their own, folded to a small stack, or a panel in the app. */
export interface CardsPlace { where: "card" | "stack" | "app"; /** Above every other window. */ pinned: boolean }
/** What to open the cards at. */
export type CardTarget = { cardId?: string; messageId?: string; automationId?: string };

/** The app's own page: where the cards are, and opening them (electron/preload.cjs). */
export interface CardsBridge {
  place(): Promise<CardsPlace>;
  onPlace(listener: (place: CardsPlace) => void): () => void;
  set(change: Partial<CardsPlace>): void;
  open(target: CardTarget): void;
  onOpen(listener: (target: CardTarget) => void): () => void;
}
export type CardGrip = "move" | "l" | "r" | "t" | "b" | "lt" | "rt" | "lb" | "rb";
/** The card window's page: the same, and moving its own window (electron/card-preload.cjs). */
export interface CardWindowBridge extends CardsBridge {
  /** Whether there is anything to show. */
  wanted(on: boolean): void;
  /** The pointer takes hold of the card, moves, and lets go; main follows the pointer itself. */
  grab(grip: CardGrip): void;
  pull(): void;
  drop(): void;
  openChat(botId: string, threadId: string): void;
}

export interface CardChange { action: "done" | "todo" | "deleted" | "reopen" }

type Part = CardBlock["parts"][number];
/** A block's lines, without the empty ones. */
export const linesOf = (parts: Part[]): Part[][] => parts.reduce<Part[][]>((lines, part) => {
  part.text.split("\n").forEach((text, at) => { if (at) lines.push([]); if (text) lines.at(-1)!.push({ ...part, text }); });
  return lines;
}, [[]]).filter((line) => line.some((part) => part.text.trim()));
/** The site a web address is on. */
export const siteOf = (href: string): string => href.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/s, "");
