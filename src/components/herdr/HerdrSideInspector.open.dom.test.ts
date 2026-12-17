// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ path: string; body: Record<string, unknown> }>);
vi.mock("@/state/api", () => ({
  api: async (path: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push({ path, body });
    if (path.endsWith("/fs/reveal")) return { ok: true, revealedPath: String(body.path), opened: true };
    return { ok: true, found: true, isDir: false, machine: "wsl", cwd: "/home/u/novel", path: body.rawRef, absolutePath: `/home/u/novel/${String(body.rawRef)}`, title: body.rawRef };
  },
}));
import { HerdrSideInspector } from "./HerdrSideInspector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onOpenFile = vi.fn();
const onOpenDiff = vi.fn();

beforeEach(() => {
  sent.length = 0;
  onOpenFile.mockReset();
  onOpenDiff.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const row = (title: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.title === title)!;
const click = (title: string, init: MouseEventInit = {}) => act(async () => { row(title).dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });
const render = (mode: "files" | "changes") => act(async () => {
  root.render(createElement(HerdrSideInspector, {
    mode, cwd: "/home/u/novel", machine: "wsl", onOpenFile, onOpenDiff,
    fetchTreeImpl: async () => [{ name: "film.mp4", isDir: false }],
    fetchChangesImpl: async () => ({ changes: [{ path: "a.md", status: "M", group: "workingTree" }] }),
  }));
});

it("previews a file in the tree on click, and opens it in its default program on Ctrl+click", async () => {
  await render("files");
  await click("film.mp4");
  expect(onOpenFile.mock.calls.map(([entry]) => entry.path)).toEqual(["film.mp4"]);
  expect(sent).toEqual([]);

  await click("film.mp4", { ctrlKey: true });
  expect(onOpenFile).toHaveBeenCalledTimes(1);
  expect(sent.at(-1)).toEqual({ path: "/api/external-agents/fs/reveal", body: { machine: "wsl", cwd: "/home/u/novel", path: "film.mp4", open: true } });
});

it("shows a changed file's diff on click, and opens the file in its default program on Ctrl+click", async () => {
  await render("changes");
  await click("a.md");
  expect(onOpenDiff).toHaveBeenCalledTimes(1);

  await click("a.md", { ctrlKey: true });
  expect(onOpenDiff).toHaveBeenCalledTimes(1);
  expect(sent.at(-1)).toEqual({ path: "/api/external-agents/fs/reveal", body: { machine: "wsl", cwd: "/home/u/novel", path: "a.md", open: true } });
});
