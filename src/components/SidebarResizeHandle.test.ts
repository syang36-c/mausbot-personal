// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { SIDEBAR_WIDTH_KEY } from "@/lib/sidebar-preferences";
import { measureSidebarRoom } from "./computer-panel-resize";
import { AVATARS_BELOW, nextEdgeDrag, SidebarResizeHandle, useSidebarWidth } from "./SidebarResizeHandle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The sidebar starts this far from the window's left edge, beside the window's rail. */
const LEFT = 36;
let host: HTMLDivElement, root: Root | null = null;
let seen: boolean[];

function Harness({ avatars: startAvatars, widthLimit }: { avatars: boolean; widthLimit?: number }) {
  const sidebarRef = useRef<HTMLElement>(null);
  const [avatars, setAvatars] = useState(startAvatars);
  const sizing = useSidebarWidth({ simple: false, sidePanelOpen: false, sidebarRef, widthLimit });
  return createElement("aside", { ref: sidebarRef, "data-sidebar": "", style: { "--sidebar-width": `${sizing.width}px`, "--sidebar-max": sizing.cssMax } },
    createElement(SidebarResizeHandle, { sizing, sidebarRef, avatars, avatarsWidth: 80, onAvatars: (next: boolean) => { seen.push(next); setAvatars(next); } }));
}

async function mount(avatars = false) {
  root = createRoot(host);
  await act(async () => root!.render(createElement(Harness, { avatars })));
}
const sidebar = () => host.querySelector<HTMLElement>("[data-sidebar]")!;
const edge = () => host.querySelector<HTMLElement>("[data-sidebar-resize]")!;
const width = () => sidebar().style.getPropertyValue("--sidebar-width");
const pointer = (type: string, at: number) => act(async () => {
  edge().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: LEFT + at }));
});
const key = (name: string) => act(async () => { edge().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });

beforeEach(() => {
  setLocale("en");
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (name: string) => saved.get(name) ?? null, setItem: (name: string, value: string) => { saved.set(name, value); } });
  seen = [];
  host = document.createElement("div");
  document.body.append(host);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const wide = this.hasAttribute("data-sidebar") ? Number.parseFloat(this.style.getPropertyValue("--sidebar-width")) || 0 : this.clientWidth;
    return { left: LEFT, top: 0, width: wide, height: 800, right: LEFT + wide, bottom: 800, x: LEFT, y: 0, toJSON() {} } as DOMRect;
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the RTL sidebar border and panel headers on the logical edges", () => {
  const lines = readFileSync("src/styles.css", "utf8").split("\n");
  expect(lines.find(line => line.includes("[data-sidebar]:has(~ [data-window-card])"))).toContain("border-inline-end-width: 0");
  expect(lines.find(line => line.includes('[data-sidebar]:has(~ [data-threads-pane="open"])'))).toContain("border-inline-end: 0.5px");
  expect(lines.filter(line => line.includes("aside.animate-panel-in:is(.border-l, .border-s)") && line.includes("[data-tour=\"computer-tabs\"]"))).toHaveLength(2);
});

it("widens the RTL sidebar towards the left with both pointer and keys", async () => {
  await mount();
  sidebar().style.direction = "rtl";
  await pointer("pointerdown", 0);
  await pointer("pointermove", -40);
  await pointer("pointerup", -40);
  expect(width()).toBe("320px");
  await key("ArrowLeft");
  expect(width()).toBe("336px");
  await key("ArrowRight");
  expect(width()).toBe("320px");
  expect(edge().classList.contains("-end-1.5")).toBe(true);
});

