// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbIngest } from "./KbIngest";

let frameListener: { onFrame: (frame: { kind: string }) => void } | undefined;
vi.mock("@/lib/live-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-events")>()),
  listenLiveFrames: (listener: typeof frameListener) => { frameListener = listener; return () => { frameListener = undefined; }; },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let requests: { url: string; init?: RequestInit }[];
let captures: unknown[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  requests = [];
  captures = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    requests.push({ url: input, init });
    const url = new URL(input, "http://x");
    if (url.pathname === "/api/kb/captures") return init?.method === "POST" ? reply({ capture: {} }, 202) : reply({ captures });
    if (url.pathname === "/api/kb/inbox") return url.searchParams.get("name") === "large.pdf" ? reply({ error: "size" }, 413) : reply({ capture: {} }, 202);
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

const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
let opened: Array<[string, string]>;
const show = async (dropped?: File[]) => { opened = []; await act(async () => root.render(createElement(KbIngest, { active: true, dropped, onBusy: () => {}, onOpenConversation: (bot, thread) => opened.push([bot, thread]), children: null }))); await settle(); };
const hidden = (el: Element) => el.closest(".hidden, [hidden]") !== null;
const toggle = () => host.querySelector<HTMLButtonElement>("[data-kb-failed-toggle]")!;
const box = () => host.querySelector<HTMLInputElement>("input")!;
const type = async (text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
};
const posts = () => requests.filter((r) => r.init?.method === "POST");

it("continues after a failed file and names just the failures", async () => {
  await show(["a.txt", "large.pdf", "c.txt"].map((name) => new File(["x"], name)));
  expect(posts().map(({ url }) => url.split("=")[1])).toEqual(["a.txt", "large.pdf", "c.txt"]);
  expect(host.textContent).toContain("large.pdf");
  expect(host.textContent).not.toContain("a.txt");
});

it("queues a pasted link, clears the box, and folds the failed capture away", async () => {
  captures = [
    { id: "2", title: "b", source: "page", state: "done", at: 2 },
    { id: "1", title: "a", source: "page", state: "failed", error: "引擎没登录", at: 1 },
    { id: "3", title: "c", source: "page", state: "running", at: 3 },
  ];
  await show();
  await type("https://example.com/a");
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.url).toBe("/api/kb/captures");
  expect(JSON.parse(String(posts()[0]!.init!.body))).toEqual({ url: "https://example.com/a", source: "page" });
  expect(host.textContent).toContain("Queued");
  expect(box().value).toBe("");
  expect(host.textContent).not.toContain("引擎没登录");
  expect(host.querySelectorAll("[data-kb-capture]")).toHaveLength(2);
});

it("shows Queued after a submit only while a capture is under way", async () => {
  captures = [{ id: "1", title: "a", source: "page", state: "failed", at: 1 }];
  await show();
  await type("https://example.com/a");
  expect(host.textContent).not.toContain("Queued");
  // Running, not queued: a queued row's own label also reads "Queued".
  captures = [{ id: "1", title: "a", source: "page", state: "running", at: 1 }];
  await type("https://example.com/b");
  expect(host.textContent).toContain("Queued");
});

it("keeps every group on the panel's left edge", async () => {
  captures = [
    { id: "1", title: "a", source: "page", state: "running", at: 1 },
    { id: "2", title: "b", source: "page", state: "failed", at: 2 },
  ];
  await show();
  const cls = (el: Element) => el.getAttribute("class")!.split(" ");
  expect(cls(host.querySelector("h2")!)).not.toContain("px-2");
  for (const row of host.querySelectorAll("[data-kb-capture]")) expect(cls(row)).not.toContain("px-2");
  expect(cls(toggle())).toContain("-mx-2");
});

it("lists a failure by its reason only, folded until opened, and opens its conversation", async () => {
  captures = [{ id: "c1", source: "page", at: 1, state: "failed", reason: "unfinished", title: "20261204-eac3c7ca6f6d.md", botId: "b", threadId: "t", error: "没有找到这次收录的提交：**尚未收录。** [原始剪藏](/mnt/c/Users/admin/AppData/Local/a.md)" }];
  await show();
  expect(toggle().textContent).toBe("Couldn't add (1)");
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  const row = host.querySelector("[data-kb-capture][data-state=\"failed\"]")!;
  expect(hidden(row)).toBe(true);
  await act(async () => toggle().click());
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  expect(hidden(row)).toBe(false);
  expect(row.textContent).toContain("The bot didn't finish adding this");
  for (const leak of ["**", "](", "/mnt/", "AppData"]) expect(row.textContent).not.toContain(leak);
  expect(host.querySelector("a[href*=\"mnt\"]")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-kb-capture-open]")!.click());
  expect(opened).toEqual([["b", "t"]]);
});

it("gives each other failure its fixed line, and no way to open a conversation that was never made", async () => {
  captures = [
    { id: "1", title: "a", source: "page", state: "failed", reason: "error", error: "ENOENT", at: 1 },
    { id: "2", title: "b", source: "page", state: "failed", reason: "no-steward", error: "x", at: 2 },
    { id: "3", title: "c", source: "page", state: "failed", error: "x", at: 3 },
  ];
  await show();
  const lines = [...host.querySelectorAll("[data-kb-capture]")].map((row) => row.textContent);
  expect(lines).toEqual(["aCouldn't add this", "bSet up a knowledge-base bot first", "cCouldn't add this"]);
  expect(host.querySelector("[data-kb-capture-open]")).toBeNull();
});

it("lists a capture under way as in progress with its state at the end", async () => {
  captures = [
    { id: "1", title: "a", source: "page", state: "running", at: 1 },
    { id: "2", title: "b", source: "page", state: "queued", at: 2 },
  ];
  await show();
  expect(host.textContent).toContain("In progress");
  expect([...host.querySelectorAll("[data-kb-capture]")].map((row) => row.textContent)).toEqual(["aAdding…", "bQueued"]);
  expect(host.querySelector("[data-kb-failed-toggle]")).toBeNull();
});

it("refreshes the list when a kb.capture frame arrives", async () => {
  await show();
  expect(host.querySelectorAll("[data-kb-capture]")).toHaveLength(0);
  captures = [{ id: "1", title: "a", source: "page", state: "running", at: 1 }];
  await act(async () => frameListener!.onFrame({ kind: "kb.capture" }));
  await settle();
  expect(host.querySelectorAll("[data-kb-capture]")).toHaveLength(1);
});

it("refuses text that is not a link without a request", async () => {
  await show();
  await type("随便写的");
  expect(posts()).toHaveLength(0);
  expect(host.textContent).toContain("That's not a link");
});

it("sends a link once however often Enter is pressed while it is on its way, and keeps a link typed since", async () => {
  let release!: () => void;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    requests.push({ url: String(input), init });
    if (init?.method === "POST") return new Promise<Response>((resolve) => { release = () => resolve(reply({ capture: {} }, 202)); });
    return reply({ captures });
  });
  await show();
  await type("https://example.com/a");
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(posts()).toHaveLength(1);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), "https://example.com/b");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => release());
  await settle();
  expect(box().value).toBe("https://example.com/b");
});
