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
