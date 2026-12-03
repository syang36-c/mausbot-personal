import { memo } from "react";
import { cn } from "@/lib/cn";
import { swarmHue } from "@/lib/agy-swarm-model";

// 17×11 pixel bee facing left. o outline, b body, h highlight, s stripe, w wing, v wing edge, e eye, k cheek, t stinger.
const BEE = [
  "....vv...vv......",
  "...vwwv.vwwv.....",
  "...vwwwvwwwv.....",
  "....vwwvwwv......",
  "..ooooooooooo....",
  ".ohhbbsbbsbbbo...",
  "oebbbbsbbsbbbbo..",
  "okbbbbsbbsbbbbott",
  "obbbbbsbbsbbbbo..",
  ".obbbbsbbsbbbo...",
  "..ooooooooooo....",
];
// Landed: the wings fold flat on its back.
const FOLDED_WINGS = [".................", ".................", "......vvvvv......", ".....vwwwwwv....."];
const CROWN = ["..r.r.r..", "..ccccc.."];
const W = 17;

function palette(hue: number) {
  return {
    o: `hsl(${hue + 20} 40% 20%)`, b: `hsl(${hue} 78% 60%)`, h: `hsl(${hue - 6} 92% 76%)`, s: `hsl(${hue + 30} 25% 18%)`,
    w: "rgba(255,255,255,0.92)", v: `hsl(${hue} 30% 62%)`, e: "#1d1b24", k: "rgba(255,128,150,0.6)", t: `hsl(${hue + 20} 40% 20%)`, c: "#f2c14e", r: "#ffe9a6",
  } as Record<string, string>;
}

/** A pixel bee in the member's colour; `landed` folds its wings, the coordinator wears a crown. */
export const SwarmBee = memo(function SwarmBee({ name, landed = false, size = 22, className }: {
  name: string; landed?: boolean; size?: number; className?: string;
}) {
  const queen = name === "coordinator";
  const colors = palette(swarmHue(name));
  const rows = landed ? [...FOLDED_WINGS, ...BEE.slice(4)] : BEE;
  const rects: React.ReactNode[] = [];
  const top = queen ? 2 : 0;
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== ".") rects.push(<rect key={`${x}-${y}`} x={x} y={y + top} width={1.02} height={1.02} fill={colors[ch]} />);
  }));
  if (queen) CROWN.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== ".") rects.push(<rect key={`c${x}-${y}`} x={x} y={y + (landed ? 1 : 0)} width={1.02} height={1.02} fill={colors[ch]} />);
  }));
  return (
    <svg viewBox={`0 0 ${W} ${11 + top}`} width={size} height={(size * (11 + top)) / W} aria-hidden="true" shapeRendering="crispEdges" className={cn("shrink-0", className)}>
      {rects}
    </svg>
  );
});

/** The square the bee sits on: tinted with its colour, dark for the coordinator. */
export function SwarmBeeTile({ name, landed, size, beeSize, dim, className, children }: {
  name: string; landed?: boolean; size: number; beeSize?: number; dim?: boolean; className?: string; children?: React.ReactNode;
}) {
  const queen = name === "coordinator";
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, background: queen ? "#1c1b22" : `color-mix(in srgb, hsl(${swarmHue(name)} 78% 60%) 22%, var(--color-card, #fff))` }}
      className={cn("relative inline-flex shrink-0 items-center justify-center rounded-xl", dim && "opacity-45 grayscale", className)}
    >
      <SwarmBee name={name} landed={landed} size={beeSize ?? Math.round(size * 0.62)} />
      {children}
    </span>
  );
}
