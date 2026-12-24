// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import type { CardsView, PendingCard } from "../../../shared/cards";
import type { InboxRow, InboxView } from "../../../shared/inbox";
import { CardDeck } from "./CardDeck";
import { askItems } from "./deck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const card = (id: string, more: Partial<PendingCard> = {}): PendingCard => ({ id, kind: "learn", from: "Daily picks", botId: "b1", threadId: "t1", messageId: "m1", title: `Card ${id}`, blocks: [{ kind: "text", parts: [{ text: "What for: code · " }, { text: "https://www.example.com/a", href: "https://www.example.com/a" }] }], choices: [], state: "open", createdAt: Date.now(), ...more });
let view: CardsView, refuse: boolean, posts: Array<{ url: string; body: any }>, host: HTMLDivElement, root: Root;

beforeEach(async () => {
  view = { cards: [card("act", { kind: "act", choices: ["Keep", "Drop"] }), card("one"), card("two")], reports: {} };
  refuse = false;
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return url.startsWith("/api/cards") ? reply(view) : reply({ rows: [] });
    const body = JSON.parse(String(init!.body));
    posts.push({ url, body });
    if (refuse) return reply({ error: "no" }, 500);
    const id = url.split("/").at(-1);
    if (url.startsWith("/api/cards/")) view = { ...view, cards: body.action === "done" ? view.cards.filter((one) => one.id !== id) : view.cards.map((one) => (one.id === id && body.until ? { ...one, showAt: body.until } : one)) };
    return reply(view);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(CardDeck, {})));
  await settle();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const face = () => host.querySelector<HTMLElement>(".pc-face:not(.pc-gone)")!;
const title = () => face().querySelector("h1")!.textContent;
const press = async (label: string) => { await act(async () => [...face().querySelectorAll("button")].find((one) => one.textContent!.startsWith(label) || one.title === label)!.click()); await settle(); };

it("goes through the cards one at a time, and Done is sent only when pressed", async () => {
  expect(title()).toBe("Card act");
  await press(t("cards.next"));
  expect(title()).toBe("Card one");
  expect(face().querySelector(".pc-part h2")!.textContent).toBe("What for");
  expect(face().querySelector(".pc-part p")!.textContent).toBe("code");
  expect(face().querySelector(".pc-src")!.textContent).toBe("example.com");
  expect(posts).toEqual([]);
  await press(t("cards.done"));
  expect(posts).toEqual([{ url: "/api/cards/one", body: { action: "done" } }]);
  expect(title()).toBe("Card two");
});

it("brings a card back when the server refuses the press", async () => {
  refuse = true;
  await press(t("cards.done"));
  expect(title()).toBe("Card act");
  expect(face().querySelector(".pc-note")!.textContent).toBe(t("cards.failed"));
});

it("puts a card off until the time picked", async () => {
  await press(t("cards.later"));
  await press(t("cards.tomorrow"));
  const until = new Date(posts[0]!.body.until);
  expect(posts[0]).toMatchObject({ url: "/api/cards/act", body: { action: "later" } });
  expect([until.getHours(), until.getDate()]).toEqual([9, new Date(Date.now() + 86_400_000).getDate()]);
  expect(title()).toBe("Card one");
});

it("sends a choice with the card it is about, in the chat the card came from", async () => {
  // The page keeps its list between openings, so an earlier test's may still be in front.
  while (title() !== "Card act") await press(t("cards.previous"));
  await press("Keep");
  expect(posts[0]!.url).toBe("/api/bots/b1/messages");
  expect(posts[0]!.body).toMatchObject({ threadId: "t1" });
  expect(posts[0]!.body.text).toMatch(/^Keep\n/);
  expect(posts[0]!.body.text).toContain("Card act");
  expect(face().querySelector(".pc-me")!.textContent).toBe("Keep");
});

it("starts the words of an answer they have to finish, and sends nothing yet", async () => {
  view = { cards: [card("open", { kind: "act", choices: ["Keep: <for what>", "Drop"] })], reports: {} };
  await act(async () => root.render(createElement(CardDeck, { key: "again" })));
  await settle();
  while (title() !== "Card open") await press(t("cards.previous"));
  await press("Keep…");
  expect(face().querySelector("input")!.value).toBe("Keep: ");
  expect(document.activeElement).toBe(face().querySelector("input"));
  expect(posts).toEqual([]);
});

it("makes a card of an open approval, and none of a question its report already asks or of news", () => {
  const row = (id: string, more: Partial<InboxRow>): InboxRow => ({ id, kind: "ask", tab: "needs-you", from: { name: "Scout", botId: "b1" }, origin: { botId: "b1", threadId: "t2", title: "x" }, text: "npm test", at: 1, unread: true, ...more });
  const inbox = { rows: [row("a", { card: { requestId: "r1", title: "Run a command", subtitle: "npm test", options: [], tool: "Bash" } as unknown as InboxRow["card"] }), row("words", {}), row("news", { kind: "result", tab: "info" })] } as unknown as InboxView;
  expect(askItems(inbox)).toMatchObject([{ id: "ask:a", threadId: "t2", requestId: "r1", picks: [{ answer: { behavior: "allow" } }, { answer: { behavior: "deny" } }] }]);
});
