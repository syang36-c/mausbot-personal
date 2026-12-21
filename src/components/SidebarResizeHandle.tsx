import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_KEY,
  SIMPLE_SIDEBAR_WIDTH_KEY,
  clampSidebarWidth,
  loadSidebarWidth,
  saveSidebarWidth,
} from "@/lib/sidebar-preferences";

export const SIDEBAR_DEFAULT_WIDTH = 280;

/** Narrower than this, the sidebar's dragged edge leaves its column of avatars; wider again, the sidebar opens. */
export const AVATARS_BELOW = 160;

/** Where a drag of the sidebar's edge has it: its column of avatars, or open; open, at the width it had until the
 * pointer reaches that edge (`following` false), then wherever the pointer is. */
export interface EdgeDrag { avatars: boolean; following: boolean }

/** The drag after the pointer moved to `wanted` pixels from the sidebar's left; `from` is the width it opens at. */
export function nextEdgeDrag(drag: EdgeDrag, wanted: number, from: number): EdgeDrag {
  if (wanted < AVATARS_BELOW) return { avatars: true, following: false };
  if (drag.avatars) return { avatars: false, following: false };
  return { avatars: false, following: drag.following || wanted >= from };
}

export type SidebarSizing = ReturnType<typeof useSidebarWidth>;

export function useSidebarWidth({ simple, sidePanelOpen, sidebarRef, chatId }: {
  simple: boolean;
  sidePanelOpen: boolean;
  sidebarRef: RefObject<HTMLElement | null>;
  chatId?: string;
}) {
  const key = simple ? SIMPLE_SIDEBAR_WIDTH_KEY : SIDEBAR_WIDTH_KEY;
  const defaultWidth = SIDEBAR_DEFAULT_WIDTH;
  const cap = simple ? 400 : 480;
  const limit = sidePanelOpen ? defaultWidth : cap;
  const reserve = simple ? 320 : 440;
  const [available, setAvailable] = useState<number | null>(null);
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    const area = !simple && document.querySelector('[data-bot-chat-area="advanced"]');
    if (!sidebar || !area) { setAvailable(null); return; }
    const measure = () => {
      const width = sidebar.getBoundingClientRect().width + area.getBoundingClientRect().width;
      setAvailable(width ? Math.floor(width) : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(sidebar);
    return () => observer.disconnect();
  }, [simple, sidebarRef, chatId]);
  const maxWidth = Math.min(limit, Math.max(80, (available ?? window.innerWidth) - reserve));
  const [savedWidth, setSavedWidth] = useState<number | null>(() => loadSidebarWidth(undefined, key));
  const widthRef = useRef(savedWidth);
  const [resizing, setResizing] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const width = loadSidebarWidth(undefined, key);
    widthRef.current = width;
    setSavedWidth(width);
  }, [key]);
  useEffect(() => () => { if (snapTimer.current) clearTimeout(snapTimer.current); }, []);
  const current = () => Math.min(widthRef.current ?? defaultWidth, maxWidth);
  const resizeTo = (width: number) => {
    if (maxWidth < SIDEBAR_MIN_WIDTH) return null;
    const next = clampSidebarWidth(width, available ?? window.innerWidth, limit, reserve);
    if (next === current()) return null;
    widthRef.current = next;
    sidebarRef.current?.style.setProperty("--sidebar-width", `${next}px`);
    return next;
  };
  const save = (width: number) => {
    setSavedWidth(width);
    saveSidebarWidth(width, undefined, key);
  };
  return {
    width: Math.min(widthRef.current ?? defaultWidth, cap),
    defaultWidth,
    maxWidth,
    cssMax: available !== null ? `${maxWidth}px` : sidePanelOpen ? `${defaultWidth}px` : `calc(100vw - ${reserve}px)`,
    resizing,
    /** A drag just took the sidebar to its avatars or back: its width animates, mid-drag too. */
    snapping,
    valueNow: Math.min(savedWidth ?? defaultWidth, maxWidth),
    atMinimum: () => current() <= SIDEBAR_MIN_WIDTH,
    /** A drag begins: the width the sidebar has now. */
    startResize: () => { setResizing(true); return current(); },
    resizeTo,
    restore: () => {
      widthRef.current = savedWidth;
      sidebarRef.current?.style.setProperty("--sidebar-width", `${savedWidth ?? defaultWidth}px`);
    },
    snap: () => {
      if (snapTimer.current) clearTimeout(snapTimer.current);
      setSnapping(true);
      snapTimer.current = setTimeout(() => setSnapping(false), 220);
    },
    /** The drag ends, and the width it left is kept. */
    finishResize: () => {
      setResizing(false);
      if (widthRef.current !== null && widthRef.current !== savedWidth) save(widthRef.current);
    },
    stepResize: (step: number) => {
      const next = resizeTo(current() + step);
      if (next !== null) save(next);
    },
  };
}

/** While the edge is dragged the whole page shows the resize cursor and selects no text, wherever the pointer is. */
function holdPageCursor(held: boolean) {
  document.body.style.cursor = held ? "col-resize" : "";
  document.body.style.userSelect = held ? "none" : "";
}

/** The sidebar's edge: a 12px strip centred on the sidebar's hairline that draws nothing of its own. Dragged, it resizes the sidebar, and past AVATARS_BELOW it leaves the column of avatars or opens
 * the sidebar again at its last width. The arrow keys do the same, a step at a time. */
export function SidebarResizeHandle({ sizing, sidebarRef, avatars, avatarsWidth, onAvatars, style }: {
  sizing: SidebarSizing;
  sidebarRef: RefObject<HTMLElement | null>;
  avatars: boolean;
  avatarsWidth: number;
  onAvatars: (avatars: boolean) => void;
  style?: CSSProperties;
}) {
  const drag = useRef<{ state: EdgeDrag; from: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => holdPageCursor(false), []);
  const end = () => {
    const ended = drag.current;
    drag.current = null;
    setDragging(false);
    holdPageCursor(false);
    if (ended) sizing.finishResize();
  };
  return (
    <div
      role="separator"
      aria-label={t("sidebar.resize")}
      aria-orientation="vertical"
      aria-valuemin={avatarsWidth}
      aria-valuemax={sizing.maxWidth}
      aria-valuenow={avatars ? avatarsWidth : sizing.valueNow}
      tabIndex={0}
      data-sidebar-resize={dragging ? "dragging" : ""}
      className={cn("absolute inset-y-0 -right-1.5 z-20 hidden w-3 cursor-col-resize touch-none outline-none md:block",
        "after:absolute after:inset-y-0 after:left-[5px] after:w-0.5 focus-visible:after:bg-focus")}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { state: { avatars, following: !avatars }, from: sizing.startResize() };
        setDragging(true);
        holdPageCursor(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const wanted = event.clientX - (sidebarRef.current?.getBoundingClientRect().left ?? 0);
        const next = nextEdgeDrag(current.state, wanted, current.from);
        if (next.avatars !== current.state.avatars) {
          sizing.snap();
          if (next.avatars) sizing.restore();
          onAvatars(next.avatars);
        }
        current.state = next;
        const width = next.following ? sizing.resizeTo(wanted) : null;
        if (width !== null) event.currentTarget.setAttribute("aria-valuenow", String(width));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const wider = event.key === "ArrowRight";
        if (avatars) { if (wider) onAvatars(false); return; }
        if (!wider && sizing.atMinimum()) onAvatars(true);
        else sizing.stepResize(wider ? 16 : -16);
      }}
    />
  );
}
