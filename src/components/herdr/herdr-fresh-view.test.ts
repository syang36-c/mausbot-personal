// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { HerdrDocumentViewer, type WorkspaceDocItem } from "./HerdrDocumentViewer";
import { HerdrSideInspector } from "./HerdrSideInspector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  vi.useRealTimers();
});

it("shows what an agent saved to an open file, and to a file opened again", async () => {
  vi.useFakeTimers();
  const doc: WorkspaceDocItem = { id: "file:wsl:/repo:notes.txt", kind: "file", path: "notes.txt", title: "notes.txt", cwd: "/repo" };
  let onDisk = "first draft";
  const fetchFileImpl = vi.fn(async () => onDisk);
  const show = async () => {
    await act(async () => { root.render(createElement(HerdrDocumentViewer, { doc, onClose: () => {}, fetchFileImpl })); });
    // The editor loads on first use (React.lazy): its module arriving inside an act lets React commit it.
    await act(async () => { await import("./HerdrTextEditor"); });
  };
  await show();
  expect(host.textContent).toContain("first draft");

  onDisk = "edited by the agent";
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(host.textContent).toContain("edited by the agent");

  act(() => root.render(null));
  onDisk = "edited while closed";
  await show();
  expect(host.textContent).toContain("edited while closed");
});

it("opens the Changes list with its folders closed", async () => {
  const fetchChangesImpl = async () => ({
    isRepo: true,
    changes: [{ path: "sandbox/round1/manifest.json", group: "workingTree", status: "U" }],
  });
  await act(async () => {
    root.render(createElement(HerdrSideInspector, { mode: "changes", cwd: "/repo", machine: "wsl", fetchChangesImpl }));
  });
  expect(host.textContent).toContain("sandbox/round1");
  expect(host.textContent).not.toContain("manifest.json");

  const folder = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("sandbox/round1"))!;
  await act(async () => { folder.click(); });
  expect(host.textContent).toContain("manifest.json");
});
