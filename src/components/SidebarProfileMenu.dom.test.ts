// @vitest-environment happy-dom
// The Knowledge base entry on a desktop owner's sidebar: in Simple's account menu and in Advanced's tools rows.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { SessionState } from "@/lib/session";
import type { SimpleAccount } from "./SidebarProfileMenu";
import { BotEditorStore, initialState, type useStore } from "@/state/store";

const mode = vi.hoisted(() => ({ advanced: false }));
const sessionNow = vi.hoisted(() => ({ value: null as unknown }));
import { forgetSharedSession } from "@/lib/session-reuse";
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => mode.advanced }));
vi.mock("@/lib/session", async (original) => ({ ...await original<typeof import("@/lib/session")>(), readSessionState: async () => sessionNow.value }));
const { KbEntry } = await import("./kb/KbEntry");
const { SidebarProfileMenu } = await import("./SidebarProfileMenu");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const owner = { kind: "loopback" } as SessionState;
const member: SessionState = { kind: "session", scopes: ["chat"] } as unknown as SessionState;
const dispatch = vi.fn();
let host: HTMLDivElement, root: Root;

async function mount(child: ReturnType<typeof createElement>) {
  const store = { state: { ...initialState }, dispatch } as unknown as ReturnType<typeof useStore>;
  await act(async () => root.render(createElement(BotEditorStore, { value: store, children: child })));
  await act(async () => { await Promise.resolve(); });
}
const simpleMenu = () => createElement(SidebarProfileMenu as (props: { simple: SimpleAccount }) => ReactNode, { simple: { place: { switchable: false } as never, owner: null, automationsNeedYou: false } });
async function simpleEntry() {
  await mount(simpleMenu());
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]")!.click());
  return document.querySelector<HTMLElement>('[data-menu-key="kb"]');
}
async function advancedEntry() {
  mode.advanced = true;
  await mount(createElement(KbEntry, { className: "", iconSize: 16 }));
  return host.querySelector<HTMLButtonElement>("[data-sidebar-kb]");
}

beforeEach(() => {
  setLocale("en");
  dispatch.mockReset(); mode.advanced = false; sessionNow.value = owner;
  window.ogb = {} as typeof window.ogb;
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ""; delete window.ogb; vi.unstubAllGlobals(); forgetSharedSession(); });

describe("Knowledge base entry", () => {
  it("opens the knowledge base from Simple's account menu", async () => {
    const entry = await simpleEntry();
    expect(entry?.textContent).toContain("Knowledge base");
    await act(async () => entry!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "showKb" });
  });

  it("opens the knowledge base from the top of Advanced's sidebar", async () => {
    const entry = await advancedEntry();
    expect(entry?.getAttribute("aria-label") ?? entry?.textContent).toContain("Knowledge base");
    await act(async () => entry!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "showKb" });
  });

  it("has it in Advanced's account menu too, for the pages with no chat header", async () => {
    mode.advanced = true;
    const menu = async () => {
      await mount(createElement(SidebarProfileMenu));
      await act(async () => host.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]")!.click());
      return document.querySelector<HTMLElement>('[data-menu-key="kb"]');
    };
    const entry = await menu();
    await act(async () => entry!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "showKb" });
    act(() => root.unmount()); root = createRoot(host);
    sessionNow.value = member; forgetSharedSession();
    expect(await menu()).toBeNull();
  });

  it("has no entry for a member or off the desktop, in either layout", async () => {
    sessionNow.value = member;
    expect(await simpleEntry()).toBeNull();
    expect(await advancedEntry()).toBeNull();
    sessionNow.value = owner;
    forgetSharedSession();
    delete window.ogb;
    expect(await simpleEntry()).toBeNull();
    expect(await advancedEntry()).toBeNull();
  });
});
