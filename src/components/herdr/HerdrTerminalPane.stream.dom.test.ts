// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

const term = vi.hoisted(() => ({
  current: null as Terminal | null,
  focus: vi.fn(),
  paste: vi.fn(),
  key: null as null | ((ev: KeyboardEvent) => boolean),
  dispatch: vi.fn(),
  typed: (data: string) => term.current!.input(data, true),
  width: 464, height: 388,
}));
const webgl = vi.hoisted(() => ({
  activate: vi.fn((terminal: Terminal) => terminal.element),
  onContextLoss: vi.fn<(listener: () => void) => void>(),
  dispose: vi.fn(),
}));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    activate = webgl.activate;
    onContextLoss = webgl.onContextLoss;
    dispose = webgl.dispose;
  },
}));
vi.mock("@xterm/xterm", async (original) => {
  const { Terminal } = await original<typeof import("@xterm/xterm")>();
  return {
    Terminal: class extends Terminal {
      focus = term.focus;
      paste(text: string) { term.paste(text); super.paste(text); }
      attachCustomKeyEventHandler(handler: (ev: KeyboardEvent) => boolean) { term.key = handler; }
      open(parent: HTMLElement) {
        term.current = this;
        Reflect.set(Reflect.get(this, "_core") as object, "textarea", document.createElement("textarea"));
        const screen = document.createElement("div");
        screen.className = "xterm-screen";
        screen.style.padding = "0px";
        parent.style.width = `${term.width}px`;
        parent.style.height = `${term.height}px`;
        parent.append(screen);
        Object.defineProperty(this, "element", { value: screen });
        Reflect.set(Reflect.get(this, "_core") as object, "_renderService", {
          refreshRows() {}, dimensions: { css: { cell: { width: 8, height: 20 } } },
        });
        Object.defineProperties(screen, {
          offsetWidth: { get: () => this.cols * 8 },
          offsetHeight: { get: () => this.rows * 20 },
        });
        Object.defineProperties(parent, { offsetWidth: { value: term.width }, offsetHeight: { value: term.height } });
        const height = term.height ? term.height + 46 : 42;
        Object.defineProperties(parent.closest("[data-herdr-pane]")!, {
          offsetWidth: { value: term.width + 18 }, offsetHeight: { value: height },
          clientHeight: { value: height - 2 }, scrollHeight: { value: term.height + 44 },
        });
      }
    },
  };
});
const apiMock = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/state/store", async (load) => ({ ...(await load<typeof import("@/state/store")>()), api: apiMock }));

vi.mock("@/state/store-select", async load => ({ ...await load<typeof import("@/state/store-select")>(), useStoreDispatch: () => term.dispatch }));
import { HerdrSplitStage, herdrStageLayout } from "./HerdrSplitStage";
import { HerdrTerminalPane, type HerdrTerminalPaneProps } from "./HerdrTerminalPane";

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
const render = (props: Partial<HerdrTerminalPaneProps> = {}) =>
  root.render(createElement(HerdrTerminalPane, { agent, title: agent.title, focused: true, onFocus: () => {}, ...props }));
