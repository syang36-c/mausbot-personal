// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setSendKey } from "@/lib/send-key";
import { updateTerminalComposer } from "@/lib/terminal-composer";
import { initialState, StoreContext } from "@/state/store";
import { BUILTIN_COMMANDS } from "../../../shared/agent-commands";
import type { ExternalAgentCommand, ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import { UnifiedTranscriptView } from "./UnifiedTranscriptView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api: apiMock }));

const builtin = (text: string, tap: ExternalAgentCommand["tap"] = "send"): ExternalAgentCommand => ({ text, about: `about ${text}`, group: "builtin", tap });
const skill = (text: string): ExternalAgentCommand => ({ text, about: `about ${text}`, group: "skill", tap: "fill" });
const COMMANDS: Record<string, ExternalAgentCommand[]> = {
  claude: [builtin("/compact"), builtin("/context"), builtin("/clear", "confirm"), skill("/writing-plans"), skill("/ponytail:ponytail-audit")],
  codex: [builtin("/compact"), builtin("/status"), builtin("/clear", "confirm"), skill("$writing-plans")],
  antigravity: [builtin("/compact"), builtin("/context"), builtin("/clear", "confirm"), skill("/writing-plans")],
  shell: [],
};
const FILES: Record<string, Array<{ name: string; isDir: boolean }>> = {
  "": [{ name: "docs", isDir: true }, { name: "my notes.txt", isDir: false }, { name: "notes.txt", isDir: false }],
  docs: [{ name: "plan.md", isDir: false }],
};

let host: HTMLDivElement;
let root: Root;
let agentId = "";
let count = 0;
const send = vi.fn(async (_text: string) => {});
const store = { state: initialState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  agentId = `herdr:wsl:m${++count}`;
  send.mockReset();
  apiMock.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  updateTerminalComposer(agentId, () => ({ text: "", images: [], sent: [] }));
});

