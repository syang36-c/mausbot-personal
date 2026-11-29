import { useId } from "react";
import { Coffee, Heart, Sparkles } from "lucide-react";
import type { BotAvatarProps } from "@/components/Avatar";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";

export type AtelierAtmosphereMode = "auto" | "dawn" | "noon" | "dusk" | "night" | "rain";
export type ResolvedAtelierAtmosphere = Exclude<AtelierAtmosphereMode, "auto">;
export type AtelierRigKind = "bot" | "claude" | "codex" | "agy" | "gemini" | "shell";

export interface AtelierMember {
  id: string; name: string; roleLabel: string; projectLabel: string;
  status: "working" | "blocked" | "idle" | "done" | "error"; statusText: string;
  rig: AtelierRigKind; botProfile?: BotAvatarProps["bot"];
  tokensUsed?: number; cwd?: string; machine?: string; zone: "desk" | "lounge";
  externalAgentId?: string; spaceId?: string; nativeBotId?: string;
}

export interface AtelierPalette {
  lawnTop: string; lawnBottom: string; meadowPatch: string;
  roadFill: string; roadBorder: string; plazaStone: string;
  wallCutaway: string; floorOak: string; floorLab: string; floorCafe: string;
  waterDeep: string; waterShallow: string; treeCanopyA: string; treeCanopyB: string;
  lampHalo: string; lampOpacity: number; darkInterior: boolean;
}

export function resolveAtelierAtmosphere(mode: AtelierAtmosphereMode, now = new Date()): ResolvedAtelierAtmosphere {
  if (mode !== "auto") return mode;
  const hour = now.getHours();
  if (hour >= 5 && hour < 9) return "dawn";
  if (hour >= 9 && hour < 17) return "noon";
  return hour >= 17 && hour < 20 ? "dusk" : "night";
}

export const ATELIER_PALETTES: Record<ResolvedAtelierAtmosphere, AtelierPalette> = {
  dawn: {
    lawnTop: "#9CC589", lawnBottom: "#7EAD73", meadowPatch: "#B2D39B",
    roadFill: "#E8DAC5", roadBorder: "#C8B398", plazaStone: "#EFE4D4",
    wallCutaway: "#6E5846", floorOak: "#DFC198", floorLab: "#D6D9DF", floorCafe: "#E5C9A8",
    waterDeep: "#5299B8", waterShallow: "#84C3DB", treeCanopyA: "#5E9A67", treeCanopyB: "#D9A45B",
    lampHalo: "#FFE39E", lampOpacity: 0.35, darkInterior: false,
  },
  noon: {
    lawnTop: "#8EC178", lawnBottom: "#6FA362", meadowPatch: "#A6CF8E",
    roadFill: "#EDE1CE", roadBorder: "#C9B69B", plazaStone: "#F5ECE0",
    wallCutaway: "#685342", floorOak: "#E4C7A0", floorLab: "#DCE0E6", floorCafe: "#EAD0B0",
    waterDeep: "#3F8EBA", waterShallow: "#77BFE0", treeCanopyA: "#4E8D59", treeCanopyB: "#6BAE72",
    lampHalo: "#FFF2B2", lampOpacity: 0.12, darkInterior: false,
  },
  dusk: {
    lawnTop: "#6F8A61", lawnBottom: "#536B4B", meadowPatch: "#849B6E",
    roadFill: "#CDB69E", roadBorder: "#9E856D", plazaStone: "#D9C5B0",
    wallCutaway: "#544134", floorOak: "#CA9F74", floorLab: "#B8BCC8", floorCafe: "#D4AA82",
    waterDeep: "#355C82", waterShallow: "#6D8AA8", treeCanopyA: "#42664A", treeCanopyB: "#C97E4B",
    lampHalo: "#FFB86B", lampOpacity: 0.78, darkInterior: false,
  },
  night: {
    lawnTop: "#1B2A26", lawnBottom: "#131E1C", meadowPatch: "#223530",
    roadFill: "#3B414F", roadBorder: "#282D38", plazaStone: "#434A5A",
    wallCutaway: "#4E586E", floorOak: "#6B523B", floorLab: "#323B4D", floorCafe: "#6E533D",
    waterDeep: "#142942", waterShallow: "#234469", treeCanopyA: "#1F3B34", treeCanopyB: "#2B4C43",
    lampHalo: "#FFD17A", lampOpacity: 0.94, darkInterior: true,
  },
  rain: {
    lawnTop: "#5E7C68", lawnBottom: "#496353", meadowPatch: "#6E8C77",
    roadFill: "#B5B9BE", roadBorder: "#8D939B", plazaStone: "#C3C7CC",
    wallCutaway: "#4E545C", floorOak: "#C4A682", floorLab: "#C2C8D1", floorCafe: "#CBB08E",
    waterDeep: "#39647E", waterShallow: "#5D8BA6", treeCanopyA: "#3E6652", treeCanopyB: "#527B65",
    lampHalo: "#FFE094", lampOpacity: 0.84, darkInterior: false,
  },
};