const fonts = { load: vi.fn(async () => [] as FontFace[]) };
const loseContext = vi.fn();
function probeContext(renderer?: string) {
  return {
    getExtension(name: string) {
      if (name === "WEBGL_lose_context") return { loseContext };
      if (name === "WEBGL_debug_renderer_info" && renderer) return { UNMASKED_RENDERER_WEBGL: 0x9246 };
      return null;
    },
    getParameter: () => renderer,
  } as unknown as WebGL2RenderingContext;
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(probeContext());
  loseContext.mockClear();
  webgl.activate.mockClear();
  webgl.onContextLoss.mockClear();
  webgl.dispose.mockClear();
  term.current = null;
  term.focus.mockClear();
  term.paste.mockClear();
  term.dispatch.mockClear();
  term.width = 464;
  term.height = 388;
  fonts.load.mockReset();
  Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
  vi.useFakeTimers();
  FakeSocket.all = [];
  apiMock.mockClear();
  vi.stubGlobal("WebSocket", FakeSocket);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(document, "fonts");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const notice = () => host.querySelector('[role="status"]')?.textContent ?? "";

it.each([
  ["major performance caveat", null, 0],
  ["software rendering", "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", 0],
  ["hardware rendering", "ANGLE (Intel, Intel Graphics)", 2],
  ["renderer info unavailable", undefined, 2],
] as const)("probes WebGL2 once across panes with %s", async (_, renderer, activations) => {
  vi.resetModules();
  const { HerdrTerminalPane: Pane } = await import("./HerdrTerminalPane");
  const gl = renderer === null ? null : probeContext(renderer);
  const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(gl);
  await act(async () => root.render(["first", "second"].map(id =>
    createElement(Pane, { key: id, title: id, agent: { ...agent, id }, focused: id === "first", onFocus: () => {} }))));
  expect(getContext.mock.calls).toEqual([["webgl2", { failIfMajorPerformanceCaveat: true }]]);
  expect(loseContext).toHaveBeenCalledTimes(gl ? 1 : 0);
  expect(webgl.activate).toHaveBeenCalledTimes(activations);
  expect(FakeSocket.all).toHaveLength(2);
});

it("loads WebGL after open and refits the same terminal on context loss", async () => {
  await act(async () => render());
  expect(webgl.activate.mock.results[0]?.value).toBe(host.querySelector(".xterm-screen"));
  const socket = FakeSocket.all[0]!;
  socket.open();
  const terminal = term.current!;
  terminal.element!.parentElement!.style.width = "574px";
  act(() => webgl.onContextLoss.mock.calls[0]![0]());
  expect(webgl.dispose).toHaveBeenCalledOnce();
  expect(terminal.cols).toBe(70);
  expect(JSON.parse(socket.sent.at(-1)!)).toEqual({ type: "resize", cols: 70, rows: 19 });
  expect(FakeSocket.all).toHaveLength(1);
});

it("keeps the DOM terminal live when WebGL activation fails", async () => {
  webgl.activate.mockImplementationOnce(() => { throw new Error("WebGL2 not supported"); });
  await act(async () => render());
  expect(webgl.dispose).toHaveBeenCalledOnce();
  const socket = FakeSocket.all[0]!;
  socket.open();
  socket.say({ type: "data", data: "Ready" });
  socket.say({ type: "ready" });
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(term.current!.buffer.active.getLine(0)!.translateToString(true)).toBe("Ready");
  act(() => term.typed("pwd\r"));
  expect(socket.inputs()).toEqual(["pwd\r"]);
});

it("holds typed input until the bridge has attached", async () => {
  await act(async () => render());
  const socket = FakeSocket.all[0]!;
  socket.open();
  act(() => term.typed("ls\r"));
  expect(socket.inputs()).toEqual([]);
  socket.say({ type: "ready", terminal: "t1", cols: 100, rows: 30 });
  expect(socket.inputs()).toEqual(["ls\r"]);
  act(() => term.typed("pwd\r"));
  expect(socket.inputs()).toEqual(["ls\r", "pwd\r"]);
});

it("shows why an attach failed and does not retry a terminal that exited", async () => {
  await act(async () => render());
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
  expect(term.current!.options.disableStdin).toBe(true);
  term.typed("no input");
  expect(second.inputs()).toEqual([]);
  second.drop();
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(FakeSocket.all).toHaveLength(2);
  expect(notice()).toContain("exited");
});

it("waits for terminal fonts before opening and fitting two-cell CJK glyphs", async () => {
  const fit = vi.spyOn(FitAddon.prototype, "proposeDimensions");
  const pending = Promise.withResolvers<FontFace[]>();
  fonts.load.mockReturnValue(pending.promise);
  await act(async () => render());
  expect(term.current).toBeNull();
  expect(fit).not.toHaveBeenCalled();
  await act(async () => pending.resolve([]));
  expect(term.current!.options.fontFamily).toMatch(/^"Geist Mono Variable", "Herdr CJK"/);
  expect(fonts.load).toHaveBeenCalledWith(`13px ${term.current!.options.fontFamily}`, "W中，");
  expect(fit).toHaveBeenCalled();
  const css = readFileSync("src/styles.css", "utf8");
  expect(css).toContain('local("Microsoft YaHei")');
  expect(css).toContain('local("Microsoft YaHei Bold")');
  expect(css.match(/font-family: "Herdr CJK";[^}]*size-adjust: 120%;/g)).toHaveLength(2);
});

it("places the character after a wide emoji in xterm column seven", async () => {
  await act(async () => render());
  const terminal = term.current!;
  terminal.write("W中，😀A");
  await vi.runAllTimersAsync();
  expect(terminal.buffer.active.getLine(0)!.getCell(7)!.getChars()).toBe("A");
  expect(terminal.buffer.active.cursorX).toBe(8);
});

