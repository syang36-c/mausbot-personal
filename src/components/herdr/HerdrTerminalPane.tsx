import {
  useCallback, useEffect, useMemo, useRef, useState,
  type DragEvent as ReactDragEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode,
} from "react";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal as XTerm, type IBufferLine, type ILinkHandler } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  CheckSquare, ClipboardPaste, Columns2, Copy, Eraser, Maximize2, MessageSquareText, Minimize2, Minus,
  MoreHorizontal, Pencil, Rows2, Terminal as TerminalIcon, Trash2,
} from "lucide-react";
import { createPortal } from "react-dom";
import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { shortenAgentHomePath } from "@/lib/external-agents-store";
import { endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { activeLocale, t } from "@/lib/i18n";
import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { externalAgentMachineName, type ExternalAgentPasteImageResult, type ExternalAgentRecord } from "../../../shared/external-agents";
import { findTerminalFileLinks, openFileReferenceOnClick, useWorkspaceFileContext, type TerminalRowText } from "./UniversalFilePreview";
import { buildSkinXtermTheme, terminalDisplayColors } from "./xterm-skin-theme";

export interface HerdrTerminalPaneProps {
  agent: ExternalAgentRecord;
  /** The terminal's name as its space lists it. */
  title: string;
  focused: boolean;
  focusRequest?: number;
  onPendingInput?: (pending: boolean) => void;
  zoomed?: boolean;
  canSplit?: boolean;
  brandIcon?: ReactNode;
  statusIndicator?: ReactNode;
  onFocus: () => void;
  onMinimumSize?: (size: { width: number; height: number }) => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onToggleZoom?: () => void;
  /** Shows the pane as conversation steps; absent where the program's steps cannot be read. */
  onToggleViewMode?: () => void;
  onRename?: (nextTitle: string) => Promise<void> | void;
  onClosePane?: () => void;
  /** Takes the pane off the stage and leaves its terminal running. */
  onMinimize?: () => void;
}

const FONT_FAMILY = '"Geist Mono Variable", "Herdr CJK", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FONT_SIZE = 13;
const MIN_COLS = 20;
const MIN_ROWS = 8;
// xterm 6 FitAddon reserves 14px for the scrollbar when scrollback is enabled.
const SCROLLBAR_WIDTH = 14;

let acceleratedWebgl: boolean | undefined;

function hasAcceleratedWebgl2(): boolean {
  if (acceleratedWebgl !== undefined) return acceleratedWebgl;
  acceleratedWebgl = false;
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  if (!gl) return false;
  try {
    // Chromium 158 can accept failIfMajorPerformanceCaveat on SwiftShader.
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    acceleratedWebgl = !info || !gl.getParameter(info.UNMASKED_RENDERER_WEBGL).includes("SwiftShader");
    return acceleratedWebgl;
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

type TerminalToastState = "copied" | "image-ok" | "image-err" | "uploading" | null;

/** The row's text with the cell of each character; the cell after a wide character holds nothing and is skipped. */
export function readTerminalRow(line: IBufferLine | undefined): TerminalRowText {
  let text = "";
  const cells: number[] = [];
  for (let x = 0; line && x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || " ";
    for (let i = 0; i < chars.length; i++) { text += chars[i]; cells.push(x); }
  }
  const end = text.trimEnd().length;
  return { text: text.slice(0, end), cells: cells.slice(0, end) };
}

function buildPtySocketUrl(path: string): string {
  const websocket = new URL(path, window.location.href);
  websocket.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return websocket.href;
}

export interface TerminalContextMenuState {
  x: number;
  y: number;
  selectedText: string;
}

export function resolveTerminalContextMenuState(
  clientX: number,
  clientY: number,
  selectedText: string,
  viewport = { width: 1200, height: 800 },
): TerminalContextMenuState {
  const x = Math.min(clientX, viewport.width - 248);
  const y = Math.min(clientY, viewport.height - 340);
  return { x: Math.max(8, x), y: Math.max(8, y), selectedText };
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 8_192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function extractClipboardImageItem<T extends { types?: readonly string[]; type?: string }>(
  items: Iterable<T> | ArrayLike<T> | null | undefined,
): { item: T; mimeType: string } | null {
  if (!items) return null;
  const list = Array.from(items);
  for (const item of list) {
    if (Array.isArray(item.types) || (item.types && typeof item.types[Symbol.iterator] === "function")) {
      const matched = Array.from(item.types).find((tp) => tp.toLowerCase().startsWith("image/"));
      if (matched) return { item, mimeType: matched };
    }
    if (typeof item.type === "string" && item.type.toLowerCase().startsWith("image/")) {
      return { item, mimeType: item.type };
    }
  }
  return null;
}

export function formatStagedTerminalPaste(
  res: { shellText?: string; path?: string } | null | undefined,
): string | null {
  if (typeof res?.shellText === "string" && res.shellText.length > 0) return res.shellText;
  if (typeof res?.path === "string" && res.path.trim().length > 0) return `${res.path.trim()} `;
  return null;
}

const ESC_CHAR = String.fromCharCode(0x1b);

/**
 * xterm.js sends a plain Enter for Ctrl+Enter, so Claude Code cannot tell "send the queued message now" from Enter.
 * Its pane gets the CSI u form kitty sends; other programs keep xterm's Enter (a shell would print the sequence).
 */
/**
 * A link a program prints (OSC 8): a web address opens in the system browser, a `file:` one (Antigravity marks each path
 * it prints so) opens as a path the pane recognised would. xterm's own handler asks, then opens a blank window the app
 * refuses, and without `allowNonHttpProtocols` it drops `file:` links while still drawing them underlined.
 */
export function terminalLinks(openFile: (path: string, event: MouseEvent) => void): ILinkHandler {
  return {
    allowNonHttpProtocols: true,
    activate: (event, uri) => {
      const path = fileUriPath(uri);
      if (path) openFile(path, event);
      else if (/^https?:/i.test(uri)) void openExternalLink(uri).catch(() => {});
    },
  };
}

/** `file:///home/a/b.md` → `/home/a/b.md`, `file:///C:/a/b.md` → `C:/a/b.md`; null for any other link. */
export function fileUriPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:") return null;
    const path = decodeURIComponent(url.pathname);
    return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
  } catch {
    return null;
  }
}

export function ctrlEnterSequence(program: string): string | null {
  return program === "claude" ? `${ESC_CHAR}[13;5u` : null;
}

/** A full-width horizontal rule, as a CLI draws above and below its input box (`────`, `╭──╮`, `╰──╯`). */
function isRuleLine(line: string, cols: number): boolean {
  const body = line.trim().replace(/^[╭╰┌└]/, "").replace(/[╮╯┐┘]$/, "");
  return body.length >= Math.max(8, cols * 0.5) && /^[─━═]+$/.test(body);
}

/**
 * Best effort: the screen rows of a CLI's input box, read as the rows between the two lowest rules on screen
 * (Claude Code's prompt). Null when the screen shows no such pair, as for a CLI that draws its input otherwise.
 */
export function guessInputBoxRows(lines: readonly string[], cols: number): { top: number; bottom: number } | null {
  let bottom = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!isRuleLine(lines[i] ?? "", cols)) continue;
    if (bottom < 0) { bottom = i; continue; }
    return i + 1 <= bottom - 1 ? { top: i + 1, bottom: bottom - 1 } : null;
  }
  return null;
}

