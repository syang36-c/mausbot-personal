// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ calls: [] as Array<{ path: string; body: Record<string, unknown> }>, existing: new Set<string>() }));
vi.mock("@/state/api", () => ({
  api: async (path: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.calls.push({ path, body });
    if (path.endsWith("/fs/reveal")) return { ok: true, revealedPath: String(body.path), opened: true };
    return { ok: true, found: sent.existing.has(String(body.rawRef)), isDir: false, machine: "wsl", cwd: "/p", path: String(body.rawRef), absolutePath: `/p/${String(body.rawRef)}`, title: String(body.rawRef) };
  },
}));
import * as clipboard from "@/lib/copy-text";
import * as stateApi from "@/state/api";
import { setLocale } from "@/lib/i18n";
import { ChatMarkdown } from "../ChatMarkdown";
import { closeUniversalFilePreview, openFileReferencePreview, findTerminalFileLinks, InlineFileCodeChip, UniversalFilePreviewHost, pathCandidateExists, WorkspaceFileContext, type TerminalRowText } from "./UniversalFilePreview";

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sent.calls = [];
  sent.existing.clear();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setLocale("en"); });

async function copyPathItem() {
  await act(async () => root.render(createElement("div", null,
    createElement(InlineFileCodeChip, null, "notes.md"), createElement(UniversalFilePreviewHost))));
  await act(async () => { container.querySelector("code")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-testid="universal-file-context-menu"] button');
  return buttons[buttons.length - 1]!;
}

it.each([
  ["missing file", { found: false, absolutePath: "/p/notes.md" }],
  ["request failure", null],
  ["relative result", { found: true, absolutePath: "notes.md" }],
] as const)("leaves the clipboard alone and explains an unresolved full path on %s", async (_reason, response) => {
  const api = vi.spyOn(stateApi, "api");
  if (response) api.mockResolvedValueOnce(response);
  else api.mockRejectedValueOnce(new Error("offline"));
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const copy = vi.spyOn(clipboard, "copyText");
  const item = await copyPathItem();
  await act(async () => item.click());
  expect.soft(await copy.mock.calls[0]![0]).toBe("");
  expect.soft(writeText).not.toHaveBeenCalled();
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Could not find the full path for notes.md");
});

it("copies the resolved host path when available", async () => {
  const hostPath = "C:\\project\\notes.md";
  vi.spyOn(stateApi, "api").mockResolvedValueOnce({ found: true, absolutePath: "/p/notes.md", hostPath });
  const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue("copied");
  const item = await copyPathItem();
  await act(async () => item.click());
  expect(await copy.mock.calls[0]![0]).toBe(hostPath);
});

it("reports the clipboard result in the file menu language", async () => {
  const copy = vi.spyOn(clipboard, "copyText").mockResolvedValueOnce("failed").mockResolvedValueOnce("copied");
  sent.existing.add("notes.md");
  for (const [locale, label, feedback] of [["en", "Copy full path", "Could not copy"], ["zh", "复制完整路径", "已复制路径"]]) {
    setLocale(locale);
    const item = await copyPathItem();
    expect.soft(item.textContent).toBe(label);
    await act(async () => item.click());
    expect(await copy.mock.lastCall![0]).toBe("/p/notes.md");
    expect.soft(document.querySelector('[role="status"]')?.textContent).toBe(feedback);
  }
  expect(copy).toHaveBeenCalledTimes(2);
});

it("shows the file hint and missing file feedback in Traditional Chinese", async () => {
  setLocale("zh-TW");
  await act(async () => root.render(createElement("div", null,
    createElement(InlineFileCodeChip, null, "notes.md"), createElement(UniversalFilePreviewHost))));
  const chip = container.querySelector("code")!;
  expect.soft(chip.title).toContain("按一下可預覽");
  await act(async () => chip.click());
  expect(document.querySelector('[role="status"]')?.textContent).toBe("找不到檔案 notes.md");
});

it("sends the session's threadId when a ~/ link in chat is clicked plainly", async () => {
  await act(async () => root.render(createElement(WorkspaceFileContext, { value: { threadId: "t1" } },
    createElement(ChatMarkdown, { text: "[脚本](~/p/a.md)", message: { threadId: "t1", messageId: "m1" } }))));
  const link = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("脚本"));
  expect(link).toBeTruthy();
  await act(async () => link!.click());
  expect(sent.calls).toEqual([{ path: "/api/external-agents/fs/resolve", body: { rawRef: "~/p/a.md", threadId: "t1" } }]);
});

it("asks again for the same ~/ path under another session", async () => {
  await pathCandidateExists("~/x", { threadId: "t1" });
  await pathCandidateExists("~/x", { threadId: "t2" });
  expect(sent.calls.map((c) => c.body.threadId)).toEqual(["t1", "t2"]);
});

/** A row as xterm lays it out: a CJK character takes two cells. */
const row = (text: string): TerminalRowText => {
  const cells: number[] = [];
  let x = 0;
  for (const ch of text) { cells.push(x); x += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1; }
  return { text, cells };
};

