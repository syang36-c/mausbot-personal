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
    if (url.pathname === "/api/kb/inbox") return reply({ capture: {} }, 202);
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
const show = async () => { await act(async () => root.render(createElement(KbIngest))); await settle(); };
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

it("queues a pasted link, clears the box, and lists only the failed capture with its reason", async () => {
  captures = [
    { id: "2", title: "b", source: "page", state: "done", at: 2 },
    { id: "1", title: "a", source: "page", state: "failed", error: "引擎没登录", at: 1 },
  ];
  await show();
  await type("https://example.com/a");
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.url).toBe("/api/kb/captures");
  expect(JSON.parse(String(posts()[0]!.init!.body))).toEqual({ url: "https://example.com/a", source: "page" });
  expect(host.textContent).toContain("Queued");
  expect(box().value).toBe("");
  expect(host.textContent).toContain("引擎没登录");
  expect(host.querySelectorAll("[data-kb-capture]")).toHaveLength(1);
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

it("says why a dropped file was refused and lists nothing new", async () => {
  const base = fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input.startsWith("/api/kb/inbox") ? reply({ error: "The file is larger than 30 MiB" }, 413) : base(input, init))));
  await show();
  await act(async () => {
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File([new Uint8Array([1])], "大.pdf")] } });
    host.firstElementChild!.dispatchEvent(drop);
  });
  await settle();
  expect(host.textContent).toContain("The file is larger than 30 MiB");
  expect(host.textContent).not.toContain("Queued");
  expect(host.querySelectorAll("[data-kb-capture]")).toHaveLength(0);
  expect([...host.querySelectorAll("p")].find((node) => node.textContent === "The file is larger than 30 MiB")!.className).toContain("text-danger");
});

it("posts a dropped file's bytes to the inbox under its name", async () => {
  await show();
  const file = new File([new Uint8Array([1, 2, 3])], "报告.pdf");
  await act(async () => {
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file] } });
    host.firstElementChild!.dispatchEvent(drop);
  });
  await settle();
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.url).toBe("/api/kb/inbox?name=%E6%8A%A5%E5%91%8A.pdf");
  expect(new Uint8Array(await (posts()[0]!.init!.body as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  expect(host.textContent).toContain("Queued");
});
