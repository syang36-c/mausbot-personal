// The pending cards every screen here draws: one copy of the server's list, read again when it says they changed, and
// where the cards are (the desktop's own window, or a panel in the app).
import { useEffect, useSyncExternalStore } from "react";

import { LEARN_DAYS, type CardChange, type CardsPlace, type CardsView, type CardTarget } from "../../shared/cards";
import { listenLiveFrames } from "@/lib/live-events";
import { api } from "./api";

function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) { value = next; for (const listener of listeners) listener(); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

const list = store<CardsView | null>(null);
let asked = 0, shown = 0;
/** A server with no cards (a team's, or an older one) answers with an error, and nothing about cards is drawn. */
async function read(request: () => Promise<CardsView>): Promise<void> {
  const turn = ++asked;
  const view = await request();
  // An older answer never replaces a newer one, but a press's own list counts even while another read is on its way.
  if (turn > shown) { shown = turn; list.set(view); }
}
const refresh = () => read(() => api<CardsView>("/api/cards")).catch(() => {});

let users = 0, stop: (() => void) | null = null;
function watch(listener: () => void) {
  const off = list.subscribe(listener);
  if (!users++) {
    stop = listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "cards") void refresh(); }, onMissedFrames: () => void refresh() });
    void refresh();
  }
  return () => { off(); if (!--users) { stop?.(); stop = null; } };
}

export const useCards = (): CardsView | null => useSyncExternalStore(watch, list.get, list.get);

/** One press on a card, kept by the server; the list is what it is after it. */
export const pressCard = (id: string, change: CardChange): Promise<void> =>
  read(() => api<CardsView>(`/api/cards/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify(change) }));

/** Open now: not put off, and learning not yet folded away. */
export const waitsNow = (card: CardsView["cards"][number], now: number): boolean =>
  (card.showAt ?? 0) <= now && (card.kind !== "learn" || Math.max(card.createdAt, card.showAt ?? 0) > now - LEARN_DAYS * 86_400_000);

/** With no window of their own (a browser), the cards are a panel that opens and closes. */
export type Place = CardsPlace | { where: "closed"; pinned: false };
const CLOSED: Place = { where: "closed", pinned: false };
const place = store<Place>(CLOSED);
const target = store<CardTarget | null>(null);

export const useCardsPlace = (): Place => useSyncExternalStore(place.subscribe, place.get, place.get);
export const useCardTarget = (): CardTarget | null => useSyncExternalStore(target.subscribe, target.get, target.get);
export const reachedCardTarget = (): void => target.set(null);

const bridge = () => (typeof window === "undefined" ? undefined : window.cardWindow ?? window.ogb?.cards);

/** Follows where the desktop app keeps the cards; once per page. */
export function useCardsBridge(): void {
  useEffect(() => {
    const cards = bridge();
    if (!cards) return;
    const offs = [cards.onPlace(place.set), cards.onOpen(target.set)];
    void cards.place().then(place.set, () => {});
    return () => { for (const off of offs) off(); };
  }, []);
}

export function placeCards(change: Partial<CardsPlace>): void {
  const cards = bridge();
  if (cards) cards.set(change);
  else place.set(change.where === "app" ? { where: "app", pinned: false } : CLOSED);
}

/** Opens the cards at one, wherever they are. */
export function openCards(at: CardTarget): void {
  const cards = bridge();
  if (cards) { cards.open(at); return; }
  target.set(at);
  place.set({ where: "app", pinned: false });
}
