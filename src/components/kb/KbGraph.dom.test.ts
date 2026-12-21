// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbGraph } from "./KbGraph";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const onOpen = vi.fn();
const viewport = (width: number, height: number, toolbarX = width - 142) => {
  const area = new DOMRect(0, 0, width, height);
  const toolbar = new DOMRect(toolbarX, height - 50, 102, 38);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.firstElementChild?.tagName === "BUTTON" ? toolbar : area;
  });
};
beforeEach(() => {
  onOpen.mockClear();
  viewport(560, 400);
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
const nextFrame = async () => { const run = frames; frames = []; await act(async () => run.forEach((callback) => callback(0))); };
const flushFrames = async () => { while (frames.length) await nextFrame(); };
const mount = async (pages: unknown[]) => { await act(async () => root.render(createElement(KbGraph, { pages: pages as never, onOpen }))); };
const render = async (pages: unknown[]) => { await mount(pages); await flushFrames(); };
const graph = () => host.querySelector("svg[data-kb-graph]")!;
const node = (name: string) => host.querySelector<SVGGElement>(`[data-kb-node="wiki/${name}.md"]`)!;
const fillOpacity = (name: string) => node(name).querySelector("circle")!.getAttribute("fill-opacity");
const position = (name: string) => {
  const circle = node(name).querySelector("circle")!;
  return { x: Number(circle.getAttribute("cx")), y: Number(circle.getAttribute("cy")) };
};
const fire = (target: Element, event: Event) => act(() => { target.dispatchEvent(event); });
const pointer = (target: Element, type: string, x: number, y: number, pointerId = 1, options?: PointerEventInit) =>
  fire(target, new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId, ...options }));
const drag = (target: Element, dx: number, dy: number, options?: PointerEventInit) => {
  pointer(target, "pointerdown", 80, 100, 1, options);
  pointer(graph(), "pointermove", 80 + dx, 100 + dy, 1, options);
  pointer(graph(), "pointerup", 80 + dx, 100 + dy, 1, options);
};
const wheel = (at: { x: number; y: number }, deltaY: number, deltaMode = 0) => {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, deltaMode });
  // happy-dom 21 drops clientX and clientY from WheelEventInit.
  Object.defineProperties(event, { clientX: { value: at.x }, clientY: { value: at.y } });
  fire(graph(), event);
  expect(event.defaultPrevented).toBe(true);
};
const key = (target: Element, key: string, options?: KeyboardEventInit) => fire(target, new KeyboardEvent("keydown", { bubbles: true, key, ...options }));
const pair = [page("a", ["wiki/b.md"]), page("b")];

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
    const width = Number(node.querySelector("rect.fill-app")!.getAttribute("width")) - 4;
    expect(text.getAttribute("text-anchor")).toBe("middle");
    expect(Math.abs(Number(text.getAttribute("x")) - width / 2 - (cx + r + 4))).toBeLessThan(0.001);
    const cls = text.getAttribute("class")!;
    for (const token of ["[paint-order:stroke]", "stroke-app", "stroke-[3px]"]) expect(cls).toContain(token);
  }
});

it("centres RTL titles on their own backings", async () => {
  host.dir = "rtl";
  await render([page("a", ["wiki/b.md"], "العربية"), page("b", [], "עברית")]);
  for (const name of ["a", "b"]) {
    const text = node(name).querySelector("text")!;
    const backing = node(name).querySelector("rect.fill-app")!;
    expect(text.textContent).toBe(node(name).getAttribute("aria-label"));
    expect(text.getAttribute("direction")).toBe("rtl");
    expect(text.classList.contains("[unicode-bidi:isolate]")).toBe(true);
    expect(text.getAttribute("text-anchor")).toBe("middle");
    expect(Number(text.getAttribute("x"))).toBeCloseTo(Number(backing.getAttribute("x")) + Number(backing.getAttribute("width")) / 2);
  }
});

