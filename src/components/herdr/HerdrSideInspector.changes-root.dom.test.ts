// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const copied = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/copy-text", async (original) => ({
  ...await original<typeof import("@/lib/copy-text")>(),
  copyText: vi.fn(async (text: string) => { copied.push(text); return "copied"; }),
}));
import { HerdrSideInspector } from "./HerdrSideInspector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const show = async (props: Record<string, unknown>) => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(HerdrSideInspector, { mode: "changes", machine: "wsl", ...props } as never)));
};
const change = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.title === name)!;

it("copies a change's absolute path under the Git root, not the folder the pane runs in", async () => {
  await show({ cwd: "/repo/pkg", fetchChangesImpl: async () => ({ root: "/repo", changes: [{ group: "workingTree", status: "M", path: "README.md" }] }) });
  await act(async () => { change("README.md").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Copy absolute path")!.click(); });
  expect(copied).toEqual(["/repo/README.md"]);
});

it("drops the previous folder's changes when the pane moves to another folder", async () => {
  const late = Promise.withResolvers<unknown>();
  await show({ cwd: "/a", fetchChangesImpl: ({ cwd }: { cwd: string }) => cwd === "/a" ? late.promise : new Promise(() => {}) });
  await act(async () => root.render(createElement(HerdrSideInspector, { mode: "changes", machine: "wsl", cwd: "/b", fetchChangesImpl: () => new Promise(() => {}) } as never)));
  await act(async () => late.resolve({ root: "/a", changes: [{ group: "workingTree", status: "M", path: "old.ts" }] }));
  expect(change("old.ts")).toBeUndefined();
});
