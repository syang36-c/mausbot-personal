import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Bell, Building2, ChevronDown, ChevronUp, CloudRain, Coffee, MapPin, Moon, Plus, Radio, Sparkles, Sun, Sunrise, Sunset, X } from "lucide-react";
import { BotAvatar } from "@/components/Avatar";
import { AgentBrandIcon, resolveAgentBrand } from "@/components/herdr/AgentBrandIcon";
import {
  AtelierLivingPromenadeLayer,
  townZoneLabelForNode,
  useAtelierWorldSimulation,
  useReducedMotionPreference,
} from "@/components/herdr/AtelierLivingWorld";
import {
  AtelierArchitecturalBackdrop, AtelierWallTelemetry,
  espressoCupsForMember, formatAtelierTokens, resolveAtelierAtmosphere,
  type AtelierAtmosphereMode, type AtelierMember, type AtelierRigKind,
} from "@/components/herdr/AtelierSceneArt";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  clearWorkspaceSelection, compareExternalAgents, filterWorkspaceSidebarAgents, getSidebarWorkspaceMode,
  openNewProjectSessionDialog, projectFolderForAgent, resolveSpaceForAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, statusLabelForAgent, useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { useShowThreads } from "@/lib/thread-preferences";
import { closeInbox } from "@/state/inbox";
import { openBot, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { cleanExternalAgentTitle, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

function mapExternalRig(agent: ExternalAgentRecord): AtelierRigKind {
  const brand = resolveAgentBrand(agent.program, agent.source);
  if (brand === "claude") return "claude";
  if (brand === "codex") return "codex";
  if (brand === "agy") return "agy";
  return brand === "gemini" ? "gemini" : "shell";
}

function roleLabelForRig(rig: AtelierRigKind): string {
  switch (rig) {
    case "bot": return "MausBot";
    case "claude": return "Claude Code";
    case "codex": return "Codex";
    case "agy": return "Antigravity";
    case "gemini": return "Gemini CLI";
    default: return "Terminal";
  }
}

export interface AtelierRoster {
  deskMembers: AtelierMember[];
  loungeMembers: AtelierMember[];
  mvp: AtelierMember | null;
  workingCount: number;
  blockedCount: number;
  errorCount: number;
}

export function buildAtelierRoster(
  bots: readonly Bot[],
  agents: readonly ExternalAgentRecord[],
  spaces: readonly HerdrSpace[],
): AtelierRoster {
  const visibleBots = bots.filter((b) => !b.hidden);
  const chiefBot = visibleBots.find((b) => Boolean(b.chiefOfStaff)) ?? visibleBots[0];
  const deskMembers: AtelierMember[] = [];
  const loungeMembers: AtelierMember[] = [];
  const placedAgentIds = new Set<string>();

  if (chiefBot) {
    const busy = Boolean(chiefBot.busy);
    const waitingOnUser = chiefBot.activity === "waiting-on-you";
    deskMembers.push({
      id: `bot:${chiefBot.id}`, name: chiefBot.name, roleLabel: t("atelier.chiefRole"), projectLabel: "全局统筹",
      status: waitingOnUser ? "blocked" : busy ? "working" : "idle",
      statusText: waitingOnUser ? "等待你的确认" : busy ? "正在协同调度任务" : "坐镇主理中枢署",
      rig: "bot", botProfile: chiefBot, zone: "desk", nativeBotId: chiefBot.id,
    });
  }

  for (const bot of visibleBots) {
    if (chiefBot && bot.id === chiefBot.id) continue;
    const busy = Boolean(bot.busy);
    const waitingOnUser = bot.activity === "waiting-on-you";
    const member: AtelierMember = {
      id: `bot:${bot.id}`, name: bot.name, roleLabel: "MausBot", projectLabel: bot.name,
      status: waitingOnUser ? "blocked" : busy ? "working" : "idle",
      statusText: waitingOnUser ? "等待确认" : busy ? "正在执行任务" : "在小镇漫步休整",
      rig: "bot", botProfile: bot, zone: busy || waitingOnUser ? "desk" : "lounge", nativeBotId: bot.id,
    };
    if (member.zone === "desk") deskMembers.push(member);
    else loungeMembers.push(member);
  }

  const sortedAgents = [...agents].filter((a) => a.attention !== "finished").sort(compareExternalAgents);
  const mountedWorkspace = filterWorkspaceSidebarAgents(sortedAgents, spaces);
  const mountedIds = new Set(mountedWorkspace.map((a) => a.id));

  for (const agent of sortedAgents) {
    if (agent.attention !== "blocked" && agent.attention !== "working") continue;
    placedAgentIds.add(agent.id);
    const sp = resolveSpaceForAgent(agent, spaces);
    const folder = sp?.name || projectFolderForAgent(agent) || (agent.source === "agy-desktop" ? "Antigravity" : "独立会话");
    const rig = mapExternalRig(agent);
    deskMembers.push({
      id: `ext:${agent.id}`, name: cleanExternalAgentTitle(agent), roleLabel: roleLabelForRig(rig), projectLabel: folder,
      status: agent.attention, statusText: statusLabelForAgent(agent.attention), rig,
      tokensUsed: agent.tokensUsed, cwd: sp?.cwd ?? agent.cwd, machine: sp?.machine ?? agent.machine,
      zone: "desk", externalAgentId: agent.id, spaceId: agent.source === "herdr" ? sp?.id : undefined,
    });
  }

  for (const agent of mountedWorkspace) {
    if (placedAgentIds.has(agent.id) || deskMembers.length >= 4) break;
    placedAgentIds.add(agent.id);
    const sp = resolveSpaceForAgent(agent, spaces);
    const rig = mapExternalRig(agent);
    deskMembers.push({
      id: `ext:${agent.id}`, name: cleanExternalAgentTitle(agent), roleLabel: roleLabelForRig(rig),
      projectLabel: sp?.name || projectFolderForAgent(agent) || "工作区",
      status: agent.attention === "error" ? "error" : agent.attention === "done" ? "done" : "idle",
      statusText: statusLabelForAgent(agent.attention), rig,
      tokensUsed: agent.tokensUsed, cwd: sp?.cwd ?? agent.cwd, machine: sp?.machine ?? agent.machine,
      zone: "desk", externalAgentId: agent.id, spaceId: agent.source === "herdr" ? sp?.id : undefined,
    });
  }

  for (const agent of sortedAgents) {
    if (placedAgentIds.has(agent.id)) continue;
    if (!mountedIds.has(agent.id) && loungeMembers.length >= 8) continue;
    placedAgentIds.add(agent.id);
    const sp = resolveSpaceForAgent(agent, spaces);
    const rig = mapExternalRig(agent);
    loungeMembers.push({
      id: `ext:${agent.id}`, name: cleanExternalAgentTitle(agent), roleLabel: roleLabelForRig(rig),
      projectLabel: sp?.name || projectFolderForAgent(agent) || (agent.source === "agy-desktop" ? "一次性会话" : "未分组会话"),
      status: agent.attention === "error" ? "error" : agent.attention === "done" ? "done" : "idle",
      statusText: "在小镇广场与咖啡露台漫步", rig,
      tokensUsed: agent.tokensUsed, cwd: sp?.cwd ?? agent.cwd, machine: sp?.machine ?? agent.machine,
      zone: "lounge", externalAgentId: agent.id, spaceId: agent.source === "herdr" ? sp?.id : undefined,
    });
  }

  const all = [...deskMembers, ...loungeMembers];
  const mvp = [...all].sort((a, b) => (b.tokensUsed ?? 0) - (a.tokensUsed ?? 0))[0] ?? deskMembers[0] ?? null;
  const workingCount = all.filter((m) => m.status === "working").length;
  const blockedCount = all.filter((m) => m.status === "blocked").length;
  const errorCount = agents.filter((a) => a.attention === "error").length;

  return { deskMembers, loungeMembers, mvp, workingCount, blockedCount, errorCount };
}

export function stepCatPets(current: number): number {
  return current + 1;
}

export function stepEspressoGift(current: Readonly<Record<string, number>>, memberId: string): Record<string, number> {
  return { ...current, [memberId]: (current[memberId] ?? 0) + 1 };
}

export function resolveAtelierEscapeAction(selectedId: string | null): "close-dossier" | "close-atelier" {
  return selectedId !== null ? "close-dossier" : "close-atelier";
}

export function teleportAtelierMember(
  member: AtelierMember,
  ctx: {
    bots: readonly Bot[];
    showThreads: boolean;
    dispatch: ReturnType<typeof useStoreDispatch>;
    onClose: () => void;
    onTeleportMember?: (member: AtelierMember) => void;
  },
): void {
  ctx.onTeleportMember?.(member);
  ctx.dispatch({ type: "showChat" });
  closeInbox();
  if (member.nativeBotId) {
    const targetBot = ctx.bots.find((b) => b.id === member.nativeBotId);
    clearWorkspaceSelection();
    if (targetBot) openBot(ctx.dispatch, targetBot, ctx.showThreads);
    ctx.onClose();
    return;
  }
  if (member.spaceId) {
    selectWorkspaceSpace(member.spaceId, member.externalAgentId ?? null);
    ctx.onClose();
    return;
  }
  if (member.externalAgentId) {
    const priorMode = getSidebarWorkspaceMode();
    selectWorkspaceSpace(null, member.externalAgentId);
    if (priorMode === "bots") setSidebarWorkspaceMode("bots");
    ctx.onClose();
  }
}

export interface AgentAtelierPageProps {
  onClose: () => void;
  onOpenDrawer?: () => void;
  initialAtmosphere?: AtelierAtmosphereMode;
  initialSelectedMemberId?: string | null;
  initialCatPets?: number;
  initialGiftedEspresso?: Record<string, number>;
  agentsOverride?: readonly ExternalAgentRecord[];
  spacesOverride?: readonly HerdrSpace[];
  botsOverride?: readonly Bot[];
  onTeleportMember?: (member: AtelierMember) => void;
}

const ATMOSPHERE_OPTIONS: ReadonlyArray<{ id: AtelierAtmosphereMode; label: string; Icon: typeof Sparkles }> = [
  { id: "auto", label: "实时", Icon: Sparkles },
  { id: "dawn", label: "清晨", Icon: Sunrise },
  { id: "noon", label: "午后", Icon: Sun },
  { id: "dusk", label: "黄昏", Icon: Sunset },
  { id: "night", label: "深夜", Icon: Moon },
  { id: "rain", label: "听雨", Icon: CloudRain },
];

export function AgentAtelierPage({
  onClose, initialAtmosphere = "auto", initialSelectedMemberId = null,
  initialCatPets = 0, initialGiftedEspresso = {}, agentsOverride, spacesOverride, botsOverride, onTeleportMember,
}: AgentAtelierPageProps) {
  const dispatch = useStoreDispatch();
  const storeBots = useStoreSelector((s) => s.bots);
  const showThreads = useShowThreads();
  const extStore = useExternalAgentsStore();
  const reducedMotion = useReducedMotionPreference();

  const bots = botsOverride ?? storeBots;
  const agents = agentsOverride ?? extStore.agents;
  const spaces = spacesOverride ?? extStore.spaces;

  const [atmosphereMode, setAtmosphereMode] = useState<AtelierAtmosphereMode>(initialAtmosphere);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedMemberId);
  const [catPets, setCatPets] = useState<number>(initialCatPets);
  const [catPurring, setCatPurring] = useState<boolean>(initialCatPets > 0);
  const [giftedEspresso, setGiftedEspresso] = useState<Record<string, number>>(initialGiftedEspresso);
  const [recentGiftMemberId, setRecentGiftMemberId] = useState<string | null>(null);
  const [rollCallActive, setRollCallActive] = useState<boolean>(false);
  const [feedCollapsed, setFeedCollapsed] = useState<boolean>(false);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (resolveAtelierEscapeAction(selectedId) === "close-dossier") setSelectedId(null);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, onClose]);

  useEffect(() => {
    if (!rollCallActive) return;
    const t = setTimeout(() => setRollCallActive(false), 4_500);
    return () => clearTimeout(t);
  }, [rollCallActive]);

  useEffect(() => {
    if (!catPurring) return;
    const t = setTimeout(() => setCatPurring(false), 2_200);
    return () => clearTimeout(t);
  }, [catPurring, catPets]);

  useEffect(() => {
    if (!recentGiftMemberId) return;
    const t = setTimeout(() => setRecentGiftMemberId(null), 2_200);
    return () => clearTimeout(t);
  }, [recentGiftMemberId, giftedEspresso]);

  const resolvedAtmosphere = resolveAtelierAtmosphere(atmosphereMode, now);
  const darkInterior = resolvedAtmosphere === "night";
  const roster = useMemo(() => buildAtelierRoster(bots, agents, spaces), [bots, agents, spaces]);
  const world = useAtelierWorldSimulation({
    deskMembers: roster.deskMembers,
    loungeMembers: roster.loungeMembers,
    rollCallActive,
    reducedMotion,
  });

  const allMembers = useMemo(() => [...roster.deskMembers, ...roster.loungeMembers], [roster.deskMembers, roster.loungeMembers]);
  const selectedMember = useMemo(() => allMembers.find((m) => m.id === selectedId) ?? null, [allMembers, selectedId]);
  const selectedActor = useMemo(
    () => [...world.deskActors, ...world.actors].find((a) => a.memberId === selectedId) ?? null,
    [world.deskActors, world.actors, selectedId],
  );

  const handlePetCat = () => { setCatPets((prev) => stepCatPets(prev)); setCatPurring(true); };
  const handleGiftEspresso = (memberId: string) => {
    setGiftedEspresso((prev) => stepEspressoGift(prev, memberId));
    setRecentGiftMemberId(memberId);
  };
  const handleTeleport = (member: AtelierMember) => teleportAtelierMember(member, { bots, showThreads, dispatch, onClose, onTeleportMember });

  return (
    <main
      data-testid="agent-atelier-page"
      data-atmosphere={resolvedAtmosphere}
      data-skin={darkInterior ? "midnight" : undefined}
      className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink select-none"
    >
      {/* Top Full-Bleed Glass Town Toolbar */}
      <header className="relative z-30 flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-hairline/60 bg-panel/88 px-5 py-2 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
            <Building2 size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[14px] font-semibold text-ink">{t("sidebar.nav.agentAtelier")}</h1>
            <p className="truncate text-[12px] text-ink-secondary tabular-nums">{roster.deskMembers.length} 专注研发 · {roster.loungeMembers.length} 漫步休整</p>
          </div>
        </div>

        <div role="group" aria-label="小镇天色氛围" className="flex items-center gap-0.5 rounded-xl border border-hairline bg-raised/70 p-0.5">
          {ATMOSPHERE_OPTIONS.map(({ id, label, Icon }) => {
            const active = atmosphereMode === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`atelier-atmo-${id}`}
                aria-pressed={active}
                onClick={() => setAtmosphereMode(id)}
                className={cn("inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition-colors motion-reduce:transition-none", SIMPLE_ROW_FOCUS, active ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="atelier-roll-call-btn"
            onClick={() => setRollCallActive(true)}
            className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-raised/80 px-2.5 text-[13px] font-medium text-ink transition-colors motion-reduce:transition-none hover:bg-card", SIMPLE_ROW_FOCUS)}
          >
            <Bell size={13} aria-hidden="true" />
            <span>巡视点名</span>
          </button>
          <button
            type="button"
            onClick={() => openNewProjectSessionDialog({ kind: "bot" })}
            className={cn("inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-ink transition-opacity motion-reduce:transition-none hover:opacity-90", SIMPLE_ROW_FOCUS)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>招募工位</span>
          </button>
          <button
            type="button"
            data-testid="atelier-close-btn"
            onClick={onClose}
            aria-label="返回工作台"
            title="返回工作台 (Esc)"
            className={cn("inline-flex h-8 items-center gap-1 rounded-lg border border-hairline bg-panel px-2.5 text-[13px] font-medium text-ink-secondary transition-colors motion-reduce:transition-none hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS)}
          >
            <span>返回工作台</span>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* 1:1 Shared Coordinate World Stage (SVG Campus Map + 2D Graph Walking Citizens + HUD Overlays) */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AtelierArchitecturalBackdrop atmosphere={resolvedAtmosphere} now={now} />

        <AtelierWallTelemetry
          atmosphere={resolvedAtmosphere}
          now={now}
          workingCount={roster.workingCount}
          blockedCount={roster.blockedCount}
          loungeCount={roster.loungeMembers.length}
          errorCount={roster.errorCount}
          mvp={roster.mvp}
          catPets={catPets}
          catPurring={catPurring}
          onPetCat={handlePetCat}
          onSelectMvp={(m) => setSelectedId(m.id)}
        />

        <AtelierLivingPromenadeLayer
          world={world}
          deskMembers={roster.deskMembers}
          loungeMembers={roster.loungeMembers}
          selectedId={selectedId}
          rollCallActive={rollCallActive}
          recentGiftMemberId={recentGiftMemberId}
          catPurring={catPurring}
          onPetCat={handlePetCat}
          onSelectMember={(m) => setSelectedId((prev) => (prev === m.id ? null : m.id))}
          onTeleportMember={handleTeleport}
        />

        {/* Bottom-Left Floating Citizen Dossier Card */}
        {selectedMember && (
          <section
            aria-label="小镇居民详情卡"
            data-testid="atelier-dossier-card"
            className="absolute start-5 bottom-5 z-30 flex w-[440px] max-w-[calc(100%-2.5rem)] flex-col gap-2.5 rounded-2xl border border-edge bg-panel/92 p-3.5 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                {selectedMember.rig === "bot" && selectedMember.botProfile ? (
                  <BotAvatar bot={selectedMember.botProfile} size={38} state={selectedMember.status === "working" ? "working" : "happy"} animated />
                ) : (
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-raised">
                    <AgentBrandIcon program={selectedMember.rig} size={20} />
                  </span>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span dir="auto" className="truncate text-[14px] font-semibold text-ink">{selectedMember.name}</span>
                    <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-ink-secondary">{selectedMember.roleLabel}</span>
                  </div>
                  <p dir="auto" className="mt-0.5 flex items-center gap-1 truncate text-[12px] text-ink-secondary">
                    <MapPin size={12} className="shrink-0 text-accent" aria-hidden="true" />
                    <span>所在位置：{selectedActor ? townZoneLabelForNode(selectedActor.currentNode) : "梧桐中心广场"} · {selectedActor?.activityText ?? selectedMember.statusText}</span>
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} aria-label="关闭详情卡" className="flex size-6 shrink-0 items-center justify-center rounded-lg text-ink-tertiary hover:bg-raised hover:text-ink">
                <X size={14} aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-hairline/70 pt-2">
              <span className="text-[12px] font-medium text-ink-secondary tabular-nums">
                {formatAtelierTokens(selectedMember.tokensUsed)} · 已喝 {espressoCupsForMember(selectedMember.tokensUsed, giftedEspresso[selectedMember.id] ?? 0)} 杯浓缩
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-testid="atelier-gift-espresso-btn"
                  onClick={() => handleGiftEspresso(selectedMember.id)}
                  className={cn("inline-flex h-7 items-center gap-1 rounded-lg border border-hairline bg-raised px-2.5 text-[12px] font-medium text-ink transition-colors motion-reduce:transition-none hover:bg-card", SIMPLE_ROW_FOCUS)}
                >
                  <Coffee size={13} aria-hidden="true" />
                  <span>递一杯浓缩</span>
                </button>
                <button
                  type="button"
                  data-testid="atelier-teleport-btn"
                  onClick={() => handleTeleport(selectedMember)}
                  className={cn("inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-[12px] font-medium text-accent-ink transition-opacity motion-reduce:transition-none hover:opacity-90", SIMPLE_ROW_FOCUS)}
                >
                  <span>进入工作台</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Bottom-Right Collapsible AI Town Live Activity Feed (小镇实况动态) */}
        <aside
          aria-label="小镇实况动态"
          data-testid="atelier-town-feed"
          // An open dossier card (440px) and this feed (312px) share the bottom edge: below ~52rem the card takes it.
          className={cn("absolute end-5 bottom-5 z-30 flex w-[312px] max-w-[calc(100%-2.5rem)] flex-col rounded-2xl border border-edge bg-panel/90 shadow-xl backdrop-blur-md", selectedMember && "max-[52rem]:hidden")}
        >
          <button
            type="button"
            aria-expanded={!feedCollapsed}
            onClick={() => setFeedCollapsed((prev) => !prev)}
            className={cn("flex items-center justify-between gap-2 px-3.5 py-2 text-start", SIMPLE_ROW_FOCUS)}
          >
            <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
              <Radio size={13} className="text-success" aria-hidden="true" />
              <span>小镇实况动态</span>
              {world.socialEncounters.length > 0 && (
                <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning">
                  {world.socialEncounters.length} 场对话中
                </span>
              )}
            </span>
            {feedCollapsed ? <ChevronUp size={14} className="text-ink-tertiary" aria-hidden="true" /> : <ChevronDown size={14} className="text-ink-tertiary" aria-hidden="true" />}
          </button>
          {!feedCollapsed && (
            <div className="flex flex-col gap-1 border-t border-hairline/60 px-2.5 py-2">
              {world.townEvents.slice(0, 4).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setSelectedId(ev.actorId)}
                  className={cn("flex flex-col rounded-xl px-2 py-1 text-start transition-colors hover:bg-raised", SIMPLE_ROW_FOCUS)}
                >
                  <span dir="auto" className="line-clamp-1 text-[12px] font-medium text-ink">{ev.text}</span>
                  <span className="text-[12px] text-ink-tertiary">{ev.zoneLabel}</span>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
