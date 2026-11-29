import { useEffect, useState } from "react";
import { Coffee, Heart, Sparkles } from "lucide-react";
import { BotAvatar } from "@/components/Avatar";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import type { AtelierMember, AtelierRigKind } from "@/components/herdr/AtelierSceneArt";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";

export type AtelierWaypointId = "espresso-bar" | "velvet-sofa" | "window-console" | "vinyl-credenza" | "rug-promenade" | "desk-visit";
export type AtelierCatSpotId = "sunbeam-1" | "rug-center" | "chief-desk-side" | "sofa-rug";

export interface AtelierRoamingActor {
  memberId: string; xPct: number; yPct: number; targetXPct: number; targetYPct: number;
  waypoint: AtelierWaypointId; facing: "left" | "right"; moving: boolean;
  pauseRemainingMs: number; bubbleText: string | null; seed: number;
}

export interface AtelierCatState {
  xPct: number; yPct: number; targetXPct: number; targetYPct: number;
  spot: AtelierCatSpotId; facing: "left" | "right"; moving: boolean;
  pauseRemainingMs: number; sleeping: boolean; seed: number;
}

export interface AtelierWorldState {
  tickCount: number; elapsedMs: number; actors: AtelierRoamingActor[]; cat: AtelierCatState;
}

const WAYPOINTS: ReadonlyArray<{ id: AtelierWaypointId; xPct: number; yPct: number; lines: readonly string[] }> = [
  { id: "espresso-bar", xPct: 76, yPct: 54, lines: ["手冲耶加雪菲真香", "萃一杯双份浓缩"] },
  { id: "velvet-sofa", xPct: 83, yPct: 64, lines: ["刚跑完一轮验证", "在沙发歇口气"] },
  { id: "window-console", xPct: 48, yPct: 50, lines: ["窗外风景不错", "翻看架构蓝图"] },
  { id: "vinyl-credenza", xPct: 16, yPct: 52, lines: ["换张爵士黑胶", "胆机音色真暖"] },
  { id: "rug-promenade", xPct: 58, yPct: 60, lines: ["伸个懒腰活动下", "整理下阶段思路"] },
  { id: "desk-visit", xPct: 33, yPct: 58, lines: ["顺路看看工位进度", "这版代码很稳"] },
];

const CAT_SPOTS: ReadonlyArray<{ id: AtelierCatSpotId; xPct: number; yPct: number; sleep: boolean }> = [
  { id: "sunbeam-1", xPct: 42, yPct: 63, sleep: true },
  { id: "rug-center", xPct: 55, yPct: 66, sleep: false },
  { id: "chief-desk-side", xPct: 22, yPct: 65, sleep: false },
  { id: "sofa-rug", xPct: 73, yPct: 68, sleep: true },
];

function nextRand(seed: number): { seed: number; unit: number } {
  const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return { seed: next, unit: next / 0x100000000 };
}

function hashMemberSeed(id: string, index: number): number {
  let h = (2166136261 ^ (index * 977)) >>> 0;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  }
  return h || 1;
}

