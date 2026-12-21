import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const PANEL_WIDTH_KEY = "omb-computer-panel-width";
export const PANEL_MIN_WIDTH = 360;
/** The widest the panel gets when there is no chat beside it to measure. */
export const PANEL_MAX_WIDTH = 960;
/** The chat beside the panel never gets narrower than this. */
export const CHAT_MIN_WIDTH = 360;
export const ADVANCED_CHAT_MIN_WIDTH = 440;
const PANEL_DEFAULT_WIDTH = 400;
const PANEL_RESIZE_STEP = 40;

export function readPanelWidth(key: string, fallback: number): number {
  try {
    const stored = Number(localStorage.getItem(key));
    if (Number.isFinite(stored) && stored >= PANEL_MIN_WIDTH) return stored;
  } catch {
  }
  return fallback;
}

/** The panel and the chat beside it share the room in the window's row, so the
 * panel can take everything but the chat's minimum width. */
function measureRoom(panel: HTMLElement, chat: HTMLElement): number {
  let room = panel.offsetWidth + chat.offsetWidth;
  if (!chat.offsetWidth) {
    let occupied = 0;
    for (let child = panel, row = panel.parentElement; row; child = row, row = row.parentElement) {
      for (const other of row.children) {
        if (!(other instanceof HTMLElement) || other === child || other === chat) continue;
        const position = getComputedStyle(other).position;
        if (position !== "absolute" && position !== "fixed") occupied += other.offsetWidth;
      }
      if (row.clientWidth) room = row.clientWidth - occupied;
      if (getComputedStyle(row).display !== "contents") break;
    }
  }
  return room;
}

export function measureSidebarRoom(area: HTMLElement, sidebar: HTMLElement, areaWidth: number) {
  const sidebarWidth = sidebar.getBoundingClientRect().width;
  if (!sidebarWidth) return;
  const target = parseFloat(sidebar.style.getPropertyValue("--sidebar-width"));
  const panel = area.parentElement!.querySelector<HTMLElement>(":scope > aside[data-resize-width]");
  if (panel) {
    const room = Math.floor(sidebarWidth + measureRoom(panel, area)) - ADVANCED_CHAT_MIN_WIDTH;
    return { target, resizable: true, widthLimit: room - PANEL_MIN_WIDTH, besidePanel: room - Number(panel.dataset.resizeWidth) };
  }
  const widthLimit = Math.floor(sidebarWidth + areaWidth) - ADVANCED_CHAT_MIN_WIDTH;
  return { target, resizable: false, widthLimit, besidePanel: widthLimit };
}

/** The computer panel's drag edge: a pointer drag or the arrow keys resize the
 * panel up to the room the chat leaves, and the width is remembered across opens
 * (under `key`, for a panel that keeps its own; a new `key` brings back the width kept under it). `chatMin` is what the
 * chat beside it keeps at least. */
export function useComputerPanelResize({ key = PANEL_WIDTH_KEY, defaultWidth = PANEL_DEFAULT_WIDTH, chatMin = CHAT_MIN_WIDTH }: { key?: string; defaultWidth?: number; chatMin?: number } = {}) {
  const chatMinRef = useRef(chatMin);
  chatMinRef.current = chatMin;
  const [chosen, setChosen] = useState(() => ({ key, width: readPanelWidth(key, defaultWidth) }));
  if (chosen.key !== key) setChosen({ key, width: readPanelWidth(key, defaultWidth) });
  const chosenWidth = chosen.width;
  const setChosenWidth = (width: number) => setChosen({ key, width });
  const [maxWidth, setMaxWidth] = useState(PANEL_MAX_WIDTH);
  const panelWidth = Math.min(chosenWidth, maxWidth);
  const clamp = (width: number) => Math.min(maxWidth, Math.max(PANEL_MIN_WIDTH, width));
  // A drag belongs to the key it started under: a new key ends it, so it never resizes or saves under another key.
  const resizeFrom = useRef<{ x: number; width: number; direction: number } | null>(null);
  useLayoutEffect(() => {
    resizeFrom.current = null;
  }, [key]);
  const persistPanelWidth = (width: number) => {
    try {
      localStorage.setItem(key, String(width));
    } catch {
    }
  };
  const onResizeStart = (event: PointerEvent<HTMLDivElement>) => {
    resizeFrom.current = { x: event.clientX, width: panelWidth, direction: direction() };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onResizeMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!resizeFrom.current) return;
    const { x, width, direction } = resizeFrom.current;
    setChosenWidth(clamp(width + direction * (x - event.clientX)));
  };
  const onResizeEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!resizeFrom.current) return;
    resizeFrom.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    persistPanelWidth(chosenWidth);
  };
  const onResizeBy = (delta: number) => {
    const next = clamp(panelWidth + delta);
    setChosenWidth(next);
    persistPanelWidth(next);
  };
  const separatorRef = useRef<HTMLDivElement>(null);
  const direction = () => getComputedStyle(separatorRef.current!).direction === "rtl" ? -1 : 1;
  const [separatorWidth, setSeparatorWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const panel = separatorRef.current?.closest("aside");
    if (panel) panel.dataset.resizeWidth = String(chosenWidth);
  }, [chosenWidth]);
  useLayoutEffect(() => {
    const panel = separatorRef.current?.closest("aside");
    const row = panel?.parentElement;
    if (!panel || !row) return;
    let chat: HTMLElement | null = null;
    const read = () => {
      const current = row.querySelector<HTMLElement>(":scope > [data-bot-chat-area], :scope > main");
      if (current !== chat) {
        if (chat) resizes.unobserve(chat);
        swaps.disconnect();
        swaps.observe(row, { childList: true });
        if (current) {
          resizes.observe(current);
          swaps.observe(current, { attributeFilter: ["data-bot-chat-area"] });
        }
        chat = current;
      }
      setSeparatorWidth(panel.offsetWidth);
      if (panel.offsetWidth > 0) {
        const minimum = chat?.dataset.botChatArea === "advanced" ? ADVANCED_CHAT_MIN_WIDTH : chatMinRef.current;
        setMaxWidth(chat ? Math.max(PANEL_MIN_WIDTH, measureRoom(panel, chat) - minimum) : PANEL_MAX_WIDTH);
      }
    };
    const resizes = new ResizeObserver(read);
    resizes.observe(panel);
    resizes.observe(row);
    // A view change swaps the chat <main> beside the panel for a new element.
    const swaps = new MutationObserver(read);
    swaps.observe(row, { childList: true });
    read();
    return () => {
      resizes.disconnect();
      swaps.disconnect();
    };
  }, []);
  const onSeparatorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const widen = event.key === "ArrowLeft" ? PANEL_RESIZE_STEP : event.key === "ArrowRight" ? -PANEL_RESIZE_STEP : null;
    if (widen === null || separatorWidth === null) return;
    event.preventDefault();
    onResizeBy(direction() * widen);
  };
  return { panelWidth, maxWidth, separatorRef, separatorWidth, onSeparatorKeyDown, onResizeStart, onResizeMove, onResizeEnd };
}
