// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

const term = vi.hoisted(() => ({ typed: (_data: string) => {} }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 100; rows = 30; options = {}; buffer = { active: { getLine: () => undefined } };
    onData(listener: (data: string) => void) { term.typed = listener; return { dispose() {} }; }
    onSelectionChange() { return { dispose() {} }; }
    registerLinkProvider() { return { dispose() {} }; }
    loadAddon() {} open() {} write() {} clear() {} dispose() {} focus() {} attachCustomKeyEventHandler() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
const apiMock = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/state/store", async (load) => ({ ...(await load<typeof import("@/state/store")>()), api: apiMock }));

import { HerdrTerminalPane } from "./HerdrTerminalPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = 0;
  binaryType = "";
  sent: string[] = [];
  constructor(readonly url: string) { super(); FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = FakeSocket.CLOSED; }
  open() { act(() => { this.readyState = FakeSocket.OPEN; this.dispatchEvent(new Event("open")); }); }
  say(message: object) { act(() => { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) })); }); }
  drop() { act(() => { this.readyState = FakeSocket.CLOSED; this.dispatchEvent(new Event("close")); }); }
  inputs() { return this.sent.map((text) => JSON.parse(text) as { type: string; data?: string }).filter((message) => message.type === "input").map((message) => message.data); }
}

const agent: ExternalAgentRecord = {
  id: "herdr:wsl/t1", source: "herdr", machine: "wsl", program: "shell", title: "shell", attention: "idle",
  updatedAt: "2026-12-20T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  apiMock.mockClear();
  vi.stubGlobal("WebSocket", FakeSocket);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(HerdrTerminalPane, { agent, focused: true, onFocus: () => {} })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const notice = () => host.querySelector('[role="status"]')?.textContent ?? "";

it("holds typed input until the bridge has attached", async () => {
  const socket = FakeSocket.all[0]!;
  socket.open();
  act(() => term.typed("ls\r"));
  expect(socket.inputs()).toEqual([]);
  socket.say({ type: "ready", terminal: "t1", cols: 100, rows: 30 });
  expect(socket.inputs()).toEqual(["ls\r"]);
  act(() => term.typed("pwd\r"));
  expect(socket.inputs()).toEqual(["ls\r", "pwd\r"]);
});

it("shows why an attach failed and does not retry a terminal that exited", () => {
  const first = FakeSocket.all[0]!;
  first.open();
  first.say({ type: "error", message: "Cannot attach t1" });
  expect(notice()).toContain("Cannot attach t1");
  first.drop();
  act(() => { vi.advanceTimersByTime(2_500); });
  expect(FakeSocket.all).toHaveLength(2);

  const second = FakeSocket.all[1]!;
  second.open();
  second.say({ type: "ready", terminal: "t1", cols: 100, rows: 30 });
  second.say({ type: "exit", reason: "closed" });
  second.drop();
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(FakeSocket.all).toHaveLength(2);
  expect(notice()).toContain("exited");
});
