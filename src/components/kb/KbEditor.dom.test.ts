// @vitest-environment happy-dom
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "codemirror";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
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
const open = async (path = "wiki/a.md", text = "旧") => {
  await act(async () => root.render(createElement(KbEditor, { path, doc: { path, text, hash: "h1", exists: true }, pages: [], onSaved, onDone: () => {}, onLeave: () => {}, onDropFiles: () => {} })));
  await settle();
};
const view = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const write = async (text: string) => { await act(async () => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } })); };
const click = async (selector: string) => { await act(async () => host.querySelector<HTMLElement>(selector)!.click()); await settle(); };
const radio = (label: string) => [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((node) => node.textContent === label)!;
const buttonNamed = (label: string) => [...host.querySelectorAll("button")].find((node) => node.textContent === label)!;
const status = () => host.querySelector("[data-kb-editor-toolbar] [role=status]")!.textContent;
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
  expect(host.querySelector("[role=alert]")!.textContent).toContain("not committed yet");
  expect(status()).toBe("");
  await click("[data-kb-editor-save]");
  expect(puts()).toEqual([
    { path: "wiki/a.md", text: "新", expectedHash: "h1" },
    { path: "wiki/a.md", text: "新", expectedHash: "h9" },
  ]);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(status()).toBe(t("kb.editor.saved"));
});

it("shows the save error outside the toolbar and clears it after a successful retry", async () => {
  answers = [reply({ error: "No space left" }, 500), doc("新", "h2")];
  await open();
  await write("新");
  await click("[data-kb-editor-save]");
  const alert = host.querySelector("[role=alert]")!;
  expect(alert.closest("[data-kb-editor-toolbar]")).toBeNull();
  expect(alert.textContent).toContain(t("kb.editor.saveFailed"));
  expect(alert.textContent).toContain("No space left");
  expect(view().state.doc.toString()).toBe("新");
  expect(save().disabled).toBe(false);
  await click("[data-kb-editor-save]");
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(status()).toBe(t("kb.editor.saved"));
});

const conflicted = async () => {
  answers = [reply({ error: "changed", code: "conflict", current: "别人的", currentHash: "h2" }, 409)];
  await open();
  await write("我的草稿");
  await click("[data-kb-editor-save]");
};

