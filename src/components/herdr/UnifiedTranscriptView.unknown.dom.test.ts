// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { initialState, StoreContext } from "@/state/store";
import type { ExternalAgentDetail, ExternalAgentRecord } from "../../../shared/external-agents";
import { conversationReading, UnifiedTranscriptView } from "./UnifiedTranscriptView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("says a terminal's conversation cannot be told, and opens the terminal itself", async () => {
  await setLocale("zh");
  const agent = { id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "codex", title: "T", attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true } as ExternalAgentRecord;
  const detail: ExternalAgentDetail = { agent, conversationUnknown: true };
  const host = document.createElement("div"), root = createRoot(host), open = vi.fn();
  const store = { state: initialState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };
  await act(async () => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, {
    agent, steps: [], reading: conversationReading(detail, false), onSendMessage: vi.fn(), onSwitchToTerminal: open,
  }))));
  const notice = host.querySelector("[data-testid=conversation-unknown]")!;
  expect(notice.textContent).toBe("还对不上这个终端的对话。看原终端");
  act(() => notice.querySelector("button")!.click());
  expect(open).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain("暂无结构化步骤记录");
  act(() => root.unmount());
});
