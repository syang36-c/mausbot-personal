// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { KbPage } from "@/lib/kb";
import { KbAsk } from "./KbAsk";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ANSWER = "见 [1] 和 [2]\n\n[1]: raw/r.pdf#page=3\n[2]: raw/a.md#方法\n";
const onOpen = vi.fn();
const onOpenConversation = vi.fn();
let requests: { url: string; init?: RequestInit }[];
let job: (n: number) => { state: string; version: string };
let askReply: () => Response;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  requests = [];
  onOpen.mockReset();
  onOpenConversation.mockReset();
  job = (n) => (n === 1 ? { state: "running", version: "v1" } : { state: "completed", version: "v2" });
  askReply = () => reply({ botId: "b1", threadId: "t1", since: 777 });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    requests.push({ url: input, init });
    const url = new URL(input, "http://x");
    if (url.pathname === "/api/kb/ask") return askReply();
    if (url.pathname === "/api/threads/t1/job") return reply(job(requests.filter((r) => r.url.includes("/job")).length));
    if (url.pathname === "/api/threads/t1/messages") return reply({ messages: [{ id: "q", role: "user", kind: "text", text: "问" }, { id: "a", role: "bot", kind: "text", text: ANSWER }] });
    return reply({}, 404);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const submit = async (question = "露营灯放哪", pages: KbPage[] = []) => {
  await act(async () => root.render(createElement(KbAsk, { pages, onOpen, onOpenConversation })));
  await fill(question);
  await act(async () => host.querySelector<HTMLElement>("[data-kb-ask]")!.click());
  await settle();
};
const link = (label: string) => [...host.querySelectorAll("a")].find((node) => node.textContent === label)!;
const button = (selector: string) => host.querySelector<HTMLElement>(selector);

it("follows the job by since and version, then shows the answer with clickable sources", async () => {
  await submit();
  expect(JSON.parse(String(requests[0]!.init?.body))).toEqual({ question: "露营灯放哪" });
  const jobs = requests.filter((r) => r.url.includes("/job")).map((r) => new URL(r.url, "http://x").searchParams);
  expect(jobs).toHaveLength(2);
  expect(jobs[0]!.get("since")).toBe("777");
  expect(jobs[0]!.get("version")).toBeNull();
  expect(jobs[1]!.get("since")).toBe("777");
  expect(jobs[1]!.get("version")).toBe("v1");
  expect(host.textContent).toContain("见");
  act(() => link("1").click());
  expect(onOpen).toHaveBeenLastCalledWith({ kind: "pdf", path: "raw/r.pdf", page: 3 });
  act(() => link("2").click());
  expect(onOpen).toHaveBeenLastCalledWith({ kind: "page", path: "raw/a.md", anchor: "方法" });
  act(() => button("[data-kb-open-conversation]")!.click());
  expect(onOpenConversation).toHaveBeenCalledWith("b1", "t1");
});

it("sends the save-back request to the same conversation", async () => {
  await submit();
  await act(async () => button("[data-kb-save]")!.click());
  const sent = requests.find((r) => r.url === "/api/bots/b1/messages")!;
  expect(sent.init?.method).toBe("POST");
  expect(JSON.parse(String(sent.init?.body))).toMatchObject({ threadId: "t1", text: "把上面的回答整理成一页存进 wiki，并更新目录和日志" });
});

it("stops on a turn that did not finish and offers the conversation", async () => {
  job = () => ({ state: "failed", version: "v9" });
  await submit();
  expect(requests.filter((r) => r.url.includes("/job"))).toHaveLength(1);
  expect(requests.some((r) => r.url.includes("/messages"))).toBe(false);
  expect(host.textContent).toContain("The bot didn't finish. Open the conversation");
  expect(button("[data-kb-open-conversation]")!.getAttribute("aria-label")).toBe("Open conversation");
  await act(async () => button("[data-kb-open-conversation]")!.click());
  expect(onOpenConversation).toHaveBeenCalledWith("b1", "t1");
});

it("shows why the steward could not take the question", async () => {
  askReply = () => reply({ error: "管家已暂停", code: "dispatch" }, 409);
  await submit();
  expect(host.textContent).toContain("管家已暂停");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("管家已暂停");
  expect(button("[data-kb-open-conversation]")).toBeNull();
});

const MESSAGES = "/api/bots/b1/messages";
const wrapFetch = (handle: (input: string, init?: RequestInit) => Promise<Response> | undefined) => {
  const base = fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (await handle(input, init)) ?? base(input, init)));
};

it("announces the pending answer and keeps the conversation reachable without sending twice", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  wrapFetch((input) => input.includes("/job") ? pending : undefined);
  await submit();
  const send = button("[data-kb-ask]")!;
  expect(send.getAttribute("aria-label")).toBe("Ask");
  expect(send.getAttribute("aria-busy")).toBe("true");
  expect(send.hasAttribute("disabled")).toBe(true);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Waiting for the answer…");
  act(() => send.click());
  expect(requests.filter((r) => r.url === "/api/kb/ask")).toHaveLength(1);
  act(() => button("[data-kb-open-conversation]")!.click());
  expect(onOpenConversation).toHaveBeenCalledWith("b1", "t1");
  finish(reply({ state: "completed", version: "v1" }));
  await settle();
  expect(send.hasAttribute("disabled")).toBe(false);
  expect(host.textContent).not.toContain("Waiting for the answer…");
});