it("on a conflict, loading the latest shows their text and sets my draft aside", async () => {
  await conflicted();
  expect(host.querySelector("[role=alert]")!.textContent).toContain("changed this file");
  await act(async () => buttonNamed("Reload").click());
  expect(view().state.doc.toString()).toBe("别人的");
  expect(host.textContent).toContain("我的草稿");
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(status()).toBe("");
  const draft = host.querySelector("pre")!;
  expect(draft.tabIndex).toBe(0);
  expect(draft.textContent).toBe("我的草稿");
  expect(draft.previousElementSibling!.textContent).toBe(t("memory.unsavedDraft"));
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
  expect(status()).toBe(t("kb.editor.unsaved"));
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

it("live preview hides the markup off the cursor line, styles it, and shows it again under the cursor; the choice is remembered", async () => {
  localStorage.removeItem("kb.editorMode");
  await open();
  await write("# 标题\n## 小节\n**粗体** *斜体* `码` [链接](https://x.com)");
  await act(async () => radio("Live preview").click());
  expect(host.querySelector("[data-kb-editor-preview]")).toBeNull();
  expect(localStorage.getItem("kb.editorMode")).toBe("live");
  const at = (pos: number) => act(async () => view().dispatch({ selection: { anchor: pos } }));
  await at(0);
  const text = () => host.querySelector(".cm-content")!.textContent;
  expect(text()).toContain("# 标题");
  expect(text()).not.toContain("**");
  expect(text()).not.toContain("https://x.com");
  for (const cls of ["cm-live-h2", "cm-live-strong", "cm-live-em", "cm-live-code", "cm-live-link"]) expect(host.querySelector(`.${cls}`), cls).not.toBeNull();
  await at(view().state.doc.length);
  expect(text()).toContain("**粗体**");
  expect(text()).not.toContain("# 标题");
  expect(host.querySelector(".cm-live-h1")).not.toBeNull();
  await act(async () => radio("Split").click());
  expect(host.querySelector("[data-kb-editor-preview]")).not.toBeNull();
  expect(text()).toContain("**粗体**");
});

it("switching between split and live keeps the same editor, the cursor and the draft", async () => {
  localStorage.removeItem("kb.editorMode");
  await open();
  await write("甲乙丙");
  await act(async () => view().dispatch({ selection: { anchor: 2 } }));
  await act(async () => view().dispatch({ changes: { from: 2, insert: "丁" }, selection: { anchor: 3 } }));
  const same = view();
  await act(async () => radio("Live preview").click());
  expect(view()).toBe(same);
  expect(same.state.selection.main.head).toBe(3);
  expect(same.state.doc.toString()).toBe("甲乙丁丙");
  expect(localStorage.getItem("kb.editorMode")).toBe("live");
  expect(host.querySelector("[data-kb-editor-preview]")).toBeNull();
  await act(async () => radio("Split").click());
  expect(view()).toBe(same);
  expect(same.state.selection.main.head).toBe(3);
  expect(host.querySelector("[data-kb-editor-preview]")).not.toBeNull();
});

const save = () => host.querySelector<HTMLButtonElement>("[data-kb-editor-save]")!;
const mono = () => view().dom.parentElement!.classList.contains("font-mono");

it("splits the source from a preview that repeats no title and cannot confirm, with a primary Save", async () => {
  localStorage.setItem("kb.editorMode", "split");
  await open("wiki/a.md", "---\ntype: 笔记\n---\n# 甲\n正文");
  const preview = host.querySelector("[data-kb-editor-preview]")!;
  expect(preview.querySelector("h1")).toBeNull();
  expect(preview.querySelector("[data-kb-confirm]")).toBeNull();
  expect(preview.querySelector("[data-kb-props-toggle]")).not.toBeNull();
  expect(preview.textContent).toContain("正文");
  expect(preview.getAttribute("aria-label")).toBe(t("kb.editor.preview"));
  expect(preview.getAttribute("tabindex")).toBe("0");
  expect([...save().classList]).toEqual(expect.arrayContaining(["ui-button", "ui-button-md", "ui-button-primary"]));
  expect(save().disabled).toBe(true);
  expect(mono()).toBe(true);
  const names: string[] = [];
  syntaxTree(view().state).iterate({ enter: (node) => { names.push(node.name); } });
  expect(names).toContain("Frontmatter");
  expect(names).not.toContain("SetextHeading2");
});

it("hints how to start an empty page without putting the hint in the draft", async () => {
  await open("wiki/a.md", "");
  expect(view().contentDOM.getAttribute("dir")).toBe("auto");
  expect(view().contentDOM.querySelector(".cm-placeholder")!.textContent).toBe(t("kb.editor.placeholder"));
  expect(view().state.doc.toString()).toBe("");
  expect(save().disabled).toBe(true);
  await write("文");
  expect(view().contentDOM.querySelector(".cm-placeholder")).toBeNull();
  expect(status()).toBe(t("kb.editor.unsaved"));
});

it("says Saving… and disables Save while the request is out, then Save again", async () => {
  localStorage.setItem("kb.editorMode", "split");
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn(() => pending));
  await open();
  await write("乙");
  await act(async () => save().click());
  expect(save().textContent).toBe("Saving…");
  expect(status()).toBe("Saving…");
  expect(save().disabled).toBe(true);
  release(doc("乙", "h2"));
  await settle();
  expect(save().textContent).toBe("Save");
  expect(status()).toBe(t("kb.editor.saved"));
});

it("uses the monospace face for the source in split only", async () => {
  localStorage.setItem("kb.editorMode", "split");
  await open();
  expect(mono()).toBe(true);
  await act(async () => radio("Live preview").click());
  expect(mono()).toBe(false);
  await act(async () => radio("Split").click());
  expect(mono()).toBe(true);
});

const dropFiles = async (files: File[]) => {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files, types: ["Files"] } });
  await act(async () => { view().contentDOM.dispatchEvent(event); });
};
const png = (name: string) => new File([new Uint8Array([1])], name, { type: "image/png" });

it("waits for pasted images and saves the latest text once", async () => {
  const upload = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementationOnce(() => upload.promise);
  await open();
  await dropFiles([png("x.png")]);
  await click("[data-kb-editor-save]");
  expect(puts()).toEqual([]);
  expect(host.querySelector<HTMLButtonElement>("[data-kb-edit]")!.disabled).toBe(true);
  await act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: "1" } }));
  const text = "![](../raw/assets/x.png)旧1";
  answers = [doc(text, "h2")];
  upload.resolve(reply({ path: "raw/assets/x.png" }));
  await settle();
  expect(puts()).toEqual([{ path: "wiki/a.md", text, expectedHash: "h1" }]);
});

const undo = () => act(async () => {
  view().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
});

