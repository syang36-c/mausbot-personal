// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "codemirror";
import { runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("@/state/api", async (load) => ({ ...(await load<typeof import("@/state/api")>()), api: apiMock }));

import { openFileReferencePreview, UniversalFilePreviewHost, closeUniversalFilePreview } from "./UniversalFilePreview";
import { ApiError } from "@/state/api";
import { loadLocale, setLocale, t } from "@/lib/i18n";
import { discardDocDraft, hasDocDraft, HerdrDocumentViewer, type WorkspaceDocItem } from "./HerdrDocumentViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let n = 0;
let doc: WorkspaceDocItem;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  apiMock.mockReset();
  doc = { id: `file:/repo/notes-${++n}.txt`, kind: "file", path: `notes-${n}.txt`, title: "notes.txt", cwd: "/repo" };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const editor = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const type = (text: string) => act(() => { editor().dispatch({ changes: { from: editor().state.doc.length, insert: text } }); });
const saveButton = () => host.querySelector<HTMLButtonElement>('[data-testid="herdr-doc-save"]');

async function show(onDisk: () => string) {
  await act(async () => {
    root.render(createElement(HerdrDocumentViewer, { doc, onClose: () => {}, fetchFileImpl: async () => onDisk() }));
  });
  await vi.waitFor(() => expect(host.querySelector(".cm-editor")).not.toBeNull());
}

it("saves an edit over the text it opened, keeping the file's \\r\\n line ends", async () => {
  await show(() => "A=1\r\nB=2\r\n");
  expect(saveButton()).toBeNull();
  type("C=3");
  apiMock.mockResolvedValue({ ok: true, size: 13 });
  await act(async () => { saveButton()!.click(); });

  expect(apiMock).toHaveBeenCalledWith("/api/external-agents/fs/file", expect.objectContaining({ method: "PUT" }));
  expect(JSON.parse(apiMock.mock.calls[0]![1].body)).toEqual({ cwd: "/repo", path: doc.path, content: "A=1\r\nB=2\r\nC=3", base: "A=1\r\nB=2\r\n" });
  expect(saveButton()).toBeNull();
});

it("keeps the edit on screen through a re-read, and says so when the file changed under it", async () => {
  let onDisk = "KEY=";
  await show(() => onDisk);
  type("mine");
  onDisk = "KEY=theirs";
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(editor().state.doc.toString()).toBe("KEY=mine");

  apiMock.mockRejectedValue(new ApiError("changed", 409, {}));
  await act(async () => { saveButton()!.click(); });
  expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  expect(editor().state.doc.toString()).toBe("KEY=mine");
  expect(saveButton()).not.toBeNull();
});

it("keeps the original save base when a focus read completes after typing", async () => {
  let release!: (value: string) => void;
  let reads = 0;
  doc = { ...doc, id: `race-${n}`, path: "race.txt" };
  await show(() => "A\r\n");
  const fetchFileImpl = vi.fn(() => ++reads === 1 ? Promise.resolve("A\r\n") : new Promise<string>((resolve) => { release = resolve; }));
  await act(async () => root.render(createElement(HerdrDocumentViewer, { doc, onClose: () => {}, fetchFileImpl })));
  await vi.waitFor(() => expect(reads).toBe(1));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  type("mine");
  await act(async () => release("B\r\n"));
  apiMock.mockResolvedValue({ ok: true });
  await act(async () => saveButton()!.click());
  expect(JSON.parse(apiMock.mock.calls[0]![1].body)).toMatchObject({ base: "A\r\n", content: "A\r\nmine" });
  expect(editor().state.doc.toString()).toBe("A\nmine");
});

it("brings an unsaved edit back when the file is opened again", async () => {
  await show(() => "x");
  type("y");
  act(() => root.render(null));
  await show(() => "x");
  expect(editor().state.doc.toString()).toBe("xy");
  expect(saveButton()).not.toBeNull();
});

it("reads the file again when it is opened after its unsaved edit was discarded", async () => {
  await show(() => "x");
  type("y");
  expect(hasDocDraft(doc.id)).toBe(true);
  act(() => root.render(null));
  discardDocDraft(doc.id);
  expect(hasDocDraft(doc.id)).toBe(false);
  await show(() => "x2");
  expect(editor().state.doc.toString()).toBe("x2");
  expect(saveButton()).toBeNull();
});

it("wraps a long line in the editor instead of scrolling it sideways", async () => {
  await show(() => "长".repeat(500));
  expect(editor().lineWrapping).toBe(true);
});

it("keeps other files and disk reloads out of undo history", async () => {
  await show(() => "A");
  type(" edited");
  doc = { ...doc, id: "file:B", path: "B.txt" };
  let disk = "B";
  await show(() => disk);
  act(() => { runScopeHandlers(editor(), new KeyboardEvent("keydown", { key: "z", ctrlKey: true }), "editor"); });
  expect(editor().state.doc.toString()).toBe("B");
  disk = "updated";
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  act(() => { runScopeHandlers(editor(), new KeyboardEvent("keydown", { key: "z", ctrlKey: true }), "editor"); });
  expect(editor().state.doc.toString()).toBe("updated");
  expect(hasDocDraft(doc.id)).toBe(false);
});

it("keeps typing during a save when switching away and back", async () => {
  await show(() => "base");
  type(" first");
  let finish!: () => void;
  apiMock.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  act(() => saveButton()!.click());
  type(" second");
  await act(async () => finish());
  expect(hasDocDraft(doc.id)).toBe(true);
  act(() => root.render(null));
  await show(() => "base first");
  expect(editor().state.doc.toString()).toBe("base first second");
});

it("previews the unsaved text in a table", async () => {
  doc = { ...doc, path: "items.csv" };
  await act(async () => root.render(createElement(HerdrDocumentViewer, {
    doc, onClose: () => {}, initialContent: "name,qty\npears,2", defaultMarkdownView: "source",
  })));
  await vi.waitFor(() => expect(host.querySelector(".cm-editor")).not.toBeNull());
  type("\napples,3");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Document view mode"] button')!.click());
  expect(host.textContent).toContain("apples");
});

it("pins only files in the current folder using the file tree identity", async () => {
  const onOpenInWorkbench = vi.fn();
  const ctx = { cwd: "/repo", machine: "wsl", onOpenInWorkbench };
  const preview = async (cwd: string, machine = "wsl") => {
    apiMock.mockResolvedValueOnce({ found: true, path: "README.md", cwd, machine, absolutePath: cwd + "/README.md" });
    await act(async () => openFileReferencePreview("README.md", ctx));
    return document.querySelector<HTMLButtonElement>('[data-testid="herdr-doc-pin-workbench"]');
  };
  act(() => root.render(createElement(UniversalFilePreviewHost)));
  try {
    const pin = await preview("/repo");
    act(() => pin!.click());
    expect.soft(onOpenInWorkbench).toHaveBeenCalledWith(expect.objectContaining({ id: "file:wsl:/repo:README.md" }));
    expect.soft(await preview("/other")).toBeNull();
    expect(await preview("/repo", "remote")).toBeNull();
  } finally {
    act(() => closeUniversalFilePreview());
  }
});

const preview = () => document.querySelector<HTMLElement>('[data-testid="universal-file-preview-modal"]');
const confirm = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const choice = (label: string) => [...confirm()!.querySelectorAll("button")].find(button => button.textContent === label)!;
const inPreview = () => EditorView.findFromDOM(preview()!.querySelector<HTMLElement>(".cm-editor")!)!;
const esc = () => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

async function openPreview(path: string, content: string, location?: WorkspaceDocItem["location"], onOpenInWorkbench?: (doc: WorkspaceDocItem) => void) {
  apiMock.mockResolvedValueOnce({ found: true, cwd: "/repo", path, absolutePath: "/repo/" + path, machine: "wsl", ...location });
  apiMock.mockResolvedValue(content);
  const suffix = location?.endLine ? `:${location.line}-${location.endLine}` : location ? `#L${location.line}` : "";
  await act(async () => openFileReferencePreview(path + suffix, { cwd: "/repo", machine: "wsl", onOpenInWorkbench }));
}

async function editPreview(pin?: (doc: WorkspaceDocItem) => void) {
  act(() => root.render(createElement(UniversalFilePreviewHost)));
  await openPreview(doc.path, "original", undefined, pin);
  await vi.waitFor(() => expect(preview()?.querySelector(".cm-editor")).toBeTruthy());
  act(() => { inPreview().dispatch({ changes: { from: 8, insert: " edits" } }); });
}

it("guards Escape, the backdrop and Close, then discards only by choice and rereads the file", async () => {
  await editPreview();
  esc();
  expect(document.activeElement).toBe(choice("Keep editing"));
  esc();
  expect(confirm()).toBeNull();
  expect(inPreview().state.doc.toString()).toBe("original edits");
  act(() => { preview()!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  act(() => choice("Keep editing").click());
  act(() => preview()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  act(() => choice("Discard changes").click());
  expect(preview()).toBeNull();
  expect(hasDocDraft("file:wsl:/repo:" + doc.path)).toBe(false);
  await openPreview(doc.path, "new on disk");
  expect(inPreview().state.doc.toString()).toBe("new on disk");
  act(() => closeUniversalFilePreview());
});

it("updates the split editor and its next save base immediately when the same preview saves and closes", async () => {
  doc = { ...doc, id: "file:wsl:/repo:" + doc.path, machine: "wsl" };
  let completeRead!: (text: string) => void;
  const read = vi.fn().mockResolvedValueOnce("original").mockImplementation(() => new Promise<string>(resolve => { completeRead = resolve; }));
  await act(async () => root.render([
    createElement(HerdrDocumentViewer, { key: "split", doc, splitBeside: true, onClose: vi.fn(), fetchFileImpl: read }),
    createElement(UniversalFilePreviewHost, { key: "preview" }),
  ]));
  await vi.waitFor(() => expect(host.querySelector(".cm-editor")).toBeTruthy());
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await openPreview(doc.path, "original");
  await vi.waitFor(() => expect(preview()?.querySelector(".cm-editor")).toBeTruthy());
  act(() => inPreview().dispatch({ changes: { from: 8, insert: " edits" } }));
  expect(editor().state.doc.toString()).toBe("original edits");
  esc();
  await act(async () => choice("Save and close").click());
  expect(preview()).toBeNull();
  expect(saveButton()).toBeNull();
  expect(editor().state.doc.toString()).toBe("original edits");
  await act(async () => completeRead("original"));
  expect(editor().state.doc.toString()).toBe("original edits");
  type(" more");
  await act(async () => saveButton()!.click());
  expect(JSON.parse(apiMock.mock.calls.at(-1)![1].body)).toMatchObject({ base: "original edits", content: "original edits more" });
});

it("uses Traditional Chinese throughout the document toolbar and inspector truncation notice", async () => {
  try {
    await loadLocale("zh-tw");
    doc = { ...doc, path: "notes.md", location: { line: 1 } };
    await show(() => "notes");
    expect(host.querySelector("nav")?.getAttribute("aria-label")).toBe("文件路徑");
    expect(host.querySelector('[aria-label="文件檢視模式"]')?.textContent).toBe("預覽編輯");
    expect(host.querySelector('[data-testid="herdr-doc-copy-path"]')?.getAttribute("aria-label")).toBe("複製完整路徑");
    type("!");
    expect(saveButton()?.textContent).toBe("儲存");
    expect(saveButton()?.title).toBe("儲存 (Ctrl+S)");
    expect(t("externalAgents.inspector.filesTruncated")).toBe("此資料夾只列出前 500 項。");
  } finally {
    setLocale("en");
  }
});

it("keeps the original preview on save failure and switches files only after saving", async () => {
  await editPreview();
  await openPreview("next.md", "next");
  apiMock.mockRejectedValueOnce(new ApiError("changed", 409, {}));
  await act(async () => choice("Save and close").click());
  expect(preview()?.querySelector('[role="alert"]')?.textContent).toContain("Copy edits");
  expect(inPreview().state.doc.toString()).toBe("original edits");
  await openPreview("next.md", "next");
  await act(async () => choice("Save and close").click());
  const save = apiMock.mock.calls.filter(([, init]) => init.method === "PUT");
  expect(save).toHaveLength(2);
  expect(JSON.parse(save[1]![1].body)).toMatchObject({ base: "original", content: "original edits", path: doc.path });
  expect(preview()?.getAttribute("aria-label")).toBe("next.md");
  expect(hasDocDraft("file:wsl:/repo:" + doc.path)).toBe(false);
  act(() => closeUniversalFilePreview());
});

it("pins the same unsaved draft to the workspace without a close prompt", async () => {
  const pin = vi.fn();
  await editPreview(pin);
  act(() => preview()!.querySelector<HTMLButtonElement>('[data-testid="herdr-doc-pin-workbench"]')!.click());
  expect(confirm()).toBeNull();
  expect(preview()).toBeNull();
  doc = pin.mock.calls[0]![0];
  expect(hasDocDraft(doc.id)).toBe(true);
  await show(() => "original");
  expect(editor().state.doc.toString()).toBe("original edits");
  expect(saveButton()).toBeTruthy();
});

it("centers and highlights each new source range in the same editor without moving on refresh", async () => {
  const scroll = vi.spyOn(EditorView, "scrollIntoView");
  const content = Array.from({ length: 120 }, (_, i) => "line " + (i + 1)).join("\n");
  act(() => root.render(createElement(UniversalFilePreviewHost)));
  try {
    await openPreview("a.ts", content, { line: 90, endLine: 92 });
    await vi.waitFor(() => expect(preview()?.querySelector(".cm-editor")).toBeTruthy());
    const view = inPreview();
    const marks = () => {
      const lines: number[] = [];
      for (const set of view.state.facet(EditorView.decorations)) {
        if (typeof set !== "function") set.between(0, view.state.doc.length, (from, _, mark) => {
          if (mark.spec.class === "bg-accent/15") lines.push(view.state.doc.lineAt(from).number);
        });
      }
      return lines;
    };
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ from: view.state.doc.line(90).from, to: view.state.doc.line(92).to }), { y: "center" });
    expect(marks()).toEqual([90, 91, 92]);
    act(() => { view.dispatch({ changes: { from: 0, insert: "edit" } }); });
    await openPreview("a.ts", content, { line: 12 });
    expect(confirm()).toBeNull();
    expect(inPreview()).toBe(view);
    expect(marks()).toEqual([12]);
    expect(view.state.doc.toString()).toBe("edit" + content);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(scroll).toHaveBeenCalledTimes(2);
    act(() => closeUniversalFilePreview());
    act(() => choice("Discard changes").click());
  } finally {
    scroll.mockRestore();
  }
});

it("opens a read-only Markdown range as source and does not recenter on the three-second refresh", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  const fetchFileImpl = vi.fn(async () => ({ content: "A\nB\nC\nD", readOnly: true }));
  doc = { ...doc, path: "a.md", location: { line: 2, endLine: 3 } };
  vi.useFakeTimers();
  try {
    await act(async () => root.render(createElement(HerdrDocumentViewer, { doc, fetchFileImpl, onClose: vi.fn() })));
    const rows = host.querySelector('[data-testid="herdr-doc-source"]')!.children;
    expect(scroll.mock.contexts[0]).toBe(rows[1]);
    expect([...rows].filter(row => row.classList.contains("bg-accent/15"))).toEqual([rows[1], rows[2]]);
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(fetchFileImpl).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenCalledTimes(1);
    await act(async () => root.render(createElement(HerdrDocumentViewer, { doc: { ...doc, location: { line: 2 } }, fetchFileImpl, onClose: vi.fn() })));
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    scroll.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps conflict actions below a 360px header and copies edits before a confirmed reload", async () => {
  let resize!: (width: number) => void;
  vi.stubGlobal("ResizeObserver", class extends ResizeObserver {
    constructor(private callback: ResizeObserverCallback) { super(callback); }
    observe(node: Element) {
      if (node.tagName !== "HEADER") return super.observe(node);
      resize = width => this.callback([{ target: node, contentRect: new DOMRect(0, 0, width, 36) } as ResizeObserverEntry], this);
    }
  });
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  vi.stubGlobal("confirm", vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
  try {
    let disk = "base";
    doc = { ...doc, path: "deep/notes.md" };
    await act(async () => root.render(createElement(HerdrDocumentViewer, { doc, splitBeside: true, defaultMarkdownView: "source", onToggleSplitBeside: vi.fn(), onClose: vi.fn(), fetchFileImpl: async () => disk })));
    await vi.waitFor(() => expect(host.querySelector(".cm-editor")).toBeTruthy());
    act(() => resize(360));
    type(" edits");
    const header = host.querySelector("header")!;
    expect(header.querySelector("nav")!.textContent).toBe("notes.md");
    expect(header.querySelector('[aria-label="Close"]')).toBeTruthy();
    expect(header.querySelector('[data-testid="herdr-doc-copy-path"]')).toBeNull();
    const more = header.querySelector<HTMLButtonElement>('[aria-label="More"]')!;
    act(() => more.click());
    expect(header.textContent).toContain("/repo/deep/notes.md");
    const copyPath = header.querySelector<HTMLButtonElement>('[data-testid="herdr-doc-copy-path"]')!;
    copyPath.focus();
    esc();
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    apiMock.mockRejectedValue(new ApiError("changed", 409, {}));
    await act(async () => saveButton()!.click());
    const alert = host.querySelector('[role="alert"]')!;
    expect(header.nextElementSibling).toBe(alert);
    const [copy, reload] = alert.querySelectorAll("button");
    await act(async () => copy!.click());
    expect(write).toHaveBeenCalledWith("base edits");
    disk = "changed";
    act(() => reload!.click());
    expect(editor().state.doc.toString()).toBe("base edits");
    await act(async () => reload!.click());
    expect(editor().state.doc.toString()).toBe("changed");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    act(() => resize(480));
    expect(header.querySelector('[data-testid="herdr-doc-copy-path"]')).toBeTruthy();
  } finally {
    write.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("guards a link inside a Markdown draft and moves focus into the destination after discard", async () => {
  act(() => root.render(createElement(UniversalFilePreviewHost)));
  const path = "guide.md";
  await openPreview(path, "[Next](next.md)", { line: 1 });
  await vi.waitFor(() => expect(preview()?.querySelector(".cm-editor")).toBeTruthy());
  act(() => { inPreview().dispatch({ changes: { from: 0, insert: "See " } }); });
  act(() => preview()!.querySelector<HTMLButtonElement>('[aria-label="Document view mode"] button')!.click());
  const link = preview()!.querySelector<HTMLButtonElement>('[data-workspace-file-link="next.md"]')!;
  link.focus();
  apiMock.mockResolvedValueOnce({ found: true, path: "next.md", absolutePath: "/repo/next.md", cwd: "/repo", machine: "wsl" });
  await act(async () => link.click());
  expect(preview()?.getAttribute("aria-label")).toBe(path);
  expect(document.activeElement).toBe(choice("Keep editing"));
  await act(async () => choice("Discard changes").click());
  expect(preview()?.getAttribute("aria-label")).toBe("next.md");
  expect(preview()?.contains(document.activeElement)).toBe(true);
  expect(hasDocDraft("file:wsl:/repo:" + path)).toBe(false);
  act(() => closeUniversalFilePreview());
});
