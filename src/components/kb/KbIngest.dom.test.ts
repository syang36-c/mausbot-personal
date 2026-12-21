// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KB_MAX_BYTES } from "../../../shared/kb-files";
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
const picker = () => host.querySelector<HTMLInputElement>('input[type="file"]')!;
const choose = async (...files: File[]) => {
  Object.defineProperty(picker(), "files", { configurable: true, value: files });
  await act(async () => { picker().dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const fill = async (text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const type = async (text: string) => {
  await fill(text);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
};
const posts = () => requests.filter((r) => r.init?.method === "POST");

it("continues after a failed file and names just the failures", async () => {
  await show(["a.txt", "large.pdf", "c.txt"].map((name) => new File(["x"], name)));
  expect(posts().map(({ url }) => url.split("=")[1])).toEqual(["a.txt", "large.pdf", "c.txt"]);
  expect(host.textContent).toContain("large.pdf");
  expect(host.textContent).not.toContain("a.txt");
  expect(host.textContent).toContain("The file is larger than 30 MiB");
});

it("hands a file drop to the page and queues each dropped array once in Strict Mode", async () => {
  host.dir = "rtl";
  const file = new File(["x"], "report.pdf");
  const render = async (dropped: File[]) => {
    await act(async () => root.render(createElement(StrictMode, null, createElement(KbIngest, {
      active: true, dropped, onBusy: () => {}, onOpenConversation: () => {}, children: null,
    }))));
    await settle();
  };
  const files = [file];
  await render(files);
  await render(files);
  expect(posts()).toHaveLength(1);
  const button = host.querySelector<HTMLButtonElement>("[data-kb-ingest-pick]")!;
  expect(button.querySelector("bdi")?.textContent).toBe("Drop files here or browse…");
  for (const type of ["dragenter", "drop"]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files, types: ["Files"] } });
    await act(async () => { button.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(button.classList.contains("border-focus")).toBe(type === "dragenter");
  }
  await render([file]);
  expect(posts()).toHaveLength(2);
});

it("picks multiple files in order and retries only the failed upload", async () => {
  await show();
  const open = vi.spyOn(picker(), "click");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-kb-ingest-pick]")!.click());
  expect(open).toHaveBeenCalledOnce();
  expect(picker().multiple).toBe(true);
  let release!: () => void;
  vi.mocked(fetch).mockImplementationOnce((url, init) => {
    requests.push({ url: String(url), init });
    return new Promise<Response>((resolve) => { release = () => resolve(reply({ error: "/private/file" }, 500)); });
  });
  const first = new File(["a"], "a.pdf");
  await choose(first, new File(["b"], "b.pdf"));
  expect(posts()).toHaveLength(1);
  expect([...host.querySelectorAll("[data-kb-transfer]")].map((row) => row.getAttribute("data-state"))).toEqual(["sending", "waiting"]);
  await act(async () => release());
  await settle();
  expect(posts()).toHaveLength(2);
  expect(host.textContent).not.toContain("/private/file");
  expect(host.querySelectorAll("[data-kb-transfer]")).toHaveLength(1);
  const retry = host.querySelector<HTMLButtonElement>('[data-state="uploadFailed"] button')!;
  expect(retry.textContent).toBe("Retry");
  await act(async () => retry.click());
  await settle();
  expect(posts().map(({ url }) => url)).toEqual(["/api/kb/inbox?name=a.pdf", "/api/kb/inbox?name=b.pdf", "/api/kb/inbox?name=a.pdf"]);
  expect(posts()[2]!.init!.body).toBe(first);
  expect(host.querySelector("[data-kb-transfer]")).toBeNull();
});

it("rejects oversized files before upload and replaces file problems on a fresh pick", async () => {
  await show();
  const big = new File([], "big.pdf");
  Object.defineProperty(big, "size", { value: KB_MAX_BYTES + 1 });
  await choose(big);
  expect(posts()).toHaveLength(0);
  expect(host.textContent).toContain("big.pdf");
  expect(host.textContent).toContain("The file is larger than 30 MiB");
  vi.mocked(fetch).mockResolvedValueOnce(reply({ code: "path", error: "/private/name" }, 400));
  await choose(new File(["x"], "CON.pdf"));
  expect(host.textContent).not.toContain("big.pdf");
  expect(host.textContent).not.toContain("/private/name");
  expect(host.querySelector('[data-state="badName"]')?.textContent).toContain("CON.pdf");
  await choose(new File(["x"], "report.pdf"));
  expect(host.querySelector("[data-kb-transfer]")).toBeNull();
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

it("retries a failed URL and offers the picker for a file without posting a stored path", async () => {
  const url = "https://example.com/page";
  captures = [
    { id: "1", source: "page", state: "failed", title: "example.com", url, at: 1 },
    { id: "2", source: "page", state: "failed", title: "paper.pdf", file: "raw/inbox/hash-paper.pdf", at: 2 },
  ];
  await show();
  await act(async () => toggle().click());
  const open = vi.spyOn(picker(), "click");
  const [link, file] = host.querySelectorAll<HTMLButtonElement>("[data-kb-capture] button");
  await act(async () => file!.click());
  expect(open).toHaveBeenCalledOnce();
  expect(posts()).toHaveLength(0);
  expect(host.textContent).not.toContain("raw/inbox");
  await fill("https://example.com/draft");
  await act(async () => link!.click());
  await settle();
  expect(posts()).toHaveLength(1);
  expect(JSON.parse(String(posts()[0]!.init!.body))).toEqual({ url, source: "page" });
  expect(box().value).toBe("https://example.com/draft");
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

it("keeps the last capture list on refresh failure and ignores stale responses after retry", async () => {
  captures = [{ id: "1", title: "one", source: "page", state: "running", at: 1 }];
  await show();
  let release!: () => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { release = () => resolve(reply({ captures: [] })); }))
    .mockResolvedValueOnce(reply({ error: "private" }, 500));
  await act(async () => frameListener!.onFrame({ kind: "kb.capture" }));
  await act(async () => frameListener!.onFrame({ kind: "kb.capture" }));
  await settle();
  expect(host.querySelector("[data-kb-capture]")?.textContent).toContain("one");
  expect(host.textContent).not.toContain("private");
  captures = [{ id: "2", title: "two", source: "page", state: "running", at: 2 }];
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  await settle();
  await act(async () => release());
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector("[data-kb-capture]")?.textContent).toContain("two");
});

it("refuses text that is not a link without a request", async () => {
  await show();
  await type("随便写的");
  expect(posts()).toHaveLength(0);
  expect(host.textContent).toContain("That's not a link");
  expect(box().getAttribute("aria-invalid")).toBe("true");
  expect(box().getAttribute("aria-describedby")).toBe(host.querySelector('[role="alert"]')!.id);
  await fill("https://example.com");
  expect(box().getAttribute("aria-invalid")).toBe("false");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("ignores composition Enter and lets Add retry a refused link without losing a newer draft", async () => {
  await show();
  const add = box().nextElementSibling as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  const url = "https://example.com/one";
  await fill(url);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })); });
  expect(posts()).toHaveLength(0);
  vi.mocked(fetch).mockResolvedValueOnce(reply({ error: "/private/data" }, 500));
  await act(async () => add.click());
  await settle();
  expect(box().value).toBe(url);
  expect(host.textContent).not.toContain("/private/data");
  await fill("https://example.com/two");
  await act(async () => host.querySelector<HTMLButtonElement>('[data-state="linkFailed"] button')!.click());
  await settle();
  expect(JSON.parse(String(posts()[0]!.init!.body))).toEqual({ url, source: "page" });
  expect(box().value).toBe("https://example.com/two");
  expect(host.querySelector("[data-kb-transfer]")).toBeNull();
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
