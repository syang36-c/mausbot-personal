// What waits for the person as cards, one thing each: an item of an automation's report, or what a bot's reply left
// them. The desktop's card window and the panel in the app draw them; phones do not.
import type { TodoReportBlock } from "./todo.ts";

export type CardKind = /** Something to learn; it folds away after `LEARN_DAYS`. */ "learn" | /** Something to decide or do; it stays until handled. */ "act";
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
  blocks: TodoReportBlock[];
  /** Answers to pick from, when a pick is all it needs. */
  choices: string[];
  state: CardState;
  createdAt: number;
  /** Put off until then. */
  showAt?: number;
  /** Given to the knowledge base's steward. */
  savedAt?: number;
  /** The card's own conversation, from the first words said about it. */
  talkThreadId?: string;
}

export interface CardsView {
  /** Open cards, put off ones too, newest first within what comes first: `act`, then `learn`. */
  cards: PendingCard[];
  /** By message: how many cards it became and how many are left. */
  reports: Record<string, { total: number; left: number }>;
}

export const LEARN_DAYS = 7;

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

export type CardChange =
  | { action: "done" | "todo" | "deleted" | "reopen" | "saved" }
  | { action: "later"; until: number };
