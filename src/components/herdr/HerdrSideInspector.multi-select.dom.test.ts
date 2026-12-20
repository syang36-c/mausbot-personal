// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copied = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/copy-text", async (original) => ({
  ...await original<typeof import("@/lib/copy-text")>(),
  copyText: vi.fn(async (text: string) => { copied.push(text); return "copied"; }),
}));
import { HerdrSideInspector } from "./HerdrSideInspector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FILES = ["00_research.md", "01_one_sentence.md", "02_one_paragraph.md", "03_characters.md"];
let host: HTMLDivElement;
let root: Root;
const onOpenFile = vi.fn();

beforeEach(async () => {
  copied.length = 0;
  onOpenFile.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(HerdrSideInspector, {
      mode: "files", cwd: "/home/u/novel", machine: "wsl", onOpenFile,
      fetchTreeImpl: async () => FILES.map((name) => ({ name, isDir: false })),
    }));
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const row = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.title === name)!;
const click = async (name: string, init: MouseEventInit = {}) => act(async () => { row(name).dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });
const picked = () => FILES.filter((name) => row(name).getAttribute("aria-selected") === "true");
const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === label);

describe("picking several files in the tree", () => {
  it("picks a range with Shift and opens only the file clicked first", async () => {
    await click("00_research.md");
    await click("02_one_paragraph.md", { shiftKey: true });
    expect(picked()).toEqual(["00_research.md", "01_one_sentence.md", "02_one_paragraph.md"]);
    expect(onOpenFile.mock.calls.map(([entry]) => entry.path)).toEqual(["00_research.md"]);
  });

  it("copies every picked file's path from the right-click menu, one per line", async () => {
    await click("00_research.md");
    await click("02_one_paragraph.md", { shiftKey: true });
    await act(async () => { row("01_one_sentence.md").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await act(async () => { menuItem("Copy 3 absolute paths")!.click(); });
    expect(copied).toEqual(["/home/u/novel/00_research.md\n/home/u/novel/01_one_sentence.md\n/home/u/novel/02_one_paragraph.md"]);
  });

  it("right-clicking a file outside the picks acts on that file alone", async () => {
    await click("00_research.md");
    await click("01_one_sentence.md", { shiftKey: true });
    await act(async () => { row("03_characters.md").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await act(async () => { menuItem("Copy absolute path")!.click(); });
    expect(copied).toEqual(["/home/u/novel/03_characters.md"]);
    expect(picked()).toEqual(["03_characters.md"]);
  });
});
