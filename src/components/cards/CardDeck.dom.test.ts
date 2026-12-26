// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import type { CardsView, PendingCard } from "../../../shared/cards";
import type { InboxRow, InboxView } from "../../../shared/inbox";
import { publishLiveFrame, publishMissedFrames } from "@/lib/live-events";
import type { ServerFrame } from "../../../shared/wire";
import { CardDeck } from "./CardDeck";
import { askItems } from "./deck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const card = (id: string, more: Partial<PendingCard> = {}): PendingCard => ({ id, kind: "learn", from: "Daily picks", botId: "b1", threadId: "t1", messageId: "m1", title: `Card ${id}`, blocks: [{ kind: "text", parts: [{ text: "What for: code · " }, { text: "https://www.example.com/a", href: "https://www.example.com/a" }] }], choices: [], state: "open", createdAt: Date.now(), ...more });
const instances = [{ instanceId: "a1", driverKind: "antigravityAgent", displayName: "Antigravity", capabilities: { modelVariants: true }, snapshot: { state: "available" }, models: { default: "g", options: [{ id: "g", label: "Gemini", variants: [{ id: "low", label: "Low" }, { id: "high", label: "High" }] }] } }];
const bot = { id: "b1", modelSelection: { instanceId: "a1", model: "g", variant: "low" }, tasks: [{ threadId: "t1", modelSelection: { instanceId: "a1", model: "g", variant: "high" } }] };
/** A new row of a conversation, after the last one there, as the server keeps them. */
const row = (threadId: string, message: { id: string; [field: string]: unknown }) => { const all = (threads[threadId] ??= []), made = { at: all.length + 1, parentId: all.at(-1)?.id ?? null, ...message }; all.push(made); return made; };
let view: CardsView, threads: Record<string, any[]>, refuse: boolean, posts: Array<{ url: string; body: any }>, host: HTMLDivElement, root: Root;

beforeEach(async () => {
  view = { cards: [card("act", { kind: "act", choices: ["Keep", "Drop"] }), card("one"), card("two")], reports: {}, zone: "Asia/Hong_Kong" };
  threads = {};
  refuse = false;
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") return reply(url.startsWith("/api/cards") ? view : url === "/api/instances" ? { instances } : url.startsWith("/api/threads/") ? { messages: threads[url.split("/")[3]!] ?? [], activeLeafId: threads[url.split("/")[3]!]?.at(-1)?.id ?? null } : url.startsWith("/api/bots/b1") ? { bot } : { rows: [] });
    if (url.endsWith("/talk")) return reply({ threadId: `talk-${url.split("/")[3]}` });
    const body = JSON.parse(String(init!.body));
    posts.push({ url, body });
    if (refuse) return reply({ error: "no" }, 500);
    if (url === "/api/bots/b1/messages") return reply({ ok: true, threadId: body.threadId, message: row(body.threadId, { id: `u-${body.sendId}`, role: "user", kind: "text", text: body.text, sendId: body.sendId }) });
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
const live = async (...frames: unknown[]) => { await act(async () => { for (const frame of frames) publishLiveFrame(frame as ServerFrame); }); };
const says = (threadId: string, id: string, text: string) => ({ kind: "message", threadId, message: row(threadId, { id, role: "bot", kind: "text", text }) });
const doing = (threadId: string, task: object) => ({ kind: "bot", tasksPartial: true, bot: { ...bot, tasks: [{ threadId, ...task }] } });
const type = async (words: string) => { const box = face().querySelector("textarea")!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words); box.dispatchEvent(new Event("input", { bubbles: true })); }); };
const turnTo = async (name: string) => { await press(t(`cards.tab.${view.cards.find((one) => one.title === name)!.kind}`)); while (title() !== name) await press(t("cards.next")); };
const tabs = () => [...face().querySelectorAll("[role=tab]")].map((one) => one.textContent);
const offers = () => [...face().querySelectorAll(".pc-acts > button")].map((one) => one.textContent);
const bubbles = () => [...face().querySelectorAll(".pc-me, .pc-bot")].map((one) => one.textContent);
const again = async (key: string) => { await act(async () => root.render(createElement(CardDeck, { key }))); await settle(); };
const press = async (label: string) => { await act(async () => [...face().querySelectorAll("button")].find((one) => one.textContent!.startsWith(label) || one.title === label)!.click()); await settle(); };