function normalizeImageMimeType(rawType: string | undefined, fileName?: string): string {
  const lower = String(rawType ?? "").trim().toLowerCase();
  if (lower === "image/png" || lower === "image/jpeg" || lower === "image/webp" || lower === "image/gif") return lower;
  const nameLower = String(fileName ?? "").trim().toLowerCase();
  if (nameLower.endsWith(".jpg") || nameLower.endsWith(".jpeg")) return "image/jpeg";
  if (nameLower.endsWith(".webp")) return "image/webp";
  if (nameLower.endsWith(".gif")) return "image/gif";
  return "image/png";
}

async function readTerminalClipboard(): Promise<string | Blob> {
  try {
    if (typeof navigator.clipboard?.read === "function") {
      const matched = extractClipboardImageItem(await navigator.clipboard.read());
      if (matched) return await matched.item.getType(matched.mimeType);
    }
  } catch { /* fall through to readText */ }
  return navigator.clipboard.readText();
}

export function HerdrTerminalPane({
  agent, title, focused, focusRequest, onPendingInput, zoomed = false, canSplit = true, brandIcon, statusIndicator,
  onFocus, onMinimumSize, onSplitRight, onSplitDown, onToggleZoom, onToggleViewMode, onRename, onClosePane, onMinimize,
}: HerdrTerminalPaneProps) {
  const dispatch = useStoreDispatch();
  const pasteRef = useRef<((source?: string | Blob) => void) | null>(null);
  const cancelInputRef = useRef<(() => void) | null>(null);
  const xtermHostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(agent.title);
  const [toastState, setToastState] = useState<TerminalToastState>(null);
  const [dragOverImage, setDragOverImage] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<TerminalContextMenuState | null>(null);
  const [connection, setConnection] = useState<"live" | "reconnecting" | "exited">("live");
  const [attachError, setAttachError] = useState<string | null>(null);
  const finished = agent.attention === "finished";
  const { onOpenInWorkbench } = useWorkspaceFileContext();

  const callbacks = { onSplitRight: canSplit && onSplitRight, onSplitDown: canSplit && onSplitDown, onToggleZoom, onClosePane, onMinimumSize, focused, finished, onPendingInput, dispatch, name: agent.title || agent.id };
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const agentContext = { cwd: agent.cwd, machine: externalAgentMachineName(agent), program: agent.program, onOpenInWorkbench };
  const agentContextRef = useRef(agentContext);
  agentContextRef.current = agentContext;

  const flashToast = useCallback((next: TerminalToastState) => {
    setToastState(next);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (next && next !== "uploading") {
      toastTimerRef.current = setTimeout(() => setToastState(null), 1_600);
    }
  }, []);

  const flashCopied = useCallback(() => flashToast("copied"), [flashToast]);

  const closeMenu = useCallback(() => setCtxMenu(null), []);
  const openMenuAt = useCallback((clientX: number, clientY: number) => {
    onFocus();
    const sel = termRef.current?.getSelection() ?? "";
    const viewport = typeof window !== "undefined"
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1200, height: 800 };
    setCtxMenu(resolveTerminalContextMenuState(clientX, clientY, sel, viewport));
  }, [onFocus]);

  useEffect(() => {
    if (!ctxMenu) return;
    const onPointerDown = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCtxMenu(null); };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onPointerDown); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);

  useEffect(() => {
    void Promise.allSettled([
      document.fonts.load(`${FONT_SIZE}px ${FONT_FAMILY}`, "W中，"),
      document.fonts.load(`bold ${FONT_SIZE}px ${FONT_FAMILY}`, "W中，"),
    ]).then(() => document.fonts.ready).then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    const host = xtermHostRef.current;
    if (!host || !fontsReady) return;

    const term = new XTerm({
      allowProposedApi: true, convertEol: false, cursorBlink: true, cursorStyle: "block",
      fontFamily: FONT_FAMILY, fontSize: FONT_SIZE, lineHeight: 1.32, scrollback: 3000, theme: buildSkinXtermTheme(),
      disableStdin: callbacksRef.current.finished,
      linkHandler: terminalLinks((path, event) => {
        const { cwd, machine, onOpenInWorkbench } = agentContextRef.current;
        void openFileReferenceOnClick(path, { enabled: true, cwd, machine, onOpenInWorkbench }, event);
      }),
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.open(host);
    termRef.current = term;

    const screen = host.querySelector<HTMLElement>(".xterm-screen");
    const pane = host.closest<HTMLElement>("[data-herdr-pane]");
    const measureMinimum = () => {
      if (!screen?.offsetWidth || !screen.offsetHeight || !pane) return;
      const chrome = pane.offsetHeight + Math.max(0, pane.scrollHeight - pane.clientHeight) - host.offsetHeight;
      callbacksRef.current.onMinimumSize?.({
        width: Math.ceil(screen.offsetWidth / term.cols * MIN_COLS + SCROLLBAR_WIDTH + pane.offsetWidth - host.offsetWidth),
        height: Math.ceil(screen.offsetHeight / term.rows * MIN_ROWS + chrome),
      });
    };
    const fit = () => {
      if (host.offsetWidth && host.offsetHeight) {
        const size = fitAddon.proposeDimensions();
        if (size && Number.isFinite(size.cols) && Number.isFinite(size.rows)) {
          term.resize(Math.max(MIN_COLS, Math.min(500, size.cols)), Math.max(MIN_ROWS, Math.min(300, size.rows)));
        }
      }
      measureMinimum();
      const socket = wsRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      }
    };
    let webgl: WebglAddon | undefined;
    try {
      if (hasAcceleratedWebgl2()) {
        webgl = new WebglAddon();
        term.loadAddon(webgl);
        webgl.onContextLoss(() => {
          webgl?.dispose();
          fit();
        });
      }
    } catch {
      webgl?.dispose();
    }
    fit();

    const selectionSub = term.onSelectionChange(() => {
      const sel = term.getSelection();
      if (sel) void copyText(sel).then((res) => { if (res === "copied") flashCopied(); });
    });

    const linkProviderSub = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const buffer = term.buffer.active;
        // Three rows either side, so a path a CLI wrapped across rows is read whole.
        const base = Math.max(0, bufferLineNumber - 1 - 3);
        const rows = Array.from({ length: 7 }, (_, i) => readTerminalRow(buffer.getLine(base + i)));
        const ctx = { cwd: agentContextRef.current.cwd, machine: agentContextRef.current.machine };
        void findTerminalFileLinks(rows, bufferLineNumber - 1 - base, term.cols, ctx).then((links) => {
          callback(links.length === 0 ? undefined : links.map((m) => ({
            range: { start: { x: m.start.x, y: base + m.start.row + 1 }, end: { x: m.end.x, y: base + m.end.row + 1 } },
            text: m.text,
            activate(event, text) {
              event.preventDefault();
              const { cwd, machine, onOpenInWorkbench } = agentContextRef.current;
              void openFileReferenceOnClick(text, { enabled: true, cwd, machine, onOpenInWorkbench }, event);
            },
          })));
        });
      },
    });

    const onPasteCapture = (ev: ClipboardEvent) => {
      const data = ev.clipboardData;
      if (!data) return;
      let imageFile: File | null = null;
      const itemMatch = extractClipboardImageItem(data.items);
      if (itemMatch && typeof itemMatch.item.getAsFile === "function") {
        imageFile = itemMatch.item.getAsFile();
      }
      if (!imageFile && data.files?.length) {
        const fileMatch = extractClipboardImageItem(data.files);
        if (fileMatch) imageFile = fileMatch.item;
      }
      const source = imageFile ?? data.getData("text/plain");
      if (!source) return;
      ev.preventDefault();
      ev.stopPropagation();
      pasteRef.current?.(source);
    };
    host.addEventListener("paste", onPasteCapture, true);
    // A CLI with mouse reporting on (Claude Code) pastes on a right-button press: keep those presses from it,
    // so right-click does what the pane decides (see handleTerminalContextMenu).
    const holdRightButton = (ev: MouseEvent) => { if (ev.button === 2) ev.stopPropagation(); };
    host.addEventListener("mousedown", holdRightButton, true);
    host.addEventListener("mouseup", holdRightButton, true);

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown") return true;
      const k = ev.key.toLowerCase();

      if (ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey) {
        if (k === "d" && callbacksRef.current.onSplitRight) { ev.preventDefault(); callbacksRef.current.onSplitRight(); return false; }
        if (k === "e" && callbacksRef.current.onSplitDown) { ev.preventDefault(); callbacksRef.current.onSplitDown(); return false; }
        if (k === "z" && callbacksRef.current.onToggleZoom) { ev.preventDefault(); callbacksRef.current.onToggleZoom(); return false; }
        if (k === "x" && callbacksRef.current.onClosePane) { ev.preventDefault(); callbacksRef.current.onClosePane(); return false; }
        if (k === "c") {
          const sel = term.getSelection();
          if (sel) { void copyText(sel); flashCopied(); }
          ev.preventDefault();
          return false;
        }
        if (k === "v") { ev.preventDefault(); pasteRef.current?.(); return false; }
      }

      if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) {
        const ctrlEnter = ev.key === "Enter" ? ctrlEnterSequence(agentContextRef.current.program) : null;
        if (ctrlEnter) { ev.preventDefault(); term.input(ctrlEnter, true); return false; }
        if (k === "c" && term.hasSelection()) {
          void copyText(term.getSelection());
          term.clearSelection();
          flashCopied();
          ev.preventDefault();
          return false;
        }
        if (k === "v") { ev.preventDefault(); pasteRef.current?.(); return false; }
      }
      return true;
    });

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let receivedStreamData = false;
    let exited = false;
    let ready = false;
    let pasting = false;
    let pending = false;
    let uploads = new AbortController();
    type Paste = { text?: string; image?: boolean };
    const queue: (string | Paste)[] = [];
    const report = (key: "externalAgents.pane.inputCancelled" | "externalAgents.pane.pasteFailed", name: string) => {
      callbacksRef.current.dispatch({ type: "error", message: t(key, { name }) });
    };
    const cancelInput = () => {
      if (!queue.length) return;
      uploads.abort();
      queue.length = 0;
      pending = false;
      callbacksRef.current.onPendingInput?.(false);
      report("externalAgents.pane.inputCancelled", agent.title || agent.id);
    };
    cancelInputRef.current = cancelInput;
    const send = (data: string) => wsRef.current!.send(JSON.stringify({ type: "input", data }));
    const drain = () => {
      while (queue.length && ready && !term.options.disableStdin && wsRef.current?.readyState === WebSocket.OPEN) {
        const item = queue[0]!;
        if (typeof item === "string") send(item);
        else {
          if (item.text === undefined) break;
          if (item.text) {
            pasting = true;
            try { term.paste(item.text); } finally { pasting = false; }
            if (item.image) flashToast("image-ok");
          }
        }
        queue.shift();
      }
      if (pending === Boolean(queue.length)) return;
      pending = Boolean(queue.length);
      callbacksRef.current.onPendingInput?.(pending);
    };
    const dataSub = term.onData((data) => {
      if (term.options.disableStdin) return;
      if (pasting) { send(data); return; }
      queue.push(data);
      drain();
    });
    pasteRef.current = async source => {
      if (term.options.disableStdin) return;
      if (uploads.signal.aborted) uploads = new AbortController();
      const { signal } = uploads;
      const { name } = callbacksRef.current;
      const paste: Paste = {};
      queue.push(paste);
      drain();
      try {
        const value = source ?? await readTerminalClipboard();
        if (signal.aborted) return;
        if (typeof value === "string") paste.text = value;
        else {
          paste.image = true;
          flashToast("uploading");
          const fileName = value instanceof File ? value.name : undefined;
          const dataBase64 = encodeBytesToBase64(new Uint8Array(await value.arrayBuffer()));
          if (signal.aborted) return;
          const staged = await api<ExternalAgentPasteImageResult>(
            `/api/external-agents/${encodeURIComponent(agent.id)}/paste-image`, {
              method: "POST", signal,
              body: JSON.stringify({ mimeType: normalizeImageMimeType(value.type, fileName), dataBase64, fileName }),
            });
          paste.text = formatStagedTerminalPaste(staged) ?? "";
          if (!paste.text) throw new Error();
        }
      } catch {
        if (signal.aborted) return;
        paste.text = "";
        if (paste.image) flashToast("image-err");
        report("externalAgents.pane.pasteFailed", name);
      }
      if (!signal.aborted) drain();
    };

    const connectStream = () => {
      if (disposed || exited) return;
      const { cols, rows } = term;
      const query = new URLSearchParams({ cols: String(cols), rows: String(rows), ...terminalDisplayColors(term.options.theme ?? {}) });
      const ws = new WebSocket(buildPtySocketUrl(`/api/external-agents/${encodeURIComponent(agent.id)}/pty-stream?${query}`));
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      let writes = 0;
      let attached = false;
      const enableInput = () => {
        if (!attached || writes || disposed || exited || ws !== wsRef.current || ws.readyState !== WebSocket.OPEN) return;
        ready = true;
        setConnection("live");
        setAttachError(null);
        term.options.disableStdin = callbacksRef.current.finished;
        drain();
      };
      const write = (data: string | Uint8Array) => {
        receivedStreamData = true;
        if (ready) { term.write(data); return; }
        writes++;
        term.write(data, () => { writes--; enableInput(); });
      };

      ws.addEventListener("open", () => {
        if (disposed) { ws.close(); return; }
        ws.send(JSON.stringify({ type: "focus", focused: callbacksRef.current.focused }));
        fit();
      });

      ws.addEventListener("message", (ev) => {
        if (disposed || exited || ws !== wsRef.current) return;
        if (ev.data instanceof ArrayBuffer) { write(new Uint8Array(ev.data)); return; }
        if (typeof ev.data === "string") {
          try {
            const msg = JSON.parse(ev.data) as { type?: string; data?: string; message?: string };
            if (msg.type === "data" && typeof msg.data === "string") { write(msg.data); }
            else if (msg.type === "ready") {
              attached = true;
              enableInput();
            } else if (msg.type === "error") {
              term.options.disableStdin = true;
              setAttachError(msg.message ?? null);
            } else if (msg.type === "exit") {
              exited = true;
              cancelInput();
              term.options.disableStdin = true;
              setConnection("exited");
            }
          } catch { write(ev.data); }
        }
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        ready = false;
        if (exited || callbacksRef.current.finished) return;
        term.options.disableStdin = true;
        if (!receivedStreamData) {
          void api<{ screenText?: string }>(`/api/external-agents/${encodeURIComponent(agent.id)}/screen`, { background: true })
            .then((res) => {
              if (!disposed && !receivedStreamData && res?.screenText) { term.clear(); term.write(res.screenText.replace(/\r?\n/g, "\r\n")); }
            })
            .catch(() => {});
        }
        setConnection("reconnecting");
        reconnectTimer = setTimeout(connectStream, 2_500);
      });
    };

    setConnection("live");
    setAttachError(null);
    connectStream();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            if (disposed || exited) return;
            fit();
          }, 90);
        })
      : null;
    resizeObserver?.observe(host);

    const skinObserver = typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => { term.options.theme = buildSkinXtermTheme(); })
      : null;
    if (typeof document !== "undefined") {
      skinObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "class", "style"] });
    }

    return () => {
      disposed = true;
      cancelInput();
      cancelInputRef.current = null;
      pasteRef.current = null;
      host.removeEventListener("paste", onPasteCapture, true);
      host.removeEventListener("mousedown", holdRightButton, true);
      host.removeEventListener("mouseup", holdRightButton, true);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      resizeObserver?.disconnect();
      skinObserver?.disconnect();
      linkProviderSub.dispose();
      selectionSub.dispose();
      dataSub.dispose();
      wsRef.current?.close();
      wsRef.current = null;
      term.options.disableStdin = true;
      term.dispose();
      termRef.current = null;
    };
  }, [agent.id, fontsReady, flashCopied, flashToast]);

  useEffect(() => {
    if (finished) cancelInputRef.current?.();
    if (termRef.current) termRef.current.options.disableStdin = finished || connection !== "live" || !!attachError;
  }, [finished, connection, attachError]);

  useEffect(() => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "focus", focused }));
  }, [focused, agent.id, fontsReady]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused, agent.id, fontsReady, focusRequest]);

  const handleHeaderContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(e.clientX, e.clientY);
  };

  // Right-click pastes only on the CLI's input box; anywhere else it opens the menu.
  const handleTerminalContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const term = termRef.current;
    const screen = term?.element?.querySelector(".xterm-screen");
    if (term && screen) {
      const rect = screen.getBoundingClientRect();
      const row = Math.floor(((e.clientY - rect.top) / rect.height) * term.rows);
      const buffer = term.buffer.active;
      const lines = Array.from({ length: term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "");
      const box = guessInputBoxRows(lines, term.cols);
      if (box && row >= box.top && row <= box.bottom && e.clientX >= rect.left && e.clientX <= rect.right) {
        onFocus();
        term.focus();
        pasteRef.current?.();
        return;
      }
    }
    openMenuAt(e.clientX, e.clientY);
  };

  const handleDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    const hasFiles = Array.from(e.dataTransfer?.types ?? []).includes("Files");
    if (!hasFiles) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dragOverImage) setDragOverImage(true);
  };

  const handleDragLeave = () => {
    if (dragOverImage) setDragOverImage(false);
  };

  const handleDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    setDragOverImage(false);
    const files = Array.from(e.dataTransfer?.files ?? []).filter(
      (f) => f.type.toLowerCase().startsWith("image/") || /\.(?:png|jpe?g|webp|gif)$/i.test(f.name),
    );
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    onFocus();
    const term = termRef.current;
    if (!term) return;
    term.focus();
    for (const file of files) pasteRef.current?.(file);
  };

  const submitRename = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    setRenaming(false);
    if (!trimmed || trimmed === agent.title) return;
    if (onRename) await onRename(trimmed);
    else {
      await api(`/api/external-agents/${encodeURIComponent(agent.id)}/label`, {
        method: "POST", body: JSON.stringify({ title: trimmed }),
      }).catch(() => {});
    }
  };

  const menuStyle = useMemo(() => (ctxMenu ? { left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` } : undefined), [ctxMenu]);
  const isZh = activeLocale().toLowerCase().startsWith("zh");
  const toastLabel =
    toastState === "copied"
      ? (isZh ? "已复制" : t("code.copied"))
      : toastState === "uploading"
        ? (isZh ? "正在粘贴图片…" : "Pasting image…")
        : toastState === "image-ok"
          ? (isZh ? "已粘贴图片" : "Image pasted")
          : toastState === "image-err"
            ? (isZh ? "粘贴图片失败" : "Image paste failed")
            : null;

  const actions = [
    { label: t("externalAgents.center.steps"), icon: MessageSquareText, run: onToggleViewMode },
    { label: t("externalAgents.pane.splitRight"), icon: Columns2, run: callbacks.onSplitRight, shortcut: "D" },
    { label: t("externalAgents.pane.splitDown"), icon: Rows2, run: callbacks.onSplitDown, shortcut: "E" },
    { label: zoomed ? t("window.restore") : t("externalAgents.pane.zoom"), icon: zoomed ? Minimize2 : Maximize2, run: onToggleZoom, shortcut: "Z", pressed: zoomed },
    { label: t("window.minimize"), icon: Minus, run: onMinimize },
    { label: t("externalAgents.pane.rename"), icon: Pencil, run: () => { setRenameDraft(agent.title || agent.program); setRenaming(true); } },
    { label: t("externalAgents.closeTerminal"), icon: Trash2, run: onClosePane, shortcut: "X", danger: true },
  ];

  return (
    <div
      data-herdr-pane={agent.id}
      onMouseDown={onFocus}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onContextMenu={(e) => { if (e.shiftKey) handleHeaderContextMenu(e); }}
      className={cn(
        "@container/terminal relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-app transition-shadow duration-[120ms] motion-reduce:transition-none",
        dragOverImage ? "border-accent ring-2 ring-accent/35" : focused ? "border-focus ring-1 ring-focus/30" : "border-hairline",
      )}
    >
      <div
        onContextMenu={handleHeaderContextMenu}
        draggable={!renaming && agent.source === "herdr" && Boolean(agent.terminalId)}
        onDragStart={(e) => startHerdrPaneDrag(e, agent)}
        onDragEnd={endHerdrPaneDrag}
        className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-hairline/60 bg-app px-3 text-[12px]">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex shrink-0 items-center text-ink-secondary">{brandIcon ?? <TerminalIcon size={13} aria-hidden="true" />}</span>
          {renaming ? (
            <form onSubmit={(e) => void submitRename(e)} className="flex min-w-0 flex-1 items-center gap-1">
              <input
                type="text" dir="auto" autoFocus value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)} onBlur={() => setRenaming(false)}
                aria-label={t("externalAgents.editTitle")}
                className="h-6 min-w-0 flex-1 rounded-md border border-focus bg-inset px-1.5 text-[12px] text-ink focus:outline-none"
              />
            </form>
          ) : (
            <>
              <span dir="auto" title={title} className="truncate font-medium text-ink">{title}</span>
              {agent.cwd && <span className="hidden truncate text-ink-tertiary @lg/terminal:inline">{shortenAgentHomePath(agent.cwd) ?? agent.cwd}</span>}
            </>
          )}
          {statusIndicator}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 text-ink-tertiary">
          <div className="hidden items-center gap-0.5 @sm/terminal:flex">
            {actions.map(({ label, icon: Icon, run, shortcut, pressed, danger }) => run && (
              <button key={label} type="button" aria-pressed={pressed} onClick={(e) => { e.stopPropagation(); run(); }}
                aria-label={label} title={shortcut ? `${label} (Ctrl+Shift+${shortcut})` : label}
                className={cn("ui-icon-button size-6 min-h-0 rounded-md p-1", pressed && "text-ink", danger && "hover:text-danger")}>
                <Icon size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
          <button
            type="button" aria-label={t("externalAgents.pane.actions")} title={t("externalAgents.pane.actions")}
            onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenuAt(r.right - 220, r.bottom + 4); }}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1"
          >
            <MoreHorizontal size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {(finished || connection !== "live" || attachError) && (
        <div role="status" className="shrink-0 border-b border-hairline/60 bg-warning/10 px-3 py-1 text-[12px] leading-4 text-ink-secondary">
          {finished || connection === "exited" ? t("externalAgents.pane.exited") : attachError ?? t("externalAgents.pane.reconnecting")}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-2 py-1.5" onContextMenu={handleTerminalContextMenu}>
        {toastLabel && (
          <span
            role="status"
            aria-live="polite"
            className={cn(
              "pointer-events-none absolute top-2 end-3 z-10 rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-4 ring-1",
              toastState === "image-err" ? "bg-danger/10 text-danger ring-danger/35" : "bg-raised text-ink ring-hairline",
            )}
          >
            {toastLabel}
          </span>
        )}
        <div ref={xtermHostRef} onFocus={focused ? undefined : onFocus} className="min-h-0 flex-1 overflow-hidden tracking-normal [text-spacing-trim:space-all]" />
      </div>

      {ctxMenu && typeof document !== "undefined" && createPortal(
        <div role="menu" data-testid="herdr-terminal-context-menu" style={menuStyle} onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[90] max-h-[calc(100dvh-16px)] min-w-[232px] overflow-y-auto rounded-xl border border-hairline bg-card p-1.5 text-[13px] text-ink shadow-lg">
          <button
            type="button"
            role="menuitem"
            disabled={!ctxMenu.selectedText}
            onClick={() => {
              const sel = ctxMenu.selectedText || termRef.current?.getSelection() || "";
              closeMenu();
              if (sel) {
                void copyText(sel).then((res) => { if (res === "copied") flashCopied(); });
              }
            }}
            className="flex h-7 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06] disabled:pointer-events-none disabled:opacity-40"
          >
            <Copy size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "复制" : "Copy"}</span>
            <span className="font-mono text-[11px] text-ink-tertiary">ctrl-c</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={finished || connection !== "live" || !!attachError}
            onClick={() => {
              closeMenu();
              const term = termRef.current;
              if (term) {
                term.focus();
                pasteRef.current?.();
              }
            }}
            className="flex h-7 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <ClipboardPaste size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "粘贴到命令行" : "Paste"}</span>
            <span className="font-mono text-[11px] text-ink-tertiary">ctrl-v</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMenu(); termRef.current?.selectAll(); }}
            className="flex h-7 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <CheckSquare size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "全选" : "Select all"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMenu(); termRef.current?.clear(); }}
            className="flex h-7 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <Eraser size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "清空屏幕" : "Clear terminal"}</span>
          </button>
          <div className="my-1 border-t border-hairline/60" role="separator" />
          {actions.map(({ label, icon: Icon, run, shortcut, danger }) => run && (
            <button key={label} type="button" role="menuitem" onClick={() => { closeMenu(); run(); }}
              className={cn("flex h-7 w-full items-center gap-2.5 rounded-lg px-2.5 text-start", danger ? "text-danger hover:bg-danger/10" : "hover:bg-ink/[0.06]")}>
              <Icon size={14} className="shrink-0" aria-hidden="true" />
              <span className="flex-1">{label}</span>
              {shortcut && <span className="font-mono text-[11px] text-ink-tertiary">ctrl-shift-{shortcut.toLowerCase()}</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
