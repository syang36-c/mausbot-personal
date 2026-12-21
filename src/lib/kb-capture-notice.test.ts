// @vitest-environment happy-dom
// The notice text for a finished capture, its delivery on each route a notification can take, and the real provider
// receiving a `kb.capture` frame from its live stream.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { WireKbCapture } from "../../shared/kb-capture";
import type { AppState } from "@/state/store";
import { captureNotice, showCaptureNotification } from "./kb-capture-notice";

const done: WireKbCapture = { id: "c1", state: "done", title: "周末露营清单", source: "shortcut", at: 1, botId: "scout", threadId: "t1", added: 2, updated: 1 };
const failed: WireKbCapture = { id: "c1", state: "failed", title: "周末露营清单", source: "shortcut", at: 1, reason: "unfinished", error: "没有找到这次收录的提交：**尚未收录。**" };

describe("captureNotice", () => {
  it("names the saved page and how many pages changed", () => {
    expect(captureNotice(done)).toEqual({ title: "Saved “周末露营清单”", body: "2 new, 1 updated" });
  });
  it("says the backup failed after the counts, without the raw error", () => {
    expect(captureNotice({ ...done, added: 1, updated: 2, backupError: "fatal: '/mnt/c/x'" })).toEqual({ title: "Saved “周末露营清单”", body: "1 new, 2 updated · Saved on this computer; couldn't back up to GitHub" });
  });
  it("gives a failure a fixed line by its reason, never the steward's words", () => {
    expect(captureNotice(failed)?.body).toBe("The bot didn't finish adding this");
    expect(captureNotice({ ...failed, reason: "error" })?.body).toBe("Couldn't add this");
    expect(captureNotice({ ...failed, reason: undefined })?.body).toBe("Couldn't add this");
    expect(captureNotice({ ...failed, reason: "no-steward" })?.body).toBe("Set up a knowledge-base bot first");
  });
  it("names the saved page rather than the link's host when there is one", () => {
    expect(captureNotice({ ...done, title: "www.xiaohongshu.com", page: "wiki/周末露营清单.md" })?.title).toBe("Saved “周末露营清单”");
    expect(captureNotice({ ...done, title: "www.xiaohongshu.com" })?.title).toBe("Saved “www.xiaohongshu.com”");
  });
  it("stays quiet until a capture ends, and copes with an empty title", () => {
    expect(captureNotice({ ...done, state: "queued" })).toBeNull();
    expect(captureNotice({ ...done, state: "running" })).toBeNull();
    expect(captureNotice({ ...done, title: "" })?.title).toBe("Saved “”");
  });
});

class FakeNotification {
  static permission = "granted";
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close() {}
  constructor(readonly title: string, readonly options?: NotificationOptions) { FakeNotification.shown.push(this); }
}

describe("delivering a capture notice", () => {
  const routes = {
    "the desktop shows it": () => ({ show: vi.fn(async () => true) }),
    "the desktop shows nothing": () => ({ show: vi.fn(async () => false) }),
    "the desktop refuses": () => ({ show: vi.fn(async () => { throw new Error("no"); }) }),
    "there is no desktop bridge": () => undefined,
  };
  for (const [route, bridge] of Object.entries(routes)) {
    for (const [name, capture, target, sent] of [
      ["with a conversation", done, { botId: "scout", threadId: "t1" }, { botId: "scout", threadId: "t1" }],
      ["without one", failed, { capture: { id: "c1", title: "Couldn't save “周末露营清单”", body: "The bot didn't finish adding this" } }, { capture: { id: "c1", title: "Couldn't save “周末露营清单”", body: "The bot didn't finish adding this" } }],
      ["with its saved page", { ...done, page: "wiki/周末露营清单.md" }, { botId: "scout", threadId: "t1", kbPath: "wiki/周末露营清单.md" }, { botId: "scout", threadId: "t1", kbPath: "wiki/周末露营清单.md" }],
      ["done without one", { ...done, botId: undefined, threadId: undefined }, { capture: { id: "c1", title: "Saved “周末露营清单”", body: "2 new, 1 updated" } }, { capture: { id: "c1", title: "Saved “周末露营清单”", body: "2 new, 1 updated" } }],
    ] as const) {
      it(`keeps the click target ${name} when ${route}`, async () => {
        FakeNotification.shown.length = 0;
        const desktop = bridge();
        vi.stubGlobal("Notification", FakeNotification);
        vi.stubGlobal("window", { ogb: desktop ? { desktopNotifications: desktop } : undefined, focus: vi.fn() });
        const onOpen = vi.fn();
        showCaptureNotification(capture, onOpen);
        const byPage = route !== "the desktop shows it";
        if (desktop) expect(desktop.show).toHaveBeenCalledWith(expect.objectContaining({ tag: "kb:c1", ...sent }));
        await vi.waitFor(() => expect(FakeNotification.shown).toHaveLength(byPage ? 1 : 0));
        if (byPage) { FakeNotification.shown[0]!.onclick!(); expect(onOpen).toHaveBeenCalledWith(target); }
        vi.unstubAllGlobals();
      });
    }
  }
});

class FixtureEventSource {
  static opened: FixtureEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string; lastEventId?: string }) => void) | null = null;
  constructor(readonly url: string) { FixtureEventSource.opened.push(this); }
  close() {}
  send(frame: object, id?: string) { this.onmessage?.({ data: JSON.stringify(frame), lastEventId: id }); }
}

describe("the live stream", () => {
  let root: Root;
  let state: AppState;
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
  beforeAll(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    vi.stubGlobal("EventSource", FixtureEventSource);
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ bots: [], groups: [], routines: [], runs: [], webhooks: [], attempts: [], instances: [] }))));
  });
  afterAll(() => vi.unstubAllGlobals());
  afterEach(() => flushSync(() => root.unmount()));

  it("tells the person when a capture ends, and a failure with no conversation shows its error when followed", async () => {
    const { StoreProvider, useStore } = await import("@/state/store");
    FakeNotification.shown.length = 0;
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const Probe = () => { ({ state } = useStore()); return null; };
    flushSync(() => root.render(createElement(StoreProvider, null, createElement(Probe))));
    await settle();
    const stream = FixtureEventSource.opened.at(-1)!;
    stream.send({ kind: "hello", resumed: false, cursor: "run:0" });
    await settle();
    stream.send({ kind: "kb.capture", capture: { ...failed, state: "running" } }, "run:1");
    await settle();
    expect(FakeNotification.shown).toHaveLength(0);
    stream.send({ kind: "kb.capture", capture: failed }, "run:2");
    await settle();
    expect(FakeNotification.shown.map((n) => [n.title, n.options?.body, n.options?.tag])).toEqual([["Couldn't save “周末露营清单”", "The bot didn't finish adding this", "kb:c1"]]);
    FakeNotification.shown[0]!.onclick!();
    await settle();
    expect(state.notice).toEqual({ kind: "note", botName: null, text: "Couldn't save “周末露营清单”: The bot didn't finish adding this" });
  });
});
