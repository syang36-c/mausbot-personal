// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import { t } from "@/lib/i18n";
import { initialState, StoreContext } from "@/state/store";
import { buildUnifiedTranscriptBlocks, UnifiedTranscriptView } from "./UnifiedTranscriptView";

const step = (index: number, role: ExternalAgentStep["role"], content = "", more: Partial<ExternalAgentStep> = {}): ExternalAgentStep => ({ index, role, summary: content, ...(content ? { content } : {}), ...more });
const stop = (index: number) => step(index, "system", "", { stopped: true });
const kinds = (steps: ExternalAgentStep[]) => buildUnifiedTranscriptBlocks(steps).map((block) => ("text" in block ? `${block.kind}:${block.text}` : block.kind));

it("marks where a turn was stopped, after what was said and done in it", () => {
  expect(kinds([
    step(0, "user", "count"), step(1, "assistant", "1, 2", { stopped: true }), step(2, "user", "run it"),
    step(3, "assistant", "", { toolName: "Bash", toolCalls: [{ name: "Bash", detail: "sleep 60" }] }), stop(4), step(5, "user", "thanks"),
  ])).toEqual(["user:count", "assistant:1, 2", "stopped", "user:run it", "activity_group", "stopped", "user:thanks"]);
});

it("shows a stop on its own, not inside the folded turns nobody asked for", () => {
  const letter = (index: number) => step(index, "user", `<hc from="t5 about-page">done ${index}</hc>`);
  expect(kinds([letter(0), step(1, "assistant", "", { toolName: "Bash" }), stop(2), letter(3), step(4, "assistant", "", { toolName: "Bash" })])).toEqual(["auto_run", "stopped", "auto_run"]);
});

let unmount = () => {};
afterEach(() => unmount());
it("says so in the conversation", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const agent = { id: "a", source: "herdr", machine: "wsl", program: "codex", title: "talk", attention: "idle", updatedAt: "2026-12-27T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true } as ExternalAgentRecord;
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  unmount = () => { act(() => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(StoreContext.Provider, { value: { state: initialState, dispatch: vi.fn() } as never }, createElement(UnifiedTranscriptView, { agent, steps: [step(0, "user", "count"), stop(1)], onSendMessage: vi.fn() }))));
  expect(host.querySelector("[data-turn-stopped]")?.textContent).toBe(t("chat.turnStopped"));
});