it("fits the unpadded host and reports the measured minimum outer pane size", async () => {
  const onMinimumSize = vi.fn();
  await act(async () => render({ onMinimumSize }));
  const direct = host.querySelector(".xterm-screen")!.parentElement!;
  expect(direct.className).not.toMatch(/px-2|py-1.5/);
  expect(direct.parentElement!.className).toContain("px-2 py-1.5");
  expect(onMinimumSize).toHaveBeenCalledWith({ width: 192, height: 206 });
  expect(term.current).toMatchObject({ cols: 56, rows: 19 });
});

it("keeps the initial grid and socket resize within the same PTY bounds", async () => {
  term.width = 94;
  term.height = 60;
  await act(async () => render());
  const socket = FakeSocket.all[0]!;
  expect(socket.url).toContain("cols=20&rows=8");
  expect(term.current).toMatchObject({ cols: 20, rows: 8 });
  const direct = host.querySelector<HTMLElement>(".xterm-screen")!.parentElement!;
  direct.style.width = "5214px";
  direct.style.height = "6200px";
  socket.open();
  expect(term.current).toMatchObject({ cols: 500, rows: 300 });
  expect(socket.sent.map(text => JSON.parse(text))).toContainEqual({ type: "resize", cols: 500, rows: 300 });
});

it("finishes an image paste in its original terminal without taking focus back", async () => {
  await act(async () => render());
  FakeSocket.all[0]!.open();
  FakeSocket.all[0]!.say({ type: "ready" });
  const pending = Promise.withResolvers<{ shellText: string }>();
  apiMock.mockReturnValueOnce(pending.promise);
  const paste = new Event("paste", { bubbles: true });
  Object.defineProperty(paste, "clipboardData", { value: { files: [new File(["png"], "x.png", { type: "image/png" })] } });
  await act(async () => { host.querySelector(".xterm-screen")!.dispatchEvent(paste); });
  expect(apiMock).toHaveBeenCalledOnce();
  act(() => render({ focused: false }));
  term.focus.mockClear();
  await act(async () => pending.resolve({ shellText: "/tmp/image.png " }));
  expect(term.paste).toHaveBeenCalledWith("/tmp/image.png ");
  expect(term.focus).not.toHaveBeenCalled();
});

it("focuses a replacement terminal and a returning file tab but not an ordinary refresh", async () => {
  await act(async () => render());
  const replacement = { ...agent, id: "herdr:wsl/t2" };
  act(() => render({ agent: replacement }));
  expect(term.focus).toHaveBeenCalledTimes(2);
  act(() => render({ agent: replacement, focused: false }));
  act(() => render({ agent: replacement }));
  act(() => render({ agent: { ...replacement } }));
  expect(term.focus).toHaveBeenCalledTimes(3);
});

it("sends the latest focus on every socket open including background reconnects", async () => {
  await act(async () => render({ focused: false }));
  const socket = FakeSocket.all[0]!;
  socket.open();
  const focus = (ws: FakeSocket) => ws.sent.map(text => JSON.parse(text)).filter(msg => msg.type === "focus").map(msg => msg.focused);
  expect(focus(socket)).toEqual([false]);
  act(() => render());
  expect(focus(socket)).toEqual([false, true]);
  socket.drop();
  act(() => { vi.advanceTimersByTime(2500); });
  act(() => render({ focused: false }));
  const next = FakeSocket.all[1]!;
  next.open();
  expect(focus(next)).toEqual([false]);
});

it("pauses disconnected input and sends initial bracketed paste in order only on ready", async () => {
  await act(async () => render());
  const first = FakeSocket.all[0]!;
  const paste = "\x1b[200~ls\x1b[201~";
  term.typed(paste);
  first.open();
  term.typed("\r");
  first.drop();
  expect(term.current!.options.disableStdin).toBe(true);
  expect(notice()).toContain("Reconnecting");
  term.typed("discard");
  act(() => { vi.advanceTimersByTime(2500); });
  const next = FakeSocket.all[1]!;
  next.open();
  term.typed("also discard");
  expect(next.inputs()).toEqual([]);
  next.say({ type: "ready" });
  term.typed("pwd");
  expect(next.inputs()).toEqual([paste, "\r", "pwd"]);
  expect(apiMock.mock.calls.flat().join()).not.toContain("/keys");
});

it("stops input immediately on exit and when the agent is finished", async () => {
  await act(async () => render());
  const socket = FakeSocket.all[0]!;
  socket.open();
  socket.say({ type: "ready" });
  act(() => render({ agent: { ...agent, attention: "finished" } }));
  expect(term.current!.options.disableStdin).toBe(true);
  term.typed("finished");
  socket.say({ type: "exit" });
  term.typed("after exit");
  socket.drop();
  term.typed("closed");
  expect(socket.inputs()).toEqual([]);
  expect(apiMock).not.toHaveBeenCalled();
});