describe("a drag of the sidebar's edge", () => {
  it("is the column of avatars below its threshold, and open above it: at the width it had until the pointer reaches that edge", () => {
    const open = { avatars: false, following: true };
    expect(nextEdgeDrag(open, 300, 320)).toEqual(open);
    expect(nextEdgeDrag(open, AVATARS_BELOW - 1, 320)).toEqual({ avatars: true, following: false });
    const opened = nextEdgeDrag({ avatars: true, following: false }, AVATARS_BELOW, 320);
    expect(opened).toEqual({ avatars: false, following: false });
    expect(nextEdgeDrag(opened, 250, 320), "short of the edge it opened at").toEqual({ avatars: false, following: false });
    expect(nextEdgeDrag(opened, 320, 320)).toEqual({ avatars: false, following: true });
  });

  it("narrower than the threshold, becomes the column of avatars, and the sidebar keeps the width it had for when it opens", async () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "320");
    await mount();
    await pointer("pointerdown", 320);
    expect(edge().getAttribute("data-sidebar-resize"), "the edge is marked while it is dragged").toBe("dragging");
    expect(document.body.style.cursor, "the whole page shows the resize cursor").toBe("col-resize");
    expect(document.body.style.userSelect).toBe("none");
    await pointer("pointermove", 260);
    expect(width()).toBe("260px");
    await pointer("pointermove", 100);
    expect(seen).toEqual([true]);
    expect(width(), "back to the width it had").toBe("320px");
    await pointer("pointerup", 100);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("320");
    expect(edge().getAttribute("data-sidebar-resize")).toBe("");
    expect(document.body.style.cursor, "and lets it go when the drag ends").toBe("");
    expect(document.body.style.userSelect).toBe("");
  });

  it("out of the column of avatars, opens the sidebar at its last width, then follows the pointer past that edge, and keeps where it is left", async () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "300");
    await mount(true);
    expect(edge().getAttribute("aria-valuenow"), "as avatars, the edge reports the column's width").toBe("80");
    await pointer("pointerdown", 80);
    await pointer("pointermove", AVATARS_BELOW - 10);
    expect(seen).toEqual([]);
    await pointer("pointermove", 200);
    expect(seen).toEqual([false]);
    expect(width()).toBe("300px");
    await pointer("pointermove", 250);
    expect(width(), "the pointer hasn't reached the open sidebar's edge").toBe("300px");
    await pointer("pointermove", 340);
    expect(width()).toBe("340px");
    await pointer("pointerup", 340);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("340");
  });

  it("goes back to the avatars and out again in one drag", async () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "320");
    await mount();
    await pointer("pointerdown", 320);
    await pointer("pointermove", 120);
    await pointer("pointermove", 220);
    expect(seen).toEqual([true, false]);
    expect(width()).toBe("320px");
    await pointer("pointerup", 220);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("320");
  });

  it("left open, keeps the width it leaves", async () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "320");
    await mount();
    await pointer("pointerdown", 320);
    await pointer("pointermove", 280);
    await pointer("pointerup", 280);
    expect(seen).toEqual([]);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("280");
  });

  it("stops where the chat beside it would get narrower than 440px", async () => {
    vi.stubGlobal("innerWidth", 840);
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "320");
    await mount();
    await pointer("pointerdown", 320);
    await pointer("pointermove", 600);
    await pointer("pointerup", 600);
    expect(width()).toBe("400px");
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("400");
  });

  it("subtracts in-flow panels and the places rail for the keyboard and drag without saving automatic limits", async () => {
    vi.stubGlobal("innerWidth", 1280);
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "480");
    await mount();
    const area = host.appendChild(document.createElement("div"));
    const measure = (panel: number) => {
      const room = measureSidebarRoom(area, sidebar(), 1280 - panel - LEFT - Number.parseFloat(width()))!;
      act(() => root!.render(createElement(Harness, { avatars: false, widthLimit: room.widthLimit })));
    };
    measure(400);
    expect(sidebar().style.getPropertyValue("--sidebar-max")).toBe("404px");
    expect(edge().getAttribute("aria-valuemax")).toBe("404");
    expect(edge().getAttribute("aria-valuenow")).toBe("404");
    await key("ArrowRight");
    await pointer("pointerdown", 404);
    await pointer("pointermove", 100);
    await pointer("pointerup", 100);
    await key("ArrowRight");
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("480");
    measure(0);
    expect(edge().getAttribute("aria-valuenow")).toBe("480");
    measure(400);
    await key("ArrowLeft");
    expect(width()).toBe("388px");
    await pointer("pointerdown", 388);
    await pointer("pointermove", 520);
    expect(edge().getAttribute("aria-valuenow")).toBe("404");
    await pointer("pointerup", 520);
    expect(width()).toBe("404px");
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("404");
  });
});

describe("the sidebar's edge from the keyboard", () => {
  it("steps narrower to the open sidebar's narrowest, then to the avatars, and the right arrow opens it again", async () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "256");
    await mount();
    await key("ArrowLeft");
    expect(width()).toBe("240px");
    expect(seen).toEqual([]);
    await key("ArrowLeft");
    expect(seen).toEqual([true]);
    await key("ArrowRight");
    expect(seen).toEqual([true, false]);
    expect(width()).toBe("240px");
  });
});
