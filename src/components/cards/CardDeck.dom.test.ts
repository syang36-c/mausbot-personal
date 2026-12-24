// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import type { CardsView, PendingCard } from "../../../shared/cards";
import type { InboxRow, InboxView } from "../../../shared/inbox";
import { publishLiveFrame } from "@/lib/live-events";
import type { ServerFrame } from "../../../shared/wire";
import { CardDeck } from "./CardDeck";
import { askItems } from "./deck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const card = (id: string, more: Partial<PendingCard> = {}): PendingCard => ({ id, kind: "learn", from: "Daily picks", botId: "b1", threadId: "t1", messageId: "m1", title: `Card ${id}`, blocks: [{ kind: "text", parts: [{ text: "What for: code · " }, { text: "https://www.example.com/a", href: "https://www.example.com/a" }] }], choices: [], state: "open", createdAt: Date.now(), ...more });
const instances = [{ instanceId: "a1", driverKind: "antigravityAgent", displayName: "Antigravity", capabilities: { modelVariants: true }, snapshot: { state: "available" }, models: { default: "g", options: [{ id: "g", label: "Gemini", variants: [{ id: "low", label: "Low" }, { id: "high", label: "High" }] }] } }];
const bot = { id: "b1", modelSelection: { instanceId: "a1", model: "g", variant: "low" }, tasks: [{ threadId: "t1", modelSelection: { instanceId: "a1", model: "g", variant: "high" } }] };
let view: CardsView, refuse: boolean, posts: Array<{ url: string; body: any }>, host: HTMLDivElement, root: Root;

beforeEach(async () => {
  view = { cards: [card("act", { kind: "act", choices: ["Keep", "Drop"] }), card("one"), card("two")], reports: {} };
  refuse = false;
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return reply(url.startsWith("/api/cards") ? view : url === "/api/instances" ? { instances } : url.startsWith("/api/bots/b1") ? { bot } : { rows: [] });
    const body = JSON.parse(String(init!.body));
    posts.push({ url, body });
    if (refuse) return reply({ error: "no" }, 500);
    if (init!.method === "PATCH") return reply({ bot: { ...bot, tasks: [{ threadId: "t1", modelSelection: body.modelSelection }] } });
    const id = url.split("/").at(-1);
    if (url.startsWith("/api/cards/")) view = { ...view, cards: body.action === "done" || body.action === "deleted" ? view.cards.filter((one) => one.id !== id) : body.action === "reopen" ? [...view.cards, card(id!)] : view.cards.map((one) => (one.id === id && body.until ? { ...one, showAt: body.until } : one)) };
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
  const answer = async (undo: boolean) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => [...face().querySelectorAll<HTMLButtonElement>(".pc-picks button")].find((one) => one.textContent === "Keep")!.click());
    if (undo) act(() => face().querySelector<HTMLButtonElement>(".pc-note button")!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(3_900); });
    expect(posts).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    vi.useRealTimers();
    await settle();
  };
  await answer(true);
  expect(posts).toEqual([]);
  await answer(false);
  expect(posts[0]!.url).toBe("/api/bots/b1/messages");
  expect(posts[0]!.body).toMatchObject({ threadId: "t1" });
  expect(posts[0]!.body.text).toMatch(/^Keep\n/);
  expect(posts[0]!.body.text).toContain("Card act");
  expect(face().querySelector(".pc-me")!.textContent).toBe("Keep");
});

it("says what the bot is doing while it works on the reply, and takes the model to answer with", async () => {
  while (title() !== "Card one") await press(t("cards.next"));
  const model = face().querySelector<HTMLSelectElement>(".pc-model select")!;
  expect(face().querySelector(".pc-model span")!.textContent).toContain("High");
  await act(async () => { model.value = JSON.stringify(["a1", JSON.stringify(["g", "low"])]); model.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(posts).toEqual([{ url: "/api/bots/b1/tasks/t1", body: { modelSelection: { instanceId: "a1", model: "g", variant: "low" } } }]);
  expect(face().querySelector(".pc-model span")!.textContent).toContain("Low");
  const input = face().querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "What is it?"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(t("cards.send"));
  expect(face().querySelector(".pc-now")!.textContent).toContain(t("chat.activity.thinking"));
  await act(async () => publishLiveFrame({ kind: "message", threadId: "t1", message: { id: "s1", at: 1, role: "bot", kind: "activity", tool: { name: "search_web", ok: true, step: { activity: "web", target: "sound model" } } } } as unknown as ServerFrame));
  expect(face().querySelector(".pc-now")!.textContent).toContain(t("chat.activity.searchingWebFor", { target: "sound model" }));
});

it("deletes a card, and Undo brings it back", async () => {
  while (title() !== "Card two") await press(t("cards.next"));
  await press(t("common.delete"));
  expect(posts).toEqual([{ url: "/api/cards/two", body: { action: "deleted" } }]);
  expect(title()).not.toBe("Card two");
  await press(t("cards.undo"));
  expect(posts.at(-1)).toEqual({ url: "/api/cards/two", body: { action: "reopen" } });
  expect(title()).toBe("Card two");
});

it("opens a file its report links to", async () => {
  view = { cards: [card("file", { kind: "act", blocks: [{ kind: "text", parts: [{ text: "a.md", href: "file:///kb/a.md" }] }] })], reports: {} };
  await act(async () => root.render(createElement(CardDeck, { key: "file" })));
  await settle();
  while (title() !== "Card file") await press(t("cards.previous"));
  await act(async () => face().querySelector<HTMLElement>("[data-workspace-file-link]")!.click());
  await settle();
  expect(posts[0]).toMatchObject({ url: "/api/external-agents/fs/resolve", body: { rawRef: "file:///kb/a.md", threadId: "t1" } });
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
