import {
  useCallback, useEffect, useMemo, useRef, useState,
  type DragEvent as ReactDragEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode,
} from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm, type IBufferLine, type ILinkHandler } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  CheckSquare, ClipboardPaste, Columns2, Copy, Eraser, Maximize2, MessageSquareText, Minimize2, Minus,
  MoreHorizontal, Pencil, Rows2, Square, Terminal as TerminalIcon, Trash2, X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { shortenAgentHomePath } from "@/lib/external-agents-store";
import { endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { activeLocale, t } from "@/lib/i18n";
import { api } from "@/state/store";
import { externalAgentMachineName, type ExternalAgentPasteImageResult, type ExternalAgentRecord } from "../../../shared/external-agents";
import { findTerminalFileLinks, openFileReferenceOnClick, useWorkspaceFileContext, type TerminalRowText } from "./UniversalFilePreview";
import { buildSkinXtermTheme, terminalDisplayColors } from "./xterm-skin-theme";

export interface HerdrTerminalPaneProps {
  agent: ExternalAgentRecord;
  focused: boolean;
  zoomed?: boolean;
  canSplit?: boolean;
  brandIcon?: ReactNode;
  statusIndicator?: ReactNode;
  onFocus: () => void;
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

export function stripBracketedPasteWrapper(raw: string): string {
  return String(raw ?? "")
    .replaceAll(`${ESC_CHAR}[200~`, "")
    .replaceAll(`${ESC_CHAR}[201~`, "");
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

async function pasteImageBlobIntoTerminal(
  term: XTerm,
  agentId: string,
  blob: Blob,
  fileName: string | undefined,
  onToast: (next: TerminalToastState) => void,
): Promise<void> {
  onToast("uploading");
  try {
    const buffer = await blob.arrayBuffer();
    const dataBase64 = encodeBytesToBase64(new Uint8Array(buffer));
    const mimeType = normalizeImageMimeType(blob.type, fileName);
    const res = await api<ExternalAgentPasteImageResult>(
      `/api/external-agents/${encodeURIComponent(agentId)}/paste-image`,
      {
        method: "POST",
        body: JSON.stringify({
          mimeType,
          dataBase64,
          ...(fileName ? { fileName } : {}),
        }),
      },
    );
    const staged = formatStagedTerminalPaste(res);
    if (staged) {
      term.focus();
      term.paste(staged);
      onToast("image-ok");
    } else {
      onToast("image-err");
    }
  } catch {
    onToast("image-err");
  }
}

async function pasteClipboardIntoTerminal(
  term: XTerm,
  agentId: string,
  onToast: (next: TerminalToastState) => void,
): Promise<void> {
  try {
    if (typeof navigator.clipboard?.read === "function") {
      const items = await navigator.clipboard.read();
      const matched = extractClipboardImageItem(items);
      if (matched && typeof matched.item.getType === "function") {
        const blob = await matched.item.getType(matched.mimeType);
        await pasteImageBlobIntoTerminal(term, agentId, blob, undefined, onToast);
        return;
      }
    }
  } catch { /* fall through to readText */ }

  try {
    const text = await navigator.clipboard?.readText?.();
    if (text) term.paste(text);
  } catch { /* clipboard read unavailable */ }
}

export function HerdrTerminalPane({
  agent, focused, zoomed = false, canSplit = true, brandIcon, statusIndicator,
  onFocus, onSplitRight, onSplitDown, onToggleZoom, onToggleViewMode, onRename, onClosePane, onMinimize,
}: HerdrTerminalPaneProps) {
  const xtermHostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pendingInputsRef = useRef<string[]>([]);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(agent.title);
  const [toastState, setToastState] = useState<TerminalToastState>(null);
  const [dragOverImage, setDragOverImage] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<TerminalContextMenuState | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [exited, setExited] = useState(false);
  const { onOpenInWorkbench } = useWorkspaceFileContext();

  const callbacksRef = useRef({ onSplitRight, onSplitDown, onToggleZoom, onClosePane });
  callbacksRef.current = { onSplitRight, onSplitDown, onToggleZoom, onClosePane };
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
    const host = xtermHostRef.current;
    if (!host) return;

    const term = new XTerm({
      allowProposedApi: false, convertEol: false, cursorBlink: true, cursorStyle: "block",
      fontFamily: '"Geist Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 13, lineHeight: 1.32, scrollback: 3000, theme: buildSkinXtermTheme(),
      linkHandler: terminalLinks((path, event) => {
        const { cwd, machine, onOpenInWorkbench } = agentContextRef.current;
        void openFileReferenceOnClick(path, { enabled: true, cwd, machine, onOpenInWorkbench }, event);
      }),
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);
    termRef.current = term;

    try { fitAddon.fit(); } catch { /* zero-size guard */ }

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
      if (!imageFile) return;
      ev.preventDefault();
      ev.stopPropagation();
      void pasteImageBlobIntoTerminal(term, agent.id, imageFile, imageFile.name || undefined, flashToast);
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
        if (k === "v") { ev.preventDefault(); void pasteClipboardIntoTerminal(term, agent.id, flashToast); return false; }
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
        if (k === "v") { ev.preventDefault(); void pasteClipboardIntoTerminal(term, agent.id, flashToast); return false; }
      }
      return true;
    });

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let receivedStreamData = false;
    // The bridge attaches the terminal after the socket opens; input before its `ready` waits here.
    let attached = false;
    let exitedByBridge = false;

    const sendWsJson = (payload: Record<string, unknown>) => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) { sock.send(JSON.stringify(payload)); return true; }
      return false;
    };

    const postFallbackKeys = (raw: string) => {
      const cleanData = stripBracketedPasteWrapper(raw);
      if (!cleanData) return;
      void api(`/api/external-agents/${encodeURIComponent(agent.id)}/keys`, {
        method: "POST", background: true, body: JSON.stringify({ keys: [cleanData] }),
      }).catch(() => {});
    };

    const dataSub = term.onData((data) => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN && attached) { sock.send(JSON.stringify({ type: "input", data })); return; }
      if (sock && (sock.readyState === WebSocket.CONNECTING || sock.readyState === WebSocket.OPEN)) {
        pendingInputsRef.current.push(data);
        return;
      }
      postFallbackKeys(data);
    });

    const connectStream = () => {
      if (disposed) return;
      const cols = Math.max(40, term.cols || 100);
      const rows = Math.max(12, term.rows || 30);
      const query = new URLSearchParams({ cols: String(cols), rows: String(rows), ...terminalDisplayColors(term.options.theme ?? {}) });
      const ws = new WebSocket(buildPtySocketUrl(`/api/external-agents/${encodeURIComponent(agent.id)}/pty-stream?${query}`));
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      attached = false;

      ws.addEventListener("open", () => {
        if (disposed) { ws.close(); return; }
        try { fitAddon.fit(); ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows })); } catch { /* ignore */ }
      });

      ws.addEventListener("message", (ev) => {
        if (disposed) return;
        if (ev.data instanceof ArrayBuffer) { receivedStreamData = true; term.write(new Uint8Array(ev.data)); return; }
        if (typeof ev.data === "string") {
          try {
            const msg = JSON.parse(ev.data) as { type?: string; data?: string; message?: string };
            if (msg.type === "data" && typeof msg.data === "string") { receivedStreamData = true; term.write(msg.data); }
            else if (msg.type === "ready") {
              attached = true;
              setReconnecting(false);
              setAttachError(null);
              for (const chunk of pendingInputsRef.current.splice(0)) ws.send(JSON.stringify({ type: "input", data: chunk }));
            } else if (msg.type === "error") setAttachError(msg.message ?? null);
            else if (msg.type === "exit") { exitedByBridge = true; setExited(true); }
          } catch { receivedStreamData = true; term.write(ev.data); }
        }
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        if (exitedByBridge) { pendingInputsRef.current = []; return; }
        if (pendingInputsRef.current.length > 0) {
          for (const chunk of pendingInputsRef.current.splice(0)) postFallbackKeys(chunk);
        }
        if (!receivedStreamData) {
          void api<{ screenText?: string }>(`/api/external-agents/${encodeURIComponent(agent.id)}/screen`, { background: true })
            .then((res) => {
              if (!disposed && !receivedStreamData && res?.screenText) { term.clear(); term.write(res.screenText.replace(/\r?\n/g, "\r\n")); }
            })
            .catch(() => {});
        }
        setReconnecting(true);
        reconnectTimer = setTimeout(connectStream, 2_500);
      });
    };

    setExited(false);
    setAttachError(null);
    connectStream();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            if (disposed) return;
            try {
              fitAddon.fit();
              if (!sendWsJson({ type: "resize", cols: term.cols, rows: term.rows })) {
                void api(`/api/external-agents/${encodeURIComponent(agent.id)}/resize`, {
                  method: "POST", background: true, body: JSON.stringify({ cols: term.cols, rows: term.rows }),
                }).catch(() => {});
              }
            } catch { /* ignore */ }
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
      pendingInputsRef.current = [];
      term.dispose();
      termRef.current = null;
    };
  }, [agent.id, flashCopied, flashToast]);

  useEffect(() => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "focus", focused }));
    if (focused) termRef.current?.focus();
  }, [focused]);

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
        void pasteClipboardIntoTerminal(term, agent.id, flashToast);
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
    void (async () => {
      for (const file of files) {
        await pasteImageBlobIntoTerminal(term, agent.id, file, file.name || undefined, flashToast);
      }
    })();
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

  return (
    <div
      data-herdr-pane={agent.id}
      onMouseDown={onFocus}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onContextMenu={(e) => { if (e.shiftKey) handleHeaderContextMenu(e); }}
      className={cn(
        "relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-app transition-shadow duration-[120ms] motion-reduce:transition-none",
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
                className="h-6 min-w-[120px] rounded-md border border-focus bg-inset px-1.5 text-[12px] text-ink focus:outline-none"
              />
            </form>
          ) : (
            <>
              <span className="truncate font-medium text-ink">{agent.title || agent.program}</span>
              {agent.cwd && <span className="hidden truncate text-ink-tertiary sm:inline">{shortenAgentHomePath(agent.cwd) ?? agent.cwd}</span>}
            </>
          )}
          {statusIndicator}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 text-ink-tertiary">
          {onToggleViewMode && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onToggleViewMode(); }}
              aria-label={t("externalAgents.center.steps")} title={t("externalAgents.center.steps")}
              className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <MessageSquareText size={13} aria-hidden="true" />
            </button>
          )}
          {canSplit && onSplitRight && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSplitRight(); }}
              aria-label={t("externalAgents.pane.splitRight")} title={`${t("externalAgents.pane.splitRight")} (Ctrl+Shift+D)`}
              className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <Columns2 size={13} aria-hidden="true" />
            </button>
          )}
          {canSplit && onSplitDown && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSplitDown(); }}
              aria-label={t("externalAgents.pane.splitDown")} title={`${t("externalAgents.pane.splitDown")} (Ctrl+Shift+E)`}
              className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <Rows2 size={13} aria-hidden="true" />
            </button>
          )}
          {onToggleZoom && (
            <button type="button" aria-pressed={zoomed} onClick={(e) => { e.stopPropagation(); onToggleZoom(); }}
              aria-label={t("externalAgents.pane.zoom")} title={`${t("externalAgents.pane.zoom")} (Ctrl+Shift+Z)`}
              className={cn("ui-icon-button size-6 min-h-0 rounded-md p-1", zoomed && "text-ink")}>
              {zoomed ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
            </button>
          )}
          {onMinimize && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onMinimize(); }}
              aria-label={t("window.minimize")} title={t("window.minimize")}
              className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <Minus size={13} aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={(e) => { e.stopPropagation(); setRenameDraft(agent.title || agent.program); setRenaming(true); }}
            aria-label={t("externalAgents.pane.rename")} title={t("externalAgents.pane.rename")}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1">
            <Pencil size={13} aria-hidden="true" />
          </button>
          {onClosePane && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onClosePane(); }}
              aria-label={t("externalAgents.pane.close")} title={`${t("externalAgents.pane.close")} (Ctrl+Shift+X)`}
              className="ui-icon-button size-6 min-h-0 rounded-md p-1 hover:text-danger">
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
          <button
            type="button" aria-label={t("externalAgents.pane.actions")} title={t("externalAgents.pane.actions")}
            onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenuAt(r.right - 220, r.bottom + 4); }}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1"
          >
            <MoreHorizontal size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {(agent.attention === "finished" || exited || reconnecting || attachError) && (
        <div role="status" className="shrink-0 border-b border-hairline/60 bg-warning/10 px-3 py-1 text-[12px] leading-4 text-ink-secondary">
          {agent.attention === "finished" || exited ? t("externalAgents.pane.exited") : attachError ?? t("externalAgents.pane.reconnecting")}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" onContextMenu={handleTerminalContextMenu}>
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
        <div ref={xtermHostRef} className="min-h-0 flex-1 overflow-hidden px-2 py-1.5 tracking-normal [text-spacing-trim:space-all]" />
      </div>

      {ctxMenu && typeof document !== "undefined" && createPortal(
        <div role="menu" data-testid="herdr-terminal-context-menu" style={menuStyle} onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[90] min-w-[232px] rounded-xl border border-hairline bg-card p-1.5 text-[13px] text-ink shadow-lg">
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
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06] disabled:pointer-events-none disabled:opacity-40"
          >
            <Copy size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "复制" : "Copy"}</span>
            <span className="font-mono text-[11px] text-ink-tertiary">ctrl-c</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              const term = termRef.current;
              if (term) {
                term.focus();
                void pasteClipboardIntoTerminal(term, agent.id, flashToast);
              }
            }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <ClipboardPaste size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "粘贴到命令行" : "Paste"}</span>
            <span className="font-mono text-[11px] text-ink-tertiary">ctrl-v</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMenu(); termRef.current?.selectAll(); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <CheckSquare size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "全选" : "Select all"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { closeMenu(); termRef.current?.clear(); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]"
          >
            <Eraser size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{isZh ? "清空屏幕" : "Clear terminal"}</span>
          </button>
          <div className="my-1 border-t border-hairline/60" role="separator" />
          <button type="button" role="menuitem"
            onClick={() => { closeMenu(); setRenameDraft(agent.title || agent.program); setRenaming(true); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]">
            <Pencil size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{t("externalAgents.pane.rename")}</span>
          </button>
          {canSplit && onSplitRight && (
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onSplitRight(); }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]">
              <Columns2 size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1">{t("externalAgents.pane.splitRight")}</span>
              <span className="font-mono text-[11px] text-ink-tertiary">ctrl-shift-d</span>
            </button>
          )}
          {canSplit && onSplitDown && (
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onSplitDown(); }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]">
              <Rows2 size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1">{t("externalAgents.pane.splitDown")}</span>
              <span className="font-mono text-[11px] text-ink-tertiary">ctrl-shift-e</span>
            </button>
          )}
          {onToggleZoom && (
            <button type="button" role="menuitem" onClick={() => { closeMenu(); onToggleZoom(); }}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]">
              <Square size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1">{t("externalAgents.pane.zoom")}</span>
              <span className="font-mono text-[11px] text-ink-tertiary">ctrl-shift-z</span>
            </button>
          )}
          {onClosePane && (
            <>
              <div className="my-1 border-t border-hairline/60" role="separator" />
              <button type="button" role="menuitem" onClick={() => { closeMenu(); onClosePane(); }}
                className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-ink hover:bg-danger/10 hover:text-danger">
                <X size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                <span className="flex-1">{t("externalAgents.pane.close")}</span>
                <span className="font-mono text-[11px] text-ink-tertiary">ctrl-shift-x</span>
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
