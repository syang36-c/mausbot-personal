// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState } from "@/state/store";

const session = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/lib/shared-session", () => ({ readSharedSessionState: async () => session }));
vi.mock("@/lib/session", async (original) => ({ ...await original<typeof import("@/lib/session")>(), isOwnerOrAdmin: (state: { role: string } | null) => state?.role === "owner" }));
import { KbEntry } from "./KbEntry";

it("opens the knowledge base from the top of the sidebar, only for who may read it on a computer", async ({ onTestFinished }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  const host = document.createElement("div"), dispatch = vi.fn();
  let root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); delete window.ogb; vi.unstubAllGlobals(); });
  const draw = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(BotEditorStore, { value: { state: initialState, dispatch } as never, children: createElement(KbEntry, { className: "", iconSize: 16 }) })));
    return host.querySelector("button");
  };
  expect(await draw()).toBeNull();
  window.ogb = {} as never;
  const button = await draw();
  expect(button!.getAttribute("aria-label")).toBe("Knowledge base");
  await act(async () => button!.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "showKb" });
  session.role = "member";
  expect(await draw()).toBeNull();
});