export function createInitialAtelierWorld(loungeMembers: readonly AtelierMember[]): AtelierWorldState {
  const visible = loungeMembers.slice(0, 6);
  const actors: AtelierRoamingActor[] = visible.map((member, idx) => {
    const startWp = WAYPOINTS[idx % WAYPOINTS.length]!;
    const destWp = WAYPOINTS[(idx + 2) % WAYPOINTS.length]!;
    const seed = hashMemberSeed(member.id, idx);
    const offsetX = ((idx % 3) - 1) * 3.2;
    const offsetY = (idx % 2) * 2.4;
    const startMoving = idx % 2 === 0;
    return {
      memberId: member.id,
      xPct: startWp.xPct + offsetX,
      yPct: startWp.yPct + offsetY,
      targetXPct: startMoving ? destWp.xPct + offsetX * 0.5 : startWp.xPct + offsetX,
      targetYPct: startMoving ? destWp.yPct + offsetY * 0.5 : startWp.yPct + offsetY,
      waypoint: startMoving ? destWp.id : startWp.id,
      facing: destWp.xPct < startWp.xPct ? "left" : "right",
      moving: startMoving,
      pauseRemainingMs: startMoving ? 0 : 1_800 + idx * 950,
      bubbleText: startMoving ? null : startWp.lines[idx % startWp.lines.length]!,
      seed,
    };
  });

  return {
    tickCount: 0,
    elapsedMs: 0,
    actors,
    cat: {
      xPct: CAT_SPOTS[0]!.xPct,
      yPct: CAT_SPOTS[0]!.yPct,
      targetXPct: CAT_SPOTS[1]!.xPct,
      targetYPct: CAT_SPOTS[1]!.yPct,
      spot: "sunbeam-1",
      facing: "right",
      moving: false,
      pauseRemainingMs: 1_200,
      sleeping: true,
      seed: 0x9e3779b9,
    },
  };
}

function stepSingleChunk(state: AtelierWorldState, chunkMs: number): AtelierWorldState {
  const actorSpeedPctPerSec = 7.2;
  const catSpeedPctPerSec = 4.6;

  const nextActors = state.actors.map((actor, idx): AtelierRoamingActor => {
    if (!actor.moving) {
      const rem = actor.pauseRemainingMs - chunkMs;
      if (rem > 0) return { ...actor, pauseRemainingMs: rem };
      const r1 = nextRand(actor.seed);
      const r2 = nextRand(r1.seed);
      const candidates = WAYPOINTS.filter((w) => w.id !== actor.waypoint);
      const chosen = candidates[Math.floor(r1.unit * candidates.length)] ?? WAYPOINTS[0]!;
      const jitterX = (r2.unit - 0.5) * 5 + ((idx % 3) - 1) * 1.8;
      const jitterY = ((r1.unit * 7) % 1 - 0.5) * 3;
      const tx = Math.max(9, Math.min(89, chosen.xPct + jitterX));
      const ty = Math.max(48, Math.min(68, chosen.yPct + jitterY));
      return {
        ...actor,
        waypoint: chosen.id,
        targetXPct: tx,
        targetYPct: ty,
        facing: tx < actor.xPct ? "left" : "right",
        moving: true,
        pauseRemainingMs: 0,
        bubbleText: null,
        seed: r2.seed,
      };
    }

    const dx = actor.targetXPct - actor.xPct;
    const dy = actor.targetYPct - actor.yPct;
    const dist = Math.hypot(dx, dy);
    const maxStep = (actorSpeedPctPerSec * chunkMs) / 1_000;
    if (dist <= maxStep || dist < 0.15) {
      const r1 = nextRand(actor.seed);
      const r2 = nextRand(r1.seed);
      const wpMeta = WAYPOINTS.find((w) => w.id === actor.waypoint) ?? WAYPOINTS[0]!;
      const showLine = r1.unit < 0.72;
      const line = showLine ? wpMeta.lines[Math.floor(r2.unit * wpMeta.lines.length)] ?? null : null;
      return {
        ...actor,
        xPct: actor.targetXPct,
        yPct: actor.targetYPct,
        moving: false,
        pauseRemainingMs: 3_200 + Math.round(r1.unit * 3_600),
        bubbleText: line,
        seed: r2.seed,
      };
    }

    const ratio = maxStep / dist;
    return {
      ...actor,
      xPct: actor.xPct + dx * ratio,
      yPct: actor.yPct + dy * ratio,
      facing: dx < 0 ? "left" : "right",
    };
  });

  const cat = state.cat;
  let nextCat: AtelierCatState;
  if (!cat.moving) {
    const rem = cat.pauseRemainingMs - chunkMs;
    if (rem > 0) {
      nextCat = { ...cat, pauseRemainingMs: rem };
    } else {
      const r1 = nextRand(cat.seed);
      const others = CAT_SPOTS.filter((s) => s.id !== cat.spot);
      const chosen = others[Math.floor(r1.unit * others.length)] ?? CAT_SPOTS[0]!;
      nextCat = {
        ...cat,
        spot: chosen.id,
        targetXPct: chosen.xPct,
        targetYPct: chosen.yPct,
        facing: chosen.xPct < cat.xPct ? "left" : "right",
        moving: true,
        sleeping: false,
        pauseRemainingMs: 0,
        seed: r1.seed,
      };
    }
  } else {
    const dx = cat.targetXPct - cat.xPct;
    const dy = cat.targetYPct - cat.yPct;
    const dist = Math.hypot(dx, dy);
    const maxStep = (catSpeedPctPerSec * chunkMs) / 1_000;
    if (dist <= maxStep || dist < 0.15) {
      const r1 = nextRand(cat.seed);
      const meta = CAT_SPOTS.find((s) => s.id === cat.spot) ?? CAT_SPOTS[0]!;
      nextCat = {
        ...cat,
        xPct: cat.targetXPct,
        yPct: cat.targetYPct,
        moving: false,
        sleeping: meta.sleep,
        pauseRemainingMs: 4_000 + Math.round(r1.unit * 4_500),
        seed: r1.seed,
      };
    } else {
      const ratio = maxStep / dist;
      nextCat = {
        ...cat,
        xPct: cat.xPct + dx * ratio,
        yPct: cat.yPct + dy * ratio,
        facing: dx < 0 ? "left" : "right",
      };
    }
  }

  return {
    tickCount: state.tickCount + 1,
    elapsedMs: state.elapsedMs + chunkMs,
    actors: nextActors,
    cat: nextCat,
  };
}

