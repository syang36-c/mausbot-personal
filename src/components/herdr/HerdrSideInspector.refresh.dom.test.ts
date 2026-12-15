// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HerdrSideInspector } from "./HerdrSideInspector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const disk: Record<string, { name: string; isDir: boolean }[]> = {};
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  disk[""] = [{ name: "todo", isDir: true }];
  disk["todo"] = [{ name: "plan.md", isDir: false }];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(HerdrSideInspector, {
      mode: "files", cwd: "/home/u/proj", fetchTreeImpl: async ({ path }) => disk[path] ?? [],
    }));
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const row = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.title === name);
const click = async (el: HTMLElement) => act(async () => { el.click(); });
const refreshButton = () => host.querySelector<HTMLButtonElement>("button:has(svg.lucide-refresh-cw)")!;

describe("a folder made after it was first opened", () => {
  it("shows up when the refresh button is pressed", async () => {
    await click(row("todo")!);
    disk["todo"] = [...disk["todo"]!, { name: "new-plan", isDir: true }];
    await click(refreshButton());
    expect(row("todo/new-plan")).toBeDefined();
  });

  it("shows up when its parent is closed and opened again", async () => {
    await click(row("todo")!);
    await click(row("todo")!);
    disk["todo"] = [...disk["todo"]!, { name: "new-plan", isDir: true }];
    await click(row("todo")!);
    expect(row("todo/new-plan")).toBeDefined();
  });
});
