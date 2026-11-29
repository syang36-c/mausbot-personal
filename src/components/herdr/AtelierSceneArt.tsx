import { useId } from "react";
import { AlertCircle, Coffee, Heart, Sparkles } from "lucide-react";
import { BotAvatar, type BotAvatarProps } from "@/components/Avatar";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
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
  skyTop: string; skyMid: string; skyHorizon: string; hillFar: string; hillNear: string;
  wallUpper: string; wallLower: string; archFrame: string; beamColor: string; beamOpacity: number;
  floorTop: string; floorBottom: string; plankStroke: string; baseboard: string;
  rugOuter: string; rugInner: string; rugAccent: string; lampOpacity: number; darkInterior: boolean;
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
    skyTop: "#E5988B", skyMid: "#F4C297", skyHorizon: "#FDE7B6", hillFar: "#B09398", hillNear: "#847582",
    wallUpper: "#F6EEE4", wallLower: "#EBDDCC", archFrame: "#78614D", beamColor: "#FFE8B0", beamOpacity: 0.3,
    floorTop: "#DCBC94", floorBottom: "#C19A6E", plankStroke: "#A88157", baseboard: "#6B523A",
    rugOuter: "#C46D53", rugInner: "#F1E5D3", rugAccent: "#3E5C76", lampOpacity: 0.25, darkInterior: false,
  },
  noon: {
    skyTop: "#549FCE", skyMid: "#8FC9E8", skyHorizon: "#DCF0FA", hillFar: "#7FA688", hillNear: "#4F776D",
    wallUpper: "#F8F2E8", wallLower: "#EEE3D2", archFrame: "#6B5744", beamColor: "#FFF7D6", beamOpacity: 0.26,
    floorTop: "#E1C59F", floorBottom: "#C8A47A", plankStroke: "#AD8A61", baseboard: "#685039",
    rugOuter: "#C86D51", rugInner: "#F3E9D8", rugAccent: "#3D5A80", lampOpacity: 0.14, darkInterior: false,
  },
  dusk: {
    skyTop: "#3B3363", skyMid: "#C86D5E", skyHorizon: "#F7BE7A", hillFar: "#5C4969", hillNear: "#3C3248",
    wallUpper: "#E2D2C5", wallLower: "#CFB9A8", archFrame: "#574538", beamColor: "#FFB677", beamOpacity: 0.28,
    floorTop: "#BC946F", floorBottom: "#9A7351", plankStroke: "#805C3E", baseboard: "#4C3727",
    rugOuter: "#A85742", rugInner: "#DFCBB5", rugAccent: "#354F6B", lampOpacity: 0.78, darkInterior: false,
  },
  night: {
    skyTop: "#0D152B", skyMid: "#192649", skyHorizon: "#2A3C68", hillFar: "#16213A", hillNear: "#0E1628",
    wallUpper: "#212634", wallLower: "#191E2A", archFrame: "#454E63", beamColor: "#6B8AC4", beamOpacity: 0.14,
    floorTop: "#342B25", floorBottom: "#241D18", plankStroke: "#483A31", baseboard: "#16110E",
    rugOuter: "#6E3B30", rugInner: "#4A423B", rugAccent: "#2B3E58", lampOpacity: 0.95, darkInterior: true,
  },
  rain: {
    skyTop: "#3F505F", skyMid: "#607484", skyHorizon: "#8DA0AE", hillFar: "#4D606C", hillNear: "#374752",
    wallUpper: "#DBD7D0", wallLower: "#C7C0B5", archFrame: "#54575B", beamColor: "#D6E3EC", beamOpacity: 0.15,
    floorTop: "#AF9579", floorBottom: "#90765B", plankStroke: "#765F47", baseboard: "#48392A",
    rugOuter: "#9E5844", rugInner: "#D9CFC1", rugAccent: "#3B5266", lampOpacity: 0.88, darkInterior: false,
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

export function AtelierArchitecturalBackdrop({ atmosphere }: { atmosphere: ResolvedAtelierAtmosphere; now?: Date }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pal = ATELIER_PALETTES[atmosphere];

  return (
    <svg viewBox="0 0 1440 800" preserveAspectRatio="none" aria-hidden="true" data-testid={`atelier-backdrop-${atmosphere}`} className="pointer-events-none absolute inset-0 h-full w-full select-none">
      <defs>
        <linearGradient id={`wall-${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={pal.wallUpper} /><stop offset="100%" stopColor={pal.wallLower} /></linearGradient>
        <linearGradient id={`floor-${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={pal.floorTop} /><stop offset="100%" stopColor={pal.floorBottom} /></linearGradient>
        <linearGradient id={`beam-${uid}`} x1="0" y1="0" x2="0.2" y2="1"><stop offset="0%" stopColor={pal.beamColor} stopOpacity={pal.beamOpacity} /><stop offset="100%" stopColor={pal.beamColor} stopOpacity="0" /></linearGradient>
      </defs>
      <rect x="0" y="0" width="1440" height="392" fill={`url(#wall-${uid})`} />
      <rect x="0" y="0" width="1440" height="12" fill={pal.baseboard} opacity="0.82" />
      <rect x="330" y="12" width="10" height="380" fill={pal.archFrame} opacity="0.16" />
      <rect x="1096" y="12" width="10" height="380" fill={pal.archFrame} opacity="0.16" />
      <rect x="0" y="390" width="1440" height="12" fill={pal.baseboard} />
      <rect x="0" y="402" width="1440" height="398" fill={`url(#floor-${uid})`} />
      {[448, 500, 558, 622, 692, 762].map((fy) => <line key={fy} x1="0" y1={fy} x2="1440" y2={fy} stroke={pal.plankStroke} strokeWidth="1.3" opacity="0.36" />)}
      <g opacity={pal.darkInterior ? 0.58 : 0.84}>
        <rect x="56" y="468" width="900" height="274" rx="18" fill={pal.rugOuter} />
        <rect x="76" y="484" width="860" height="242" rx="12" fill={pal.rugInner} />
        <rect x="94" y="498" width="824" height="214" rx="8" fill="none" stroke={pal.rugOuter} strokeWidth="3" opacity="0.55" />
        <polygon points="260,605 340,532 420,605 340,678" fill={pal.rugAccent} opacity="0.22" />
        <polygon points="590,605 670,532 750,605 670,678" fill={pal.rugOuter} opacity="0.24" />
        <circle cx="505" cy="605" r="46" fill="#E9C46A" opacity="0.32" />
      </g>
      <ellipse cx="1216" cy="672" rx="196" ry="96" fill={pal.rugOuter} opacity={pal.darkInterior ? 0.48 : 0.74} />
      <ellipse cx="1216" cy="672" rx="166" ry="78" fill={pal.rugInner} opacity={pal.darkInterior ? 0.32 : 0.72} />
      <polygon points="430,360 660,360 770,750 490,750" fill={`url(#beam-${uid})`} />
      <polygon points="755,360 985,360 1095,750 815,750" fill={`url(#beam-${uid})`} />
      {/* Floating Golden Dust Motes in Volumetric Light Shafts */}
      {atmosphere !== "rain" && [
        [520, 460], [585, 520], [635, 485], [840, 475], [910, 540], [955, 495],
      ].map(([mx, my], idx) => (
        <circle key={idx} cx={mx} cy={my} r="2.2" fill={pal.beamColor} opacity="0.65" className="atelier-mote-float" />
      ))}
      <rect x="0" y="778" width="1440" height="22" fill={pal.baseboard} opacity="0.9" />
    </svg>
  );
}

export function AtelierWallTelemetry({
  atmosphere, now, workingCount, blockedCount, loungeCount, errorCount, mvp, onSelectMvp,
}: {
  atmosphere: ResolvedAtelierAtmosphere; now: Date;
  workingCount: number; blockedCount: number; loungeCount: number; errorCount: number;
  mvp: AtelierMember | null; onSelectMvp?: (member: AtelierMember) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pal = ATELIER_PALETTES[atmosphere];
  const secAngle = now.getSeconds() * 6;
  const minAngle = now.getMinutes() * 6 + now.getSeconds() * 0.1;
  const hourAngle = ((now.getHours() % 12) + now.getMinutes() / 60) * 30;
  const arches = [74, 386];
  const flaps = [
    { label: "WORKING", value: String(workingCount).padStart(2, "0"), alert: false },
    { label: "WAITING", value: String(blockedCount).padStart(2, "0"), alert: blockedCount > 0 },
    { label: "ON BREAK", value: String(loungeCount).padStart(2, "0"), alert: false },
    { label: "STREAK", value: errorCount === 0 ? "0 ERR" : `${errorCount} ERR`, alert: errorCount > 0 },
  ];

  return (
    <div className="relative z-10 grid shrink-0 grid-cols-[248px_minmax(0,1fr)_258px] items-start gap-3 px-5 pt-2.5">
      <div className="flex flex-col gap-2">
        <div data-testid="atelier-split-flap" className="grid grid-cols-2 gap-1.5 rounded-xl border border-edge bg-panel/90 p-2 shadow-sm backdrop-blur-md">
          {flaps.map((flap) => (
            <div key={flap.label} className={cn("relative flex flex-col items-center rounded-lg border px-2 py-1", flap.alert ? "border-warning bg-warning/15 text-warning" : "border-hairline bg-inset text-ink")}>
              <span className="text-[11px] font-medium tracking-wider text-ink-tertiary">{flap.label}</span>
              <span className="relative font-mono text-[14px] font-semibold leading-5 tabular-nums">{flap.value}</span>
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 top-[60%] h-px bg-hairline/70" />
            </div>
          ))}
        </div>

        <svg viewBox="0 0 248 132" preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="h-[118px] w-full overflow-visible">
          <rect x="6" y="6" width="166" height="40" rx="4" fill={pal.archFrame} opacity="0.88" />
          <rect x="12" y="11" width="154" height="30" rx="2" fill={pal.wallLower} opacity="0.34" />
          <rect x="20" y="15" width="9" height="25" rx="1.5" fill="#D97757" /><rect x="32" y="13" width="11" height="27" rx="1.5" fill="#4F6EF7" />
          <rect x="46" y="17" width="8" height="23" rx="1.5" fill="#E9C46A" /><circle cx="82" cy="30" r="9" fill="#2A9D8F" />
          <rect x="112" y="16" width="12" height="24" rx="1.5" fill="#E76F51" /><rect x="127" y="14" width="10" height="26" rx="1.5" fill="#52796F" />
          <rect x="10" y="76" width="158" height="42" rx="4" fill="#8C6542" stroke="#5E4229" strokeWidth="1.5" />
          <line x1="89" y1="78" x2="89" y2="116" stroke="#5E4229" strokeWidth="1.5" />
          <line x1="24" y1="118" x2="20" y2="130" stroke="#5E4229" strokeWidth="3" strokeLinecap="round" />
          <line x1="154" y1="118" x2="158" y2="130" stroke="#5E4229" strokeWidth="3" strokeLinecap="round" />
          {/* Spinning Vinyl Record + Pulsing Tube Amp VU + Floating Musical Note */}
          <rect x="20" y="64" width="60" height="12" rx="2.5" fill="#CBD5E1" />
          <g className="atelier-vinyl-spin">
            <circle cx="46" cy="61" r="14" fill="#1E293B" />
            <circle cx="46" cy="61" r="4.5" fill="#E76F51" />
            <line x1="36" y1="61" x2="41" y2="61" stroke="#94A3B8" strokeWidth="1" />
          </g>
          <line x1="68" y1="58" x2="54" y2="62" stroke="#94A3B8" strokeWidth="1.6" />
          <path d="M52 46 L52 36 L60 34 L60 44" fill="none" stroke="#E76F51" strokeWidth="1.5" className="atelier-float-note" />
          <circle cx="50.5" cy="46.5" r="2" fill="#E76F51" className="atelier-float-note" />
          <rect x="96" y="62" width="58" height="14" rx="2" fill="#334155" />
          <rect x="102" y="66" width="8" height="6" rx="1" fill="#FDE68A" className="atelier-vu-pulse" />
          <rect x="112" y="65" width="8" height="7" rx="1" fill="#34D399" className="atelier-vu-pulse" />
          <circle cx="136" cy="69" r="3" fill="#94A3B8" /><circle cx="145" cy="69" r="3" fill="#94A3B8" />
          {/* Swaying Potted Olive Tree */}
          <path d="M192 94 L224 94 L219 128 L197 128 Z" fill="#C87D55" />
          <line x1="208" y1="94" x2="208" y2="52" stroke="#6E4F30" strokeWidth="3.5" strokeLinecap="round" />
          <g className="atelier-foliage-sway">
            <circle cx="196" cy="52" r="14" fill="#52796F" /><circle cx="216" cy="46" r="16" fill="#749F82" /><circle cx="207" cy="32" r="13" fill="#84A98C" />
          </g>
        </svg>
      </div>

      <div className="flex items-start justify-center">
        <svg viewBox="0 0 680 264" preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="h-[246px] w-full max-w-[680px] overflow-visible">
          <defs>
            <linearGradient id={`wsky-${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={pal.skyTop} /><stop offset="58%" stopColor={pal.skyMid} /><stop offset="100%" stopColor={pal.skyHorizon} /></linearGradient>
            <clipPath id={`warches-${uid}`}>
              {arches.map((wx) => <path key={wx} d={`M ${wx} 226 L ${wx} 108 A 110 92 0 0 1 ${wx + 220} 108 L ${wx + 220} 226 Z`} />)}
            </clipPath>
          </defs>
          <g clipPath={`url(#warches-${uid})`}>
            <rect x="60" y="10" width="560" height="220" fill={`url(#wsky-${uid})`} />
            {atmosphere === "night" && (
              <g data-testid="atelier-sky-night">
                <circle cx="534" cy="68" r="20" fill="#FDE68A" /><circle cx="542" cy="62" r="17" fill={pal.skyTop} />
                {[118, 168, 224, 262, 422, 476, 578].map((sx, idx) => <circle key={sx} cx={sx} cy={44 + (idx % 3) * 22} r={idx % 2 === 0 ? 2.1 : 1.4} fill="#F8FAFC" className="atelier-star-twinkle" />)}
              </g>
            )}
            {(atmosphere === "noon" || atmosphere === "dawn" || atmosphere === "dusk") && (
              <g opacity="0.9">
                <circle cx={atmosphere === "dawn" ? 168 : atmosphere === "noon" ? 216 : 512} cy={atmosphere === "noon" ? 66 : 124} r="24" fill="#FFF3B0" />
                <path d="M120 96 Q146 76 176 90 Q202 78 224 96 Z" fill="#FFFFFF" opacity="0.62" className="atelier-cloud-drift" />
                <path d="M430 84 Q458 62 488 78 Q514 68 536 86 Z" fill="#FFFFFF" opacity="0.54" className="atelier-cloud-drift-slow" />
                <path d="M245 74 Q250 69 255 74 Q260 69 265 74" fill="none" stroke="#475569" strokeWidth="1.4" strokeLinecap="round" className="atelier-bird-glide" />
                <path d="M268 82 Q272 78 276 82 Q280 78 284 82" fill="none" stroke="#475569" strokeWidth="1.2" strokeLinecap="round" className="atelier-bird-glide" />
              </g>
            )}
            <path d="M74 188 L74 166 L96 166 L96 152 L114 152 L114 140 L122 128 L130 140 L130 162 L156 162 L156 148 L182 148 L182 188 Z" fill={pal.hillFar} opacity="0.65" />
            <path d="M420 186 L420 158 L444 158 L444 144 L468 144 L468 164 L492 164 L492 150 L516 150 L516 186 Z" fill={pal.hillFar} opacity="0.6" />
            {atmosphere === "night" && [102, 120, 452, 498].map((wx) => <rect key={wx} x={wx} y="154" width="4" height="6" rx="0.8" fill="#FDE68A" opacity="0.7" className="atelier-star-twinkle" />)}
            <path d="M60 226 L60 178 Q210 138 350 174 T620 168 L620 226 Z" fill={pal.hillFar} />
            <path d="M60 226 L60 198 Q240 164 410 194 T620 188 L620 226 Z" fill={pal.hillNear} />
            {atmosphere === "rain" && (
              <g data-testid="atelier-sky-rain" stroke="#E2E8F0" strokeLinecap="round">
                <g strokeWidth="1.5" opacity="0.68" className="atelier-rain-fall">
                  {Array.from({ length: 16 }, (_, i) => { const rx = 86 + i * 32; const ry = 30 + (i % 4) * 36; return <line key={i} x1={rx} y1={ry} x2={rx - 12} y2={ry + 28} />; })}
                </g>
                <g strokeWidth="1.1" opacity="0.48" className="atelier-rain-fall-fast">
                  {Array.from({ length: 14 }, (_, i) => { const rx = 102 + i * 36; const ry = 44 + (i % 5) * 30; return <line key={i} x1={rx} y1={ry} x2={rx - 10} y2={ry + 24} />; })}
                </g>
              </g>
            )}
          </g>
          {arches.map((wx) => (
            <g key={wx}>
              <path d={`M ${wx} 226 L ${wx} 108 A 110 92 0 0 1 ${wx + 220} 108 L ${wx + 220} 226 Z`} fill="none" stroke={pal.archFrame} strokeWidth="7" />
              <line x1={wx + 73} y1="26" x2={wx + 73} y2="226" stroke={pal.archFrame} strokeWidth="2.8" opacity="0.82" />
              <line x1={wx + 147} y1="26" x2={wx + 147} y2="226" stroke={pal.archFrame} strokeWidth="2.8" opacity="0.82" />
              <line x1={wx} y1="116" x2={wx + 220} y2="116" stroke={pal.archFrame} strokeWidth="3.2" opacity="0.85" />
              <line x1={wx} y1="172" x2={wx + 220} y2="172" stroke={pal.archFrame} strokeWidth="2.8" opacity="0.78" />
              <rect x={wx - 10} y="224" width="240" height="9" rx="3" fill={pal.archFrame} />
            </g>
          ))}
          {[30, 340, 648].map((px) => (
            <g key={px} className="atelier-foliage-sway">
              <line x1={px} y1="0" x2={px} y2="54" stroke={pal.archFrame} strokeWidth="2" />
              <path d={`M ${px - 16} 54 L ${px + 16} 54 L ${px + 11} 76 L ${px - 11} 76 Z`} fill="#C87D55" />
              <circle cx={px - 8} cy="53" r="8" fill="#4A7C59" /><circle cx={px + 2} cy="49" r="10" fill="#5C946E" /><circle cx={px + 11} cy="54" r="7.5" fill="#3D6B4C" />
              <path d={`M ${px - 9} 62 Q ${px - 18} 92 ${px - 10} 118`} fill="none" stroke="#4A7C59" strokeWidth="3.5" strokeLinecap="round" />
              <path d={`M ${px + 9} 64 Q ${px + 18} 96 ${px + 8} 124`} fill="none" stroke="#5C946E" strokeWidth="3" strokeLinecap="round" />
            </g>
          ))}
          <g transform="translate(292, 232)">
            <rect x="0" y="8" width="96" height="8" rx="2.5" fill="#A47951" />
            <line x1="14" y1="16" x2="10" y2="32" stroke="#6E4F30" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="82" y1="16" x2="86" y2="32" stroke="#6E4F30" strokeWidth="2.8" strokeLinecap="round" />
            <rect x="14" y="1" width="32" height="7" rx="3.5" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="1" />
            <rect x="22" y="-4" width="28" height="6" rx="3" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1" />
            <circle cx="72" cy="2" r="7" fill="#52B788" /><rect x="66" y="3" width="12" height="6" rx="1.5" fill="#C86D51" />
          </g>
        </svg>
      </div>

      <div className="flex flex-col items-end gap-2">
        <div className="flex w-full items-center justify-end gap-2.5">
          <svg width="64" height="64" viewBox="-40 -40 80 80" aria-hidden="true" data-testid="atelier-analog-clock" className="shrink-0">
            <circle cx="0" cy="0" r="36" fill={pal.darkInterior ? "#161A24" : "#FAF7F2"} stroke={pal.archFrame} strokeWidth="4" />
            {Array.from({ length: 12 }, (_, idx) => { const a = (idx * 30 * Math.PI) / 180; return <line key={idx} x1={Math.sin(a) * 27} y1={-Math.cos(a) * 27} x2={Math.sin(a) * 31} y2={-Math.cos(a) * 31} stroke={pal.darkInterior ? "#CBD5E1" : "#475569"} strokeWidth={idx % 3 === 0 ? "2.2" : "1.2"} />; })}
            <line x1="0" y1="0" x2={Math.sin((hourAngle * Math.PI) / 180) * 16} y2={-Math.cos((hourAngle * Math.PI) / 180) * 16} stroke={pal.darkInterior ? "#F8FAFC" : "#1E293B"} strokeWidth="3" strokeLinecap="round" />
            <line x1="0" y1="0" x2={Math.sin((minAngle * Math.PI) / 180) * 24} y2={-Math.cos((minAngle * Math.PI) / 180) * 24} stroke={pal.darkInterior ? "#E2E8F0" : "#334155"} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="0" y1="4" x2={Math.sin((secAngle * Math.PI) / 180) * 26} y2={-Math.cos((secAngle * Math.PI) / 180) * 26} stroke="#E04F33" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="0" cy="0" r="3" fill="#E04F33" />
          </svg>
          {mvp && (
            <button type="button" data-testid="atelier-mvp-plaque" onClick={() => onSelectMvp?.(mvp)} className={cn("group flex min-w-0 flex-1 rounded-xl text-start", SIMPLE_ROW_FOCUS)}>
              <span className="atelier-actor-surface flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-warning/45 bg-panel/90 px-3 py-2 shadow-sm backdrop-blur-md transition-transform motion-reduce:transition-none group-hover:-translate-y-0.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning"><Sparkles size={15} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold tracking-wide text-warning">工坊之星 · MVP</span>
                  <span dir="auto" className="block truncate text-[12.5px] font-semibold text-ink">{mvp.name}</span>
                  <span className="block text-[11px] font-medium text-ink-secondary tabular-nums">{formatAtelierTokens(mvp.tokensUsed)}</span>
                </span>
              </span>
            </button>
          )}
        </div>
        <svg viewBox="0 0 240 112" aria-hidden="true" className="h-[96px] w-[232px] overflow-visible">
          {[68, 174].map((lx) => (
            <g key={lx}>
              <line x1={lx} y1="0" x2={lx} y2="44" stroke={pal.archFrame} strokeWidth="2" />
              <polygon points={`${lx - 26},62 ${lx + 26},62 ${lx + 64},112 ${lx - 64},112`} fill="#FDE68A" opacity={pal.darkInterior ? 0.28 : 0.18} className="atelier-lamp-breathe" />
              <path d={`M ${lx - 22} 62 Q ${lx} 38 ${lx + 22} 62 Z`} fill="#D4A359" stroke="#8C673E" strokeWidth="1.5" />
              <circle cx={lx} cy="63" r="4.5" fill="#FFFBEB" />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

function AtelierCharacterSvg({ rig, working }: { rig: Exclude<AtelierRigKind, "bot">; working: boolean }) {
  const sweater = rig === "claude" ? "#D97757" : rig === "codex" ? "#4361EE" : rig === "agy" ? "#EDE6DA" : "#2A9D8F";
  const accent = rig === "claude" ? "#F4A261" : rig === "codex" ? "#90E0EF" : rig === "agy" ? "#3186FF" : "#52B788";
  const hair = rig === "claude" ? "#58392A" : rig === "codex" ? "#1E293B" : rig === "agy" ? "#3B332B" : "#283618";

  return (
    <svg width="70" height="70" viewBox="0 0 72 72" aria-hidden="true" className="overflow-visible">
      <rect x="14" y="30" width="44" height="30" rx="10" fill="#4A5568" stroke="#2D3748" strokeWidth="1.5" />
      {rig === "agy" && <polygon points="58,6 65,14 58,22 51,14" fill="#3186FF" stroke="#FBBC04" strokeWidth="1.5" className={cn(working && "atelier-float-note")} />}
      <g className={cn(working ? "atelier-head-scan" : "atelier-breath-bob")}>
        {rig === "codex" && <path d="M19 27 A17 16 0 0 1 53 27" fill="none" stroke="#334155" strokeWidth="4.2" strokeLinecap="round" />}
        <circle cx="22" cy="26" r="3.2" fill="#E9C29D" /><circle cx="50" cy="26" r="3.2" fill="#E9C29D" /><circle cx="36" cy="25" r="13.5" fill="#F4D3B2" />
        <path d="M21 24 C20 9 52 9 51 24 C47 17 40 16 34 19 C28 16 24 19 21 24 Z" fill={hair} />
        <g className="atelier-eye-blink">
          {rig === "claude" && (<g stroke="#4A3525" strokeWidth="1.7" fill="none"><circle cx="31" cy="26" r="4.2" /><circle cx="41" cy="26" r="4.2" /><line x1="35.2" y1="26" x2="36.8" y2="26" /></g>)}
          {rig === "codex" && (<><rect x="17" y="21" width="5.5" height="11" rx="2.5" fill="#64748B" /><rect x="49.5" y="21" width="5.5" height="11" rx="2.5" fill="#64748B" /></>)}
          {(rig === "gemini" || rig === "shell") && <rect x="25" y="22.5" width="22" height="5.5" rx="2.5" fill={accent} opacity="0.88" />}
          {rig !== "claude" && rig !== "gemini" && rig !== "shell" && (<><circle cx="31" cy="26" r="1.7" fill="#1E293B" /><circle cx="41" cy="26" r="1.7" fill="#1E293B" /></>)}
        </g>
        <path d="M33 31.5 Q36 34 39 31.5" fill="none" stroke="#6B4F3B" strokeWidth="1.5" strokeLinecap="round" />
      </g>
      <path d="M16 62 C17 43 25 39 36 39 C47 39 55 43 56 62 Z" fill={sweater} />
      <path d="M30 39 L36 46 L42 39" fill="none" stroke={accent} strokeWidth="2.4" strokeLinecap="round" />
      <ellipse cx="27" cy="61" rx="4" ry="2.8" fill="#F4D3B2" className={cn(working && "atelier-hand-type-l")} />
      <ellipse cx="45" cy="61" rx="4" ry="2.8" fill="#F4D3B2" className={cn(working && "atelier-hand-type-r")} />
    </svg>
  );
}

export function AtelierDeskUnit({
  member, deskIndex = 0, selected, giftedCups, giftedNow = false, rollCallActive, darkInterior, onSelect, onTeleport,
}: {
  member: AtelierMember; deskIndex?: number; selected: boolean; giftedCups: number; giftedNow?: boolean;
  rollCallActive: boolean; darkInterior: boolean; onSelect: () => void; onTeleport: () => void;
}) {
  const isWorking = member.status === "working";
  const isBlocked = member.status === "blocked";
  const cups = espressoCupsForMember(member.tokensUsed, giftedCups);

  return (
    <div className="relative flex w-[206px] shrink-0 flex-col items-center justify-end pt-11">
      {giftedNow && (
        <div data-testid="atelier-espresso-toast" className="pointer-events-none absolute -top-1 z-30 inline-flex items-center gap-1 rounded-full border border-warning/50 bg-panel px-2.5 py-0.5 text-[11px] font-semibold text-warning shadow-md">
          <Sparkles size={11} aria-hidden="true" />
          <span>+1 Espresso</span>
        </div>
      )}
      {!giftedNow && (rollCallActive || isBlocked) && (
        <div className={cn("pointer-events-none absolute z-20 max-w-[198px] rounded-xl border px-2.5 py-1 text-[11.5px] font-medium shadow-md", deskIndex % 2 === 1 ? "-top-1" : "top-2", isBlocked ? "border-warning bg-panel text-warning" : "border-edge bg-panel/95 text-ink")}>
          <div dir="auto" className="truncate">{isBlocked ? `等待确认 · ${member.projectLabel}` : `${member.projectLabel} · ${member.statusText}`}</div>
        </div>
      )}
      <button type="button" data-testid={`atelier-desk-${member.id}`} onClick={onSelect} onDoubleClick={onTeleport} className={cn("group relative flex w-full flex-col items-center rounded-2xl px-2 pt-2 pb-1.5 text-start", SIMPLE_ROW_FOCUS, selected && "ring-2 ring-accent bg-accent/10")}>
        <div className="atelier-actor-surface flex w-full flex-col items-center transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
          <div className="relative z-10 -mb-3.5 flex items-end justify-center">
            {member.rig === "bot" && member.botProfile ? (
              <div className="relative flex items-center justify-center pt-1">
                <span aria-hidden="true" className="absolute inset-x-0 top-3 bottom-0 rounded-t-xl border border-hairline bg-raised/90" />
                <div className="relative z-10 p-1"><BotAvatar bot={member.botProfile} size={56} state={isWorking ? "working" : isBlocked ? "alerting" : "happy"} animated /></div>
              </div>
            ) : (
              <AtelierCharacterSvg rig={member.rig === "bot" ? "claude" : member.rig} working={isWorking} />
            )}
          </div>
          <svg width="194" height="96" viewBox="0 0 194 96" aria-hidden="true" className="relative z-20 overflow-visible">
            <ellipse cx="97" cy="91" rx="84" ry="6" fill="#0F172A" opacity="0.22" />
            <rect x="64" y="47" width="44" height="4" rx="1.5" fill="#CBD5E1" />
            <path d="M24 51 L16 22 L34 13" fill="none" stroke="#D4A359" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M28 10 L43 16 L37 22 L25 17 Z" fill="#E0B36A" />
            {(isWorking || darkInterior) && <polygon points="34,20 8,51 58,51" fill="#FDE68A" opacity={darkInterior ? 0.36 : 0.24} className="atelier-lamp-breathe" />}
            {isWorking && <ellipse cx="100" cy="27" rx="42" ry="22" fill="#38BDF8" opacity={darkInterior ? 0.22 : 0.12} className="atelier-lamp-breathe" />}
            <rect x="65" y="7" width="70" height="39" rx="5" fill="#1E2430" stroke="#475569" strokeWidth="2" />
            <rect x="95" y="46" width="10" height="6" fill="#64748B" /><rect x="84" y="50" width="32" height="3" rx="1.5" fill="#475569" />
            <g className={cn(isWorking && "atelier-code-stream")}>
              <rect x="73" y="15" width={isWorking ? "40" : "24"} height="3.5" rx="1.5" fill={isBlocked ? "#F59E0B" : "#38BDF8"} opacity={isWorking ? 0.95 : 0.55} />
              <rect x="73" y="22" width={isWorking ? "50" : "32"} height="3.5" rx="1.5" fill="#34D399" opacity={isWorking ? 0.92 : 0.48} />
              <rect x="73" y="29" width="30" height="3.5" rx="1.5" fill="#A78BFA" opacity={isWorking ? 0.88 : 0.42} />
              <rect x="73" y="36" width={isWorking ? "44" : "18"} height="3" rx="1.5" fill="#F472B6" opacity={isWorking ? 0.8 : 0.35} />
            </g>
            {Array.from({ length: cups }, (_, idx) => { const cx = 34 + idx * 14; return (<g key={idx}><rect x={cx} y="42" width="10" height="9" rx="2" fill="#FAF5EF" stroke="#94A3B8" strokeWidth="1" /><path d={`M ${cx + 5} 39 Q ${cx + 3} 34 ${cx + 6} 29`} fill="none" stroke="#CBD5E1" strokeWidth="1.2" opacity="0.78" className="atelier-steam-rise" /></g>); })}
            {isBlocked && (
              <g data-testid="atelier-service-bell" transform="translate(154, 34)" className="atelier-bell-ring">
                <path d="M-9 16 A9 9 0 0 1 9 16 Z" fill="#F59E0B" /><rect x="-11" y="16" width="22" height="3" rx="1" fill="#B45309" /><circle cx="0" cy="6" r="2.2" fill="#FBBF24" />
                <path d="M-13 6 Q-16 0 -10 -4" fill="none" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" /><path d="M13 6 Q16 0 10 -4" fill="none" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" />
              </g>
            )}
            <rect x="8" y="51" width="178" height="9" rx="3" fill="#C89F70" stroke="#8C673E" strokeWidth="1.5" />
            <rect x="18" y="60" width="10" height="30" rx="2" fill="#7C5B38" />
            <rect x="126" y="60" width="48" height="30" rx="3" fill="#B58B5D" stroke="#8C673E" strokeWidth="1.2" />
            <line x1="132" y1="74" x2="168" y2="74" stroke="#8C673E" strokeWidth="1.2" />
            <rect x="145" y="66" width="10" height="2.5" rx="1" fill="#6E4F30" /><rect x="145" y="79" width="10" height="2.5" rx="1" fill="#6E4F30" />
          </svg>
          <div className="mt-0.5 flex w-full items-center gap-1.5 rounded-lg border border-hairline bg-panel/90 px-2.5 py-1 shadow-2xs backdrop-blur-xs">
            {member.rig !== "bot" ? <AgentBrandIcon program={member.rig} size={13} className="shrink-0" /> : <span className={cn("size-2 shrink-0 rounded-full", isBlocked ? "bg-warning" : isWorking ? "bg-success" : "bg-accent")} />}
            <span dir="auto" className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink">{member.name}</span>
            {isBlocked && <AlertCircle size={13} className="shrink-0 text-warning" aria-hidden="true" />}
          </div>
        </div>
      </button>
    </div>
  );
}

export function AtelierEspressoLounge({
  loungeCount, roamingCount, catPets, catPurring, onPetCat,
}: {
  loungeCount: number; roamingCount: number; catPets: number; catPurring: boolean; onPetCat: () => void;
}) {
  const overflowCount = Math.max(0, loungeCount - roamingCount);

  return (
    <div data-testid="atelier-espresso-lounge" className="relative flex w-[380px] shrink-0 flex-col items-center justify-end pt-2">
      <div className="mb-1.5 flex w-full items-center justify-between px-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-panel/85 px-2.5 py-0.5 text-[11.5px] font-semibold text-ink shadow-2xs backdrop-blur-xs">
          <Coffee size={12} className="text-ink-secondary" aria-hidden="true" />
          <span>手冲浓缩吧台 · 休息区</span>
        </span>
        {overflowCount > 0 && <span className="rounded-full border border-hairline bg-panel/85 px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums backdrop-blur-xs">+{overflowCount} 位在休息区</span>}
      </div>

      <svg viewBox="0 0 380 140" aria-hidden="true" className="h-[132px] w-full shrink-0 overflow-visible">
        <g transform="translate(324, 10)" className="atelier-foliage-sway">
          <path d="M8 50 L32 50 L28 78 L12 78 Z" fill="#C86D51" />
          <path d="M20 50 C2 36 -2 16 12 6 C19 16 21 30 20 50 Z" fill="#2D6A4F" />
          <path d="M20 50 C38 34 44 14 30 4 C22 16 21 30 20 50 Z" fill="#40916C" />
          <path d="M20 48 C12 24 20 0 25 -2 C30 12 25 30 20 48 Z" fill="#52B788" />
        </g>
        <rect x="14" y="44" width="298" height="44" rx="5" fill="#8F6845" stroke="#5E4229" strokeWidth="1.5" />
        <rect x="8" y="38" width="310" height="8" rx="3" fill="#E3C7A4" stroke="#8C673E" strokeWidth="1" />
        <rect x="24" y="6" width="66" height="32" rx="4" fill="#CBD5E1" stroke="#64748B" strokeWidth="1.5" />
        <rect x="32" y="15" width="50" height="11" rx="2" fill="#334155" />
        <circle cx="48" cy="11" r="2.8" fill="#E04F33" /><circle cx="64" cy="11" r="2.8" fill="#38BDF8" />
        <path d="M44 2 Q41 -6 46 -11" fill="none" stroke="#E2E8F0" strokeWidth="1.6" strokeLinecap="round" className="atelier-steam-rise" />
        <path d="M62 2 Q59 -6 64 -11" fill="none" stroke="#E2E8F0" strokeWidth="1.6" strokeLinecap="round" className="atelier-steam-rise" />
        <rect x="102" y="12" width="22" height="26" rx="3" fill="#475569" /><polygon points="105,12 121,12 125,2 101,2" fill="#94A3B8" opacity="0.75" />
        <path d="M146 24 L162 24 L158 38 L150 38 Z" fill="#D4A359" />
        <rect x="180" y="27" width="12" height="11" rx="2" fill="#FAF5EF" /><rect x="196" y="27" width="12" height="11" rx="2" fill="#E9C46A" />
        <ellipse cx="256" cy="37" rx="26" ry="3.5" fill="#E2E8F0" />
        <path d="M234 36 A22 17 0 0 1 278 36 Z" fill="#F8FAFC" opacity="0.58" stroke="#94A3B8" strokeWidth="1.2" />
        <path d="M246 35 Q256 25 266 35 Z" fill="#D97757" />
        {/* Tufted Moss-Green Velvet Sofa */}
        <g transform="translate(8, 86)">
          <ellipse cx="182" cy="49" rx="164" ry="5" fill="#0F172A" opacity="0.22" />
          <rect x="18" y="4" width="328" height="26" rx="10" fill="#3A5A40" stroke="#2D4732" strokeWidth="1.5" />
          <rect x="10" y="16" width="22" height="26" rx="8" fill="#344E41" /><rect x="332" y="16" width="22" height="26" rx="8" fill="#344E41" />
          <rect x="24" y="24" width="316" height="18" rx="6" fill="#4F772D" opacity="0.76" />
          <rect x="36" y="10" width="22" height="16" rx="5" fill="#E9C46A" opacity="0.85" />
          <line x1="36" y1="42" x2="32" y2="50" stroke="#5E4229" strokeWidth="3.5" strokeLinecap="round" />
          <line x1="328" y1="42" x2="332" y2="50" stroke="#5E4229" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      </svg>

      <div className="mt-1 flex items-center gap-3 rounded-full border border-hairline/80 bg-panel/85 px-3.5 py-1 shadow-xs backdrop-blur-xs">
        <button type="button" data-testid="atelier-studio-cat" onClick={onPetCat} className={cn("flex items-center gap-1.5 rounded-full text-start", SIMPLE_ROW_FOCUS)}>
          <Heart size={13} className={cn("shrink-0", catPurring ? "text-warning" : "text-ink-secondary")} aria-hidden="true" />
          <span className="text-[11.5px] font-semibold text-ink">
            橘猫阿斑 <span className="font-normal text-ink-secondary">· {catPurring ? "呼噜伸懒腰" : "巡游晒太阳"}</span>
          </span>
        </button>
        <span data-testid="atelier-cat-counter" className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">今日撸猫 {catPets}</span>
      </div>
    </div>
  );
}