it("keeps a truncated LTR title isolated inside a right-to-left interface", async () => {
  host.dir = "rtl";
  await render([page("a", ["wiki/b.md"], "extract-taste 从视觉参考提取设计语言的 Agent Skill"), page("b")]);
  const label = node("a").querySelector("text")!;
  expect(label.textContent).toMatch(/^extract-tas.*…$/);
  expect(label.getAttribute("direction")).toBe("ltr");
  expect(label.classList.contains("[unicode-bidi:isolate]")).toBe(true);
});

it("keeps focused and zoomed labels clear of the measured controls on either side", async () => {
  for (const left of [40, 418]) {
    host.dir = left === 40 ? "rtl" : "ltr";
    viewport(560, 400, left);
    await render([...pair, page("c", [], "Over the controls " + left)]);
    const c = position("c");
    const at = { x: left + 50, y: 380 };
    drag(node("c"), at.x - c.x, at.y - c.y);
    await flushFrames();
    wheel(at, -60);
    act(() => node("c").focus());
    expect(node("c").querySelector("text")!.getAttribute("visibility")).toBe("visible");
    for (const label of host.querySelectorAll("rect.fill-app")) {
      const [x, y, w, h] = ["x", "y", "width", "height"].map((key) => Number(label.getAttribute(key)));
      expect(x + w <= left || x >= left + 102 || y + h <= 350 || y >= 388).toBe(true);
    }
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

it("centres the fitted bounds without stretching the grid of unlinked pages", async () => {
  await render([...pair, page("c"), page("d"), page("e"), page("f")]);
  const points = ["a", "b", "c", "d", "e", "f"].map(position);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(560);
  expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(400);
  const [a, b, c, d, e, f] = points;
  expect(c.x).toBeGreaterThan(Math.max(a.x, b.x));
  expect(c.x).toBe(e.x);
  expect(d.x).toBe(f.x);
  expect(c.y).toBe(d.y);
  expect(e.y).toBe(f.y);
  expect(d.x - c.x).toBeCloseTo(e.y - c.y);
});

it("pins a dragged node, moves its neighbour and suppresses only the drag click", async () => {
  await render(pair);
  const a = position("a"), b = position("b");
  pointer(node("a").querySelector("circle")!, "pointerdown", a.x, a.y);
  pointer(graph(), "pointermove", a.x - 120, a.y + 80);
  pointer(graph(), "pointerup", a.x - 120, a.y + 80);
  fire(node("a"), new MouseEvent("click", { bubbles: true }));
  expect(onOpen).not.toHaveBeenCalled();
  await nextFrame();
  expect(position("a")).toEqual({ x: expect.closeTo(a.x - 120), y: expect.closeTo(a.y + 80) });
  expect(position("b")).not.toEqual(b);
  const pinned = position("a");
  await flushFrames();
  await mount([...pair]);
  expect(position("a")).toEqual(pinned);
  pointer(node("b"), "pointerdown", b.x, b.y);
  pointer(graph(), "pointermove", b.x + 1, b.y + 1);
  pointer(graph(), "pointerup", b.x + 1, b.y + 1);
  fire(node("b"), new MouseEvent("click", { bubbles: true }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("wiki/b.md");
});

it("pins the focused node with Shift and arrows without panning the graph", async () => {
  await render([...pair, page("c")]);
  const a = position("a"), b = position("b"), c = position("c");
  act(() => node("a").focus());
  key(node("a"), "ArrowLeft", { shiftKey: true });
  key(node("a"), "ArrowDown", { shiftKey: true });
  await flushFrames();
  expect(position("a")).toEqual({ x: expect.closeTo(a.x - 8), y: expect.closeTo(a.y + 8) });
  expect(position("b")).not.toEqual(b);
  expect(position("c")).toEqual(c);
  expect(document.activeElement).toBe(node("a"));
  expect(node("a").getAttribute("aria-keyshortcuts")).toContain("Shift+ArrowLeft");
  expect(onOpen).not.toHaveBeenCalled();
});

it("returns focus to the canvas only when panning takes the focused node out of view", async () => {
  await render(pair);
  wheel({ x: 280, y: 200 }, -120);
  act(() => node("a").focus());
  drag(graph(), -20, 0, { shiftKey: true });
  expect(document.activeElement).toBe(node("a"));
  drag(graph(), 400, 0, { shiftKey: true });
  expect(position("a").x).toBeGreaterThan(560);
  expect(document.activeElement).toBe(graph());
  expect(graph().querySelector("[class*=accent]")).toBeNull();
  act(() => node("a").focus());
  expect(position("a")).toEqual({ x: expect.closeTo(280), y: expect.closeTo(200) });
  expect(document.activeElement).toBe(node("a"));
  pointer(graph(), "pointerdown", 100, 200, 1, { button: 2 });
  pointer(graph(), "pointermove", 500, 200);
  pointer(graph(), "pointerup", 500, 200);
  expect(position("a").x).toBeGreaterThan(560);
  expect(document.activeElement).toBe(graph());
});

it("pans by the pointer delta with Shift or the right button and fits on double click or zero", async () => {
  await render(pair);
  const a = position("a"), b = position("b");
  drag(graph(), 20, -10, { shiftKey: true });
  expect(position("a")).toEqual({ x: expect.closeTo(a.x + 20), y: expect.closeTo(a.y - 10) });
  expect(position("b")).toEqual({ x: expect.closeTo(b.x + 20), y: expect.closeTo(b.y - 10) });
  fire(node("a"), new MouseEvent("dblclick", { bubbles: true }));
  expect(position("a")).not.toEqual(a);
  fire(graph(), new MouseEvent("dblclick", { bubbles: true }));
  expect(position("a")).toEqual(a);
  drag(graph(), 40, -40, { button: 2 });
  const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  fire(graph(), menu);
  expect(menu.defaultPrevented).toBe(true);
  expect(position("b")).toEqual({ x: expect.closeTo(b.x + 40), y: expect.closeTo(b.y - 40) });
  key(node("b"), "0");
  expect(position("b")).toEqual(b);
  wheel({ x: 280, y: 200 }, -120);
  drag(graph(), 400, 0, { button: 2 });
  expect(position("a").x).toBeGreaterThan(560);
  fire(node("a"), new FocusEvent("focusin", { bubbles: true }));
  expect(position("a")).toEqual({ x: expect.closeTo(280), y: expect.closeTo(200) });
});

it("orbits in depth with the background and arrow keys, stopping on release", async () => {
  await render(pair);
  const a = position("a"), b = position("b");
  const radius = () => Number(node("a").querySelector("circle")!.getAttribute("r"));
  const opacity = () => Number(node("a").querySelector("text")!.getAttribute("fill-opacity"));
  const size = radius();
  const tone = opacity();
  drag(graph(), 400, 0);
  const turned = position("a");
  expect(turned.x - a.x).not.toBeCloseTo(position("b").x - b.x);
  expect(radius()).not.toBeCloseTo(size);
  expect((radius() - size) * (opacity() - tone)).toBeGreaterThan(0);
  await flushFrames();
  expect(position("a")).toEqual(turned);
  key(graph(), "0");
  for (let i = 0; i < 18; i++) key(graph(), "ArrowRight");
  expect(position("a")).toEqual({ x: expect.closeTo(turned.x), y: expect.closeTo(turned.y) });
  key(graph(), "ArrowUp");
  expect(position("a").y).not.toBeCloseTo(turned.y);
  key(graph(), "ArrowDown");
  for (let i = 0; i < 18; i++) key(graph(), "ArrowLeft");
  expect(position("a")).toEqual({ x: expect.closeTo(a.x), y: expect.closeTo(a.y) });
});

it("keeps the whole graph in view and separates the visible labels through a full orbit", async () => {
  const leaves = Array.from({ length: 33 }, (_, i) => page("s" + i, ["wiki/hub.md"], "知识库参考资料 " + i));
  await render([page("hub"), ...leaves]);
  for (let i = 0; i < 8; i++) {
    drag(graph(), 80, 60);
    for (const circle of host.querySelectorAll("circle")) {
      const [x, y, r] = ["cx", "cy", "r"].map((key) => Number(circle.getAttribute(key)));
      expect(Math.min(x, y, 560 - x, 400 - y)).toBeGreaterThanOrEqual(r);
    }
    const labels = [...host.querySelectorAll("rect.fill-app")].map((rect) =>
      ["x", "y", "width", "height"].map((key) => Number(rect.getAttribute(key))));
    expect(labels.length).toBeGreaterThan(1);
    for (const [i, [x, y, w, h]] of labels.entries()) {
      for (const [left, top, width, height] of labels.slice(i + 1)) {
        expect(x + w <= left || left + width <= x || y + h <= top || top + height <= y).toBe(true);
      }
    }
  }
});

it("zooms toward the pointer after orbiting and resets rotation, pan and zoom with fit", async () => {
  await render([...pair, page("c")]);
  const initial = ["a", "b", "c"].map(position);
  drag(graph(), 60, -30);
  drag(graph(), 24, 12, { button: 2 });
  const a = position("a"), b = position("b");
  wheel(a, -90);
  expect(position("a")).toEqual({ x: expect.closeTo(a.x), y: expect.closeTo(a.y) });
  expect(position("b")).toEqual({
    x: expect.closeTo(a.x + (b.x - a.x) * Math.exp(0.3)),
    y: expect.closeTo(a.y + (b.y - a.y) * Math.exp(0.3)),
  });
  act(() => host.querySelector<HTMLButtonElement>('button[title="Fit to view"]')!.click());
  expect(["a", "b", "c"].map(position)).toEqual(initial);
});

it("pins in the rotated view plane and keeps the drop through another orbit", async () => {
  await render([...pair, page("c")]);
  drag(graph(), 80, 36);
  const a = position("a");
  wheel(a, -60);
  const c = position("c");
  drag(node("a"), -48, 32);
  await flushFrames();
  expect(position("a")).toEqual({ x: expect.closeTo(a.x - 48), y: expect.closeTo(a.y + 32) });
  expect(position("c")).toEqual(c);
  drag(graph(), 0, 90);
  drag(graph(), 0, -90);
  act(() => node("a").focus());
  key(node("a"), "ArrowRight", { shiftKey: true });
  await flushFrames();
  expect(position("a")).toEqual({ x: expect.closeTo(a.x - 40), y: expect.closeTo(a.y + 32) });
  expect(document.activeElement).toBe(node("a"));
});

it("zooms at the wheel pointer with both limits clamped and keeps leaf labels anchored", async () => {
  viewport(1400, 900);
  const title = "Mechanical Engineering Skills and Design Notes for a Workshop";
  await render([page("a", ["wiki/b.md"], title), page("b")]);
  const a = position("a"), b = position("b");
  const caption = () => node("a").querySelector("text")!.textContent!;
  expect(node("a").querySelector("text")!.getAttribute("visibility")).toBe("visible");
  expect(caption()).toBe(title.slice(0, 28) + "…");
  wheel(a, -600);
  expect(position("a")).toEqual({ x: expect.closeTo(a.x), y: expect.closeTo(a.y) });
  expect(node("a").querySelector("text")!.getAttribute("visibility")).toBe("visible");
  expect(caption().length).toBeGreaterThan(29);
  const ratio = (position("b").x - a.x) / (b.x - a.x);
  expect(ratio).toBeCloseTo(Math.exp(120 / 300));
  expect((position("b").y - a.y) / (b.y - a.y)).toBeCloseTo(ratio);
  wheel(a, 1, WheelEvent.DOM_DELTA_PAGE);
  expect(position("b").x).toBeCloseTo(b.x);
  wheel(a, -2, WheelEvent.DOM_DELTA_LINE);
  expect((position("b").x - a.x) / (b.x - a.x)).toBeCloseTo(Math.exp(32 / 300));
  key(graph(), "0");
  pointer(graph(), "pointerdown", a.x, a.y, 1);
  pointer(graph(), "pointerdown", a.x - 100, a.y, 2);
  pointer(graph(), "pointermove", a.x - 200, a.y, 2);
  pointer(graph(), "pointerup", a.x - 200, a.y, 2);
  pointer(graph(), "pointerup", a.x, a.y, 1);
  expect(caption()).toBe(title);
  for (const delta of [-100000, 100000]) {
    for (let i = 0; i < 5; i++) wheel(a, delta);
    const limit = position("b");
    expect(Number.isFinite(limit.x)).toBe(true);
    expect(Math.abs(limit.x - a.x)).toBeGreaterThan(1);
    expect((limit.x - position("a").x) / (b.x - a.x)).toBeCloseTo(delta < 0 ? 3 : 0.5);
    wheel(a, delta);
    expect(position("b")).toEqual(limit);
  }
});

it("keeps a third of the viewport covered at the pan limits and reverses immediately", async () => {
  await render(pair);
  pointer(graph(), "pointerdown", 280, 200, 1, { shiftKey: true });
  pointer(graph(), "pointermove", 10000, 10000);
  expect(Math.min(position("a").x, position("b").x)).toBeCloseTo(560 * 2 / 3);
  expect(Math.min(position("a").y, position("b").y)).toBeCloseTo(400 * 2 / 3);
  pointer(graph(), "pointermove", 9990, 9990);
  expect(Math.min(position("a").x, position("b").x)).toBeCloseTo(560 * 2 / 3 - 10);
  pointer(graph(), "pointermove", -10000, -10000);
  expect(Math.max(position("a").x, position("b").x)).toBeCloseTo(560 / 3);
  expect(Math.max(position("a").y, position("b").y)).toBeCloseTo(400 / 3);
  pointer(graph(), "pointerup", -10000, -10000);
  drag(graph(), -40, 0, { shiftKey: true });
  expect(Math.max(position("a").x, position("b").x)).toBeCloseTo(560 / 3);
});

it("clears pointer focus and dimming after a drag leaves the node", async () => {
  await render([...pair, page("c")]);
  const a = position("a");
  pointer(node("a"), "pointerover", a.x, a.y);
  pointer(node("a"), "pointerdown", a.x, a.y);
  act(() => node("a").focus());
  expect(fillOpacity("c")).toBe("0.2");
  pointer(node("a"), "pointermove", a.x + 30, a.y + 20);
  pointer(node("a"), "pointerup", a.x + 30, a.y + 20);
  pointer(node("a"), "pointerout", a.x + 100, a.y + 50);
  await flushFrames();
  expect(document.activeElement).not.toBe(node("a"));
  for (const token of ["outline-none", "focus-visible:-outline-offset-2!", "focus-visible:outline-focus"]) {
    expect(graph().classList.contains(token)).toBe(true);
  }
  expect(graph().querySelector(".opacity-20")).toBeNull();
  expect(graph().querySelector("circle[fill-opacity]")).toBeNull();
  expect(graph().querySelector("[class*=accent]")).toBeNull();
});

it("offers labelled zoom and fit buttons with the same scale limits", async () => {
  await render(pair);
  const [plus, minus, fit] = [...host.querySelectorAll("button")];
  expect(fit.parentElement!.classList.contains("end-10")).toBe(true);
  expect([plus, minus, fit].map((button) => button.title)).toEqual(["Zoom in", "Zoom out", "Fit to view"]);
  for (const button of [plus, minus, fit]) expect(button.getAttribute("aria-label")).toBe(button.title);
  const a = position("a");
  const click = (button: HTMLButtonElement) => act(() => button.click());
  for (let i = 0; i < 6; i++) click(plus);
  expect(plus.disabled).toBe(true);
  expect(position("a").x).toBeCloseTo(280 + (a.x - 280) * 3);
  for (let i = 0; i < 9; i++) click(minus);
  expect(minus.disabled).toBe(true);
  expect(position("a").x).toBeCloseTo(280 + (a.x - 280) * 0.5);
  click(fit);
  expect(position("a")).toEqual(a);
  expect(minus.disabled).toBe(false);
});

it("anchors a pinch to the moving midpoint and releases cancelled pointers", async () => {
  await render(pair);
  const a = position("a");
  pointer(graph(), "pointerdown", 100, 100, 1);
  pointer(graph(), "pointerdown", 200, 100, 2);
  pointer(graph(), "pointermove", 300, 100, 2);
  expect(position("a")).toEqual({ x: expect.closeTo(200 + 2 * (a.x - 150)), y: expect.closeTo(100 + 2 * (a.y - 100)) });
  pointer(graph(), "pointercancel", 300, 100, 2);
  pointer(graph(), "pointermove", 110, 100, 1);
  expect(position("a").x).toBeCloseTo(210 + 2 * (a.x - 150));
  pointer(graph(), "lostpointercapture", 110, 100, 1);
  const stopped = position("a");
  pointer(graph(), "pointermove", 120, 100, 1);
  expect(position("a")).toEqual(stopped);
});

it("keeps hubs labelled and highlights only the hovered or focused neighbourhood", async () => {
  const long = "一个非常非常长的页面标题用来测截断";
  await render([page("a", ["wiki/b.md", "wiki/c.md", "wiki/d.md"]), page("b", ["wiki/e.md"], long), page("c"), page("d"), page("e")]);
  const text = (name: string) => node(name).querySelector("text")!;
  expect(text("a").getAttribute("visibility")).toBe("visible");
  expect(text("a").classList.contains("fill-ink")).toBe(true);
  expect(text("a").classList.contains("font-medium")).toBe(true);
  expect(text("b").classList.contains("fill-ink-secondary")).toBe(true);
  expect(text("b").getAttribute("visibility")).toBe("visible");
  expect(host.querySelector("[class*=accent]")).toBeNull();
  for (const line of host.querySelectorAll("line")) {
    expect(line.classList.contains("stroke-ink-tertiary")).toBe(true);
    expect(Number(line.getAttribute("stroke-opacity"))).toBeGreaterThanOrEqual(0.75);
  }
  pointer(node("b"), "pointerover", 1, 1);
  expect(text("b").textContent).toBe(long);
  expect(text("b").getAttribute("visibility")).toBe("visible");
  expect(node("b").querySelector("circle")!.classList.contains("fill-accent")).toBe(true);
  expect(fillOpacity("c")).toBe("0.2");
  expect(fillOpacity("a")).toBeNull();
  expect(fillOpacity("e")).toBeNull();
  expect(host.querySelectorAll("line[class*=accent]")).toHaveLength(2);
  expect(host.querySelectorAll("line.stroke-accent-text:not([stroke-opacity])")).toHaveLength(2);
  for (const name of ["a", "e"]) expect(node(name).querySelector("circle")!.classList.contains("fill-accent-text")).toBe(true);
  pointer(node("b"), "pointerout", 1, 1);
  expect(text("b").getAttribute("visibility")).toBe("visible");
  fire(node("e"), new FocusEvent("focusin", { bubbles: true }));
  expect(text("e").getAttribute("visibility")).toBe("visible");
  expect(fillOpacity("a")).toBe("0.2");
  key(node("e"), "Enter");
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("wiki/e.md");
  fire(node("e"), new FocusEvent("focusout", { bubbles: true }));
  expect(host.querySelector("[class*=accent]")).toBeNull();
});

it("dims only the fill when hovering away from a focused node", async () => {
  await render([...pair, page("c")]);
  act(() => node("c").focus());
  pointer(node("a"), "pointerover", 1, 1);
  const text = node("c").querySelector("text")!;
  expect(text.getAttribute("visibility")).toBe("visible");
  expect(text.classList.contains("fill-ink-secondary")).toBe(true);
  expect(text.closest(".opacity-20")).toBeNull();
  expect(document.activeElement).toBe(node("c"));
  expect(node("c").classList.contains("focus-visible:[&>circle]:stroke-focus")).toBe(true);
  expect(node("c").querySelector("circle")!.closest(".opacity-20")).toBeNull();
  expect(fillOpacity("c")).toBe("0.2");
  pointer(node("a"), "pointerout", 1, 1);
  expect(fillOpacity("c")).toBeNull();
});

it("moves the pin immediately but publishes no intermediate settle under reduced motion", async () => {
  document.documentElement.dataset.reducedMotion = "true";
  try {
    await render(pair);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now += 10);
    const a = position("a"), b = position("b");
    pointer(node("a"), "pointerdown", a.x, a.y);
    pointer(graph(), "pointermove", a.x - 100, a.y);
    pointer(graph(), "pointerup", a.x - 100, a.y);
    await nextFrame();
    expect(position("a").x).toBeCloseTo(a.x - 100);
    expect(position("b")).toEqual(b);
    expect(frames.length).toBeGreaterThan(0);
    await flushFrames();
    expect(position("b")).not.toEqual(b);
    expect(position("a").x).toBeCloseTo(a.x - 100);
  } finally {
    delete document.documentElement.dataset.reducedMotion;
  }
});

it("fits zoomed titles between nodes and other labels in a narrow viewport", async () => {
  viewport(320, 280);
  const loose = Array.from({ length: 9 }, (_, i) => page("q" + i, [], "收集到的未链接页面标题" + i));
  await render([...pair, ...loose]);
  const centre = position("q4");
  pointer(graph(), "pointerdown", centre.x - 50, centre.y, 1);
  pointer(graph(), "pointerdown", centre.x + 50, centre.y, 2);
  pointer(graph(), "pointermove", centre.x + 110, centre.y, 2);
  const visible = [...host.querySelectorAll("[data-kb-node]")].filter((group) => {
    const circle = group.querySelector("circle")!;
    const x = Number(circle.getAttribute("cx")), y = Number(circle.getAttribute("cy"));
    return x >= 0 && x <= 320 && y >= 0 && y <= 280;
  });
  expect(visible.length).toBeGreaterThan(3);
  const boxes = visible.map((group) => {
    expect(group.querySelector("text")!.getAttribute("visibility")).toBe("visible");
    const label = group.querySelector("rect.fill-app")!;
    const [x, y, w, h] = ["x", "y", "width", "height"].map((name) => Number(label.getAttribute(name)));
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + w).toBeLessThanOrEqual(320);
    expect(y + h).toBeLessThanOrEqual(280);
    return { x, y, w, h };
  });
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
    for (const group of visible) {
      const circle = group.querySelector("circle")!;
      const [x, y, r] = ["cx", "cy", "r"].map((name) => Number(circle.getAttribute(name)));
      expect(a.x + a.w <= x - r || a.x >= x + r || a.y + a.h <= y - r || a.y >= y + r).toBe(true);
    }
  }
});

it("names non-hubs at rest, reserving crowded space for hubs until a leaf is focused", async () => {
  viewport(1400, 900);
  const title = "Mechanical Engineering Notes";
  const leaves = Array.from({ length: 35 }, (_, i) => page("s" + i, ["wiki/hub.md"], "Reference " + i));
  await render([page("hub", [], title), ...leaves]);
  const labels = () => [...host.querySelectorAll('text[visibility="visible"]')];
  expect(node("hub").querySelector("text")!.textContent).toBe(title);
  expect(labels().length).toBeGreaterThan(20);
  const centre = position("hub");
  pointer(graph(), "pointerdown", centre.x - 150, centre.y, 1);
  pointer(graph(), "pointerdown", centre.x + 150, centre.y, 2);
  pointer(graph(), "pointermove", centre.x - 50, centre.y, 2);
  pointer(graph(), "pointerup", centre.x - 50, centre.y, 2);
  pointer(graph(), "pointerup", centre.x - 150, centre.y, 1);
  expect(node("hub").querySelector("text")!.getAttribute("visibility")).toBe("visible");
  const hidden = host.querySelector('text[visibility="hidden"]')!;
  expect(hidden).toBeTruthy();
  fire(hidden.parentElement!, new FocusEvent("focusin", { bubbles: true }));
  expect(hidden.getAttribute("visibility")).toBe("visible");
});