it("links in a terminal only the paths the resolver finds", async () => {
  const ctx = { cwd: "/home/u/StoraGent" };
  // Claude Code 2.1.347 cut this Read( header at the pane's edge; the file is hku-cluster-3-table-v2-01.png.
  const cut = [row("● Read(/home/u/StoraGent/todo/2026-12-14/hku-cluster-3-table-"), row("  ⎿  Read image (129KB)")];
  expect(await findTerminalFileLinks(cut, 0, cut[0]!.text.length + 2, ctx)).toEqual([]);

  sent.existing.add("todo/2026-12-14/hku-cluster-3-table-v2.pptx");
  const reply = row("  - 新稿：todo/2026-12-14/hku-cluster-3-table-v2.pptx 渲染图：hku-cluster-3-table-v2-01/02/03.png");
  expect((await findTerminalFileLinks([reply], 0, 200, ctx)).map((l) => l.text)).toEqual(["todo/2026-12-14/hku-cluster-3-table-v2.pptx"]);
});

it("previews a file chip on click, and opens it in its default program on Ctrl+click", async () => {
  sent.existing.add("film.mp4");
  await act(async () => root.render(createElement(WorkspaceFileContext, { value: { cwd: "/p" } }, createElement(InlineFileCodeChip, null, "film.mp4"))));
  const chip = container.querySelector("code")!;

  await act(async () => chip.click());
  expect(sent.calls.map((c) => c.path)).toEqual(["/api/external-agents/fs/resolve"]);

  sent.calls = [];
  await act(async () => chip.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
  expect(sent.calls).toEqual([
    { path: "/api/external-agents/fs/resolve", body: { rawRef: "film.mp4", cwd: "/p" } },
    { path: "/api/external-agents/fs/reveal", body: { machine: "wsl", cwd: "/p", path: "film.mp4", open: true } },
  ]);
});

it("opens a file chip from the keyboard, keeps focus in its preview and returns it to the chip on Escape", async () => {
  closeUniversalFilePreview();
  sent.existing.add("notes.md");
  await act(async () => root.render(createElement(WorkspaceFileContext, { value: { cwd: "/p" } },
    createElement(InlineFileCodeChip, null, "notes.md"), createElement(UniversalFilePreviewHost))));
  const chip = container.querySelector<HTMLElement>("code")!;
  expect(chip.tabIndex).toBe(0);
  expect(chip.getAttribute("role")).toBe("button");
  await act(async () => { chip.focus(); chip.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(sent.calls.map((c) => c.path)).toEqual(["/api/external-agents/fs/resolve"]);

  const dialog = document.querySelector<HTMLElement>('[data-testid="universal-file-preview-modal"]');
  expect(dialog?.contains(document.activeElement)).toBe(true);
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(document.querySelector('[data-testid="universal-file-preview-modal"]')).toBeNull();
  expect(document.activeElement).toBe(chip);
});

const resolved = (path: string, isDir = false) => ({
  found: true, path, isDir, machine: "wsl", cwd: "/p", absolutePath: "/p/" + path, title: path,
});
const status = () => document.querySelector('[role="status"]')?.textContent;
const previewTitle = () => document.querySelector('[data-testid="universal-file-preview-modal"]')?.getAttribute("aria-label");

async function mountPreview() {
  closeUniversalFilePreview();
  await act(async () => root.render(createElement(UniversalFilePreviewHost)));
  return vi.spyOn(stateApi, "api");
}

it("keeps the newer preview when its resolver finishes first", async () => {
  const api = await mountPreview();
  const slow = Promise.withResolvers<unknown>();
  api.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(resolved("B.md")).mockResolvedValue("B");
  let first!: Promise<void>;
  await act(async () => { first = openFileReferencePreview("A.md"); await openFileReferencePreview("B.md"); });
  expect(previewTitle()).toBe("B.md");
  await act(async () => { slow.resolve(resolved("A.md")); await first; });
  expect(previewTitle()).toBe("B.md");
  act(() => closeUniversalFilePreview());
});

it("ignores a stale directory and keeps locating the newer file until Escape cancels it", async () => {
  const api = await mountPreview();
  const a = Promise.withResolvers<unknown>(), b = Promise.withResolvers<unknown>();
  api.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  let first!: Promise<void>, second!: Promise<void>;
  act(() => { first = openFileReferencePreview("folder"); second = openFileReferencePreview("B.md"); });
  await act(async () => { a.resolve(resolved("folder", true)); await first; });
  expect(status()).toBe("Locating file…");
  expect(api).toHaveBeenCalledTimes(2);
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
  expect(status()).toBeUndefined();
  await act(async () => { b.resolve(resolved("B.md")); await second; });
  expect(previewTitle()).toBeUndefined();
});

it("reports resolution and directory errors separately without resolving twice", async () => {
  const api = await mountPreview();
  setLocale("zh");
  api.mockRejectedValueOnce(new Error("offline"));
  await act(async () => openFileReferencePreview("docs"));
  expect(status()).toBe("暂时无法定位文件，请重试");
  api.mockResolvedValueOnce(resolved("src/docs", true)).mockRejectedValueOnce(new Error("blocked"));
  await act(async () => openFileReferencePreview("docs"));
  expect(status()).toBe("无法打开 src/docs");
  expect(api).toHaveBeenCalledTimes(3);
  expect(JSON.parse(api.mock.calls[2]![1]!.body as string)).toEqual({ machine: "wsl", cwd: "/p", path: "src/docs" });
  api.mockResolvedValueOnce(resolved("src/docs", true)).mockResolvedValueOnce({ ok: true });
  await act(async () => openFileReferencePreview("docs"));
  expect(status()).toBe("已在文件夹中显示 src/docs");
});
