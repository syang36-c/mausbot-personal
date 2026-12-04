// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbTable } from "./KbTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const pages = [{ path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("makes each row's title a button that opens the page, inside a table that scrolls sideways", async () => {
  const onOpen = vi.fn();
  await act(async () => root.render(createElement(KbTable, { pages, onOpen })));
  const title = host.querySelector<HTMLButtonElement>('[data-kb-row="wiki/a.md"] button');
  expect(title?.textContent).toBe("A");
  await act(async () => title!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/a.md");
  expect(host.querySelector("table")?.parentElement?.className).toContain("overflow-x-auto");
});
