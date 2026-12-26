// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import type { CardsView } from "../../../shared/cards";
import { CardsEntry } from "./CardsEntry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.unstubAllGlobals(); delete (window as { ogb?: unknown }).ogb; });

it("is there with no card waiting, and brings the desktop's card up", async () => {
  const view: CardsView = { cards: [], reports: {}, zone: "UTC" };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(view), { headers: { "content-type": "application/json" } })));
  const open = vi.fn();
  (window as { ogb?: unknown }).ogb = { cards: { open } };
  const host = document.createElement("div"), root = createRoot(host);
  await act(async () => root.render(createElement(CardsEntry, { className: "", iconSize: 16 })));
  await vi.waitFor(async () => { await act(async () => {}); expect(host.querySelector("button")).not.toBeNull(); });
  const button = host.querySelector("button")!;
  expect([button.title, button.dataset.sidebarCards]).toEqual([t("cards.openCard"), "0"]);
  act(() => button.click());
  expect(open).toHaveBeenCalledWith({});
  act(() => root.unmount());
});
