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

it("stops spinning the refresh icon once the Files tree has loaded", () => {
  expect(refreshButton().querySelector("svg")!.classList.contains("animate-spin")).toBe(false);
});

it("distinguishes zero matches from no changes and keeps the filter after refresh", async () => {
  let count = 6;
  const fetchChangesImpl = async () => ({
    changes: Array.from({ length: count }, (_, i) => ({ group: "workingTree", status: "M", path: `file${i}.ts` })),
  });
  await act(async () => root.render(createElement(HerdrSideInspector, { mode: "changes", cwd: "/repo", fetchChangesImpl })));
  const filter = host.querySelector("input")!;
  const change = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, value);
    filter.dispatchEvent(new Event("input", { bubbles: true }));
  });
  change("absent");
  expect.soft(host.textContent).toContain("No matching files");
  count = 5;
  await click(refreshButton());
  expect(host.querySelector("input")).toBe(filter);
  change("");
  expect(host.textContent).toContain("file1.ts");
  count = 0;
  await click(refreshButton());
  expect(host.textContent).toContain("No changes");
});

describe("a listing the server clipped", () => {
  it("says that only the first changes are listed", async () => {
    const fetchChangesImpl = async () => ({ changes: [{ group: "workingTree", status: "M", path: "a.ts" }], truncated: true });
    await act(async () => root.render(createElement(HerdrSideInspector, { mode: "changes", cwd: "/repo", fetchChangesImpl })));
    expect(host.textContent).toContain("Only the first 1,000 changes are listed.");
  });

  it("says that only the first entries of a folder are listed", async () => {
    await act(async () => root.render(createElement(HerdrSideInspector, {
      mode: "files", cwd: "/repo", fetchTreeImpl: async () => ({ entries: [{ name: "a.ts", isDir: false }], truncated: true }),
    })));
    expect(host.textContent).toContain("Only the first 500 entries of this folder are listed.");
  });
});

it("distinguishes a loading folder, an empty folder and no matches among expanded files", async () => {
  const pending = Promise.withResolvers<unknown>();
  await act(async () => root.render(createElement(HerdrSideInspector, {
    mode: "files", cwd: "/repo", fetchTreeImpl: async ({ path }) => path ? pending.promise : [...disk[""]!, { name: "other", isDir: true }],
  })));
  await click(row("todo")!);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Reading…");
  await act(async () => pending.resolve([]));
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Empty folder");
  const filter = host.querySelector("input")!;
  expect(filter.placeholder).toBe("Filter files in expanded folders");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "absent");
    filter.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector('[role="status"]')?.textContent).toBe("No matching files in expanded folders");
  expect(row("other")).toBeUndefined();
});

it("retries a failed folder in place and marks its existing rows stale on refresh failure", async () => {
  let fail = true;
  const calls: string[] = [];
  await act(async () => root.render(createElement(HerdrSideInspector, {
    mode: "files", cwd: "/repo", fetchTreeImpl: async ({ path }) => {
      calls.push(path);
      if (path && fail) throw new Error("offline");
      return disk[path];
    },
  })));
  await click(row("todo")!);
  const alert = () => host.querySelector('[role="alert"]');
  expect(alert()?.textContent).toBe("Could not read folder · Retry");
  fail = false;
  await click(alert()!.querySelector("button")!);
  expect(calls).toEqual(["", "todo", "todo"]);
  expect(row("todo/plan.md")).toBeDefined();
  fail = true;
  await click(refreshButton());
  expect(alert()?.textContent).toContain("Could not refresh");
  expect(row("todo/plan.md")).toBeDefined();
  fail = false;
  disk["todo"] = [{ name: "new.md", isDir: false }];
  await click(alert()!.querySelector("button")!);
  expect(alert()).toBeNull();
  expect(row("todo/new.md")).toBeDefined();
  expect(row("todo/plan.md")).toBeUndefined();
});
