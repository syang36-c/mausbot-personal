// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbGraph } from "./KbGraph";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 560, height: 400, x: 0, y: 0, top: 0, left: 0, right: 560, bottom: 400, toJSON: () => ({}) });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const page = (name: string, links: string[] = [], title = name) => ({ path: `wiki/${name}.md`, title, props: {}, links, deadLinks: [], mtimeMs: 1 });
let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());
const flushFrames = async () => { while (frames.length) { const run = frames; frames = []; await act(async () => run.forEach((callback) => callback(0))); } };
const mount = async (pages: unknown[]) => { await act(async () => root.render(createElement(KbGraph, { pages: pages as never, onOpen: () => {} }))); };
const render = async (pages: unknown[]) => { await mount(pages); await flushFrames(); };

it("lays every node out inside the measured drawing area, with long labels cut and named in full", async () => {
  const long = "一个非常非常长的页面标题用来测截断";
  const chain = Array.from({ length: 10 }, (_, i) => page(`p${i + 1}`, i < 9 ? [`wiki/p${i + 2}.md`] : [], i === 0 ? long : `p${i + 1}`));
  await render([...chain, page("q1"), page("q2"), page("q3")]);
  const svg = host.querySelector("svg[data-kb-graph]")!;
  expect(svg.getAttribute("viewBox")).toBe("0 0 560 400");
  const nodes = [...host.querySelectorAll("[data-kb-node]")];
  expect(nodes).toHaveLength(13);
  for (const node of nodes) {
    const circle = node.querySelector("circle")!;
    const [r, cx, cy] = ["r", "cx", "cy"].map((name) => Number(circle.getAttribute(name)));
    expect(cx).toBeGreaterThanOrEqual(r);
    expect(cx).toBeLessThanOrEqual(560 - r);
    expect(cy).toBeGreaterThanOrEqual(r);
    expect(cy).toBeLessThanOrEqual(400 - r);
  }
  const first = host.querySelector('[data-kb-node="wiki/p1.md"]')!;
  expect(first.querySelector("text")!.textContent).toBe("一个非常非常长的页面标…");
  expect(first.querySelector("text")!.getAttribute("class")).toContain("text-[12px]");
  expect(first.getAttribute("aria-label")).toBe(long);
  expect(first.querySelector("title")!.textContent).toBe(long);
});

it("starts each label 4px outside its circle, on a backing in the ground colour", async () => {
  await render([page("a", ["wiki/b.md"]), page("b"), page("c", ["wiki/a.md"])]);
  const nodes = [...host.querySelectorAll("[data-kb-node]")];
  expect(nodes).toHaveLength(3);
  for (const node of nodes) {
    const circle = node.querySelector("circle")!;
    const text = node.querySelector("text")!;
    const [cx, r] = ["cx", "r"].map((name) => Number(circle.getAttribute(name)));
    expect(Math.abs(Number(text.getAttribute("x")) - (cx + r + 4))).toBeLessThan(0.001);
    const cls = text.getAttribute("class")!;
    for (const token of ["[paint-order:stroke]", "stroke-app", "stroke-[3px]"]) expect(cls).toContain(token);
  }
});

it("says so when no page links to another", async () => {
  await render([page("a"), page("b")]);
  expect(host.querySelector("svg[data-kb-graph]")).toBeNull();
  expect(host.textContent).toBe("No links between pages yet");
});

it("shows the loading line until the frames have laid 1000 pages out", async () => {
  const pages = Array.from({ length: 1000 }, (_, i) => page(`p${i}`, [`wiki/p${(i + 1) % 1000}.md`, `wiki/p${(i + 7) % 1000}.md`, `wiki/p${(i + 31) % 1000}.md`]));
  await mount(pages);
  expect(host.textContent).toBe("Laying out…");
  expect(host.querySelectorAll("circle")).toHaveLength(0);
  await flushFrames();
  expect(host.querySelectorAll("circle")).toHaveLength(1000);
  expect(host.textContent).not.toContain("Laying out…");
}, 30_000);

it("draws a page linked from 200 others no bigger than a hub mark, inside the area", async () => {
  const spokes = Array.from({ length: 200 }, (_, i) => page(`s${i}`, ["wiki/hub.md"]));
  await render([page("hub"), ...spokes]);
  const circle = host.querySelector('[data-kb-node="wiki/hub.md"] circle')!;
  const [r, cy] = ["r", "cy"].map((name) => Number(circle.getAttribute(name)));
  expect(r).toBeLessThanOrEqual(16);
  expect(cy).toBeGreaterThanOrEqual(r);
  expect(cy).toBeLessThanOrEqual(400 - r);
});