it("never saves a canceled image placeholder after undo", async () => {
  const upload = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementationOnce(() => upload.promise);
  await open();
  await dropFiles([png("x.png")]);
  await act(async () => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: "new" }, userEvent: "input.paste" }));
  upload.resolve(reply({ path: "raw/assets/x.png" }));
  await settle();
  await undo();
  await click("[data-kb-editor-save]");
  expect(view().state.doc.toString()).toBe("旧");
  expect(puts()).toEqual([]);
});

it("undoing a pasted picture never restores a temporary upload link", async () => {
  const upload = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementationOnce(() => upload.promise);
  await open();
  await dropFiles([png("x.png")]);
  await act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: "新" }, userEvent: "input.type" }));
  upload.resolve(reply({ path: "raw/assets/x.png" }));
  await settle();
  expect(view().state.doc.toString()).toContain("raw/assets/x.png");
  await undo();
  expect(view().state.doc.toString()).toBe("旧新");
  await undo();
  expect(view().state.doc.toString()).toBe("旧");
});

it("keeps the draft on upload failure without saving a placeholder", async () => {
  const upload = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementationOnce(() => upload.promise);
  await open();
  await write("draft");
  await dropFiles([png("x.png")]);
  expect(status()).toBe(t("kb.editor.uploading"));
  await click("[data-kb-editor-save]");
  upload.resolve(reply({ error: "failed" }, 500));
  await settle();
  expect(puts()).toEqual([]);
  expect(view().state.doc.toString()).toBe("draft");
  expect(host.querySelector("[role=alert]")!.textContent).toContain(t("kb.editor.uploadFailed"));
  expect(host.querySelector("[role=alert]")!.textContent).toContain("failed");

  const retry = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementationOnce(() => retry.promise);
  await dropFiles([png("x.png")]);
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(status()).toBe(t("kb.editor.uploading"));
  retry.resolve(reply({ path: "raw/assets/x.png" }));
  await settle();
  expect(view().state.doc.toString()).toContain("![](../raw/assets/x.png)");
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(status()).toBe(t("kb.editor.unsaved"));
});

it("keeps a save error when a new image uploads", async () => {
  answers = [reply({ error: "No space left" }, 500)];
  await open();
  await write("draft");
  await click("[data-kb-editor-save]");
  await dropFiles([png("x.png")]);
  await settle();
  expect(view().state.doc.toString()).toContain("![](../raw/assets/x.png)");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("No space left");
});

it("keeps an upload error when another image in the batch succeeds", async () => {
  const upload = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockResolvedValueOnce(reply({ error: "Bad image" }, 500)).mockImplementationOnce(() => upload.promise);
  await open();
  await dropFiles([png("bad.png"), png("x.png")]);
  await settle();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Bad image");
  upload.resolve(reply({ path: "raw/assets/x.png" }));
  await settle();
  expect(view().state.doc.toString()).toContain("![](../raw/assets/x.png)");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Bad image");
});

it("puts each uploaded picture where it was dropped, not where the selection is when the upload answers", async () => {
  const uploads: (() => void)[] = [];
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
    requests.push({ url: input, init });
    const name = new URL(input, "http://x").searchParams.get("name");
    return new Promise<Response>((resolve) => uploads.push(() => resolve(reply({ path: `raw/assets/${name}` }))));
  }));
  await open("wiki/a.md", "甲段\n乙段要保留");
  await act(async () => view().dispatch({ selection: { anchor: 2 } }));
  await dropFiles([png("一.png"), png("二.png")]);
  // The person selects other words while the pictures upload.
  await act(async () => view().dispatch({ selection: { anchor: 3, head: 8 } }));
  expect(requests.filter((r) => r.url.startsWith("/api/kb/assets"))).toHaveLength(2);
  for (const release of uploads) release();
  await settle();
  expect(view().state.doc.toString()).toBe("甲段![](../raw/assets/一.png)\n![](../raw/assets/二.png)\n乙段要保留");
});

it("live preview shows a link written over three lines without breaking, its line ends kept", async () => {
  localStorage.setItem("kb.editorMode", "live");
  await open("wiki/a.md", "开头\n\n[来源](\nhttps://x.com/a\n)\n");
  await act(async () => view().dispatch({ selection: { anchor: 0 } }));
  await settle();
  expect(host.querySelector(".cm-live-link")).not.toBeNull();
  expect(host.querySelectorAll(".cm-line").length).toBe(6);
  localStorage.removeItem("kb.editorMode");
});
