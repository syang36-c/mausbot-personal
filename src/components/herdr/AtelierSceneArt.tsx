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
  lampOpacity: number; darkInterior: boolean;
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
    skyTop: "#E8998D", skyMid: "#F4C095", skyHorizon: "#FCE6B4", hillFar: "#B7999C", hillNear: "#8D7F8A",
    wallUpper: "#F5ECE2", wallLower: "#EADBC9", archFrame: "#7C6652", beamColor: "#FFE8B0", beamOpacity: 0.34,
    floorTop: "#D9B991", floorBottom: "#BF986C", plankStroke: "#A98258", baseboard: "#6F553D", lampOpacity: 0.25, darkInterior: false,
  },
  noon: {
    skyTop: "#5BA4CF", skyMid: "#94CBE8", skyHorizon: "#DDF0FA", hillFar: "#84A98C", hillNear: "#52796F",
    wallUpper: "#F7F1E6", wallLower: "#EDE2D0", archFrame: "#6E5A47", beamColor: "#FFF7D6", beamOpacity: 0.28,
    floorTop: "#DFC39D", floorBottom: "#C6A278", plankStroke: "#AE8B62", baseboard: "#6B533B", lampOpacity: 0.12, darkInterior: false,
  },
  dusk: {
    skyTop: "#3D3564", skyMid: "#C86D5E", skyHorizon: "#F6BD78", hillFar: "#5E4B6B", hillNear: "#3E344A",
    wallUpper: "#DFCFC2", wallLower: "#CDB7A6", archFrame: "#59473A", beamColor: "#FFB677", beamOpacity: 0.32,
    floorTop: "#BA926D", floorBottom: "#98714F", plankStroke: "#805C3E", baseboard: "#4E3929", lampOpacity: 0.78, darkInterior: false,
  },
  night: {
    skyTop: "#0F172E", skyMid: "#1B284B", skyHorizon: "#2C3E6B", hillFar: "#18233C", hillNear: "#10182B",
    wallUpper: "#232836", wallLower: "#1B202C", archFrame: "#434B5E", beamColor: "#6B8AC4", beamOpacity: 0.14,
    floorTop: "#362C26", floorBottom: "#261E19", plankStroke: "#493B32", baseboard: "#181310", lampOpacity: 0.95, darkInterior: true,
  },
  rain: {
    skyTop: "#415261", skyMid: "#627686", skyHorizon: "#8FA2B0", hillFar: "#4F626E", hillNear: "#394954",
    wallUpper: "#D8D4CD", wallLower: "#C5BEB3", archFrame: "#55585C", beamColor: "#D6E3EC", beamOpacity: 0.16,
    floorTop: "#AD9377", floorBottom: "#8E7459", plankStroke: "#765F47", baseboard: "#4A3B2C", lampOpacity: 0.88, darkInterior: false,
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

export function AtelierArchitecturalBackdrop({ atmosphere, now }: { atmosphere: ResolvedAtelierAtmosphere; now: Date }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pal = ATELIER_PALETTES[atmosphere];
  const secAngle = now.getSeconds() * 6;
  const minAngle = now.getMinutes() * 6 + now.getSeconds() * 0.1;
  const hourAngle = ((now.getHours() % 12) + now.getMinutes() / 60) * 30;
  const windows = [210, 520, 830];

  return (
    <svg
      viewBox="0 0 1440 620"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      data-testid={`atelier-backdrop-${atmosphere}`}
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
    >
      <defs>
        <linearGradient id={`sky-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.skyTop} />
          <stop offset="58%" stopColor={pal.skyMid} />
          <stop offset="100%" stopColor={pal.skyHorizon} />
        </linearGradient>
        <linearGradient id={`wall-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.wallUpper} />
          <stop offset="100%" stopColor={pal.wallLower} />
        </linearGradient>
        <linearGradient id={`floor-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.floorTop} />
          <stop offset="100%" stopColor={pal.floorBottom} />
        </linearGradient>
        <linearGradient id={`beam-${uid}`} x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0%" stopColor={pal.beamColor} stopOpacity={pal.beamOpacity} />
          <stop offset="100%" stopColor={pal.beamColor} stopOpacity="0" />
        </linearGradient>
        <clipPath id={`arches-${uid}`}>
          {windows.map((wx) => (
            <path key={wx} d={`M ${wx} 262 L ${wx} 122 A 110 92 0 0 1 ${wx + 220} 122 L ${wx + 220} 262 Z`} />
          ))}
        </clipPath>
      </defs>

      <rect x="0" y="0" width="1440" height="296" fill={`url(#wall-${uid})`} />
      <rect x="0" y="0" width="1440" height="18" fill={pal.baseboard} opacity="0.82" />
      {[160, 475, 785, 1100].map((bx) => (
        <rect key={bx} x={bx} y="18" width="12" height="278" fill={pal.archFrame} opacity="0.22" />
      ))}

      <g clipPath={`url(#arches-${uid})`}>
        <rect x="180" y="24" width="920" height="250" fill={`url(#sky-${uid})`} />
        {atmosphere === "night" && (
          <g data-testid="atelier-sky-night">
            <circle cx="965" cy="96" r="22" fill="#FDE68A" />
            <circle cx="974" cy="90" r="19" fill={pal.skyTop} />
            {[255, 340, 560, 650, 880, 1015].map((sx, idx) => (
              <circle key={sx} cx={sx} cy={66 + (idx % 3) * 24} r={idx % 2 === 0 ? 2 : 1.4} fill="#F8FAFC" opacity="0.85" />
            ))}
          </g>
        )}
        {(atmosphere === "noon" || atmosphere === "dawn" || atmosphere === "dusk") && (
          <g opacity="0.85">
            <circle cx={atmosphere === "dawn" ? 310 : atmosphere === "noon" ? 630 : 950} cy={atmosphere === "noon" ? 88 : 156} r="28" fill="#FFF3B0" opacity="0.9" />
            <path d="M260 118 Q285 96 315 112 Q342 98 364 118 Z" fill="#FFFFFF" opacity="0.55" />
            <path d="M610 104 Q640 80 672 98 Q700 86 724 106 Z" fill="#FFFFFF" opacity="0.5" />
          </g>
        )}
        <path d="M180 262 L180 198 Q340 152 510 192 T850 184 T1100 196 L1100 262 Z" fill={pal.hillFar} />
        <path d="M180 262 L180 222 Q410 182 640 218 T1100 208 L1100 262 Z" fill={pal.hillNear} />
        {atmosphere === "rain" && (
          <g data-testid="atelier-sky-rain" stroke="#E2E8F0" strokeWidth="1.5" strokeLinecap="round" opacity="0.62">
            {Array.from({ length: 28 }, (_, i) => {
              const rx = 215 + i * 31;
              const ry = 54 + (i % 5) * 34;
              return <line key={i} x1={rx} y1={ry} x2={rx - 14} y2={ry + 32} />;
            })}
          </g>
        )}
      </g>

      {windows.map((wx) => (
        <g key={wx}>
          <path d={`M ${wx} 262 L ${wx} 122 A 110 92 0 0 1 ${wx + 220} 122 L ${wx + 220} 262 Z`} fill="none" stroke={pal.archFrame} strokeWidth="7" />
          <line x1={wx + 73} y1="42" x2={wx + 73} y2="262" stroke={pal.archFrame} strokeWidth="3" opacity="0.8" />
          <line x1={wx + 147} y1="42" x2={wx + 147} y2="262" stroke={pal.archFrame} strokeWidth="3" opacity="0.8" />
          <line x1={wx} y1="138" x2={wx + 220} y2="138" stroke={pal.archFrame} strokeWidth="3.5" opacity="0.85" />
          <line x1={wx} y1="202" x2={wx + 220} y2="202" stroke={pal.archFrame} strokeWidth="3" opacity="0.75" />
          <rect x={wx - 10} y="260" width="240" height="10" rx="3" fill={pal.archFrame} />
        </g>
      ))}

      {[475, 785].map((px) => (
        <g key={px}>
          <line x1={px + 6} y1="18" x2={px + 6} y2="74" stroke={pal.archFrame} strokeWidth="2" />
          <path d={`M ${px - 14} 74 L ${px + 26} 74 L ${px + 20} 100 L ${px - 8} 100 Z`} fill="#C87D55" />
          <circle cx={px - 6} cy="74" r="9" fill="#4A7C59" />
          <circle cx={px + 8} cy="70" r="11" fill="#5C946E" />
          <circle cx={px + 20} cy="75" r="8" fill="#3D6B4C" />
          <path d={`M ${px - 8} 82 Q ${px - 18} 115 ${px - 10} 144`} fill="none" stroke="#4A7C59" strokeWidth="4" strokeLinecap="round" />
          <path d={`M ${px + 18} 84 Q ${px + 28} 118 ${px + 16} 152`} fill="none" stroke="#5C946E" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      ))}

      <g transform="translate(36, 86)">
        <rect x="0" y="0" width="112" height="210" rx="6" fill={pal.archFrame} opacity="0.88" />
        <rect x="8" y="10" width="96" height="54" rx="3" fill={pal.wallLower} opacity="0.35" />
        <rect x="8" y="74" width="96" height="54" rx="3" fill={pal.wallLower} opacity="0.35" />
        <rect x="8" y="138" width="96" height="62" rx="3" fill={pal.wallLower} opacity="0.35" />
        <rect x="16" y="24" width="10" height="38" rx="1.5" fill="#D97757" />
        <rect x="29" y="20" width="12" height="42" rx="1.5" fill="#4F6EF7" />
        <rect x="44" y="28" width="9" height="34" rx="1.5" fill="#E9C46A" />
        <circle cx="82" cy="48" r="11" fill="#2A9D8F" />
        <rect x="18" y="88" width="11" height="38" rx="1.5" fill="#E76F51" />
        <rect x="32" y="84" width="14" height="42" rx="1.5" fill="#52796F" />
      </g>

      <g transform="translate(1148, 92)" data-testid="atelier-analog-clock">
        <circle cx="0" cy="0" r="36" fill={pal.darkInterior ? "#161A24" : "#FAF7F2"} stroke={pal.archFrame} strokeWidth="4" />
        {Array.from({ length: 12 }, (_, idx) => {
          const a = (idx * 30 * Math.PI) / 180;
          return <line key={idx} x1={Math.sin(a) * 27} y1={-Math.cos(a) * 27} x2={Math.sin(a) * 31} y2={-Math.cos(a) * 31} stroke={pal.darkInterior ? "#CBD5E1" : "#475569"} strokeWidth={idx % 3 === 0 ? "2.2" : "1.2"} />;
        })}
        <line x1="0" y1="0" x2={Math.sin((hourAngle * Math.PI) / 180) * 16} y2={-Math.cos((hourAngle * Math.PI) / 180) * 16} stroke={pal.darkInterior ? "#F8FAFC" : "#1E293B"} strokeWidth="3" strokeLinecap="round" />
        <line x1="0" y1="0" x2={Math.sin((minAngle * Math.PI) / 180) * 24} y2={-Math.cos((minAngle * Math.PI) / 180) * 24} stroke={pal.darkInterior ? "#E2E8F0" : "#334155"} strokeWidth="2.2" strokeLinecap="round" />
        <line x1="0" y1="4" x2={Math.sin((secAngle * Math.PI) / 180) * 26} y2={-Math.cos((secAngle * Math.PI) / 180) * 26} stroke="#E04F33" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="0" cy="0" r="3" fill="#E04F33" />
      </g>

      <rect x="0" y="292" width="1440" height="10" fill={pal.baseboard} />
      <rect x="0" y="302" width="1440" height="318" fill={`url(#floor-${uid})`} />
      {[345, 392, 444, 500, 560].map((fy) => (
        <line key={fy} x1="0" y1={fy} x2="1440" y2={fy} stroke={pal.plankStroke} strokeWidth="1.2" opacity="0.38" />
      ))}
      {windows.map((wx) => (
        <polygon key={wx} points={`${wx},262 ${wx + 220},262 ${wx + 340},595 ${wx + 70},595`} fill={`url(#beam-${uid})`} />
      ))}
      <ellipse cx="1228" cy="520" rx="185" ry="56" fill="#C86D51" opacity={pal.darkInterior ? 0.42 : 0.68} />
      <ellipse cx="1228" cy="520" rx="156" ry="44" fill="#EFE4D2" opacity={pal.darkInterior ? 0.25 : 0.65} />
      <rect x="0" y="596" width="1440" height="24" fill={pal.baseboard} opacity="0.9" />
    </svg>
  );
}

export function AtelierWallTelemetry({
  workingCount, blockedCount, loungeCount, errorCount, mvp, onSelectMvp,
}: {
  workingCount: number; blockedCount: number; loungeCount: number; errorCount: number;
  mvp: AtelierMember | null; onSelectMvp?: (member: AtelierMember) => void;
}) {
  const flaps = [
    { label: "WORKING", value: String(workingCount).padStart(2, "0"), alert: false },
    { label: "WAITING", value: String(blockedCount).padStart(2, "0"), alert: blockedCount > 0 },
    { label: "ON BREAK", value: String(loungeCount).padStart(2, "0"), alert: false },
    { label: "STREAK", value: errorCount === 0 ? "0 ERR" : `${errorCount} ERR`, alert: errorCount > 0 },
  ];

  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 px-5 pt-2">
      <div data-testid="atelier-split-flap" className="flex items-center gap-1.5 rounded-xl border border-edge bg-panel/90 px-3 py-2 shadow-sm backdrop-blur-md">
        {flaps.map((flap) => (
          <div
            key={flap.label}
            className={cn("relative flex min-w-[66px] flex-col items-center rounded-lg border px-2.5 py-1", flap.alert ? "border-warning bg-warning/15 text-warning" : "border-hairline bg-inset text-ink")}
          >
            <span className="text-[11px] font-medium tracking-wider text-ink-tertiary">{flap.label}</span>
            <span className="relative mt-0.5 font-mono text-[15px] font-semibold leading-5 tabular-nums">{flap.value}</span>
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-1 top-[62%] h-px bg-hairline/70" />
          </div>
        ))}
      </div>

      {mvp && (
        <button
          type="button"
          data-testid="atelier-mvp-plaque"
          onClick={() => onSelectMvp?.(mvp)}
          className={cn("flex items-center gap-2.5 rounded-xl border border-warning/40 bg-panel/90 px-3.5 py-2 text-start shadow-sm backdrop-blur-md transition-transform motion-reduce:transition-none hover:-translate-y-0.5", SIMPLE_ROW_FOCUS)}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning">
            <Sparkles size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-wide text-warning">工坊之星 · STAR OF ATELIER</div>
            <div className="flex items-center gap-2">
              <span dir="auto" className="max-w-[160px] truncate text-[13px] font-semibold text-ink">{mvp.name}</span>
              <span className="rounded-full bg-raised px-2 py-0.5 text-[11.5px] font-medium text-ink-secondary tabular-nums">{formatAtelierTokens(mvp.tokensUsed)}</span>
            </div>
          </div>
        </button>
      )}
    </div>
  );
}

function AtelierCharacterSvg({ rig, working }: { rig: Exclude<AtelierRigKind, "bot">; working: boolean }) {
  const sweater = rig === "claude" ? "#D97757" : rig === "codex" ? "#4663AC" : rig === "agy" ? "#EAE4D7" : "#2A9D8F";
  const accent = rig === "claude" ? "#F4A261" : rig === "codex" ? "#7C9BFF" : rig === "agy" ? "#3186FF" : "#52B788";

  return (
    <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true" className="overflow-visible">
      {rig === "agy" && <polygon points="56,6 63,14 56,22 49,14" fill="#3186FF" stroke="#FBBC04" strokeWidth="1.5" className={cn(working && "animate-pulse motion-reduce:animate-none")} />}
      {rig === "codex" && <path d="M18 27 A16 15 0 0 1 50 27" fill="none" stroke="#334155" strokeWidth="4" strokeLinecap="round" />}
      <circle cx="34" cy="24" r="13" fill="#F3D1B0" />
      <path d="M21 22 C21 11 47 11 47 22 C44 17 25 17 21 22 Z" fill={rig === "claude" ? "#5C3D2E" : rig === "codex" ? "#1E293B" : "#3F3A36"} />
      {rig === "claude" && (
        <g stroke="#4A3525" strokeWidth="1.6" fill="none">
          <circle cx="29" cy="25" r="4" /><circle cx="39" cy="25" r="4" /><line x1="33" y1="25" x2="35" y2="25" />
        </g>
      )}
      {rig === "codex" && (<><rect x="16" y="21" width="5" height="10" rx="2.5" fill="#475569" /><rect x="47" y="21" width="5" height="10" rx="2.5" fill="#475569" /></>)}
      {(rig === "gemini" || rig === "shell") && <rect x="24" y="22" width="20" height="5.5" rx="2.5" fill={accent} opacity="0.85" />}
      {rig !== "claude" && rig !== "gemini" && rig !== "shell" && (<><circle cx="29.5" cy="25" r="1.6" fill="#1E293B" /><circle cx="38.5" cy="25" r="1.6" fill="#1E293B" /></>)}
      <path d="M31 30 Q34 32.5 37 30" fill="none" stroke="#6B4F3B" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M16 58 C17 42 24 38 34 38 C44 38 51 42 52 58 Z" fill={sweater} />
      {rig === "agy" && <path d="M28 38 L34 48 L40 38" fill="none" stroke={accent} strokeWidth="2.5" />}
    </svg>
  );
}

export function AtelierDeskUnit({
  member, selected, giftedCups, rollCallActive, darkInterior, onSelect, onTeleport,
}: {
  member: AtelierMember; selected: boolean; giftedCups: number; rollCallActive: boolean;
  darkInterior: boolean; onSelect: () => void; onTeleport: () => void;
}) {
  const isWorking = member.status === "working";
  const isBlocked = member.status === "blocked";
  const cups = espressoCupsForMember(member.tokensUsed, giftedCups);

  return (
    <div className="relative flex w-[212px] shrink-0 flex-col items-center justify-end pt-10">
      {(rollCallActive || isBlocked) && (
        <div className={cn("pointer-events-none absolute top-0 z-20 max-w-[204px] rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium shadow-md", isBlocked ? "border-warning bg-panel text-warning" : "border-edge bg-panel/95 text-ink")}>
          <div dir="auto" className="truncate">{isBlocked ? `等待确认 · ${member.projectLabel}` : `${member.projectLabel} · ${member.statusText}`}</div>
        </div>
      )}

      <button
        type="button"
        data-testid={`atelier-desk-${member.id}`}
        onClick={onSelect}
        onDoubleClick={onTeleport}
        className={cn("group relative flex w-full flex-col items-center rounded-2xl px-2 pt-2 pb-1.5 text-start transition-transform motion-reduce:transition-none hover:-translate-y-1", SIMPLE_ROW_FOCUS, selected && "ring-2 ring-accent bg-accent/10")}
      >
        <div className="relative z-10 -mb-3 flex items-end justify-center">
          {member.rig === "bot" && member.botProfile ? (
            <div className="rounded-full p-1">
              <BotAvatar bot={member.botProfile} size={54} state={isWorking ? "working" : isBlocked ? "alerting" : "happy"} animated={isWorking || isBlocked} />
            </div>
          ) : (
            <AtelierCharacterSvg rig={member.rig === "bot" ? "claude" : member.rig} working={isWorking} />
          )}
        </div>

        <svg width="196" height="92" viewBox="0 0 196 92" aria-hidden="true" className="relative z-20 overflow-visible">
          <path d="M26 44 L18 20 L34 12" fill="none" stroke="#D4A359" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M28 9 L42 15 L36 21 L25 16 Z" fill="#E0B36A" />
          {(isWorking || darkInterior) && <polygon points="34,19 8,46 58,46" fill="#FDE68A" opacity={darkInterior ? 0.34 : 0.22} />}
          <rect x="66" y="8" width="68" height="38" rx="5" fill="#1E2430" stroke="#475569" strokeWidth="2" />
          <rect x="95" y="46" width="10" height="6" fill="#64748B" />
          <rect x="84" y="51" width="32" height="3" rx="1.5" fill="#475569" />
          <rect x="74" y="16" width={isWorking ? "38" : "24"} height="3.5" rx="1.5" fill={isBlocked ? "#F59E0B" : "#38BDF8"} opacity={isWorking ? 0.95 : 0.55} />
          <rect x="74" y="23" width={isWorking ? "48" : "30"} height="3.5" rx="1.5" fill="#34D399" opacity={isWorking ? 0.9 : 0.45} />
          <rect x="74" y="30" width="28" height="3.5" rx="1.5" fill="#A78BFA" opacity={isWorking ? 0.85 : 0.4} />
          {Array.from({ length: cups }, (_, idx) => {
            const cx = 36 + idx * 14;
            return (
              <g key={idx}>
                <rect x={cx} y="43" width="10" height="9" rx="2" fill="#FAF5EF" stroke="#94A3B8" strokeWidth="1" />
                <path d={`M ${cx + 5} 40 Q ${cx + 3} 35 ${cx + 6} 31`} fill="none" stroke="#CBD5E1" strokeWidth="1.2" opacity="0.75" />
              </g>
            );
          })}
          {isBlocked && (
            <g data-testid="atelier-service-bell" transform="translate(154, 34)">
              <path d="M-9 16 A9 9 0 0 1 9 16 Z" fill="#F59E0B" />
              <rect x="-11" y="16" width="22" height="3" rx="1" fill="#B45309" />
              <circle cx="0" cy="6" r="2.2" fill="#FBBF24" />
              <path d="M-13 6 Q-16 0 -10 -4" fill="none" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M13 6 Q16 0 10 -4" fill="none" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" />
            </g>
          )}
          <rect x="8" y="52" width="180" height="9" rx="3" fill="#C89F70" stroke="#8C673E" strokeWidth="1.5" />
          <rect x="18" y="61" width="10" height="29" rx="2" fill="#7C5B38" />
          <rect x="128" y="61" width="48" height="29" rx="3" fill="#B58B5D" stroke="#8C673E" strokeWidth="1.2" />
          <line x1="134" y1="74" x2="170" y2="74" stroke="#8C673E" strokeWidth="1.2" />
          <rect x="147" y="66" width="10" height="2.5" rx="1" fill="#6E4F30" />
          <rect x="147" y="79" width="10" height="2.5" rx="1" fill="#6E4F30" />
        </svg>

        <div className="mt-1 flex w-full items-center gap-1.5 rounded-lg border border-hairline bg-panel/90 px-2.5 py-1 shadow-2xs backdrop-blur-xs">
          {member.rig !== "bot" ? (
            <AgentBrandIcon program={member.rig} size={13} className="shrink-0" />
          ) : (
            <span className={cn("size-2 shrink-0 rounded-full", isBlocked ? "bg-warning" : isWorking ? "bg-success" : "bg-accent")} />
          )}
          <span dir="auto" className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink">{member.name}</span>
          {isBlocked && <AlertCircle size={13} className="shrink-0 text-warning" aria-hidden="true" />}
        </div>
      </button>
    </div>
  );
}

export function AtelierEspressoLounge({
  loungeMembers, selectedId, rollCallActive, catPets, catPurring, onPetCat, onSelectMember, onTeleportMember,
}: {
  loungeMembers: readonly AtelierMember[]; selectedId: string | null; rollCallActive: boolean;
  catPets: number; catPurring: boolean; onPetCat: () => void;
  onSelectMember: (member: AtelierMember) => void; onTeleportMember: (member: AtelierMember) => void;
}) {
  const visibleLounge = loungeMembers.slice(0, 6);
  const overflowCount = Math.max(0, loungeMembers.length - visibleLounge.length);

  return (
    <div data-testid="atelier-espresso-lounge" className="relative flex w-[340px] shrink-0 flex-col justify-end rounded-2xl border border-hairline/60 bg-panel/55 p-3 backdrop-blur-xs">
      <div className="mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <Coffee size={14} className="text-ink-secondary" aria-hidden="true" />
          <span className="text-[12.5px] font-semibold text-ink">手冲浓缩吧台 · 休息区</span>
        </div>
        {overflowCount > 0 && <span className="rounded-full bg-raised px-2 py-0.5 text-[11.5px] font-medium text-ink-secondary tabular-nums">+{overflowCount} 位休息中</span>}
      </div>

      <svg viewBox="0 0 310 88" aria-hidden="true" className="h-[78px] w-full shrink-0 overflow-visible">
        <g transform="translate(262, 18)">
          <path d="M8 46 L28 46 L25 68 L11 68 Z" fill="#C86D51" />
          <path d="M18 46 C4 34 0 16 12 8 C18 16 19 28 18 46 Z" fill="#2D6A4F" />
          <path d="M18 46 C34 32 38 14 26 6 C20 16 19 28 18 46 Z" fill="#40916C" />
          <path d="M18 44 C10 24 18 2 22 0 C26 12 22 28 18 44 Z" fill="#52B788" />
        </g>
        <rect x="10" y="50" width="236" height="36" rx="4" fill="#9C744F" stroke="#6E4F30" strokeWidth="1.5" />
        <rect x="6" y="45" width="244" height="7" rx="2.5" fill="#DFC3A0" />
        <rect x="22" y="14" width="58" height="31" rx="4" fill="#CBD5E1" stroke="#64748B" strokeWidth="1.5" />
        <rect x="30" y="22" width="42" height="10" rx="2" fill="#334155" />
        <circle cx="51" cy="19" r="3" fill="#E04F33" />
        <path d="M42 10 Q39 3 44 -2" fill="none" stroke="#E2E8F0" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M58 10 Q55 3 60 -2" fill="none" stroke="#E2E8F0" strokeWidth="1.6" strokeLinecap="round" />
        <rect x="96" y="35" width="12" height="10" rx="2" fill="#FAF5EF" />
        <rect x="111" y="35" width="12" height="10" rx="2" fill="#E9C46A" />
        <ellipse cx="168" cy="44" rx="22" ry="3.5" fill="#E2E8F0" />
        <path d="M149 43 A19 15 0 0 1 187 43 Z" fill="#F8FAFC" opacity="0.55" stroke="#94A3B8" strokeWidth="1.2" />
        <path d="M160 42 Q168 33 176 42 Z" fill="#D97757" />
      </svg>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {visibleLounge.map((member) => (
          <button
            key={member.id}
            type="button"
            data-testid={`atelier-lounge-${member.id}`}
            onClick={() => onSelectMember(member)}
            onDoubleClick={() => onTeleportMember(member)}
            className={cn("flex items-center gap-2 rounded-xl border px-2 py-1.5 text-start transition-colors motion-reduce:transition-none", SIMPLE_ROW_FOCUS, selectedId === member.id ? "border-accent bg-accent/15" : "border-hairline bg-panel/85 hover:bg-card")}
          >
            {member.rig === "bot" && member.botProfile ? <BotAvatar bot={member.botProfile} size={26} state="happy" /> : <AgentBrandIcon program={member.rig} size={16} className="shrink-0" />}
            <div className="min-w-0 flex-1">
              <div dir="auto" className="truncate text-[12px] font-semibold text-ink">{member.name}</div>
              <div dir="auto" className="truncate text-[11px] text-ink-secondary">{rollCallActive ? member.statusText : member.projectLabel}</div>
            </div>
            <Coffee size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          </button>
        ))}
      </div>

      <div className="mt-2.5 flex items-center justify-between rounded-xl border border-hairline/70 bg-inset/75 px-3 py-1.5">
        <button type="button" data-testid="atelier-studio-cat" onClick={onPetCat} className={cn("group flex items-center gap-2.5 rounded-lg py-0.5 pe-2 text-start", SIMPLE_ROW_FOCUS)}>
          <svg width="48" height="28" viewBox="0 0 48 28" aria-hidden="true" className="shrink-0 overflow-visible">
            <ellipse cx="24" cy="18" rx="15" ry="8.5" fill="#E78A3E" />
            <path d="M19 11 L21 16 M25 10 L26 16 M31 11 L30 16" stroke="#B45309" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="13" cy="15" r="6.5" fill="#F09A4F" />
            <polygon points="8,11 10,5 14,10" fill="#E78A3E" />
            <polygon points="14,10 18,5 19,11" fill="#E78A3E" />
            <path d="M10.5 15 Q12 16.5 13.5 15" fill="none" stroke="#5C3415" strokeWidth="1.3" strokeLinecap="round" />
            <path d={catPurring ? "M38 18 Q46 8 42 3" : "M37 20 Q45 19 43 13"} fill="none" stroke="#E78A3E" strokeWidth="3.5" strokeLinecap="round" />
          </svg>
          <div>
            <div className="flex items-center gap-1 text-[12px] font-semibold text-ink">
              <span>橘猫阿斑</span>
              {catPurring && <Heart size={12} className="text-warning" aria-hidden="true" />}
            </div>
            <div className="text-[11px] text-ink-secondary">{catPurring ? "呼噜呼噜伸懒腰中" : "晒太阳打盹 · 点击撸猫"}</div>
          </div>
        </button>
        <span data-testid="atelier-cat-counter" className="rounded-full bg-panel px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-secondary tabular-nums">今日撸猫 {catPets}</span>
      </div>
    </div>
  );
}
