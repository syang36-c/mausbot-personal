// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { HerdrDocumentViewer, type WorkspaceDocItem } from "./HerdrDocumentViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doc: WorkspaceDocItem = { id: "file:/repo/.env", kind: "file", path: ".env", title: ".env", cwd: "/repo" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("reads a file again when it is reopened or the window comes back, as another editor may have saved it", async () => {
  let onDisk = "KEY=";
  const fetchFileImpl = vi.fn(async () => onDisk);
  const show = async () => {
    await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc, onClose: () => {}, fetchFileImpl })); });
    await vi.waitFor(() => expect(host.querySelector(".cm-editor")).not.toBeNull());
  };
  await show();
  expect(host.textContent).toContain("KEY=");

  onDisk = "KEY=saved-elsewhere";
  act(() => root.render(null));
  await show();
  expect(host.textContent).toContain("KEY=saved-elsewhere");

  onDisk = "KEY=saved-again";
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(host.textContent).toContain("KEY=saved-again");
});

it("reads a shown diff again only when the window comes back, not on a timer, while a shown file keeps being read", async () => {
  vi.useFakeTimers();
  try {
    const diff: WorkspaceDocItem = { id: "diff:/repo/a.ts", kind: "diff", path: "a.ts", title: "a.ts", cwd: "/repo", group: "workingTree" };
    const fetchDiffImpl = vi.fn(async () => "@@ -1 +1 @@\n-a\n+b\n");
    const fetchFileImpl = vi.fn(async () => "KEY=");
    await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc: diff, onClose: () => {}, fetchDiffImpl, fetchFileImpl })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchDiffImpl).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(fetchDiffImpl).toHaveBeenCalledTimes(2);

    await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc, onClose: () => {}, fetchDiffImpl, fetchFileImpl })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetchFileImpl.mock.calls.length).toBeGreaterThan(1);
  } finally {
    vi.useRealTimers();
  }
});

it("says when a diff shows only its beginning", async () => {
  const diff: WorkspaceDocItem = { id: "diff:/repo/a.ts", kind: "diff", path: "a.ts", title: "a.ts", cwd: "/repo", group: "workingTree" };
  const fetchDiffImpl = async () => ({ diff: "@@ -1 +1 @@\n-a\n+b\n", additions: 9000, deletions: 1, truncated: true });
  await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc: diff, onClose: () => {}, fetchDiffImpl })); });
  expect(host.querySelector('[role="status"]')?.textContent).toContain("This diff is large");
});

it("resolves a relative link written in a shown Markdown file from that file's folder", async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ found: false }), { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  try {
    const page: WorkspaceDocItem = { id: "file:kb", kind: "file", path: "wiki/kling.md", title: "kling.md", cwd: "/mnt/c/Users/admin/kb" };
    const fetchFileImpl = async () => "See [the transcript](../raw/clips/kling-xhs.md).";
    await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc: page, onClose: () => {}, fetchFileImpl })); });
    const link = await vi.waitFor(() => [...host.querySelectorAll<HTMLButtonElement>("button[data-workspace-file-link]")].find((node) => node.textContent === "the transcript")!);
    await act(async () => { link.click(); });
    const resolve = fetch.mock.calls.find(([url]) => url.includes("/api/external-agents/fs/resolve"));
    expect(JSON.parse(String(resolve![1]!.body))).toMatchObject({ rawRef: "../raw/clips/kling-xhs.md", cwd: "/mnt/c/Users/admin/kb/wiki" });
  } finally {
    vi.unstubAllGlobals();
  }
});