it("lists only cited local pages in reading order with their full titles and destinations", async () => {
  const text = [
    "见 **[2]**、[1]、[2]、[4]、[5] 和 `[3]`。", "",
    "[1]: raw/r.pdf#page=3", "[2]: wiki/a.md#方法", "[2]: wiki/b.md",
    "[3]: wiki/unused.md", "[4]: https://example.com/file.pdf", "[5]: ../outside.md",
  ].join("\n");
  wrapFetch((input) => input.includes("/messages") ? Promise.resolve(reply({ messages: [{ role: "bot", kind: "text", text }] })) : undefined);
  const title = "露营灯的使用方法".repeat(10);
  await submit("露营灯", [{ path: "wiki/a.md", title, props: {}, links: [], deadLinks: [], mtimeMs: 1 }]);
  const rows = [...host.querySelectorAll<HTMLButtonElement>("[data-kb-citation]")];
  expect(rows.map((row) => row.dataset.kbCitation)).toEqual(["2", "1"]);
  expect(rows[0]!.querySelector("[title]")?.getAttribute("title")).toBe(title);
  expect(rows[0]!.textContent).toContain("方法");
  expect(rows[1]!.textContent).toContain("r.pdf");
  expect(rows[1]!.textContent).toContain("Page 3");
  act(() => rows[0]!.click());
  expect(onOpen).toHaveBeenLastCalledWith({ kind: "page", path: "wiki/a.md", anchor: "方法" });
  act(() => rows[1]!.click());
  expect(onOpen).toHaveBeenLastCalledWith({ kind: "pdf", path: "raw/r.pdf", page: 3 });
});

it("disables save-back while it is in flight, then says it was sent", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  wrapFetch((input) => (input === MESSAGES ? gate.then(() => reply({ ok: true })) : undefined));
  await submit();
  await act(async () => button("[data-kb-save]")!.click());
  expect((button("[data-kb-save]") as HTMLButtonElement).disabled).toBe(true);
  release();
  await settle();
  expect(host.textContent).toContain("Sent to the steward");
});

it("does not mark a later answer as sent when an earlier answer's save-back lands after it", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  wrapFetch((input) => (input === MESSAGES ? gate.then(() => reply({ ok: true })) : undefined));
  await submit();
  await act(async () => button("[data-kb-save]")!.click());
  await submit("另一个问题");
  release();
  await settle();
  expect(button("[data-kb-save]")).toBeTruthy();
  expect(host.textContent).not.toContain("Sent to the steward");
});

it("shows the server's error when save-back fails", async () => {
  wrapFetch((input) => (input === MESSAGES ? Promise.resolve(reply({ error: "bot is busy" }, 409)) : undefined));
  await submit();
  await act(async () => button("[data-kb-save]")!.click());
  await settle();
  expect(host.textContent).toContain("bot is busy");
  expect(host.textContent).not.toContain("Sent to the steward");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("bot is busy");
  wrapFetch((input) => input === MESSAGES ? Promise.resolve(reply({ ok: true })) : undefined);
  await act(async () => button("[data-kb-save]")!.click());
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Sent to the steward");
});

it("says a steward is needed and does not poll", async () => {
  askReply = () => reply({ error: "no bot", code: "no-steward" }, 409);
  await submit();
  expect(host.textContent).toContain("Set up a knowledge-base bot first");
  expect(requests.some((r) => r.url.includes("/job"))).toBe(false);
});

const fill = async (question: string) => act(async () => {
  const box = host.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, question);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

it("says what can be asked while idle, and that a bot is needed when there is no steward", async () => {
  await act(async () => root.render(createElement(KbAsk, { pages: [], onOpen, onOpenConversation })));
  expect(host.textContent).toContain("Ask about anything in the knowledge base; answers cite their sources.");
  await act(async () => root.render(createElement(KbAsk, { pages: [], onOpen, onOpenConversation, noSteward: true })));
  expect(host.textContent).toContain("Set up a knowledge-base bot first");
  expect(host.textContent).not.toContain("Ask about anything");
  expect(host.querySelector("textarea")!.getAttribute("aria-describedby")).toBe(host.querySelector('[role="status"]')!.id);
  await fill("问题");
  expect(button("[data-kb-ask]")!.hasAttribute("disabled")).toBe(true);
  await act(async () => button("[data-kb-ask]")!.click());
  expect(requests.some((r) => r.url === "/api/kb/ask")).toBe(false);
});

it("focuses the question box when it becomes active", async () => {
  await act(async () => root.render(createElement(KbAsk, { pages: [], onOpen, onOpenConversation, active: false })));
  expect(document.activeElement).not.toBe(host.querySelector("textarea"));
  await act(async () => root.render(createElement(KbAsk, { pages: [], onOpen, onOpenConversation, active: true })));
  expect(document.activeElement).toBe(host.querySelector("textarea"));
});
