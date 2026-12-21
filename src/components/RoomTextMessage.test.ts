// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { initialState, StoreContext } from "@/state/store";
import { RoomTextMessage } from "./RoomTextMessage";

vi.mock("@/lib/interface-mode", async (load) => ({
  ...await load<typeof import("@/lib/interface-mode")>(),
  useAdvancedMode: () => true,
}));

it("rounds desktop room bubbles and keeps the Midnight contrast adjustment off colored and Simple bubbles", () => {
  const render = (phone: boolean) => renderToStaticMarkup(createElement(StoreContext, {
    value: { state: initialState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() },
  }, createElement(RoomTextMessage, {
    groupId: "g", threadId: "t", dm: false, pinned: false, working: false, members: [],
    message: { id: "msg", role: "user", kind: "text", text: "a".repeat(610), at: 1, via: "api" },
    emerging: false, eager: false, onReply: vi.fn(), canReact: false, phone, locale: "zh", localVoice: false,
  })));
  const host = document.createElement("div");
  host.innerHTML = render(false);
  const bubble = host.querySelector('.bg-bubble-user[data-chat-bubble=""]')!;
  expect(bubble.classList.contains("rounded-4xl")).toBe(true);
  expect(bubble.querySelectorAll(".text-ink-secondary")).toHaveLength(2);
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf8");
  expect(css).toContain('.bg-bubble-user[data-chat-bubble=""]:not(.user-bubble-colored)');
  host.innerHTML = render(true);
  expect(host.querySelector(".bg-bubble-user")?.classList.contains("rounded-2xl")).toBe(true);
});
