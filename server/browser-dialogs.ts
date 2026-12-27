// agent-browser 0.37 answers a page's alert and beforeunload itself, but a confirm or prompt stays open and unseen in its
// headless Chrome, which holds every input to that page until it is answered. A second DevTools client sees and answers
// it; it must enable the Page domain before the dialog opens, since a page blocked by one answers nothing.
import { connectCdp, type Cdp, type CdpListeners } from "./browser-sites.ts";

export interface PageDialog {
  type: "confirm" | "prompt";
  message: string;
  defaultValue: string;
}

/** Only the engine's own Chrome on this machine is ever addressed. */
export function localDevToolsUrl(value: unknown): string | null {
  return typeof value === "string" && /^wss?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/devtools\/browser\/[\w-]+$/u.test(value) ? value : null;
}

const MESSAGE_LIMIT = 2_000;
type Open = { session: string; dialog: PageDialog } | null;

/** Chrome's screencast metadata carries the page's size in the pixels its input takes, whatever the picture's own scale. */
const MEASURE = { format: "jpeg", quality: 1, maxWidth: 64, maxHeight: 64 } as const;
type PageArea = { width: number; height: number };

/** What following the shown tab of an attached Chrome tells its view. */
export interface TabFollow {
  /** The followed tab's size is known, changed, or cannot be known. */
  page(): void;
  /** The followed tab is opening a window. */
  opens(): void;
  /** The followed tab is not in the browser any more; `opener` is the tab that opened it. */
  gone(target: string, opener: string | null): void;
  /** The connection dropped. */
  lost(): void;
}

/**
 * One browser's open page dialog, watched over its own DevTools connection. With `follow`, the browser is one the person
 * runs: only the tab a view shows (`follow`) is attached, never their others. Chrome neither draws a tab behind another nor
 * answers mouse input to it, so that tab is kept as if in front; and it is measured, since agent-browser 0.36 reports
 * 1280x720 for every page of an attached Chrome.
 */
export class DialogWatch {
  readonly #onChange: (dialog: PageDialog | null) => void;
  readonly #follow?: TabFollow;
  /** Undefined until the view knows its tab. */
  #target: string | null | undefined;
  #opener: string | null = null;
  #page: PageArea | "measuring" | null = null;
  #cdp: Cdp | null = null;
  #open: Open = null;
  #waiters = new Set<() => void>();
  #closed = false;
  #opened = 0;
  /** Each attached page's session on this connection, by target id. */
  #pages = new Map<string, string>();

  constructor(onChange: (dialog: PageDialog | null) => void, follow?: TabFollow) {
    this.#onChange = onChange;
    this.#follow = follow;
    if (follow) this.#page = "measuring";
  }