it("goes through the cards one at a time, and Done is sent only when pressed", async () => {
  expect(title()).toBe("Card act");
  expect(tabs()).toEqual([`${t("cards.tab.act")}1`, t("cards.tab.learn")]);
  await press(t("cards.tab.learn"));
  expect(title()).toBe("Card one");
  expect(face().querySelector(".pc-lead b")!.textContent).toBe("What for: ");
  expect(face().querySelector(".pc-lead")!.textContent).toBe("What for: code");
  expect(face().querySelector(".pc-src")!.textContent).toBe("example.com");
  expect(posts).toEqual([]);
  await press(t("cards.away"));
  expect(posts).toEqual([{ url: "/api/cards/one", body: { action: "done" } }]);
  expect(title()).toBe("Card two");
});

it("brings a card back when the server refuses the press", async () => {
  refuse = true;
  await press(t("cards.done"));
  expect(title()).toBe("Card act");
  expect(face().querySelector(".pc-note")!.textContent).toBe(t("cards.failed"));
});

it("keeps what to do, what to learn and the news apart, each with its own buttons", async () => {
  view = { ...view, cards: [...view.cards, card("day", { kind: "news", blocks: [{ kind: "heading", parts: [{ text: "1. Quota" }] }, { kind: "links", parts: [{ text: "原文 · X", href: "https://x.com/a" }] }] })] };
  await again("three");
  expect(tabs()).toEqual([`${t("cards.tab.act")}1`, t("cards.tab.learn"), t("cards.tab.news")]);
  await turnTo("Card act");
  expect(offers()).toEqual([t("cards.done"), t("cards.todo"), t("cards.drop")]);
  await turnTo("Card two");
  expect(offers()).toEqual([t("cards.away"), t("cards.save"), t("cards.todo")]);
  await turnTo("Card day");
  expect(offers()).toEqual([t("cards.away")]);
  expect(face().querySelector(".pc-links a")!.getAttribute("href")).toBe("https://x.com/a");
  await press(t("cards.away"));
  expect(posts.at(-1)).toEqual({ url: "/api/cards/day", body: { action: "done" } });
  expect(title(), "the first tab that has any").toBe("Card act");
});

it("turns a card into a to-do for a day of the person's own zone", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-27T17:00:00Z"), toFake: ["Date"] });
  await again("day");
  await turnTo("Card act");
  await press(t("cards.todo"));
  await press(t("cards.today"));
  vi.useRealTimers();
  expect(posts[0]!.body.ops[0].fields).toMatchObject({ title: "Card act", planDate: "2026-12-28" });
});

it("sends a choice with the card it is about, in the card's own conversation, and offers it no more", async () => {
  // The page keeps its list between openings, so an earlier test's may still be in front.
  await turnTo("Card act");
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
  expect(posts[0]!.body).toMatchObject({ threadId: "talk-act" });
  expect(posts[0]!.body.text).toMatch(/^Keep\n/);
  expect(posts[0]!.body.text).toContain("Card act");
  expect(bubbles()).toEqual(["Keep"]);
  expect(face().querySelector(".pc-picks")).toBeNull();
});

