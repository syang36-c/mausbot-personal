// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { startCall } from "@/lib/call";
import type { SpeechBridge } from "@/lib/fish-speech";
import * as speech from "@/lib/speech";
import { speaker } from "@/lib/tts";
import type { Group } from "@/state/store";
import GroupCall from "./GroupCallBody";

const dispatch = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-select", async (original) => ({
  ...await original<typeof import("@/state/store-select")>(), useStoreSelector: () => null, useStoreDispatch: () => dispatch,
}));

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("hears a corrected group answer after validation and ignores late errors for a replaced question", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
  let transcript!: Parameters<SpeechBridge["onSpeechTranscript"]>[0];
  const speechStart = vi.fn(async () => {});
  vi.spyOn(speech, "speechBridge").mockReturnValue({
    speechStart, speechStop: async () => {}, speechFinish: async () => {},
    onSpeechTranscript: (callback) => { transcript = callback; return () => {}; }, onSpeechEnd: () => () => {},
  });
  const speak = vi.spyOn(speaker, "speak").mockResolvedValue();
  startCall("room");
  const ask = async (requestId: string) => {
    const group: Group = {
      id: "room", threadId: "thread", name: "Standup", memberIds: [], defaultResponder: { kind: "mentions" },
      working: true, bulletin: "", unread: false, createdAt: 1,
      messages: [{ id: requestId, role: "bot", kind: "options", at: 1,
        card: { requestId, title: "Booking", subtitle: "How many guests?", options: [] } }],
    };
    await act(async () => root.render(createElement(GroupCall, { group, members: [] })));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  };
  const say = (text: string) => act(async () => transcript({ text, partial: false }));
  await ask("q1");
  await say("15");
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ requestId: "q1", behavior: "answer", message: "15" }));
  speechStart.mockClear();
  await act(async () => dispatch.mock.calls[0]![0].onError?.("Choose 1 to 12."));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  await say("12");
  expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({ requestId: "q1", behavior: "answer", message: "12" }));
  expect(speak).toHaveBeenCalledWith(expect.stringContaining("Choose 1 to 12."), expect.anything());
  expect(speechStart).toHaveBeenCalledOnce();
  await ask("q2");
  speak.mockClear();
  await act(async () => dispatch.mock.calls[1]![0].onError("Too late"));
  expect(speak).not.toHaveBeenCalled();
});