export function stepAtelierWorld(state: AtelierWorldState, dtMs: number): AtelierWorldState {
  let remaining = Math.max(0, Math.min(dtMs, 30_000));
  if (remaining === 0) return state;
  let cursor = state;
  while (remaining > 0) {
    const step = Math.min(remaining, 250);
    cursor = stepSingleChunk(cursor, step);
    remaining -= step;
  }
  return cursor;
}

export function useReducedMotionPreference(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const byAttr = typeof document !== "undefined" && document.documentElement.dataset.reducedMotion === "true";
    return byAttr || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      const byAttr = document.documentElement.dataset.reducedMotion === "true";
      setReduced(byAttr || mq.matches);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return reduced;
}

export function useAtelierWorldSimulation({
  loungeMembers,
  reducedMotion,
}: {
  deskMembers: readonly AtelierMember[];
  loungeMembers: readonly AtelierMember[];
  rollCallActive: boolean;
  reducedMotion: boolean;
}): AtelierWorldState {
  const [world, setWorld] = useState<AtelierWorldState>(() => createInitialAtelierWorld(loungeMembers));
  const memberKey = loungeMembers.slice(0, 6).map((m) => m.id).join("|");

  useEffect(() => {
    setWorld((prev) => {
      const fresh = createInitialAtelierWorld(loungeMembers);
      const prevById = new Map(prev.actors.map((a) => [a.memberId, a]));
      return {
        ...prev,
        actors: fresh.actors.map((actor) => prevById.get(actor.memberId) ?? actor),
      };
    });
  }, [memberKey, loungeMembers]);

  useEffect(() => {
    if (reducedMotion || typeof window === "undefined") return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setWorld((prev) => stepAtelierWorld(prev, 120));
    }, 120);
    return () => clearInterval(timer);
  }, [reducedMotion]);

  return world;
}