async function show(program: string, attention: ExternalAgentRecord["attention"] = "idle", steps: ExternalAgentStep[] = []) {
  apiMock.mockImplementation(async (path: string) => {
    const url = new URL(path, "http://x");
    if (url.pathname.endsWith("/commands")) return { commands: COMMANDS[program] };
    if (url.pathname.endsWith("/fs/tree")) return { entries: (FILES[url.searchParams.get("path") ?? ""] ?? []).map((entry) => ({ ...entry, path: entry.name, hidden: false })) };
    throw new Error(`unexpected ${path}`);
  });
  const agent: ExternalAgentRecord = {
    id: agentId, source: "herdr", machine: "wsl", program, title: "t", attention, cwd: "/work",
    updatedAt: "2026-12-20T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
  };
  await act(async () => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, { agent, steps, onSendMessage: send }))));
}
const box = () => host.querySelector("textarea")!;
const type = (text: string, caret = text.length) => act(async () => {
  const input = box();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (key: string, init: KeyboardEventInit = {}) => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
const rows = () => [...host.querySelectorAll<HTMLElement>("[role=option]")];
const labels = () => rows().map((row) => row.querySelector("[data-command-label]")!.textContent);
const chosen = () => host.querySelector("[role=option][aria-selected=true] [data-command-label]")?.textContent;

for (const program of ["claude", "codex", "antigravity"]) for (const attention of ["idle", "working"] as const) {
  it(`"/" lists what ${program} takes while it is ${attention}, and Enter runs the highlighted one`, async () => {
    await show(program, attention);
    await type("/");
    expect(labels()).toEqual(COMMANDS[program]!.map((command) => command.text));
    await press("ArrowDown");
    await press("Enter");
    expect(send.mock.calls.map(([text]) => text)).toEqual([COMMANDS[program]![1]!.text]);
    expect(box().value).toBe("");
  });
}

it("lists the program's own commands before anything answers, and adds the skills once they are told", async () => {
  vi.useFakeTimers();
  try {
    await show("claude");
    let answer: (value: unknown) => void = () => {};
    apiMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await type("/");
    expect(labels()).toEqual(BUILTIN_COMMANDS.claude!.map((command) => command.text));
    await act(async () => answer({ commands: BUILTIN_COMMANDS.claude, asking: true }));
    expect(host.querySelector("[role=listbox] [role=status]")?.textContent).toBe("Adding your skills…");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    await act(async () => answer({ commands: COMMANDS.claude }));
    expect(labels()).toEqual(COMMANDS.claude!.map((command) => command.text));
    expect(host.querySelector("[role=listbox] [role=status]")).toBeNull();
  } finally { vi.useRealTimers(); }
});

it("narrows as a name is typed, names that start with it first, and wraps around with the arrow keys", async () => {
  await show("claude");
  await type("/con");
  expect(labels()).toEqual(["/context"]);
  await type("/audit");
  expect(labels()).toEqual(["/ponytail:ponytail-audit"]);
  await type("/c");
  expect(labels()!.slice(0, 3)).toEqual(["/compact", "/context", "/clear"]);
  await press("ArrowUp");
  expect(chosen()).toBe(labels().at(-1));
});

it("a skill goes in the box to be told what it is about, and is sent with those words", async () => {
  await show("claude", "working");
  await type("/wri");
  await act(async () => rows()[0]!.click());
  expect(box().value).toBe("/writing-plans ");
  expect(send).not.toHaveBeenCalled();
  expect(rows()).toEqual([]);
  await type("/writing-plans the phone page");
  await press("Enter");
  expect(send.mock.calls).toEqual([["/writing-plans the phone page", { force: false }]]);
});

it("Enter on a skill's whole name sends it, and Tab only completes a name", async () => {
  await show("claude");
  await type("/writing-plans");
  await press("Enter");
  expect(send.mock.calls.map(([text]) => text)).toEqual(["/writing-plans"]);
  await type("/comp");
  await press("Tab");
  expect(box().value).toBe("/compact ");
  expect(send).toHaveBeenCalledTimes(1);
});

it("a command that throws something away is asked about first, picked or typed out", async () => {
  await show("claude");
  const button = (primary: boolean) => [...document.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button, [role=dialog] button")].at(primary ? -1 : 0)!;
  await type("/clear");
  await press("Enter");
  expect(send).not.toHaveBeenCalled();
  await act(async () => button(false).click());
  expect(send).not.toHaveBeenCalled();
  expect(box().value).toBe("/clear");
  await press("Enter");
  await act(async () => button(true).click());
  expect(send.mock.calls.map(([text]) => text)).toEqual(["/clear"]);
});

it("asks before a command that throws something away however it is sent, also before the list is read", async () => {
  const asked = () => document.querySelector("[role=alertdialog], [role=dialog]") !== null;
  await show("claude");
  await type("/cle");
  await press("Tab");
  await press("Enter");
  expect(asked()).toBe(true);
  expect(box().value).toBe("/clear ");
  agentId = `${agentId}-unread`;
  apiMock.mockReset();
  await show("codex");
  apiMock.mockImplementation(() => new Promise(() => {}));
  await type("/clear");
  await act(async () => host.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
  expect(asked()).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it("a $ in a message to Codex names skills alone, and a command picked before other words does not drop them", async () => {
  await show("codex");
  await type("please check $sta");
  expect(labels()).toEqual([]);
  await type("/comp keep this", 5);
  await press("Enter");
  expect(send).not.toHaveBeenCalled();
  expect(box().value).toBe("/compact keep this");
});

it("Codex's skills are found with / as well as $, and are called by their $ name", async () => {
  await show("codex");
  await type("/plans");
  await press("Enter");
  expect(box().value).toBe("$writing-plans ");
  await type("use $wri");
  await press("Enter");
  expect(box().value).toBe("use $writing-plans ");
  expect(send).not.toHaveBeenCalled();
});

it("Escape puts the list away until the next word, and an input method's Enter picks nothing", async () => {
  await show("claude");
  await type("/con");
  await press("Enter", { isComposing: true });
  expect(send).not.toHaveBeenCalled();
  await press("Escape");
  expect(rows()).toEqual([]);
  await type("/cont");
  expect(rows()).toEqual([]);
  await type("");
  await type("/");
  expect(rows()).not.toEqual([]);
});

it("a path, a slash inside a message and a shell's / open nothing", async () => {
  await show("claude");
  await type("/home/me/notes.txt");
  expect(rows()).toEqual([]);
  await type("read a/b and /comp");
  expect(rows()).toEqual([]);
  await show("shell");
  await type("/");
  expect(rows()).toEqual([]);
});

it("@ finds a file in the terminal's folder, folder by folder", async () => {
  await show("codex", "working");
  await type("look at @do");
  expect(labels()).toEqual(["docs/"]);
  await press("Enter");
  expect(box().value).toBe("look at @docs/");
  expect(labels()).toEqual(["docs/plan.md"]);
  await press("Enter");
  expect(box().value).toBe("look at @docs/plan.md ");
  await type("@notes");
  expect(labels()).toEqual(["notes.txt", "my notes.txt"]);
  await press("ArrowDown");
  await press("Tab");
  expect(box().value).toBe('@"my notes.txt" ');
  expect(send).not.toHaveBeenCalled();
});

it("the up arrow brings back what the person said before, and the down arrow returns to an empty box", async () => {
  const said = (index: number, content: string): ExternalAgentStep => ({ index, role: "user", summary: content, content });
  await show("antigravity", "idle", [said(1, "first"), { index: 2, role: "assistant", summary: "ok", content: "ok" }, said(3, "second\nline")]);
  await press("ArrowUp");
  expect(box().value).toBe("second\nline");
  await press("ArrowUp");
  expect(box().value).toBe("first");
  await press("ArrowUp");
  expect(box().value).toBe("first");
  await press("ArrowDown");
  await press("ArrowDown");
  expect(box().value).toBe("");
  await type("half written");
  await press("ArrowUp");
  expect(box().value).toBe("half written");
});

it("sends with the key the app's settings say", async () => {
  await show("claude");
  setSendKey("mod-enter");
  try {
    await type("hello");
    await press("Enter");
    expect(send).not.toHaveBeenCalled();
    await press("Enter", { ctrlKey: true });
    expect(send.mock.calls.map(([text]) => text)).toEqual(["hello"]);
  } finally {
    setSendKey("enter");
  }
});
