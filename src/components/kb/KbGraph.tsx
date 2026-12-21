import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { Maximize, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import { graphData } from "@/lib/kb-pages";
import { reducedMotion } from "../MenuMotion";
import { wheelPixels, type PreviewZoom } from "../preview-zoom";

type Graph = ReturnType<typeof graphData>;
type Point = { x: number; y: number };
type Label = { text: string; width: number };
type Vertex = Graph["nodes"][number] & Point & { hub: boolean; r: number; compact: Label; detail: Label };
type Frame = { nodes: Vertex[]; pin: (id: string, dx: number, dy: number) => void; label: ReturnType<typeof labels> };

function labels(area: HTMLElement) {
  const context = document.createElement("canvas").getContext("2d");
  if (context) {
    const style = getComputedStyle(area);
    context.font = style.font;
    context.letterSpacing = style.letterSpacing;
  }
  const measure = (text: string) => context?.measureText(text).width ?? Array.from(text).length * 12;
  const segments = new Intl.Segmenter();
  return (title: string, limit: number, characters = Infinity): Label => {
    const width = measure(title);
    if (width <= limit && title.length <= characters) return { text: title, width };
    let text = "";
    let length = 0;
    for (const { segment } of segments.segment(title)) {
      if (++length > characters || measure(text + segment + "…") > limit) break;
      text += segment;
    }
    if (text === title) return { text, width };
    return { text: text + "…", width: measure(text + "…") };
  };
}

function layout(graph: Graph, area: HTMLElement, draw: (frame: Frame) => void) {
  const label = labels(area);
  const linkedCount = graph.nodes.filter((node) => node.degree).length;
  const hubDegree = Math.max(2, Math.ceil(3 * graph.edges.length / linkedCount));
  const nodes: (Vertex & SimulationNodeDatum)[] = graph.nodes.map((node) => {
    const compact = label(node.title, 144, 28);
    const detail = compact.text === node.title ? compact : label(node.title, 352, 28);
    return { ...node, x: NaN, y: NaN, r: Math.min(4 + node.degree, 16), hub: node.degree >= hubDegree, compact, detail };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const links = graph.edges.map(({ from, to }) => ({ source: byId.get(from)!, target: byId.get(to)! }));
  const connected = nodes.filter((node) => node.degree);
  const simulation = forceSimulation(connected).stop().alphaDecay(0.04)
    .force("link", forceLink(links).distance(88))
    .force("charge", forceManyBody<Vertex>().strength((node) => node.degree ? -200 : 0))
    .force("x", forceX(0).strength(0.035))
    .force("y", forceY(0).strength(0.035))
    .force("collide", forceCollide<Vertex>((node) => node.degree ? node.r + 12 + node.compact.width / 3 : 16));

  let shown: Vertex[] = [];
  let frame = 0;
  const pin = (id: string, dx: number, dy: number) => {
    const node = byId.get(id)!;
    node.x += dx;
    node.y += dy;
    node.fx = node.x;
    node.fy = node.y;
    if (reducedMotion()) {
      shown = shown.map((old) => old.id === id ? { ...node } : old);
      draw({ nodes: shown, pin, label });
    }
    simulation.alpha(0.4).alphaDecay(0.13);
    if (!frame) frame = requestAnimationFrame(step);
  };
  const step = () => {
    const until = performance.now() + 8;
    const animate = shown.length > 0 && !reducedMotion();
    let ticks = 0;
    do {
      simulation.tick();
      ticks++;
    } while (simulation.alpha() > simulation.alphaMin() && performance.now() < until && (!animate || ticks < 4));
    const done = simulation.alpha() <= simulation.alphaMin();
    frame = done ? 0 : requestAnimationFrame(step);
    if (!animate && !done) return;
    if (!shown.length && connected.length < nodes.length) {
      const loose = nodes.filter((node) => !node.degree);
      const columns = Math.ceil(Math.sqrt(loose.length));
      const x = Math.max(...connected.map((node) => node.x)) + 80;
      const ys = connected.map((node) => node.y);
      const y = (Math.min(...ys) + Math.max(...ys)) / 2;
      loose.forEach((node, i) => {
        node.fx = node.x = x + (i % columns) * 40;
        node.fy = node.y = y + (Math.floor(i / columns) - (Math.ceil(loose.length / columns) - 1) / 2) * 40;
      });
      simulation.nodes(nodes);
    }
    shown = nodes.map((node) => ({ ...node }));
    draw({ nodes: shown, pin, label });
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}

function fit(nodes: Vertex[], width: number, height: number) {
  const xs = nodes.map((node) => node.x);
  const ys = nodes.map((node) => node.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(Math.max(1, width - 64) / (right - left || 1), Math.max(1, height - 64) / (bottom - top || 1));
  return { x: (width - (left + right) * scale) / 2, y: (height - (top + bottom) * scale) / 2, scale, left, right, top, bottom, width, height };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function zoom(fitted: ReturnType<typeof fit>, view: PreviewZoom, factor: number, from: Point, to = from): PreviewZoom {
  const scale = clamp(view.scale * factor, fitted.scale / 2, fitted.scale * 3);
  const ratio = scale / view.scale;
  const { left, right, top, bottom, width, height } = fitted;
  return {
    scale,
    x: clamp(to.x - (from.x - view.x) * ratio, width / 3 - right * scale, 2 * width / 3 - left * scale),
    y: clamp(to.y - (from.y - view.y) * ratio, height / 3 - bottom * scale, 2 * height / 3 - top * scale),
  };
}

function project(frame: Frame, view: PreviewZoom, fitted: ReturnType<typeof fit>, active: string | null) {
  const { width, height } = fitted;
  const ratio = view.scale / fitted.scale;
  const points = frame.nodes.map((node) => {
    const x = node.x * view.scale + view.x, y = node.y * view.scale + view.y;
    const inView = x >= 0 && x <= width && y >= 0 && y <= height;
    return { ...node, x, y, inView, r: node.r * Math.min(1, Math.sqrt(view.scale)) };
  });
  const visible = points.filter((node) => node.inView);
  const occupied = visible.map(({ x, y, r }) => ({ left: x - r, right: x + r, y, half: r }));
  const captions = new Map<string, Point & Label>();
  visible.sort((a, b) => a.id === active ? -1 : b.id === active ? 1 : b.degree - a.degree);
  for (const { id, x, y, r, compact, detail, title } of visible) {
    const expanded = ratio > 1 || active === id;
    const wanted = expanded
      ? frame.label(title, width - 8, ratio >= 2 || active === id ? Infinity : Math.floor(28 * ratio))
      : width >= 640 ? detail : compact;
    let best = { left: 0, right: 0, y };
    const positions = [[x + r + 4, y], [x - r - 4, y], [x, y + r + 12], [x, y - r - 12]];
    for (const [anchor, row] of positions) {
      if (row < 10 || row > height - 10) continue;
      let left = 4, right = width - 4;
      for (const box of occupied) {
        if (Math.abs(row - box.y) >= box.half + 10) continue;
        if (box.right < anchor) left = Math.max(left, box.right + 4);
        else right = Math.min(right, box.left - 4);
      }
      if (anchor < left || anchor > right || right - left <= best.right - best.left) continue;
      best = { left, right, y: row };
      if (right - left >= wanted.width) break;
    }
    if (best.right - best.left < wanted.width && !expanded) continue;
    if (best.right - best.left < 12) {
      if (id !== active) continue;
      best = { left: 4, right: width - 4, y: y < height / 2 ? y + r + 12 : y - r - 12 };
    }
    const space = best.right - best.left;
    const label = wanted.width <= space ? wanted : frame.label(title, space);
    const left = Math.max(best.left, Math.min(best.right - label.width, x - label.width / 2));
    captions.set(id, { x: left, y: best.y, ...label });
    occupied.push({ left, right: left + label.width, y: best.y, half: 8 });
  }
  return { points: new Map(points.map((node) => [node.id, node])), captions };
}

export function KbGraph({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const graph = useMemo(() => graphData(pages), [pages]);
  if (!graph.edges.length) return <p className="p-6 text-[13px] text-ink-tertiary">{t("kb.graph.empty")}</p>;
  return <GraphView key={JSON.stringify(graph)} initial={graph} onOpen={onOpen} />;
}

function GraphView({ initial, onOpen }: { initial: Graph; onOpen: (path: string) => void }) {
  const [graph] = useState(initial);
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState<Frame | null>(null);
  const [camera, setCamera] = useState<PreviewZoom | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<string | null>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    const element = area.current!;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize((now) => (now.width === width && now.height === height ? now : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const stop = layout(graph, element, setFrame);
    return () => { observer.disconnect(); stop(); };
  }, [graph]);
  const { width, height } = size;
  const fitted = useMemo(() => frame && fit(frame.nodes, width, height), [frame, width, height]);
  useLayoutEffect(() => setCamera(null), [width, height]);
  useEffect(() => {
    const element = area.current!;
    if (!fitted) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { left, top } = element.getBoundingClientRect();
      const at = { x: event.clientX - left, y: event.clientY - top };
      const delta = clamp(wheelPixels(event, height), -120, 120);
      setCamera((view) => zoom(fitted, view ?? fitted, Math.exp(-delta / 300), at));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [fitted, height]);

  const view = camera ?? fitted;
  const pin = (id: string, dx: number, dy: number) => {
    if (!frame || !view) return;
    setCamera(view);
    frame.pin(id, dx / view.scale, dy / view.scale);
  };
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    const target = (event.target as Element).closest<SVGGElement>("[data-kb-node]");
    (target ?? event.currentTarget).setPointerCapture(event.pointerId);
    moved.current = pointers.current.size > 0;
    drag.current = moved.current ? null : target?.dataset.kbNode ?? null;
    pointers.current.set(event.pointerId, point(event));
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const from = pointers.current.get(event.pointerId);
    if (!from || !view || !fitted) return;
    const to = point(event);
    const dx = to.x - from.x, dy = to.y - from.y;
    if (!moved.current && Math.hypot(dx, dy) < 4) return;
    moved.current = true;
    pointers.current.set(event.pointerId, to);
    if (pointers.current.size === 2) {
      const other = [...pointers.current.values()].find((p) => p !== to)!;
      const mid = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
      const distance = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y) || 1;
      setCamera((now) => zoom(fitted, now ?? view, distance(to) / distance(from), mid(from), mid(to)));
    } else if (drag.current) {
      pin(drag.current, dx, dy);
    } else {
      setCamera((now) => zoom(fitted, now ?? view, 1, from, to));
    }
  };
  const end = (event: PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    if (drag.current && moved.current) {
      event.currentTarget.focus({ preventScroll: true });
      setFocus(null);
    }
    if (event.type === "pointercancel") setHover(null);
    drag.current = null;
  };
  const active = hover ?? focus;
  const neighbours = new Set<string>();
  if (active) for (const { from, to } of graph.edges) {
    if (from === active) neighbours.add(to);
    if (to === active) neighbours.add(from);
  }
  const drawing = frame && view && fitted && project(frame, view, fitted, active);
  const focusOutside = focus && drawing?.points.get(focus)?.inView === false;
  useLayoutEffect(() => {
    if (focusOutside) canvas.current?.focus({ preventScroll: true });
  }, [focusOutside]);
  const centre = { x: width / 2, y: height / 2 };
  return (
    <div ref={area} className="relative h-full w-full text-[12px] font-medium">
      {!drawing || !view || !fitted ? (
        <p role="status" className="p-6 text-[13px] font-normal text-ink-tertiary">{t("kb.graph.loading")}</p>
      ) : width > 0 && height > 0 && <>
        <svg ref={canvas} data-kb-graph viewBox={`0 0 ${width} ${height}`} aria-label={t("kb.tab.graph")} tabIndex={0}
          className="block h-full w-full cursor-grab touch-none select-none outline-none active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2! focus-visible:outline-focus"
          onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
          onDoubleClick={(event) => { if (event.target === event.currentTarget) setCamera(null); }}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            const moving = event.shiftKey ? focus : null;
            const step = moving ? 8 : 40;
            const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
            const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
            if (event.key === "0") setCamera(null);
            else if (!dx && !dy) return;
            else if (moving) pin(moving, dx, dy);
            else setCamera(zoom(fitted, view, 1, { x: 0, y: 0 }, { x: dx, y: dy }));
            event.preventDefault();
          }}>
          {graph.edges.map(({ from, to }) => {
            const a = drawing.points.get(from)!;
            const b = drawing.points.get(to)!;
            const lit = active === from || active === to;
            return <line key={`${from}>${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              className={cn("pointer-events-none", lit ? "stroke-accent/70" : "stroke-ink-tertiary/25", active && !lit && "opacity-20")} />;
          })}
          {Array.from(drawing.points.values(), ({ id, x, y, r, title, hub, compact, inView }) => {
            const caption = drawing.captions.get(id);
            const near = neighbours.has(id);
            const hit = Math.max(r, Math.min(14, 16 * view.scale));
            return (
              <g key={id} data-kb-node={id} role="link" tabIndex={0} aria-label={title}
                aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
                onPointerEnter={() => setHover(id)} onPointerLeave={() => setHover(null)}
                onFocus={() => {
                  setHover(null);
                  setFocus(id);
                  if (!inView) {
                    setCamera(zoom(fitted, view, 1, { x, y }, centre));
                  }
                }}
                onBlur={() => setFocus(null)}
                onClick={() => { if (!moved.current) onOpen(id); moved.current = false; }}
                onKeyDown={(event) => { if (event.key === "Enter") onOpen(id); }}
                className="cursor-pointer outline-none active:cursor-grabbing focus-visible:[&>circle]:stroke-focus focus-visible:[&>circle]:stroke-2">
                <title>{title}</title>
                <rect x={x - hit} y={y - hit} width={hit * 2} height={hit * 2} fill="transparent" />
                <circle cx={x} cy={y} r={r} fillOpacity={active && active !== id && !near ? 0.2 : undefined}
                  className={active === id ? "fill-accent" : near ? "fill-accent/75" : hub ? "fill-ink" : "fill-ink-secondary"} />
                {caption && <rect x={caption.x - 2} y={caption.y - 8} width={caption.width + 4} height={16} className="fill-app" />}
                <text x={caption ? caption.x + caption.width / 2 : x + r + 4} y={(caption?.y ?? y) + 4} textAnchor="middle" visibility={caption ? "visible" : "hidden"}
                  className={cn("stroke-app stroke-[3px] [paint-order:stroke] text-[12px]", hub ? "fill-ink font-medium" : "fill-ink-secondary font-normal")}>{caption?.text ?? compact.text}</text>
              </g>
            );
          })}
        </svg>
        <div className="absolute end-3 bottom-3 flex rounded-full border border-hairline/50 bg-app/90 p-0.5">
          <button type="button" className="ui-icon-button ui-button-ghost rounded-full touch:w-10" aria-label={t("kb.graph.zoomIn")} title={t("kb.graph.zoomIn")}
            disabled={view.scale >= fitted.scale * 3} onClick={() => setCamera(zoom(fitted, view, 1.25, centre))}><Plus size={16} /></button>
          <button type="button" className="ui-icon-button ui-button-ghost rounded-full touch:w-10" aria-label={t("kb.graph.zoomOut")} title={t("kb.graph.zoomOut")}
            disabled={view.scale <= fitted.scale / 2} onClick={() => setCamera(zoom(fitted, view, 0.8, centre))}><Minus size={16} /></button>
          <button type="button" className="ui-icon-button ui-button-ghost rounded-full touch:w-10" aria-label={t("kb.graph.fit")} title={t("kb.graph.fit")}
            onClick={() => setCamera(null)}><Maximize size={15} /></button>
        </div>
      </>}
    </div>
  );
}
