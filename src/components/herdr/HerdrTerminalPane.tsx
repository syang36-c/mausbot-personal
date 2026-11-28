import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  Check,
  Columns2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pencil,
  Rows2,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { socketUrl } from "@/lib/desktop-connection";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { buildSkinXtermTheme } from "./xterm-skin-theme";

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
  onToggleViewMode?: () => void;
  onRename?: (nextTitle: string) => Promise<void> | void;
  onClosePane?: () => void;
}

export function HerdrTerminalPane({
  agent,
  focused,
  zoomed = false,
  canSplit = true,
  brandIcon,
  statusIndicator,
  onFocus,
  onSplitRight,
  onSplitDown,
  onToggleZoom,
  onToggleViewMode,
  onRename,
  onClosePane,
}: HerdrTerminalPaneProps) {
  const xtermHostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sendRightClicksRef = useRef(false);

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(agent.title);
  const [sendRightClicks, setSendRightClicks] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  const callbacksRef = useRef({ onSplitRight, onSplitDown, onToggleZoom, onClosePane });
  callbacksRef.current = { onSplitRight, onSplitDown, onToggleZoom, onClosePane };
  sendRightClicksRef.current = sendRightClicks;

  const closeMenu = useCallback(() => setCtxMenu(null), []);

  useEffect(() => {
    if (!ctxMenu) return;
    const onPointerDown = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCtxMenu(null); };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  useEffect(() => {
    const host = xtermHostRef.current;
    if (!host) return;

    const term = new XTerm({
      allowProposedApi: false,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily: '"Geist Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.32,
      scrollback: 3000,
      theme: buildSkinXtermTheme(),
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);
    termRef.current = term;

    try { fitAddon.fit(); } catch { /* initial zero-size guard */ }

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey) {
        const k = ev.key.toLowerCase();
        if (k === "d" && callbacksRef.current.onSplitRight) { ev.preventDefault(); callbacksRef.current.onSplitRight(); return false; }
        if (k === "e" && callbacksRef.current.onSplitDown) { ev.preventDefault(); callbacksRef.current.onSplitDown(); return false; }
        if (k === "z" && callbacksRef.current.onToggleZoom) { ev.preventDefault(); callbacksRef.current.onToggleZoom(); return false; }
        if (k === "x" && callbacksRef.current.onClosePane) { ev.preventDefault(); callbacksRef.current.onClosePane(); return false; }
      }
      return true;
    });

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let receivedStreamData = false;

    const sendWsJson = (payload: Record<string, unknown>) => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify(payload));
        return true;
      }
      return false;
    };

    const dataSub = term.onData((data) => {
      if (!sendWsJson({ type: "input", data })) {
        void api(`/api/external-agents/${encodeURIComponent(agent.id)}/keys`, {
          method: "POST",
          background: true,
          body: JSON.stringify({ keys: [data] }),
        }).catch(() => {});
      }
    });

    const connectStream = () => {
      if (disposed) return;
      const cols = Math.max(40, term.cols || 100);
      const rows = Math.max(12, term.rows || 30);
      const ws = new WebSocket(
        socketUrl(`/api/external-agents/${encodeURIComponent(agent.id)}/pty-stream?cols=${cols}&rows=${rows}`),
      );
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (disposed) { ws.close(); return; }
        try {
          fitAddon.fit();
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        } catch { /* ignore */ }
      });

      ws.addEventListener("message", (ev) => {
        if (disposed) return;
        if (ev.data instanceof ArrayBuffer) {
          receivedStreamData = true;
          term.write(new Uint8Array(ev.data));
          return;
        }
        if (typeof ev.data === "string") {
          try {
            const msg = JSON.parse(ev.data) as { type?: string; data?: string };
            if (msg.type === "data" && typeof msg.data === "string") {
              receivedStreamData = true;
              term.write(msg.data);
            }
          } catch {
            receivedStreamData = true;
            term.write(ev.data);
          }
        }
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        if (!receivedStreamData) {
          void api<{ screenText?: string }>(`/api/external-agents/${encodeURIComponent(agent.id)}/screen`, { background: true })
            .then((res) => {
              if (!disposed && !receivedStreamData && res?.screenText) {
                term.clear();
                term.write(res.screenText.replace(/\r?\n/g, "\r\n"));
              }
            })
            .catch(() => {});
        }
        reconnectTimer = setTimeout(connectStream, 2_500);
      });
    };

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
                  method: "POST",
                  background: true,
                  body: JSON.stringify({ cols: term.cols, rows: term.rows }),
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
      skinObserver?.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-skin", "class", "style"],
      });
    }

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      skinObserver?.disconnect();
      dataSub.dispose();
      wsRef.current?.close();
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
    };
  }, [agent.id]);

  useEffect(() => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify({ type: "focus", focused }));
    }
    if (focused) termRef.current?.focus();
  }, [focused]);

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (sendRightClicksRef.current && !e.shiftKey) return;
    e.preventDefault();
    onFocus();
    const x = Math.min(e.clientX, (typeof window !== "undefined" ? window.innerWidth : 1200) - 250);
    const y = Math.min(e.clientY, (typeof window !== "undefined" ? window.innerHeight : 800) - 240);
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y) });
  };

  const submitRename = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    setRenaming(false);
    if (!trimmed || trimmed === agent.title) return;
    if (onRename) {
      await onRename(trimmed);
    } else {
      await api(`/api/external-agents/${encodeURIComponent(agent.id)}/label`, {
        method: "POST",
        body: JSON.stringify({ title: trimmed }),
      }).catch(() => {});
    }
  };

  const menuStyle = useMemo(
    () => (ctxMenu ? { left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` } : undefined),
    [ctxMenu],
  );

  return (
    <div
      data-herdr-pane={agent.id}
      onMouseDown={onFocus}
      onContextMenu={handleContextMenu}
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-app transition-shadow duration-120 motion-reduce:transition-none",
        focused ? "border-focus ring-1 ring-focus/30" : "border-hairline",
      )}
    >
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-hairline/60 bg-app px-3 text-[12px]">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex shrink-0 items-center text-ink-secondary">
            {brandIcon ?? <TerminalIcon size={13} aria-hidden="true" />}
          </span>
          {renaming ? (
            <form onSubmit={(e) => void submitRename(e)} className="flex min-w-0 flex-1 items-center gap-1">
              <input
                type="text"
                dir="auto"
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => setRenaming(false)}
                aria-label={t("externalAgents.editTitle")}
                className="h-6 min-w-[120px] rounded border border-focus bg-inset px-1.5 text-[12px] text-ink focus:outline-none"
              />
            </form>
          ) : (
            <>
              <span className="truncate font-medium text-ink">{agent.title || agent.program}</span>
              {agent.cwd && <span className="hidden truncate text-ink-tertiary sm:inline">{agent.cwd}</span>}
            </>
          )}
          {statusIndicator}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 text-ink-tertiary">
          {onToggleViewMode && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onToggleViewMode(); }}
              aria-label={t("externalAgents.center.steps")} title={t("externalAgents.center.steps")}
              className="ui-icon-button size-6 min-h-0 rounded p-1">
              <MessageSquare size={13} aria-hidden="true" />
            </button>
          )}
          {canSplit && onSplitRight && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSplitRight(); }}
              aria-label={t("externalAgents.pane.splitRight")} title={`${t("externalAgents.pane.splitRight")} (Ctrl+Shift+D)`}
              className="ui-icon-button size-6 min-h-0 rounded p-1">
              <Columns2 size={13} aria-hidden="true" />
            </button>
          )}
          {canSplit && onSplitDown && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSplitDown(); }}
              aria-label={t("externalAgents.pane.splitDown")} title={`${t("externalAgents.pane.splitDown")} (Ctrl+Shift+E)`}
              className="ui-icon-button size-6 min-h-0 rounded p-1">
              <Rows2 size={13} aria-hidden="true" />
            </button>
          )}
          {onToggleZoom && (
            <button type="button" aria-pressed={zoomed} onClick={(e) => { e.stopPropagation(); onToggleZoom(); }}
              aria-label={t("externalAgents.pane.zoom")} title={`${t("externalAgents.pane.zoom")} (Ctrl+Shift+Z)`}
              className={cn("ui-icon-button size-6 min-h-0 rounded p-1", zoomed && "text-ink")}>
              {zoomed ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
            </button>
          )}
          <button type="button" onClick={(e) => { e.stopPropagation(); setRenameDraft(agent.title || agent.program); setRenaming(true); }}
            aria-label={t("externalAgents.pane.rename")} title={t("externalAgents.pane.rename")}
            className="ui-icon-button size-6 min-h-0 rounded p-1">
            <Pencil size={13} aria-hidden="true" />
          </button>
          {onClosePane && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onClosePane(); }}
              aria-label={t("externalAgents.pane.close")} title={`${t("externalAgents.pane.close")} (Ctrl+Shift+X)`}
              className="ui-icon-button size-6 min-h-0 rounded p-1 hover:text-danger">
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div ref={xtermHostRef} className="min-h-0 flex-1 overflow-hidden px-2 py-1.5" />

      {ctxMenu && typeof document !== "undefined" && createPortal(
        <div role="menu" style={menuStyle} onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[90] min-w-[232px] rounded-xl border border-hairline bg-card p-1.5 text-[13px] text-ink shadow-lg">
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
          <button type="button" role="menuitemcheckbox" aria-checked={sendRightClicks}
            onClick={() => { setSendRightClicks((v) => !v); closeMenu(); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-ink/[0.06]">
            <TerminalIcon size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{t("externalAgents.pane.sendRightClicks")}</span>
            {sendRightClicks && <Check size={13} className="text-ink" aria-hidden="true" />}
          </button>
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