it("maximizes and restores on a double click on its bar, not on the buttons there", async () => {
  const onToggleZoom = vi.fn();
  await act(async () => render({ agent, onToggleZoom, onClosePane: vi.fn() }));
  const twice = (target: Element) => act(() => { target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  twice(host.querySelector('button[aria-label="Close terminal"]')!);
  expect(onToggleZoom).not.toHaveBeenCalled();
  twice(host.querySelector("[data-herdr-pane]")!.firstElementChild!);
  expect(onToggleZoom).toHaveBeenCalledOnce();
});

it("collapses terminal controls by pane width and keeps restore close minimize and steps in the menu", async () => {
  const onMinimize = vi.fn();
  const onToggleViewMode = vi.fn();
  await act(async () => render({
    agent: { ...agent, cwd: "/project/test" }, zoomed: true, onMinimize, onToggleViewMode,
    onToggleZoom: vi.fn(), onClosePane: vi.fn(), onSplitRight: vi.fn(), onSplitDown: vi.fn(),
  }));
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  expect(host.querySelector("[data-herdr-pane]")!.className).toContain("@container/terminal");
  expect([...host.querySelectorAll("span")].find(el => el.textContent === "/project/test")!.className).toContain("@lg/terminal:inline");
  expect(button("Restore").parentElement!.className).toContain("@sm/terminal:flex");
  expect(["Split right", "Split down", "Restore", "Close terminal"].map((label) => button(label).title.match(/Ctrl.*(?=\))/)?.[0]))
    .toEqual(["Ctrl+Shift+D", "Ctrl+Shift+E", "Ctrl+Shift+Z", "Ctrl+Shift+X"]);
  const more = button("Pane actions");
  expect(more.parentElement).not.toBe(button("Restore").parentElement);
  act(() => more.click());
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  for (const name of ["Steps", "Minimize", "Restore", "Close terminal"]) {
    expect(items().some(item => item.textContent?.includes(name))).toBe(true);
  }
  act(() => items().find(item => item.textContent === "Minimize")!.click());
  expect(onMinimize).toHaveBeenCalledOnce();
  act(() => more.click());
  act(() => items().find(item => item.textContent === "Steps")!.click());
  expect(onToggleViewMode).toHaveBeenCalledOnce();
  act(() => button("Rename").click());
  expect(host.querySelector("input")!.className).toContain("min-w-0");
});

function pasteEvent(data: object) {
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: data });
  host.querySelector(".xterm-screen")!.dispatchEvent(paste);
  return paste;
}

it("encodes native and shortcut multiline pastes after xterm parses the snapshot in input order", async () => {
  await act(async () => render());
  const socket = FakeSocket.all[0]!;
  socket.open();
  const clipboard = Promise.withResolvers<string>();
  vi.stubGlobal("navigator", { clipboard: { readText: () => clipboard.promise } });
  term.current!.write("history");
  term.typed("before");
  term.key!(new KeyboardEvent("keydown", { key: "v", ctrlKey: true }));
  term.typed("between");
  const paste = pasteEvent({ getData: () => "c\nd\n" });
  term.typed("after");
  await act(async () => clipboard.resolve("a\nb\n"));
  expect(socket.inputs()).toEqual([]);
  socket.say({ type: "data", data: "\x1b[?2004h" });
  socket.say({ type: "ready" });
  expect(socket.inputs()).toEqual([]);
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(socket.inputs()).toEqual(["before", "\x1b[200~a\rb\r\x1b[201~", "between", "\x1b[200~c\rd\r\x1b[201~", "after"]);
  expect(paste.defaultPrevented).toBe(true);
});

it("measures eight rows with full chrome even when a short pane leaves zero host height", async () => {
  term.height = 0;
  const onMinimumSize = vi.fn();
  await act(async () => render({ onMinimumSize }));
  expect(onMinimumSize).toHaveBeenCalledWith({ width: 192, height: 206 });
});

it("refocuses an already focused terminal once for an explicit request", async () => {
  await act(async () => render({ focusRequest: 1 }));
  term.focus.mockClear();
  act(() => render({ focusRequest: 2 }));
  act(() => render({ focusRequest: 2, agent: { ...agent } }));
  expect(term.focus).toHaveBeenCalledOnce();
});

