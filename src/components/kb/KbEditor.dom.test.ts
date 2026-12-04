// @vitest-environment happy-dom
import { EditorView } from "codemirror";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbEditor } from "./KbEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const onSaved = vi.fn();
let requests: { url: string; init?: RequestInit }[];
let answers: Response[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  requests = [];
  answers = [];
  onSaved.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    requests.push({ url: input, init });
    if (input.startsWith("/api/kb/assets")) return reply({ path: "raw/assets/x.png" });
    return answers.shift() ?? reply({}, 404);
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
const open = async (path = "wiki/a.md") => {
  await act(async () => root.render(createElement(KbEditor, { path, doc: { path, text: "旧", hash: "h1", exists: true }, pages: [], onSaved })));
  await settle();
};
const view = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const write = async (text: string) => { await act(async () => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } })); };
const click = async (selector: string) => { await act(async () => host.querySelector<HTMLElement>(selector)!.click()); await settle(); };
const buttonNamed = (label: string) => [...host.querySelectorAll("button")].find((node) => node.textContent === label)!;
const puts = () => requests.filter((r) => r.init?.method === "PUT").map((r) => JSON.parse(String(r.init!.body)));
const doc = (text: string, hash: string) => reply({ path: "wiki/a.md", text, hash, exists: true });

it("saves on click with the hash it opened at, then reports the saved page and shows it on the right", async () => {
  answers = [doc("新", "h2")];
  await open();
  await write("新");
  expect(requests).toHaveLength(0);
  await click("[data-kb-editor-save]");
  expect(requests[0]!.url).toBe("/api/kb/doc");
  expect(puts()).toEqual([{ path: "wiki/a.md", text: "新", expectedHash: "h1" }]);
  expect(onSaved).toHaveBeenCalledWith({ path: "wiki/a.md", text: "新", hash: "h2", exists: true });
  expect(host.querySelector("[data-kb-editor-preview]")!.textContent).toContain("新");
});

it("keeps the draft when the commit failed and retries once with the hash the server gave", async () => {
  answers = [reply({ error: "boom", code: "commit-failed", currentHash: "h9" }, 500), doc("新", "h10")];
  await open();
  await write("新");
  await click("[data-kb-editor-save]");
  expect(onSaved).not.toHaveBeenCalled();
  expect(view().state.doc.toString()).toBe("新");
  expect(host.textContent).toContain("not committed yet");
  await click("[data-kb-editor-save]");
  expect(puts()).toEqual([
    { path: "wiki/a.md", text: "新", expectedHash: "h1" },
    { path: "wiki/a.md", text: "新", expectedHash: "h9" },
  ]);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

const conflicted = async () => {
  answers = [reply({ error: "changed", code: "conflict", current: "别人的", currentHash: "h2" }, 409)];
  await open();
  await write("我的草稿");
  await click("[data-kb-editor-save]");
};

it("on a conflict, loading the latest shows their text and sets my draft aside", async () => {
  await conflicted();
  await act(async () => buttonNamed("Reload").click());
  expect(view().state.doc.toString()).toBe("别人的");
  expect(host.textContent).toContain("我的草稿");
  expect(requests).toHaveLength(1);
});

it("on a conflict, overwriting saves my text against their hash", async () => {
  await conflicted();
  answers = [doc("我的草稿", "h3")];
  await act(async () => buttonNamed("Overwrite with mine").click());
  await settle();
  expect(puts()[1]).toEqual({ path: "wiki/a.md", text: "我的草稿", expectedHash: "h2" });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("keeps what was typed while a save was in flight and saves it next against the first save's hash", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  answers = [doc("甲乙", "h3")];
  const base = fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if (requests.length === 0) { requests.push({ url: input, init }); await gate; return doc("甲", "h2"); }
    return base(input, init);
  }));
  await open();
  await write("甲");
  await click("[data-kb-editor-save]");
  await write("甲乙");
  release();
  await settle();
  expect(view().state.doc.toString()).toBe("甲乙");
  await click("[data-kb-editor-save]");
  expect(puts()).toEqual([
    { path: "wiki/a.md", text: "甲", expectedHash: "h1" },
    { path: "wiki/a.md", text: "甲乙", expectedHash: "h2" },
  ]);
});

it("a conflict after a failed commit drops the commit retry, so overwrite uses the conflict's hash", async () => {
  answers = [reply({ error: "boom", code: "commit-failed", currentHash: "h9" }, 500), reply({ error: "changed", code: "conflict", current: "别人的", currentHash: "h5" }, 409)];
  await open();
  await write("新");
  await click("[data-kb-editor-save]");
  await click("[data-kb-editor-save]");
  answers = [doc("新", "h6")];
  await act(async () => buttonNamed("Overwrite with mine").click());
  await settle();
  expect(puts()[2]).toEqual({ path: "wiki/a.md", text: "新", expectedHash: "h5" });
});

it.each([["pasted", "paste", "clipboardData"], ["dropped", "drop", "dataTransfer"]])("a %s PNG goes to assets only and is linked relative to the page", async (_how, type, field) => {
  await open("wiki/sub/a.md");
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, field, { value: { files: [new File([new Uint8Array([1])], "x.png", { type: "image/png" })] } });
  await act(async () => { view().contentDOM.dispatchEvent(event); });
  await settle();
  expect(requests.map((r) => new URL(r.url, "http://x").pathname)).toEqual(["/api/kb/assets"]);
  expect(view().state.doc.toString()).toContain("![](../../raw/assets/x.png)");
});