export function AtelierStandingCharacterSvg({
  rig,
  moving,
}: {
  rig: Exclude<AtelierRigKind, "bot">;
  moving: boolean;
}) {
  const coat = rig === "claude" ? "#D97757" : rig === "codex" ? "#4361EE" : rig === "agy" ? "#EDE6DA" : "#2A9D8F";
  const trouser = rig === "agy" ? "#475569" : "#334155";
  const hair = rig === "claude" ? "#58392A" : rig === "codex" ? "#1E293B" : rig === "agy" ? "#3B332B" : "#283618";
  const accent = rig === "claude" ? "#F4A261" : rig === "codex" ? "#90E0EF" : rig === "agy" ? "#3186FF" : "#52B788";

  return (
    <svg width="58" height="74" viewBox="0 0 58 74" aria-hidden="true" className={cn("overflow-visible", moving ? "atelier-walk-bob" : "atelier-breath-bob")}>
      <ellipse cx="29" cy="70" rx="14" ry="3.5" fill="#0F172A" opacity="0.2" />
      {/* Striding Legs */}
      <g className={cn(moving && "atelier-leg-stride-l")}>
        <rect x="21" y="48" width="6" height="17" rx="3" fill={trouser} />
        <rect x="19" y="63" width="9" height="4.5" rx="2" fill="#1E293B" />
      </g>
      <g className={cn(moving && "atelier-leg-stride-r")}>
        <rect x="31" y="48" width="6" height="17" rx="3" fill={trouser} />
        <rect x="30" y="63" width="9" height="4.5" rx="2" fill="#1E293B" />
      </g>
      {/* Coat & Torso */}
      <path d="M16 50 C17 34 22 30 29 30 C36 30 41 34 42 50 Z" fill={coat} />
      <path d="M25 30 L29 37 L33 30" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" />
      {/* Swinging Arm Holding Warm Ceramic Coffee Mug */}
      <g className={cn(moving && "atelier-arm-swing")}>
        <path d="M39 34 Q45 40 43 46" fill="none" stroke={coat} strokeWidth="5" strokeLinecap="round" />
        <rect x="40" y="42" width="9" height="8" rx="2" fill="#FAF5EF" stroke="#64748B" strokeWidth="1" />
        <path d="M44 40 Q43 36 45 33" fill="none" stroke="#E2E8F0" strokeWidth="1.2" strokeLinecap="round" className="atelier-steam-rise" />
      </g>
      {/* Head, Accessories & Blinking Eyes */}
      {rig === "codex" && <path d="M17 20 A12 11 0 0 1 41 20" fill="none" stroke="#334155" strokeWidth="3.2" strokeLinecap="round" />}
      <circle cx="29" cy="19" r="10.5" fill="#F4D3B2" />
      <path d="M18 18 C18 7 40 7 40 18 C37 13 31 12 27 14 C23 12 20 14 18 18 Z" fill={hair} />
      <g className="atelier-eye-blink">
        {rig === "claude" ? (
          <g stroke="#4A3525" strokeWidth="1.4" fill="none"><circle cx="25.5" cy="19.5" r="3.1" /><circle cx="32.5" cy="19.5" r="3.1" /><line x1="28.6" y1="19.5" x2="29.4" y2="19.5" /></g>
        ) : (
          <><circle cx="25.5" cy="19.5" r="1.4" fill="#1E293B" /><circle cx="32.5" cy="19.5" r="1.4" fill="#1E293B" /></>
        )}
      </g>
      <path d="M26.5 24 Q29 26 31.5 24" fill="none" stroke="#6B4F3B" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function AtelierLivingPromenadeLayer({
  world,
  loungeMembers,
  selectedId,
  rollCallActive,
  recentGiftMemberId,
  catPurring,
  onPetCat,
  onSelectMember,
  onTeleportMember,
}: {
  world: AtelierWorldState;
  loungeMembers: readonly AtelierMember[];
  selectedId: string | null;
  rollCallActive: boolean;
  recentGiftMemberId: string | null;
  catPurring: boolean;
  onPetCat: () => void;
  onSelectMember: (member: AtelierMember) => void;
  onTeleportMember: (member: AtelierMember) => void;
}) {
  const memberById = new Map(loungeMembers.map((m) => [m.id, m]));
  const cat = world.cat;

  return (
    <div data-testid="atelier-roaming-layer" className="pointer-events-none absolute inset-0 z-15 overflow-hidden">
      {world.actors.map((actor, idx) => {
        const member = memberById.get(actor.memberId);
        if (!member) return null;
        const selected = selectedId === member.id;
        const giftedNow = recentGiftMemberId === member.id;
        const bubble = giftedNow
          ? "收到热浓缩 · 灵感满满"
          : rollCallActive
            ? `${member.projectLabel} · ${member.statusText}`
            : actor.bubbleText;

        return (
          <button
            key={member.id}
            type="button"
            data-testid={`atelier-lounge-${member.id}`}
            onClick={() => onSelectMember(member)}
            onDoubleClick={() => onTeleportMember(member)}
            style={{
              left: `${actor.xPct.toFixed(2)}%`,
              top: `${actor.yPct.toFixed(2)}%`,
              zIndex: Math.round(actor.yPct),
              willChange: actor.moving ? "left, top" : undefined,
            }}
            className={cn(
              "group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-2xl p-1 text-start transition-[left,top] duration-150 ease-linear motion-reduce:transition-none",
              SIMPLE_ROW_FOCUS,
              selected && "ring-2 ring-accent bg-accent/15",
            )}
          >
            {giftedNow && (
              <span data-testid="atelier-espresso-toast" className="pointer-events-none absolute -top-11 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-warning/50 bg-panel px-2.5 py-0.5 text-[11px] font-semibold text-warning shadow-md">
                <Sparkles size={11} aria-hidden="true" />
                <span>+1 Espresso</span>
              </span>
            )}
            {bubble && !giftedNow && (
              <span
                dir="auto"
                className={cn(
                  "pointer-events-none absolute left-1/2 z-20 max-w-[148px] -translate-x-1/2 truncate whitespace-nowrap rounded-xl border border-edge bg-panel/95 px-2 py-0.5 text-[11px] font-medium text-ink shadow-sm",
                  idx % 2 === 0 ? "-top-7" : "-top-10",
                )}
              >
                {bubble}
              </span>
            )}

            {/* Inner Surface Carries Hover Lift & Directional Flip — Hit Box Never Shifts */}
            <div className="atelier-actor-surface flex flex-col items-center transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
              <div className={cn("flex items-end justify-center", actor.facing === "left" && "-scale-x-100")}>
                {member.rig === "bot" && member.botProfile ? (
                  <div className={cn("relative flex flex-col items-center", actor.moving ? "atelier-walk-bob" : "atelier-breath-bob")}>
                    <BotAvatar bot={member.botProfile} size={42} state="happy" animated />
                    <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="-mt-1">
                      <ellipse cx="9" cy="6" rx="4" ry="2.2" fill="#334155" className={cn(actor.moving && "atelier-leg-stride-l")} />
                      <ellipse cx="17" cy="6" rx="4" ry="2.2" fill="#334155" className={cn(actor.moving && "atelier-leg-stride-r")} />
                    </svg>
                  </div>
                ) : (
                  <AtelierStandingCharacterSvg rig={member.rig === "bot" ? "claude" : member.rig} moving={actor.moving} />
                )}
              </div>

              <span className="-mt-1 inline-flex max-w-[104px] items-center gap-1 rounded-full border border-hairline bg-panel/92 px-2 py-0.5 text-[11px] font-medium text-ink shadow-2xs">
                {member.rig !== "bot" ? <AgentBrandIcon program={member.rig} size={11} className="shrink-0" /> : <Coffee size={10} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
                <span dir="auto" className="truncate">{member.name}</span>
              </span>
            </div>
          </button>
        );
      })}

      {/* Autonomous Roaming Studio Cat 橘猫阿斑 */}
      <button
        type="button"
        data-testid="atelier-roaming-cat"
        onClick={onPetCat}
        aria-label="轻抚巡游中的橘猫阿斑"
        style={{
          left: `${cat.xPct.toFixed(2)}%`,
          top: `${cat.yPct.toFixed(2)}%`,
          zIndex: Math.round(cat.yPct) + 1,
          willChange: cat.moving ? "left, top" : undefined,
        }}
        className={cn(
          "group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full p-1.5 transition-[left,top] duration-150 ease-linear motion-reduce:transition-none",
          SIMPLE_ROW_FOCUS,
        )}
      >
        <div className="atelier-actor-surface relative flex flex-col items-center transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
          {catPurring && (
            <span className="pointer-events-none absolute -top-5 flex items-center gap-0.5 rounded-full bg-panel/90 px-1.5 py-0.5 text-[10.5px] font-semibold text-warning shadow-xs">
              <Heart size={11} aria-hidden="true" />
              <span>呼噜</span>
            </span>
          )}
          <div className={cn(cat.facing === "left" && "-scale-x-100")}>
            <svg width="54" height="34" viewBox="0 0 54 34" aria-hidden="true" className={cn("overflow-visible", cat.moving && "atelier-cat-walk")}>
              <ellipse cx="27" cy="30" rx="16" ry="3" fill="#0F172A" opacity="0.2" />
              {cat.moving ? (
                <>
                  <line x1="19" y1="22" x2="17" y2="29" stroke="#C86D2D" strokeWidth="3" strokeLinecap="round" className="atelier-leg-stride-l" />
                  <line x1="24" y1="22" x2="25" y2="29" stroke="#E78A3E" strokeWidth="3" strokeLinecap="round" className="atelier-leg-stride-r" />
                  <line x1="32" y1="22" x2="31" y2="29" stroke="#C86D2D" strokeWidth="3" strokeLinecap="round" className="atelier-leg-stride-r" />
                  <line x1="36" y1="22" x2="38" y2="29" stroke="#E78A3E" strokeWidth="3" strokeLinecap="round" className="atelier-leg-stride-l" />
                  <ellipse cx="28" cy="18" rx="12" ry="6.5" fill="#E78A3E" />
                  <circle cx="40" cy="14" r="5.8" fill="#F09A4F" />
                  <polygon points="36,10 38,5 41,9" fill="#E78A3E" /><polygon points="41,9 45,5 45,10" fill="#E78A3E" />
                  <circle cx="42" cy="13.5" r="1.1" fill="#432818" />
                  <path d="M16 17 Q9 10 12 4" fill="none" stroke="#E78A3E" strokeWidth="3.2" strokeLinecap="round" className="atelier-cat-tail" />
                </>
              ) : (
                <>
                  <ellipse cx="26" cy="22" rx="13.5" ry="7" fill="#E78A3E" />
                  <path d="M21 16 L23 20 M27 15 L28 20 M32 16 L31 20" stroke="#B45309" strokeWidth="1.5" strokeLinecap="round" />
                  <circle cx="16" cy="19" r="5.8" fill="#F09A4F" />
                  <polygon points="11,15 13,9 17,14" fill="#E78A3E" /><polygon points="17,14 21,9 22,15" fill="#E78A3E" />
                  <path d="M13.5 19 Q15 20.5 16.5 19" fill="none" stroke="#5C3415" strokeWidth="1.3" strokeLinecap="round" />
                  <path d="M38 22 Q46 15 43 9" fill="none" stroke="#E78A3E" strokeWidth="3.2" strokeLinecap="round" className="atelier-cat-tail" />
                </>
              )}
              {cat.sleeping && !cat.moving && !catPurring && (
                <text x="20" y="9" fill="#94A3B8" fontSize="8.5" fontWeight="600" className="atelier-float-note">zZ</text>
              )}
            </svg>
          </div>
        </div>
      </button>
    </div>
  );
}