it("takes the model to answer about a card with, for that card alone", async () => {
  await turnTo("Card one");
  const model = face().querySelector<HTMLSelectElement>(".pc-model select")!;
  expect(face().querySelector(".pc-model span")!.textContent).toContain("High");
  await act(async () => { model.value = JSON.stringify(["a1", JSON.stringify(["g", "low"])]); model.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(posts).toEqual([{ url: "/api/bots/b1/tasks/talk-one", body: { modelSelection: { instanceId: "a1", model: "g", variant: "low" } } }]);
  expect(face().querySelector(".pc-model span")!.textContent).toContain("Low");
});

it("shows the bot's steps while it works, never a finished one as running, and stops it", async () => {
  await turnTo("Card one");
  await type("What is it?");
  await press(t("cards.send"));
  await live(doing("talk-one", { busy: true, activity: "working", turnStartedAt: Date.now() }),
    { kind: "message", threadId: "talk-one", message: row("talk-one", { id: "s1", role: "bot", kind: "activity", tool: { itemId: "i1", name: "search_web", step: { activity: "web", target: "sound model" } } }) });
  expect(face().querySelector("[data-now-step=now]")!.textContent).toContain("sound model");
  await live({ kind: "message.patch", threadId: "talk-one", message: { id: "s1", at: 1, role: "bot", kind: "activity", tool: { itemId: "i1", name: "search_web", ok: true, step: { activity: "web", target: "sound model" } } } });
  expect(face().querySelector("[data-now-step=now]")).toBeNull();
  expect(face().querySelector("[data-now-step=done]")!.textContent).toContain("sound model");
  await press(t("cards.stop"));
  expect(posts.at(-1)).toMatchObject({ url: "/api/bots/b1/interrupt", body: { threadId: "talk-one" } });
  await live(doing("talk-one", { busy: false, activity: "idle" }));
  expect(face().querySelector(".pc-now")).toBeNull();
});

it("keeps each card's talk to itself, though both came from one chat", async () => {
  await turnTo("Card one");
  await type("Dig into it");
  await press(t("cards.send"));
  await live(doing("talk-one", { busy: true, activity: "working" }));
  await turnTo("Card two");
  await type("Drop it");
  await press(t("cards.send"));
  expect(posts.map((post) => post.body.threadId)).toEqual(["talk-one", "talk-two"]);
  await live(says("t1", "r0", "Tomorrow's report"), says("talk-one", "r1", "Dug"), doing("talk-one", { busy: false, activity: "idle" }));
  expect(bubbles()).toEqual(["Drop it"]);
  await turnTo("Card one");
  expect(bubbles()).toEqual(["Dig into it", "Dug"]);
  expect(face().querySelector(".pc-now")).toBeNull();
});

it("reads the talk back from the server, and still offers the answers until one is given", async () => {
  row("talk-act", { id: "u1", role: "user", kind: "text", text: "What is this?" });
  row("talk-act", { id: "r1", role: "bot", kind: "text", text: "A plugin." });
  view = { cards: [card("act", { kind: "act", choices: ["Keep", "Drop"], talkThreadId: "talk-act" })], reports: {}, zone: "Asia/Hong_Kong" };
  await again("reopened");
  await settle();
  expect(bubbles()).toEqual(["What is this?", "A plugin."]);
  expect([...face().querySelectorAll(".pc-picks button")].map((one) => one.textContent)).toEqual(["Keep", "Drop"]);
  expect([...face().querySelectorAll(".pc-acts button")].map((one) => one.textContent)).not.toContain(t("cards.save"));
});

it("sends words in the order they were said, the card with the first alone, and shows only the version in use after an edit", async () => {
  await again("order");
  await turnTo("Card one");
  await type("First");
  act(() => face().querySelector<HTMLButtonElement>("button[type=submit]")!.click());
  await type("Second");
  await press(t("cards.send"));
  expect(posts.map((post) => post.body.text.split("\n")[0])).toEqual(["First", "Second"]);
  expect(posts.map((post) => post.body.text.includes("Card one"))).toEqual([true, false]);
  expect(bubbles()).toEqual(["First", "Second"]);
  await live({ kind: "message", threadId: "talk-one", message: { id: "edited", at: 9, role: "user", kind: "text", text: "Other", parentId: null } }, { kind: "thread", threadId: "talk-one", activeLeafId: "edited" });
  expect(bubbles()).toEqual(["Other"]);
});

it("does not stay at work when an older reading ends after the frames it missed", async () => {
  const real = fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
  let late: (() => void) | undefined;
  view = { cards: [card("late", { talkThreadId: "talk-late" })], reports: {}, zone: "Asia/Hong_Kong" };
  const task = (busy: boolean) => reply({ bot: { ...bot, tasks: [{ threadId: "talk-late", busy, activity: busy ? "working" : "idle" }] } });
  row("talk-late", { id: "u1", role: "user", kind: "text", text: "Go" });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (url.startsWith("/api/bots/b1?") ? late ? Promise.resolve(task(false)) : new Promise<Response>((done) => { late = () => done(task(true)); }) : real(url, init)));
  await again("late");
  await act(async () => publishMissedFrames());
  await settle();
  await act(async () => late!());
  await settle();
  expect(bubbles()).toEqual(["Go"]);
  expect(face().querySelector(".pc-now")).toBeNull();
});

it("keeps words not sent with their own card, also when sending fails", async () => {
  await again("drafts");
  await turnTo("Card one");
  await type("half a thought");
  await turnTo("Card two");
  expect(face().querySelector("textarea")!.value).toBe("");
  await turnTo("Card one");
  expect(face().querySelector("textarea")!.value).toBe("half a thought");
  refuse = true;
  await press(t("cards.send"));
  expect(face().querySelector("textarea")!.value).toBe("half a thought");
  expect(bubbles()).toEqual([]);
});

it("leaves the talk where they scrolled it to", async () => {
  await again("scroll");
  await turnTo("Card one");
  await type("Go on");
  await press(t("cards.send"));
  const view = face().querySelector<HTMLElement>(".pc-body")!;
  const at = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(500);
  await live(says("talk-one", "r1", "First"));
  expect(view.scrollTop).toBe(488);
  view.scrollTop = 100;
  await live(says("talk-one", "r2", "Second"));
  expect(view.scrollTop).toBe(100);
  at.mockRestore();
});

it("puts away what they will not do, and Undo brings it back", async () => {
  await turnTo("Card act");
  await press(t("cards.drop"));
  expect(posts).toEqual([{ url: "/api/cards/act", body: { action: "deleted" } }]);
  expect(title()).not.toBe("Card act");
  await press(t("cards.undo"));
  expect(posts.at(-1)).toEqual({ url: "/api/cards/act", body: { action: "reopen" } });
  expect(title()).toBe("Card act");
});

it("offers no saving of a page the knowledge base already has, whatever else it links to", async () => {
  const page = { text: "Page", href: "file:///mnt/c/Users/me/kb/wiki/page.md" }, outside = { text: "Paper", href: "https://www.example.com/a" };
  view = { ...view, cards: [card("kept", { blocks: [{ kind: "text", parts: [page] }] }), card("new", { blocks: [{ kind: "text", parts: [outside] }] }), card("both", { blocks: [{ kind: "text", parts: [page, outside] }] })] };
  await again("kept");
  for (const [name, saves] of [["kept", false], ["new", true], ["both", false]] as const) {
    await turnTo(`Card ${name}`);
    expect(offers().includes(t("cards.save")), name).toBe(saves);
  }
});

it("opens a file its report links to", async () => {
  view = { cards: [card("file", { kind: "act", blocks: [{ kind: "text", parts: [{ text: "a.md", href: "file:///kb/a.md" }] }] })], reports: {}, zone: "Asia/Hong_Kong" };
  await act(async () => root.render(createElement(CardDeck, { key: "file" })));
  await settle();
  await turnTo("Card file");
  await act(async () => face().querySelector<HTMLElement>("[data-workspace-file-link]")!.click());
  await settle();
  expect(posts[0]).toMatchObject({ url: "/api/external-agents/fs/resolve", body: { rawRef: "file:///kb/a.md", threadId: "t1" } });
});

it("starts the words of an answer they have to finish, and sends nothing yet", async () => {
  view = { cards: [card("open", { kind: "act", choices: ["Keep: <for what>", "Drop"] })], reports: {}, zone: "Asia/Hong_Kong" };
  await act(async () => root.render(createElement(CardDeck, { key: "again" })));
  await settle();
  await turnTo("Card open");
  await press("Keep…");
  expect(face().querySelector("textarea")!.value).toBe("Keep: ");
  expect(document.activeElement).toBe(face().querySelector("textarea"));
  expect(posts).toEqual([]);
});

it("makes a card of an open approval, and none of a question its report already asks or of news", () => {
  const row = (id: string, more: Partial<InboxRow>): InboxRow => ({ id, kind: "ask", tab: "needs-you", from: { name: "Scout", botId: "b1" }, origin: { botId: "b1", threadId: "t2", title: "x" }, text: "npm test", at: 1, unread: true, ...more });
  const inbox = { rows: [row("a", { card: { requestId: "r1", title: "Run a command", subtitle: "npm test", options: [], tool: "Bash" } as unknown as InboxRow["card"] }), row("words", {}), row("news", { kind: "result", tab: "info" })] } as unknown as InboxView;
  expect(askItems(inbox)).toMatchObject([{ id: "ask:a", threadId: "t2", requestId: "r1", picks: [{ answer: { behavior: "allow" } }, { answer: { behavior: "deny" } }] }]);
});