export function espressoCupsForMember(tokensUsed = 0, giftedCups = 0): number {
  const base = tokensUsed >= 200_000 ? 3 : tokensUsed >= 50_000 ? 2 : 1;
  return Math.min(4, base + giftedCups);
}

export function formatAtelierTokens(tokens: number | undefined): string {
  if (typeof tokens !== "number" || tokens <= 0) return "在岗领航";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k tok` : `${tokens} tok`;
}

/**
 * Full-bleed 3/4 Top-Down Architectural AI Town Campus Map (`viewBox="0 0 1000 600"`).
 * Coordinate space `0..1000` × `0..600` maps 1:1 to percentage `(xPct * 10, yPct * 6)`.
 */
export function AtelierArchitecturalBackdrop({ atmosphere }: { atmosphere: ResolvedAtelierAtmosphere; now?: Date }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pal = ATELIER_PALETTES[atmosphere];

  const trees: ReadonlyArray<[number, number, "a" | "b", number]> = [
    [42, 48, "a", 1], [435, 76, "b", 1.05], [552, 72, "a", 0.95], [964, 58, "b", 1],
    [46, 276, "b", 1.08], [392, 272, "a", 0.9], [588, 270, "b", 0.92], [958, 276, "a", 1.05],
    [42, 476, "a", 1], [442, 456, "b", 1.04], [954, 466, "b", 1.1], [892, 520, "a", 0.95],
  ];

  const streetLamps: ReadonlyArray<[number, number]> = [
    [282, 250], [704, 250], [404, 306], [576, 306], [344, 376], [602, 336], [748, 336],
  ];

  return (
    <svg
      viewBox="0 0 1000 600"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid={`atelier-backdrop-${atmosphere}`}
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
    >
      <defs>
        <linearGradient id={`lawn-${uid}`} x1="0" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor={pal.lawnTop} />
          <stop offset="100%" stopColor={pal.lawnBottom} />
        </linearGradient>
        <linearGradient id={`pond-${uid}`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0%" stopColor={pal.waterShallow} />
          <stop offset="100%" stopColor={pal.waterDeep} />
        </linearGradient>
        <radialGradient id={`lamp-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={pal.lampHalo} stopOpacity={pal.lampOpacity} />
          <stop offset="100%" stopColor={pal.lampHalo} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Lush Rolling Campus Meadow Ground */}
      <rect x="0" y="0" width="1000" height="600" fill={`url(#lawn-${uid})`} />
      <ellipse cx="490" cy="306" rx="260" ry="145" fill={pal.meadowPatch} opacity="0.34" />
      <ellipse cx="835" cy="378" rx="145" ry="110" fill={pal.meadowPatch} opacity="0.28" />
      <ellipse cx="210" cy="488" rx="170" ry="86" fill={pal.meadowPatch} opacity="0.24" />

      {/* Winding Spring Creek & Lotus Starlight Pond (South-East, Spanned by Bridge at y=348) */}
      <path
        d="M 655 278 Q 672 315 665 352 Q 655 395 672 425 C 735 432 762 478 738 532 C 708 574 612 572 592 522 C 578 482 612 438 642 418 Q 638 382 645 350 Q 648 312 638 282 Z"
        fill={`url(#pond-${uid})`}
        stroke={pal.roadBorder}
        strokeWidth="3"
      />
      <ellipse cx="647" cy="280" rx="18" ry="9" fill="#7F8C8D" />
      <ellipse cx="662" cy="276" rx="12" ry="7" fill="#95A5A6" />
      {/* Animated Water Ripples on Pond */}
      <ellipse cx="668" cy="482" rx="26" ry="12" fill="none" stroke="#E0F2FE" strokeWidth="1.4" opacity="0.55" className="atelier-water-ripple" />
      <ellipse cx="642" cy="518" rx="18" ry="8" fill="none" stroke="#E0F2FE" strokeWidth="1.2" opacity="0.45" className="atelier-water-ripple" />
      <circle cx="698" cy="502" r="7" fill="#40916C" opacity="0.85" />
      <circle cx="622" cy="492" r="5.5" fill="#52B788" opacity="0.85" />

      {/* Cobblestone Town Roads & Central梧桐广场 */}
      <g stroke={pal.roadBorder} strokeWidth="3" fill={pal.roadFill}>
        {/* NW Avenue to Command Studio Door (240, 240) */}
        <path d="M 222 236 L 258 236 L 366 286 L 434 286 L 420 310 L 348 308 L 222 252 Z" />
        {/* NE Avenue to Code Foundry Door (750, 240) */}
        <path d="M 732 236 L 768 236 L 642 292 L 552 292 L 564 312 L 656 310 L 768 252 Z" />
        {/* SW Avenue to Pour-Over Café & Terrace */}
        <path d="M 306 342 L 428 316 L 444 342 L 386 382 L 306 372 Z" />
        {/* East Avenue to Bridge & Reading Garden */}
        <path d="M 556 326 L 614 338 L 732 338 L 842 332 L 866 392 L 836 402 L 818 358 L 730 360 L 612 360 L 548 348 Z" />
      </g>

      {/* Central Circular Cobblestone Plaza (490, 312) */}
      <ellipse cx="490" cy="312" rx="96" ry="54" fill={pal.plazaStone} stroke={pal.roadBorder} strokeWidth="3.5" />
      <ellipse cx="490" cy="312" rx="76" ry="41" fill="none" stroke={pal.roadBorder} strokeWidth="1.4" strokeDasharray="6 5" opacity="0.65" />
      {/* Park Benches & Signpost on Plaza */}
      <rect x="424" y="274" width="28" height="8" rx="2.5" fill="#8C6542" stroke="#5E4229" strokeWidth="1" />
      <rect x="528" y="274" width="28" height="8" rx="2.5" fill="#8C6542" stroke="#5E4229" strokeWidth="1" />
      <rect x="476" y="354" width="28" height="8" rx="2.5" fill="#8C6542" stroke="#5E4229" strokeWidth="1" />
      {/* Multi-Tier Stone Fountain in Plaza Center */}
      <ellipse cx="490" cy="310" rx="28" ry="17" fill={pal.waterShallow} stroke="#78716C" strokeWidth="3.5" />
      <ellipse cx="490" cy="310" rx="19" ry="11" fill="none" stroke="#F0F9FF" strokeWidth="1.4" className="atelier-water-ripple" />
      <ellipse cx="490" cy="307" rx="10" ry="6" fill="#A8A29E" />
      <circle cx="490" cy="304" r="3.5" fill="#E0F2FE" />

      {/* Arched Wooden Footbridge Over Creek (600..726, y=334..362) */}
      <g>
        <rect x="606" y="335" width="116" height="26" rx="4" fill="#B07D4F" stroke="#6E4726" strokeWidth="2" />
        {[618, 632, 646, 660, 674, 688, 702, 714].map((bx) => (
          <line key={bx} x1={bx} y1="336" x2={bx} y2="360" stroke="#7C5330" strokeWidth="1.5" />
        ))}
        <line x1="606" y1="334" x2="722" y2="334" stroke="#5C3A1E" strokeWidth="3.5" strokeLinecap="round" />
        <line x1="606" y1="362" x2="722" y2="362" stroke="#5C3A1E" strokeWidth="3.5" strokeLinecap="round" />
      </g>

      {/* ZONE 1: 主理中枢署 Command Studio (NW Open-Roof Cutaway Pavilion: x=62..382, y=64..238) */}
      <g>
        <rect x="66" y="70" width="318" height="172" rx="10" fill="#0F172A" opacity="0.16" />
        <rect x="62" y="64" width="318" height="172" rx="10" fill={pal.floorOak} />
        {[98, 132, 166, 200].map((ly) => <line key={ly} x1="66" y1={ly} x2="376" y2={ly} stroke="#8C673E" strokeWidth="1" opacity="0.28" />)}
        {/* Cutaway Walls Leaving South Doorway Gap at x=216..264 */}
        <path d="M 216 236 L 62 236 L 62 64 L 380 64 L 380 236 L 264 236" fill="none" stroke={pal.wallCutaway} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        {/* Warm Interior Glow at Dusk/Night/Rain */}
        {(pal.darkInterior || atmosphere === "dusk" || atmosphere === "rain") && (
          <rect x="66" y="68" width="310" height="164" rx="7" fill="#FDE68A" opacity={pal.darkInterior ? 0.16 : 0.08} />
        )}
        {/* Chief Desk 1 (150, 125) & Desk 2 (280, 125) */}
        <rect x="114" y="102" width="72" height="28" rx="4" fill="#B58354" stroke="#6E4726" strokeWidth="1.6" />
        <rect x="134" y="106" width="32" height="8" rx="2" fill="#1E293B" />
        <rect x="138" y="108" width="20" height="3" rx="1" fill="#38BDF8" className="atelier-code-stream" />
        <rect x="244" y="102" width="72" height="28" rx="4" fill="#B58354" stroke="#6E4726" strokeWidth="1.6" />
        <rect x="264" y="106" width="32" height="8" rx="2" fill="#1E293B" />
        {/* Spinning Hi-Fi Vinyl Credenza (x=82..152, y=184..216) */}
        <rect x="80" y="186" width="74" height="26" rx="4" fill="#7C5330" stroke="#4E331B" strokeWidth="1.4" />
        <g className="atelier-vinyl-spin">
          <circle cx="102" cy="199" r="9.5" fill="#1E293B" />
          <circle cx="102" cy="199" r="3.2" fill="#E76F51" />
          <line x1="95" y1="199" x2="99" y2="199" stroke="#94A3B8" strokeWidth="1" />
        </g>
        <rect x="122" y="192" width="24" height="12" rx="2" fill="#334155" />
        <rect x="125" y="195" width="7" height="6" rx="1" fill="#FDE68A" className="atelier-vu-pulse" />
        <path d="M108 182 L108 173 L115 171 L115 180" fill="none" stroke="#E76F51" strokeWidth="1.4" className="atelier-float-note" />
        {/* Strategy Blueprint Table (x=296..360, y=178..212) */}
        <rect x="294" y="178" width="64" height="32" rx="5" fill="#9C744F" stroke="#5E4229" strokeWidth="1.4" />
        <rect x="304" y="184" width="44" height="20" rx="2" fill="#DBEAFE" opacity="0.88" />
        <line x1="310" y1="190" x2="340" y2="190" stroke="#3B82F6" strokeWidth="1.5" />
        <line x1="310" y1="196" x2="332" y2="196" stroke="#3B82F6" strokeWidth="1.5" />
        <text x="76" y="84" fill={pal.darkInterior ? "#E2E8F0" : "#5C4430"} fontSize="11" fontWeight="600">主理中枢署 · COMMAND</text>
      </g>

      {/* ZONE 2: 极客代码舱 Code Foundry (NE Open-Roof Cutaway Lab: x=616..940, y=64..238) */}
      <g>
        <rect x="620" y="70" width="322" height="172" rx="10" fill="#0F172A" opacity="0.16" />
        <rect x="616" y="64" width="322" height="172" rx="10" fill={pal.floorLab} />
        {[106, 148, 190].map((ly) => <line key={ly} x1="620" y1={ly} x2="934" y2={ly} stroke="#64748B" strokeWidth="0.9" opacity="0.25" />)}
        {/* Cutaway Walls Leaving South Doorway Gap at x=726..774 */}
        <path d="M 726 236 L 616 236 L 616 64 L 938 64 L 938 236 L 774 236" fill="none" stroke={pal.wallCutaway} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        {(pal.darkInterior || atmosphere === "dusk" || atmosphere === "rain") && (
          <rect x="620" y="68" width="314" height="164" rx="7" fill="#38BDF8" opacity={pal.darkInterior ? 0.12 : 0.06} />
        )}
        {/* 3 North Coding Bays (665, 760, 855 at y=102) + 1 West Bay (665, 168) */}
        {[636, 732, 828].map((dx) => (
          <g key={dx}>
            <rect x={dx} y="98" width="62" height="24" rx="3.5" fill="#94A3B8" stroke="#475569" strokeWidth="1.4" />
            <rect x={dx + 14} y="101" width="34" height="8" rx="1.5" fill="#0F172A" />
            <rect x={dx + 18} y="103" width="22" height="3" rx="1" fill="#34D399" className="atelier-code-stream" />
          </g>
        ))}
        <rect x="636" y="164" width="62" height="24" rx="3.5" fill="#94A3B8" stroke="#475569" strokeWidth="1.4" />
        {/* Architecture Whiteboard (775, 182) & Blinking Server Rack (888, 174) */}
        <rect x="758" y="178" width="54" height="12" rx="2" fill="#F8FAFC" stroke="#64748B" strokeWidth="1.5" />
        <rect x="880" y="156" width="42" height="58" rx="4" fill="#1E293B" stroke="#475569" strokeWidth="1.5" />
        {[166, 178, 190, 202].map((sy, i) => (
          <g key={sy}>
            <rect x="887" y={sy} width="28" height="6" rx="1" fill="#334155" />
            <circle cx="892" cy={sy + 3} r="1.6" fill={i % 2 === 0 ? "#34D399" : "#38BDF8"} className="atelier-vu-pulse" />
          </g>
        ))}
        <text x="630" y="84" fill={pal.darkInterior ? "#E2E8F0" : "#334155"} fontSize="11" fontWeight="600">极客代码舱 · CODE FOUNDRY</text>
      </g>

      {/* ZONE 4: 手冲咖啡馆与露台 Pour-Over Café & Terrace (SW Cutaway: x=76..312, y=304..432) */}
      <g data-testid="atelier-espresso-lounge">
        <rect x="80" y="310" width="234" height="124" rx="10" fill="#0F172A" opacity="0.15" />
        <rect x="76" y="304" width="234" height="124" rx="10" fill={pal.floorCafe} />
        <rect x="114" y="368" width="146" height="48" rx="8" fill="#C86D51" opacity="0.55" />
        {/* Cutaway Walls Leaving East Terrace Doorway Gap at x=310, y=336..378 */}
        <path d="M 310 336 L 310 304 L 76 304 L 76 428 L 310 428 L 310 378" fill="none" stroke={pal.wallCutaway} strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="88" y="321" fill={pal.darkInterior ? "#FDE68A" : "#6E4726"} fontSize="10.5" fontWeight="600">手冲咖啡馆 · ESPRESSO CAFÉ</text>
        {/* Espresso Counter + Steaming La Marzocco */}
        <rect x="96" y="335" width="154" height="22" rx="4" fill="#8C6542" stroke="#5E4229" strokeWidth="1.4" />
        <rect x="108" y="329" width="38" height="14" rx="2.5" fill="#CBD5E1" stroke="#64748B" strokeWidth="1.2" />
        <path d="M120 326 Q118 319 122 314" fill="none" stroke="#F8FAFC" strokeWidth="1.6" strokeLinecap="round" className="atelier-steam-rise" />
        <path d="M134 326 Q132 319 136 314" fill="none" stroke="#F8FAFC" strokeWidth="1.6" strokeLinecap="round" className="atelier-steam-rise" />
        {/* Moss-Green Velvet Booth Sofa */}
        <rect x="96" y="392" width="112" height="24" rx="7" fill="#3A5A40" stroke="#2D4732" strokeWidth="1.5" />
        {/* Outdoor Bistro Parasol Tables on Terrace (355, 392) */}
        <circle cx="352" cy="396" r="18" fill="#FDE68A" stroke="#D97757" strokeWidth="3" />
        <circle cx="404" cy="392" r="16" fill="#FAF5EF" stroke="#4F6EF7" strokeWidth="3" />
      </g>

      {/* ZONE 5: 灵感书苑 Reading Garden Gazebo (SE: x=786..918, y=306..418) */}
      <g>
        <circle cx="835" cy="342" r="38" fill="#DFC39D" stroke="#8C6542" strokeWidth="4" />
        <circle cx="835" cy="342" r="16" fill="#9C744F" />
        <rect x="828" y="337" width="14" height="10" rx="1.5" fill="#FAF5EF" />
        <rect x="842" y="402" width="34" height="9" rx="3" fill="#8C6542" />
        <text x="790" y="432" fill={pal.darkInterior ? "#CBD5E1" : "#344E41"} fontSize="10.5" fontWeight="600">湖畔灵感书苑</text>
      </g>

      {/* Swaying Campus Ginkgo, Olive & Pine Trees */}
      {trees.map(([tx, ty, kind, sc], idx) => (
        <g key={idx} transform={`translate(${tx}, ${ty}) scale(${sc})`}>
          <ellipse cx="0" cy="18" rx="18" ry="8" fill="#0F172A" opacity="0.18" />
          <rect x="-3" y="4" width="6" height="15" rx="2" fill="#6E4F30" />
          <g className="atelier-foliage-sway">
            <circle cx="0" cy="-4" r="18" fill={kind === "a" ? pal.treeCanopyA : pal.treeCanopyB} />
            <circle cx="-10" cy="2" r="13" fill={kind === "a" ? pal.treeCanopyA : pal.treeCanopyB} opacity="0.9" />
            <circle cx="11" cy="3" r="12" fill={kind === "a" ? pal.treeCanopyA : pal.treeCanopyB} opacity="0.85" />
          </g>
        </g>
      ))}

      {/* Vintage Brass Campus Streetlamps + Warm Dusk/Night Halos */}
      {streetLamps.map(([lx, ly], idx) => (
        <g key={idx}>
          {pal.lampOpacity > 0.2 && <circle cx={lx} cy={ly - 10} r="42" fill={`url(#lamp-${uid})`} className="atelier-lamp-breathe" />}
          <line x1={lx} y1={ly + 8} x2={lx} y2={ly - 12} stroke="#334155" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx={lx} cy={ly - 14} r="4.5" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.2" />
        </g>
      ))}

      {/* Daytime Drifting Cloud Shadows / Gliding Birds */}
      {(atmosphere === "noon" || atmosphere === "dawn" || atmosphere === "dusk") && (
        <g opacity="0.55">
          <path d="M180 42 Q186 36 192 42 Q198 36 204 42" fill="none" stroke="#334155" strokeWidth="1.5" strokeLinecap="round" className="atelier-bird-glide" />
          <path d="M208 50 Q213 45 218 50 Q223 45 228 50" fill="none" stroke="#334155" strokeWidth="1.3" strokeLinecap="round" className="atelier-bird-glide" />
          <ellipse cx="480" cy="34" rx="46" ry="12" fill="#FFFFFF" opacity="0.32" className="atelier-cloud-drift" />
        </g>
      )}

      {/* Night Starry Reflection on Pond + Drifting Garden Fireflies */}
      {atmosphere === "night" && (
        <g data-testid="atelier-sky-night">
          {[635, 668, 692, 652].map((sx, idx) => (
            <circle key={sx} cx={sx} cy={472 + idx * 18} r="1.8" fill="#FEF08A" className="atelier-star-twinkle" />
          ))}
          {[775, 812, 868, 895, 742, 598].map((fx, idx) => (
            <circle key={fx} cx={fx} cy={328 + (idx % 3) * 44} r="2.4" fill="#FDE047" opacity="0.88" className="atelier-firefly-drift" />
          ))}
        </g>
      )}

      {/* Rain Diagonal Falling Streaks Across Whole Campus */}
      {atmosphere === "rain" && (
        <g data-testid="atelier-sky-rain" stroke="#E2E8F0" strokeLinecap="round">
          <g strokeWidth="1.4" opacity="0.52" className="atelier-rain-fall">
            {Array.from({ length: 28 }, (_, i) => {
              const rx = 45 + (i * 35) % 940;
              const ry = 24 + (i % 6) * 88;
              return <line key={i} x1={rx} y1={ry} x2={rx - 14} y2={ry + 32} />;
            })}
          </g>
          <g strokeWidth="1" opacity="0.38" className="atelier-rain-fall-fast">
            {Array.from({ length: 22 }, (_, i) => {
              const rx = 70 + (i * 43) % 920;
              const ry = 52 + (i % 5) * 96;
              return <line key={i} x1={rx} y1={ry} x2={rx - 10} y2={ry + 24} />;
            })}
          </g>
        </g>
      )}
    </svg>
  );
}