async function switchTab(id: string) {
  const leaf = { kind: "leaf" as const, id, agentId: id, terminalId: id };
  await act(async () => root.render(createElement(HerdrSplitStage, {
    tab: { id, title: id, root: leaf }, space: null, agentsById: new Map([[id, { ...agent, id }]]),
    agentsByTerminal: new Map(), detailsById: {}, layout: herdrStageLayout(leaf, { width: 500, height: 400 }, {}, false),
    focusedPaneId: id, onFocusPane: vi.fn(), onMinimumSize: vi.fn(), onToggleZoom: vi.fn(), onCommitSplitRatio: vi.fn(),
    onRenamePane: vi.fn(), onClosePane: vi.fn(), onSendMessage: vi.fn(), onSendKeys: vi.fn(), onInterrupt: vi.fn(),
  })));
}

it("keeps typed input and a pending image on their original session across a tab switch", async () => {
  await switchTab("A");
  const first = FakeSocket.all[0]!;
  const upload = Promise.withResolvers<{ shellText: string }>();
  apiMock.mockReturnValueOnce(upload.promise);
  await act(async () => {
    term.typed("before");
    pasteEvent({ files: [new File(["png"], "x.png", { type: "image/png" })] });
    term.typed("after");
  });
  await switchTab("B");
  const next = FakeSocket.all[1]!;
  next.open();
  next.say({ type: "ready" });
  term.focus.mockClear();
  first.open();
  first.say({ type: "ready" });
  await act(async () => upload.resolve({ shellText: "/tmp/image.png " }));
  expect(first.inputs()).toEqual(["before", "/tmp/image.png ", "after"]);
  expect(first.readyState).toBe(FakeSocket.CLOSED);
  expect(next.inputs()).toEqual([]);
  expect(term.focus).not.toHaveBeenCalled();
});

it("reports pending input cancelled by exit after switching tabs", async () => {
  await switchTab("A");
  const first = FakeSocket.all[0]!;
  first.open();
  const upload = Promise.withResolvers<{ shellText: string }>();
  apiMock.mockReturnValueOnce(upload.promise);
  await act(async () => { pasteEvent({ files: [new File(["png"], "x.png", { type: "image/png" })] }); });
  await switchTab("B");
  first.say({ type: "exit" });
  await act(async () => upload.resolve({ shellText: "/tmp/image.png " }));
  expect(term.dispatch).toHaveBeenCalledWith({ type: "error", message: expect.stringContaining("Input cancelled") });
  expect(apiMock).toHaveBeenCalledWith(expect.stringContaining("/A/paste-image"), expect.objectContaining({
    signal: expect.objectContaining({ aborted: true }),
  }));
  expect(first.inputs()).toEqual([]);
  expect(FakeSocket.all[1]!.inputs()).toEqual([]);
});

it("reports an image failure outside the hidden tab and releases its socket", async () => {
  await switchTab("A");
  const first = FakeSocket.all[0]!;
  first.open();
  first.say({ type: "ready" });
  const upload = Promise.withResolvers<{ shellText: string }>();
  apiMock.mockReturnValueOnce(upload.promise);
  await act(async () => { pasteEvent({ files: [new File(["png"], "x.png", { type: "image/png" })] }); });
  await switchTab("B");
  await act(async () => upload.reject(new Error("failed")));
  expect(term.dispatch).toHaveBeenCalledWith({ type: "error", message: "Could not paste into Terminal." });
  expect(first.readyState).toBe(FakeSocket.CLOSED);
  expect(first.inputs()).toEqual([]);
  expect(FakeSocket.all[1]!.inputs()).toEqual([]);
});

it("says over the terminal why its conversation did not come back, until the shell is in use again", async () => {
  const statusMessage = "没能自动恢复这里原来的 Claude 对话。", failed = { ...agent, attention: "error" as const, statusMessage };
  await act(async () => render({ agent: failed }));
  FakeSocket.all[0]!.open();
  expect(notice()).toBe(statusMessage);
  await act(async () => render({ agent: { ...agent, statusMessage } }));
  expect(notice()).toBe("");
  await act(async () => render({ agent: failed }));
  FakeSocket.all[0]!.drop();
  expect(notice()).toContain("Reconnecting");
});

it("gives the buttons in its bar room for a finger", async () => {
  await act(async () => render({ onClosePane: vi.fn(), onMinimize: vi.fn() }));
  const buttons = [...document.querySelectorAll("[data-herdr-pane] button")];
  expect(buttons.length).toBeGreaterThan(2);
  expect(buttons.filter((button) => !button.closest(".touch-room"))).toEqual([]);
});