  /** The followed tab's size; null when it is not known this way. */
  get page(): PageArea | "measuring" | null { return this.#page; }
  /** The tab that opened the followed one. */
  get opener(): string | null { return this.#opener; }

  get dialog(): PageDialog | null { return this.#open?.dialog ?? null; }
  get closed(): boolean { return this.#closed; }
  /** How many dialogs have opened since the watch began. */
  get opened(): number { return this.#opened; }

  async start(url: string, connect: (url: string, timeoutMs: number, listeners: CdpListeners) => Promise<Cdp> = connectCdp): Promise<void> {
    const cdp = await connect(url, 10_000, {
      event: ({ method, params, sessionId }) => {
        const target = params?.targetInfo as { type?: unknown; targetId?: unknown; openerId?: unknown } | undefined;
        if (method === "Target.attachedToTarget" && target?.type === "page" && typeof params?.sessionId === "string") {
          if (typeof target.targetId === "string") this.#pages.set(target.targetId, params.sessionId);
          void cdp.send("Page.enable", {}, params.sessionId).catch(() => undefined);
          if (this.#follow) {
            if (target.targetId === this.#target) this.#opener = typeof target.openerId === "string" ? target.openerId : null;
            void cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, params.sessionId).catch(() => undefined);
            void cdp.send("Page.startScreencast", MEASURE, params.sessionId).catch(() => this.#measured(null));
          }
        } else if (method === "Page.windowOpen") {
          this.#follow?.opens();
        } else if (method === "Page.frameResized" && this.#follow) {
          void cdp.send("Page.startScreencast", MEASURE, sessionId).catch(() => undefined);
        } else if (method === "Page.screencastFrame" && sessionId) {
          void cdp.send("Page.stopScreencast", {}, sessionId).catch(() => undefined);
          const { deviceWidth, deviceHeight } = (params?.metadata ?? {}) as { deviceWidth?: number; deviceHeight?: number };
          if (sessionId === this.#pages.get(this.#target ?? "") && deviceWidth && deviceHeight) this.#measured({ width: Math.round(deviceWidth), height: Math.round(deviceHeight) });
        } else if (method === "Page.javascriptDialogOpening" && sessionId && (params?.type === "confirm" || params?.type === "prompt")) {
          this.#set({ session: sessionId, dialog: {
            type: params.type,
            message: String(params.message ?? "").slice(0, MESSAGE_LIMIT),
            defaultValue: String(params.defaultPrompt ?? "").slice(0, MESSAGE_LIMIT),
          } });
        } else if ((method === "Page.javascriptDialogClosed" || method === "Target.detachedFromTarget") && this.#open && (sessionId ?? params?.sessionId) === this.#open.session) {
          this.#set(null);
        }
        if (method === "Target.detachedFromTarget") for (const [id, session] of this.#pages) if (session === params?.sessionId) {
          this.#pages.delete(id);
          if (id === this.#target) this.#follow?.gone(id, this.#opener);
        }
      },
      closed: () => {
        if (this.#closed) return;
        this.close();
        this.#follow?.lost();
      },
    });
    if (this.#closed) { cdp.close(); return; }
    this.#cdp = cdp;
    if (!this.#follow) await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  }

  /** Attaches to the tab the view shows now, in place of the one before. */
  follow(target: string | null): void {
    const cdp = this.#cdp;
    if (!this.#follow || !cdp || target === this.#target) return;
    const before = this.#pages.get(this.#target ?? "");
    this.#target = target;
    this.#opener = null;
    if (before) void cdp.send("Target.detachFromTarget", { sessionId: before }).catch(() => undefined);
    if (!target) { this.#measured(null); return; }
    this.#page = "measuring";
    void cdp.send("Target.attachToTarget", { targetId: target, flatten: true }).catch(() => {
      if (this.#target !== target) return;
      this.#measured(null);
      if (!this.#closed) this.#follow?.gone(target, null);
    });
  }

  #measured(page: PageArea | null): void {
    this.#page = page;
    this.#follow?.page();
  }

  #set(open: Open): void {
    if (open === null && this.#open === null) return;
    if (open) this.#opened += 1;
    this.#open = open;
    if (!open) { for (const done of this.#waiters) done(); this.#waiters.clear(); }
    this.#onChange(open?.dialog ?? null);
  }

  /** False when there was no dialog to answer, or the browser did not take the answer. */
  async answer(accept: boolean, promptText?: string): Promise<boolean> {
    const open = this.#open;
    if (!open || !this.#cdp) return false;
    try {
      await this.#cdp.send("Page.handleJavaScriptDialog", { accept, ...(promptText !== undefined && open.dialog.type === "prompt" ? { promptText } : {}) }, open.session);
    } catch { return false; }
    if (this.#open === open) this.#set(null);
    return true;
  }

  /** Sends a command to the page of `targetId` on this connection; null when that page is not attached to it. */
  async toPage(targetId: string, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown> | null> {
    const session = this.#pages.get(targetId);
    if (!session || !this.#cdp) return null;
    return this.#cdp.send(method, params, session);
  }

  /** Resolves once no dialog is open, the watch stops, or `signal` aborts. */
  settled(signal?: AbortSignal): Promise<void> {
    if (!this.#open || this.#closed || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { this.#waiters.delete(done); signal?.removeEventListener("abort", done); resolve(); };
      this.#waiters.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cdp?.close();
    this.#cdp = null;
    this.#set(null);
    // A size once measured outlives the connection: the next one measures again.
    if (this.#page === "measuring") this.#measured(null);
  }
}