/** Compact Floating Town Telemetry Strip (Split-Flap + Braun Clock + MVP + Cat Counter) */
export function AtelierWallTelemetry({
  now, workingCount, blockedCount, loungeCount, errorCount, mvp, catPets, catPurring, onPetCat, onSelectMvp,
}: {
  atmosphere?: ResolvedAtelierAtmosphere; now: Date;
  workingCount: number; blockedCount: number; loungeCount: number; errorCount: number;
  mvp: AtelierMember | null; catPets: number; catPurring: boolean;
  onPetCat: () => void; onSelectMvp?: (member: AtelierMember) => void;
}) {
  const secAngle = now.getSeconds() * 6;
  const minAngle = now.getMinutes() * 6 + now.getSeconds() * 0.1;
  const hourAngle = ((now.getHours() % 12) + now.getMinutes() / 60) * 30;
  const flaps = [
    { label: "WORKING", value: String(workingCount).padStart(2, "0"), alert: false },
    { label: "WAITING", value: String(blockedCount).padStart(2, "0"), alert: blockedCount > 0 },
    { label: "ROAMING", value: String(loungeCount).padStart(2, "0"), alert: false },
    { label: "STREAK", value: errorCount === 0 ? "0 ERR" : `${errorCount} ERR`, alert: errorCount > 0 },
  ];

  return (
    <div className="pointer-events-none relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2.5 px-5 pt-2">
      <div data-testid="atelier-split-flap" className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-edge bg-panel/88 px-2.5 py-1.5 shadow-sm backdrop-blur-md">
        <svg width="34" height="34" viewBox="-40 -40 80 80" aria-hidden="true" data-testid="atelier-analog-clock" className="me-1 shrink-0">
          <circle cx="0" cy="0" r="36" fill="#FAF7F2" stroke="#685342" strokeWidth="5" />
          <line x1="0" y1="0" x2={Math.sin((hourAngle * Math.PI) / 180) * 16} y2={-Math.cos((hourAngle * Math.PI) / 180) * 16} stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
          <line x1="0" y1="0" x2={Math.sin((minAngle * Math.PI) / 180) * 24} y2={-Math.cos((minAngle * Math.PI) / 180) * 24} stroke="#334155" strokeWidth="3" strokeLinecap="round" />
          <line x1="0" y1="4" x2={Math.sin((secAngle * Math.PI) / 180) * 26} y2={-Math.cos((secAngle * Math.PI) / 180) * 26} stroke="#E04F33" strokeWidth="2" strokeLinecap="round" />
          <circle cx="0" cy="0" r="3.5" fill="#E04F33" />
        </svg>
        {flaps.map((flap) => (
          <div key={flap.label} className={cn("relative flex min-w-[56px] flex-col items-center rounded-lg border px-2 py-0.5", flap.alert ? "border-warning bg-warning/15 text-warning" : "border-hairline bg-inset text-ink")}>
            <span className="text-[10px] font-medium tracking-wider text-ink-tertiary">{flap.label}</span>
            <span className="font-mono text-[13px] font-semibold leading-4 tabular-nums">{flap.value}</span>
          </div>
        ))}
      </div>

      <div className="pointer-events-auto flex items-center gap-2">
        <div className="flex items-center gap-2 rounded-xl border border-edge bg-panel/88 px-3 py-1.5 shadow-sm backdrop-blur-md">
          <button type="button" data-testid="atelier-studio-cat" onClick={onPetCat} className={cn("flex items-center gap-1.5 rounded-lg text-start", SIMPLE_ROW_FOCUS)}>
            <Heart size={13} className={cn("shrink-0", catPurring ? "text-warning" : "text-ink-secondary")} aria-hidden="true" />
            <span className="text-[12px] font-semibold text-ink">橘猫阿斑</span>
          </button>
          <span data-testid="atelier-cat-counter" className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">今日撸猫 {catPets}</span>
        </div>

        {mvp && (
          <button type="button" data-testid="atelier-mvp-plaque" onClick={() => onSelectMvp?.(mvp)} className={cn("group flex items-center gap-2 rounded-xl border border-warning/45 bg-panel/88 px-3 py-1.5 text-start shadow-sm backdrop-blur-md", SIMPLE_ROW_FOCUS)}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning"><Sparkles size={13} aria-hidden="true" /></span>
            <span className="min-w-0">
              <span className="block text-[10px] font-semibold tracking-wide text-warning">工坊之星 · MVP</span>
              <span className="flex items-center gap-1.5">
                <span dir="auto" className="max-w-[120px] truncate text-[12px] font-semibold text-ink">{mvp.name}</span>
                <span className="text-[11px] font-medium text-ink-secondary tabular-nums">{formatAtelierTokens(mvp.tokensUsed)}</span>
              </span>
            </span>
          </button>
        )}
      </div>

      {/* Hidden-aria landmark badge for coffee lounge compatibility */}
      <span className="sr-only"><Coffee size={12} aria-hidden="true" /></span>
    </div>
  );
}
