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
    // The editor loads on first use (React.lazy): its module arriving inside an act lets React commit it.
    await act(async () => { await import("./HerdrTextEditor"); });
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
