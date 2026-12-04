import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { t } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import { graphData } from "@/lib/kb-pages";

const LABEL_CHARS = 12;
const LABEL_WIDTH = LABEL_CHARS * 12;
// A hub grows with its links up to a mark that still leaves the area for the rest.
const radius = (degree: number) => Math.min(4 + degree, 16);
const label = (title: string) => {
  const chars = Array.from(title);
  return chars.length > LABEL_CHARS ? `${chars.slice(0, LABEL_CHARS - 1).join("")}…` : title;
};

type Placed = SimulationNodeDatum & { id: string };

const TICKS = 300;
const FRAME_MS = 8;

/** Starts the layout and advances it a few ms per frame, so a big graph never blocks the page; `done` gets the rest positions in an unscaled space. */
function settle(ids: string[], edges: [string, string][], done: (placed: Placed[]) => void): () => void {
  // x and y start unset, so d3 spreads the nodes instead of stacking them on one point.
  const placed: Placed[] = ids.map((id) => ({ id }));
  const links = edges.map(([source, target]) => ({ source, target }));
  const simulation = forceSimulation(placed)
    .force("link", forceLink<Placed, (typeof links)[number]>(links).id((node) => node.id).distance(60))
    .force("charge", forceManyBody().strength(-80))
    .force("x", forceX(0).strength(0.06))
    .force("y", forceY(0).strength(0.06))
    .stop();
  let ticks = 0;
  let frame = 0;
  const step = () => {
    const until = performance.now() + FRAME_MS;
    do simulation.tick(); while (++ticks < TICKS && performance.now() < until);
    if (ticks < TICKS) frame = requestAnimationFrame(step);
    else done(placed);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}

const place = (v: number, lo: number, hi: number, from: number, to: number) => (hi > lo ? from + ((v - lo) / (hi - lo)) * (to - from) : (from + to) / 2);

/** The pages and the links between them, drawn one to one into the area the graph is given. */
export function KbGraph({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const { nodes, edges } = useMemo(() => graphData(pages), [pages]);
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const { width, height } = area.current!.getBoundingClientRect();
      setSize((now) => (now.width === width && now.height === height ? now : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  const key = useMemo(() => JSON.stringify([nodes.map((node) => node.id), edges.map((edge) => [edge.from, edge.to])]), [nodes, edges]);
  const [laid, setLaid] = useState<{ key: string; unit: Placed[] } | null>(null);
  useEffect(() => {
    if (!edges.length) return;
    return settle(nodes.map((node) => node.id), edges.map((edge): [string, string] => [edge.from, edge.to]), (unit) => setLaid({ key, unit }));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key holds every input
  const unit = laid?.key === key ? laid.unit : null;
  const { width, height } = size;
  const maxR = radius(Math.max(0, ...nodes.map((node) => node.degree)));
  const [padL, padR, padY] = [maxR, Math.min(maxR + 4 + LABEL_WIDTH, width / 3), maxR + 8];
  const xs = (unit ?? []).map((node) => node.x!);
  const ys = (unit ?? []).map((node) => node.y!);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const at = new Map((unit ?? []).map((node) => [node.id, { x: place(node.x!, x0, x1, padL, width - padR), y: place(node.y!, y0, y1, padY, height - padY) }]));
  return (
    <div ref={area} className="h-full w-full">
      {edges.length === 0 ? (
        <p className="p-6 text-[13px] text-ink-tertiary">{t("kb.graph.empty")}</p>
      ) : !unit ? (
        <p className="p-6 text-[13px] text-ink-tertiary">{t("kb.graph.loading")}</p>
      ) : width > 0 && height > 0 && (
        <svg data-kb-graph viewBox={`0 0 ${width} ${height}`} className="h-full w-full">
          {edges.map((edge) => {
            const a = at.get(edge.from)!;
            const b = at.get(edge.to)!;
            return <line key={`${edge.from}>${edge.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-hairline" />;
          })}
          {nodes.map((node) => {
            const { x, y } = at.get(node.id)!;
            return (
              <g key={node.id} data-kb-node={node.id} role="link" tabIndex={0} aria-label={node.title} onClick={() => onOpen(node.id)}
                onKeyDown={(event) => { if (event.key === "Enter") onOpen(node.id); }}
                className="cursor-pointer outline-none focus-visible:[&>circle]:stroke-focus focus-visible:[&>circle]:stroke-2">
                <title>{node.title}</title>
                <circle cx={x} cy={y} r={radius(node.degree)} className="fill-accent" />
                <text x={x + radius(node.degree) + 4} y={y + 4} className="fill-ink stroke-app stroke-[3px] [paint-order:stroke] text-[12px]">{label(node.title)}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
