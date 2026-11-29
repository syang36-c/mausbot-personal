import { useEffect, useState } from "react";
import { AlertCircle, Coffee, Heart, Sparkles } from "lucide-react";
import { BotAvatar } from "@/components/Avatar";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import type { AtelierMember, AtelierRigKind } from "@/components/herdr/AtelierSceneArt";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";

export type AtelierDirection = "up" | "down" | "left" | "right";

export type TownNodeId =
  | "cmd-desk-1" | "cmd-desk-2" | "cmd-vinyl" | "cmd-board" | "cmd-hall" | "cmd-door"
  | "foundry-desk-1" | "foundry-desk-2" | "foundry-desk-3" | "foundry-desk-4" | "foundry-board" | "foundry-rack" | "foundry-hall" | "foundry-door"
  | "road-nw" | "road-ne"
  | "plaza-north" | "plaza-west" | "plaza-east" | "plaza-south"
  | "cafe-bar" | "cafe-sofa" | "cafe-door" | "cafe-terrace"
  | "bridge-west" | "bridge-center" | "bridge-east"
  | "garden-gazebo" | "garden-bench" | "pond-overlook";

export interface TownNode {
  id: TownNodeId; xPct: number; yPct: number; zoneLabel: string;
  neighbors: readonly TownNodeId[]; lines: readonly string[];
}

export const TOWN_NODES: Record<TownNodeId, TownNode> = {
  "cmd-desk-1": { id: "cmd-desk-1", xPct: 15, yPct: 23, zoneLabel: "主理中枢署", neighbors: ["cmd-hall"], lines: ["统筹全局任务排期", "审阅多代理进度"] },
  "cmd-desk-2": { id: "cmd-desk-2", xPct: 28, yPct: 23, zoneLabel: "主理中枢署", neighbors: ["cmd-hall"], lines: ["核对关键模块接口", "专注推进核心研发"] },
  "cmd-vinyl": { id: "cmd-vinyl", xPct: 12, yPct: 33, zoneLabel: "主理中枢署 · 黑胶角", neighbors: ["cmd-hall"], lines: ["换张爵士黑胶提神", "微调胆机音量"] },
  "cmd-board": { id: "cmd-board", xPct: 32, yPct: 32, zoneLabel: "主理中枢署 · 沙盘桌", neighbors: ["cmd-hall"], lines: ["查阅系统架构蓝图", "比对里程碑节点"] },
  "cmd-hall": { id: "cmd-hall", xPct: 24, yPct: 31, zoneLabel: "主理中枢署", neighbors: ["cmd-desk-1", "cmd-desk-2", "cmd-vinyl", "cmd-board", "cmd-door"], lines: ["准备返回工位"] },
  "cmd-door": { id: "cmd-door", xPct: 24, yPct: 40, zoneLabel: "主理中枢署门廊", neighbors: ["cmd-hall", "road-nw"], lines: ["呼吸下新鲜空气"] },
  "foundry-desk-1": { id: "foundry-desk-1", xPct: 66.5, yPct: 22, zoneLabel: "极客代码舱", neighbors: ["foundry-hall"], lines: ["并发流水线编译中", "正在收敛单元测试"] },
  "foundry-desk-2": { id: "foundry-desk-2", xPct: 76, yPct: 22, zoneLabel: "极客代码舱", neighbors: ["foundry-hall"], lines: ["重构核心状态机", "优化内存索引开销"] },
  "foundry-desk-3": { id: "foundry-desk-3", xPct: 85.5, yPct: 22, zoneLabel: "极客代码舱", neighbors: ["foundry-hall"], lines: ["跑通端到端回归测试", "清理边界条件告警"] },
  "foundry-desk-4": { id: "foundry-desk-4", xPct: 66.5, yPct: 31, zoneLabel: "极客代码舱", neighbors: ["foundry-hall"], lines: ["调优推理吞吐延迟", "校验类型契约"] },
  "foundry-board": { id: "foundry-board", xPct: 78.5, yPct: 32, zoneLabel: "极客代码舱 · 白板区", neighbors: ["foundry-hall"], lines: ["推演数据流拓扑", "标记下一轮优化点"] },
  "foundry-rack": { id: "foundry-rack", xPct: 89, yPct: 32, zoneLabel: "极客代码舱 · 算力机柜", neighbors: ["foundry-hall"], lines: ["巡检本地算力负载", "节点温度一切正常"] },
  "foundry-hall": { id: "foundry-hall", xPct: 75, yPct: 30, zoneLabel: "极客代码舱", neighbors: ["foundry-desk-1", "foundry-desk-2", "foundry-desk-3", "foundry-desk-4", "foundry-board", "foundry-rack", "foundry-door"], lines: ["回到代码工位"] },
  "foundry-door": { id: "foundry-door", xPct: 75, yPct: 40, zoneLabel: "极客代码舱门廊", neighbors: ["foundry-hall", "road-ne"], lines: ["去广场透透气"] },
  "road-nw": { id: "road-nw", xPct: 35, yPct: 46, zoneLabel: "西北林荫步道", neighbors: ["cmd-door", "plaza-north", "plaza-west"], lines: ["沿着石板路漫步"] },
  "road-ne": { id: "road-ne", xPct: 62, yPct: 46, zoneLabel: "东北林荫步道", neighbors: ["foundry-door", "plaza-north", "plaza-east"], lines: ["路过梧桐树荫"] },
  "plaza-north": { id: "plaza-north", xPct: 49, yPct: 48, zoneLabel: "梧桐中心广场", neighbors: ["road-nw", "road-ne", "plaza-west", "plaza-east"], lines: ["听着喷泉水声放空", "今天小镇真热闹"] },
  "plaza-west": { id: "plaza-west", xPct: 41, yPct: 53, zoneLabel: "梧桐中心广场", neighbors: ["road-nw", "plaza-north", "plaza-south", "cafe-terrace"], lines: ["准备去买杯手冲", "广场微风真舒服"] },
  "plaza-east": { id: "plaza-east", xPct: 56, yPct: 53, zoneLabel: "梧桐中心广场", neighbors: ["road-ne", "plaza-north", "plaza-south", "bridge-west"], lines: ["在长椅旁小憩片刻", "准备去木桥散步"] },
  "plaza-south": { id: "plaza-south", xPct: 49, yPct: 59, zoneLabel: "中心喷泉南侧", neighbors: ["plaza-west", "plaza-east", "cafe-terrace", "bridge-west"], lines: ["喷泉水雾清凉提神", "顺路打个招呼"] },
  "cafe-bar": { id: "cafe-bar", xPct: 17, yPct: 56, zoneLabel: "手冲咖啡吧台", neighbors: ["cafe-door", "cafe-sofa"], lines: ["手冲耶加雪菲真香", "萃一杯双份浓缩"] },
  "cafe-sofa": { id: "cafe-sofa", xPct: 18, yPct: 65, zoneLabel: "咖啡馆丝绒卡座", neighbors: ["cafe-bar", "cafe-door"], lines: ["窝在丝绒沙发歇口气", "翻看灵感速写本"] },
  "cafe-door": { id: "cafe-door", xPct: 31, yPct: 58, zoneLabel: "咖啡馆门廊", neighbors: ["cafe-bar", "cafe-sofa", "cafe-terrace"], lines: ["推门闻到咖啡香"] },
  "cafe-terrace": { id: "cafe-terrace", xPct: 37, yPct: 63, zoneLabel: "阳光遮阳伞露台", neighbors: ["cafe-door", "plaza-west", "plaza-south"], lines: ["在露台晒太阳喝美式", "刚跑完一轮验证"] },
  "bridge-west": { id: "bridge-west", xPct: 60.5, yPct: 58, zoneLabel: "湖畔木桥西口", neighbors: ["plaza-east", "plaza-south", "bridge-center"], lines: ["踏上湖畔拱桥"] },
  "bridge-center": { id: "bridge-center", xPct: 66.5, yPct: 58, zoneLabel: "湖畔木桥", neighbors: ["bridge-west", "bridge-east"], lines: ["凭栏看溪水涟漪", "桥上视野真开阔"] },
  "bridge-east": { id: "bridge-east", xPct: 73, yPct: 58, zoneLabel: "湖畔木桥东口", neighbors: ["bridge-center", "garden-gazebo", "pond-overlook"], lines: ["漫步前往灵感书苑"] },
  "pond-overlook": { id: "pond-overlook", xPct: 76, yPct: 66, zoneLabel: "荷塘观景台", neighbors: ["bridge-east", "garden-bench"], lines: ["看水面睡莲轻晃", "静心构思新方案"] },
  "garden-gazebo": { id: "garden-gazebo", xPct: 83.5, yPct: 57, zoneLabel: "灵感书苑凉亭", neighbors: ["bridge-east", "garden-bench"], lines: ["在书苑翻阅论文", "记录刚冒出的点子"] },
  "garden-bench": { id: "garden-bench", xPct: 86, yPct: 65, zoneLabel: "银杏林石凳", neighbors: ["garden-gazebo", "pond-overlook"], lines: ["银杏叶落得真美", "享受片刻宁静"] },
};

const LOUNGE_ROAM_GOALS: readonly TownNodeId[] = [
  "cafe-bar", "cafe-sofa", "cafe-terrace", "plaza-north", "plaza-west", "plaza-east", "plaza-south",
  "bridge-center", "pond-overlook", "garden-gazebo", "garden-bench",
];
const CAT_ROAM_GOALS: readonly TownNodeId[] = ["plaza-south", "bridge-center", "cafe-terrace", "garden-gazebo", "plaza-west"];
const DESK_HOME_SLOTS: readonly TownNodeId[] = ["cmd-desk-1", "foundry-desk-1", "foundry-desk-2", "foundry-desk-3", "cmd-desk-2", "foundry-desk-4"];

export function findTownPath(fromId: TownNodeId, toId: TownNodeId): TownNodeId[] {
  if (fromId === toId) return [];
  const queue: TownNodeId[][] = [[fromId]];
  const visited = new Set<TownNodeId>([fromId]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1]!;
    for (const nb of TOWN_NODES[last].neighbors) {
      if (nb === toId) return [...path.slice(1), nb];
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push([...path, nb]);
      }
    }
  }
  return [toId];
}

export function townZoneLabelForNode(nodeId: TownNodeId): string {
  return TOWN_NODES[nodeId]?.zoneLabel ?? "梧桐中心广场";
}

export interface AtelierRoamingActor {
  memberId: string; xPct: number; yPct: number; targetXPct: number; targetYPct: number;
  currentNode: TownNodeId; homeNode?: TownNodeId; routeQueue: TownNodeId[];
  facing: AtelierDirection; moving: boolean; pauseRemainingMs: number;
  bubbleText: string | null; activityText: string; seed: number;
}

export interface AtelierCatState {
  xPct: number; yPct: number; targetXPct: number; targetYPct: number;
  currentNode: TownNodeId; routeQueue: TownNodeId[];
  facing: AtelierDirection; moving: boolean; pauseRemainingMs: number; sleeping: boolean; seed: number;
}

export interface AtelierSocialEncounter {
  id: string; actorAId: string; actorBId: string; zoneLabel: string;
  lineA: string; lineB: string; remainingMs: number;
}

export interface AtelierTownEvent {
  id: string; actorId: string; text: string; zoneLabel: string;
}

export interface AtelierWorldState {
  tickCount: number; elapsedMs: number;
  actors: AtelierRoamingActor[]; deskActors: AtelierRoamingActor[];
  socialEncounters: AtelierSocialEncounter[]; townEvents: AtelierTownEvent[];
  cat: AtelierCatState;
}

function nextRand(seed: number): { seed: number; unit: number } {
  const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return { seed: next, unit: next / 0x100000000 };
}

function hashSeed(id: string, idx: number): number {
  let h = (2166136261 ^ (idx * 1091)) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return h || 7;
}

function directionFromDelta(dx: number, dy: number): AtelierDirection {
  if (Math.abs(dy) > Math.abs(dx) * 1.15) return dy < 0 ? "up" : "down";
  return dx < 0 ? "left" : "right";
}

export function createInitialAtelierWorld(
  loungeMembers: readonly AtelierMember[],
  deskMembers: readonly AtelierMember[] = [],
): AtelierWorldState {
  const actors: AtelierRoamingActor[] = loungeMembers.slice(0, 8).map((member, idx) => {
    const startId = LOUNGE_ROAM_GOALS[idx % LOUNGE_ROAM_GOALS.length]!;
    const goalId = LOUNGE_ROAM_GOALS[(idx + 3) % LOUNGE_ROAM_GOALS.length]!;
    const startNode = TOWN_NODES[startId];
    const route = idx % 2 === 0 ? findTownPath(startId, goalId) : [];
    const nextStep = route[0] ? TOWN_NODES[route[0]] : startNode;
    const line = startNode.lines[idx % startNode.lines.length]!;
    return {
      memberId: member.id, xPct: startNode.xPct + ((idx % 3) - 1) * 1.1, yPct: startNode.yPct + ((idx % 2) - 0.5) * 0.9,
      targetXPct: nextStep.xPct, targetYPct: nextStep.yPct, currentNode: route[0] ?? startId, routeQueue: route.slice(1),
      facing: route.length > 0 ? directionFromDelta(nextStep.xPct - startNode.xPct, nextStep.yPct - startNode.yPct) : "down",
      moving: route.length > 0, pauseRemainingMs: route.length > 0 ? 0 : 2_000 + idx * 900,
      bubbleText: route.length > 0 ? null : line, activityText: route.length > 0 ? `漫步前往${TOWN_NODES[goalId].zoneLabel}` : line,
      seed: hashSeed(member.id, idx),
    };
  });

  const deskActors: AtelierRoamingActor[] = deskMembers.slice(0, 8).map((member, idx) => {
    const slotId = idx === 0 ? "cmd-desk-1" : DESK_HOME_SLOTS[((idx - 1) % (DESK_HOME_SLOTS.length - 1)) + 1]!;
    const node = TOWN_NODES[slotId];
    const extraOffset = idx >= DESK_HOME_SLOTS.length ? 4.2 : 0;
    const line = node.lines[idx % node.lines.length]!;
    return {
      memberId: member.id, xPct: node.xPct + extraOffset, yPct: node.yPct, targetXPct: node.xPct + extraOffset, targetYPct: node.yPct,
      currentNode: slotId, homeNode: slotId, routeQueue: [], facing: "down", moving: false,
      pauseRemainingMs: 9_000 + idx * 3_500, bubbleText: null,
      activityText: member.status === "blocked" ? "等待人工确认指令" : line, seed: hashSeed(member.id, idx + 50),
    };
  });

  const townEvents: AtelierTownEvent[] = [];
  if (deskMembers[0]) {
    townEvents.push({ id: "init-0", actorId: deskMembers[0].id, zoneLabel: "主理中枢署", text: `${deskMembers[0].name} 正在主理中枢署统筹小镇工作` });
  }
  if (deskMembers[1]) {
    townEvents.push({ id: "init-1", actorId: deskMembers[1].id, zoneLabel: "极客代码舱", text: `${deskMembers[1].name} 在极客代码舱推进 ${deskMembers[1].projectLabel}` });
  }
  if (loungeMembers[0]) {
    const startZone = actors[0] ? townZoneLabelForNode(actors[0].currentNode) : "手冲咖啡吧台";
    townEvents.push({ id: "init-2", actorId: loungeMembers[0].id, zoneLabel: startZone, text: `${loungeMembers[0].name} 在${startZone}享受手冲咖啡时光` });
  }

  const catStart = TOWN_NODES["plaza-south"];
  return {
    tickCount: 0, elapsedMs: 0, actors, deskActors, socialEncounters: [], townEvents,
    cat: {
      xPct: catStart.xPct - 3, yPct: catStart.yPct + 2,
      targetXPct: catStart.xPct - 3, targetYPct: catStart.yPct + 2,
      currentNode: "plaza-south", routeQueue: [], facing: "right",
      moving: false, pauseRemainingMs: 1_200, sleeping: true, seed: 0x9e3779b9,
    },
  };
}

function advanceActorAlongGraph(
  actor: AtelierRoamingActor,
  chunkMs: number,
  speedPctPerSec: number,
  pickDestination: (actor: AtelierRoamingActor, r1: number, r2: number) => TownNodeId,
  clampLoungeBounds: boolean,
): AtelierRoamingActor {
  if (!actor.moving) {
    const rem = actor.pauseRemainingMs - chunkMs;
    if (rem > 0) return { ...actor, pauseRemainingMs: rem };
    const r1 = nextRand(actor.seed);
    const r2 = nextRand(r1.seed);
    const destId = pickDestination(actor, r1.unit, r2.unit);
    const path = findTownPath(actor.currentNode, destId);
    if (path.length === 0) {
      return { ...actor, pauseRemainingMs: 3_500, seed: r2.seed };
    }
    const firstHop = TOWN_NODES[path[0]!];
    const tx = clampLoungeBounds ? Math.max(10, Math.min(89, firstHop.xPct)) : firstHop.xPct;
    const ty = clampLoungeBounds ? Math.max(47.5, Math.min(68.5, firstHop.yPct)) : firstHop.yPct;
    return {
      ...actor, currentNode: path[0]!, routeQueue: path.slice(1), targetXPct: tx, targetYPct: ty,
      facing: directionFromDelta(tx - actor.xPct, ty - actor.yPct), moving: true, pauseRemainingMs: 0,
      bubbleText: null, activityText: `漫步前往${TOWN_NODES[destId].zoneLabel}`, seed: r2.seed,
    };
  }

  const dx = actor.targetXPct - actor.xPct;
  const dy = actor.targetYPct - actor.yPct;
  const dist = Math.hypot(dx, dy);
  const maxStep = (speedPctPerSec * chunkMs) / 1_000;
  if (dist <= maxStep || dist < 0.12) {
    if (actor.routeQueue.length > 0) {
      const nextHopId = actor.routeQueue[0]!;
      const nextNode = TOWN_NODES[nextHopId];
      const tx = clampLoungeBounds ? Math.max(10, Math.min(89, nextNode.xPct)) : nextNode.xPct;
      const ty = clampLoungeBounds ? Math.max(47.5, Math.min(68.5, nextNode.yPct)) : nextNode.yPct;
      return {
        ...actor, xPct: actor.targetXPct, yPct: actor.targetYPct, currentNode: nextHopId, routeQueue: actor.routeQueue.slice(1),
        targetXPct: tx, targetYPct: ty, facing: directionFromDelta(tx - actor.targetXPct, ty - actor.targetYPct),
      };
    }
    const r1 = nextRand(actor.seed);
    const nodeMeta = TOWN_NODES[actor.currentNode];
    const line = nodeMeta.lines[Math.floor(r1.unit * nodeMeta.lines.length)] ?? nodeMeta.zoneLabel;
    const atHomeDesk = actor.homeNode && actor.currentNode === actor.homeNode;
    return {
      ...actor, xPct: actor.targetXPct, yPct: actor.targetYPct,
      facing: atHomeDesk ? "down" : actor.facing === "up" ? "down" : actor.facing, moving: false,
      pauseRemainingMs: atHomeDesk ? 11_000 + Math.round(r1.unit * 6_000) : 3_200 + Math.round(r1.unit * 3_400),
      bubbleText: !atHomeDesk && r1.unit < 0.7 ? line : null, activityText: line, seed: r1.seed,
    };
  }

  const ratio = maxStep / dist;
  return {
    ...actor,
    xPct: actor.xPct + dx * ratio,
    yPct: actor.yPct + dy * ratio,
    facing: directionFromDelta(dx, dy),
  };
}

function stepSingleChunk(state: AtelierWorldState, chunkMs: number): AtelierWorldState {
  const activeEncounters = state.socialEncounters
    .map((enc) => ({ ...enc, remainingMs: enc.remainingMs - chunkMs }))
    .filter((enc) => enc.remainingMs > 0);
  const conversingIds = new Set<string>();
  for (const enc of activeEncounters) { conversingIds.add(enc.actorAId); conversingIds.add(enc.actorBId); }

  const claimedNodes = new Set<TownNodeId>(
    state.actors.map((a) => a.routeQueue.at(-1) ?? a.currentNode),
  );
  const nextActors = state.actors.map((actor) => {
    if (conversingIds.has(actor.memberId)) return actor;
    return advanceActorAlongGraph(
      actor,
      chunkMs,
      7.4,
      (cur, u1) => {
        const choices = LOUNGE_ROAM_GOALS.filter((g) => g !== cur.currentNode);
        const freeChoices = choices.filter((g) => !claimedNodes.has(g));
        const pool = freeChoices.length > 0 ? freeChoices : choices;
        const picked = pool[Math.floor(u1 * pool.length)] ?? "plaza-south";
        claimedNodes.add(picked);
        return picked;
      },
      true,
    );
  });

  const nextDeskActors = state.deskActors.map((actor) =>
    advanceActorAlongGraph(
      actor,
      chunkMs,
      6.8,
      (cur, u1) => {
        const home = cur.homeNode ?? "cmd-desk-1";
        if (cur.currentNode !== home) return home;
        const inCmd = home.startsWith("cmd-");
        const spots: readonly TownNodeId[] = inCmd ? ["cmd-board", "cmd-vinyl"] : ["foundry-board", "foundry-rack"];
        return spots[Math.floor(u1 * spots.length)] ?? home;
      },
      false,
    ),
  );

  let nextEvents = state.townEvents;
  if (activeEncounters.length < 2 && state.tickCount % 6 === 0) {
    for (let i = 0; i < nextActors.length; i++) {
      const a = nextActors[i]!;
      if (a.moving || conversingIds.has(a.memberId)) continue;
      for (let j = i + 1; j < nextActors.length; j++) {
        const b = nextActors[j]!;
        if (b.moving || conversingIds.has(b.memberId)) continue;
        const dist = Math.hypot(a.xPct - b.xPct, a.yPct - b.yPct);
        if (dist >= 0 && dist <= 10.5) {
          const zone = townZoneLabelForNode(a.currentNode);
          const midX = (a.xPct + b.xPct) / 2;
          const midY = (a.yPct + b.yPct) / 2;
          const ax = Math.max(11, Math.min(88, midX - 3.2));
          const bx = Math.max(11, Math.min(88, midX + 3.2));
          const ay = Math.max(48, Math.min(68, midY - 0.8));
          const by = Math.max(48, Math.min(68, midY + 0.8));
          const enc: AtelierSocialEncounter = {
            id: `enc-${state.elapsedMs}-${i}-${j}`, actorAId: a.memberId, actorBId: b.memberId,
            zoneLabel: zone, lineA: `在${zone}聊起新思路`, lineB: "太棒了 · 稍后一起联调验证", remainingMs: 5_800,
          };
          activeEncounters.push(enc);
          conversingIds.add(a.memberId);
          conversingIds.add(b.memberId);
          nextActors[i] = { ...a, xPct: ax, yPct: ay, targetXPct: ax, targetYPct: ay, facing: "right", bubbleText: null, pauseRemainingMs: Math.max(a.pauseRemainingMs, 5_800) };
          nextActors[j] = { ...b, xPct: bx, yPct: by, targetXPct: bx, targetYPct: by, facing: "left", bubbleText: null, pauseRemainingMs: Math.max(b.pauseRemainingMs, 5_800) };
          nextEvents = [{ id: enc.id, actorId: a.memberId, zoneLabel: zone, text: `两位智能体在${zone}偶遇交流进展` }, ...nextEvents].slice(0, 6);
          break;
        }
      }
      if (activeEncounters.length >= 2) break;
    }
  }

  // Keep stationary/resting lounge citizens comfortably separated so bodies & name pills never stack
  for (let i = 0; i < nextActors.length; i++) {
    const a = nextActors[i]!;
    if (a.moving) continue;
    for (let j = i + 1; j < nextActors.length; j++) {
      const b = nextActors[j]!;
      if (b.moving) continue;
      if (Math.abs(a.xPct - b.xPct) < 5.6 && Math.abs(a.yPct - b.yPct) < 4.2) {
        const midX = (a.xPct + b.xPct) / 2;
        const midY = (a.yPct + b.yPct) / 2;
        nextActors[i] = { ...a, xPct: Math.max(10, Math.min(89, midX - 3.0)), yPct: Math.max(48, Math.min(68.5, midY - 1.2)) };
        nextActors[j] = { ...b, xPct: Math.max(10, Math.min(89, midX + 3.0)), yPct: Math.max(48, Math.min(68.5, midY + 1.2)) };
      }
    }
  }

  // Advance Town Cat 橘猫阿斑 along roads & bridge
  const cat = state.cat;
  let nextCat: AtelierCatState;
  if (!cat.moving) {
    const rem = cat.pauseRemainingMs - chunkMs;
    if (rem > 0) {
      nextCat = { ...cat, pauseRemainingMs: rem };
    } else {
      const r1 = nextRand(cat.seed);
      const goals = CAT_ROAM_GOALS.filter((g) => g !== cat.currentNode);
      const dest = goals[Math.floor(r1.unit * goals.length)] ?? "bridge-center";
      const path = findTownPath(cat.currentNode, dest);
      const hop = path[0] ? TOWN_NODES[path[0]] : TOWN_NODES[dest];
      nextCat = {
        ...cat, currentNode: path[0] ?? dest, routeQueue: path.slice(1),
        targetXPct: hop.xPct, targetYPct: hop.yPct + 1.5,
        facing: directionFromDelta(hop.xPct - cat.xPct, hop.yPct - cat.yPct),
        moving: true, sleeping: false, pauseRemainingMs: 0, seed: r1.seed,
      };
    }
  } else {
    const dx = cat.targetXPct - cat.xPct;
    const dy = cat.targetYPct - cat.yPct;
    const dist = Math.hypot(dx, dy);
    const maxStep = (5.4 * chunkMs) / 1_000;
    if (dist <= maxStep || dist < 0.12) {
      if (cat.routeQueue.length > 0) {
        const nextHop = cat.routeQueue[0]!;
        const hopNode = TOWN_NODES[nextHop];
        nextCat = {
          ...cat, xPct: cat.targetXPct, yPct: cat.targetYPct, currentNode: nextHop, routeQueue: cat.routeQueue.slice(1),
          targetXPct: hopNode.xPct, targetYPct: hopNode.yPct + 1.5,
          facing: directionFromDelta(hopNode.xPct - cat.targetXPct, hopNode.yPct - cat.targetYPct),
        };
      } else {
        const r1 = nextRand(cat.seed);
        nextCat = {
          ...cat, xPct: cat.targetXPct, yPct: cat.targetYPct, moving: false,
          sleeping: cat.currentNode !== "bridge-center", pauseRemainingMs: 4_200 + Math.round(r1.unit * 4_000), seed: r1.seed,
        };
      }
    } else {
      const ratio = maxStep / dist;
      nextCat = { ...cat, xPct: cat.xPct + dx * ratio, yPct: cat.yPct + dy * ratio, facing: directionFromDelta(dx, dy) };
    }
  }

  return {
    tickCount: state.tickCount + 1, elapsedMs: state.elapsedMs + chunkMs,
    actors: nextActors, deskActors: nextDeskActors,
    socialEncounters: activeEncounters, townEvents: nextEvents, cat: nextCat,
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
    const update = () => setReduced(document.documentElement.dataset.reducedMotion === "true" || mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function useAtelierWorldSimulation({
  deskMembers, loungeMembers, reducedMotion,
}: {
  deskMembers: readonly AtelierMember[]; loungeMembers: readonly AtelierMember[];
  rollCallActive: boolean; reducedMotion: boolean;
}): AtelierWorldState {
  const [world, setWorld] = useState<AtelierWorldState>(() => createInitialAtelierWorld(loungeMembers, deskMembers));
  const rosterSig = `${deskMembers.map((m) => m.id).join(",")}|${loungeMembers.slice(0, 8).map((m) => m.id).join(",")}`;

  useEffect(() => {
    setWorld((prev) => {
      const fresh = createInitialAtelierWorld(loungeMembers, deskMembers);
      const prevL = new Map(prev.actors.map((a) => [a.memberId, a]));
      const prevD = new Map(prev.deskActors.map((a) => [a.memberId, a]));
      return {
        ...prev,
        actors: fresh.actors.map((a) => prevL.get(a.memberId) ?? a),
        deskActors: fresh.deskActors.map((a) => prevD.get(a.memberId) ?? a),
        townEvents: prev.townEvents.length > 0 ? prev.townEvents : fresh.townEvents,
      };
    });
  }, [rosterSig, deskMembers, loungeMembers]);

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

/** 4-Direction (`up`, `down`, `left`, `right`) Top-Down RPG / AI Town Character Sprite */
function AtelierTownCitizenSvg({
  rig, facing, moving, typingAtDesk,
}: {
  rig: Exclude<AtelierRigKind, "bot">; facing: AtelierDirection; moving: boolean; typingAtDesk: boolean;
}) {
  const coat = rig === "claude" ? "#D97757" : rig === "codex" ? "#4361EE" : rig === "agy" ? "#EDE6DA" : "#2A9D8F";
  const hair = rig === "claude" ? "#58392A" : rig === "codex" ? "#1E293B" : rig === "agy" ? "#3B332B" : "#283618";
  const accent = rig === "claude" ? "#F4A261" : rig === "codex" ? "#90E0EF" : rig === "agy" ? "#3186FF" : "#52B788";
  const sideFlip = facing === "left";

  return (
    <svg width="46" height="54" viewBox="0 0 46 54" aria-hidden="true" className={cn("overflow-visible", moving ? "atelier-walk-bob" : "atelier-breath-bob", sideFlip && "-scale-x-100")}>
      <ellipse cx="23" cy="49" rx="12" ry="4" fill="#0F172A" opacity="0.24" />
      {moving && <circle cx="15" cy="49" r="3" fill="#E2E8F0" opacity="0.65" className="atelier-footstep-puff" />}
      {/* Striding Feet */}
      <rect x="16" y="37" width="5.5" height="11" rx="2.5" fill="#334155" className={cn(moving && "atelier-leg-stride-l")} />
      <rect x="24.5" y="37" width="5.5" height="11" rx="2.5" fill="#334155" className={cn(moving && "atelier-leg-stride-r")} />
      {/* Torso */}
      <path d="M13 39 C14 26 18 23 23 23 C28 23 32 26 33 39 Z" fill={coat} stroke="#1E293B" strokeWidth="0.9" />
      {facing === "up" ? (
        <>
          {/* Back-of-head & Studio Backpack when walking North */}
          <rect x="17" y="26" width="12" height="10" rx="3" fill={accent} opacity="0.88" />
          <circle cx="23" cy="14" r="9.5" fill={hair} />
        </>
      ) : facing === "down" ? (
        <>
          <path d="M19 23 L23 29 L27 23" fill="none" stroke={accent} strokeWidth="2" />
          <circle cx="23" cy="14" r="9.5" fill="#F4D3B2" />
          <path d="M13.5 13 C13.5 4 32.5 4 32.5 13 C29 9 17 9 13.5 13 Z" fill={hair} />
          <g className="atelier-eye-blink">
            <circle cx="20" cy="14.5" r="1.3" fill="#1E293B" /><circle cx="26" cy="14.5" r="1.3" fill="#1E293B" />
          </g>
          {typingAtDesk && (
            <>
              <ellipse cx="17" cy="36" rx="3" ry="2.2" fill="#F4D3B2" className="atelier-hand-type-l" />
              <ellipse cx="29" cy="36" rx="3" ry="2.2" fill="#F4D3B2" className="atelier-hand-type-r" />
            </>
          )}
        </>
      ) : (
        <>
          {/* 3/4 Profile Stride with Swinging Arm & Mug */}
          <g className={cn(moving && "atelier-arm-swing")}>
            <path d="M26 27 Q33 32 32 37" fill="none" stroke={coat} strokeWidth="4.5" strokeLinecap="round" />
            <rect x="30" y="33" width="7" height="6.5" rx="1.5" fill="#FAF5EF" stroke="#64748B" strokeWidth="0.9" />
          </g>
          <circle cx="23" cy="14" r="9.5" fill="#F4D3B2" />
          <path d="M13.5 14 C13.5 4 31.5 4 32 13 C27 9 18 10 13.5 14 Z" fill={hair} />
          <circle cx="26.5" cy="14.5" r="1.4" fill="#1E293B" className="atelier-eye-blink" />
        </>
      )}
    </svg>
  );
}

export function AtelierLivingPromenadeLayer({
  world, deskMembers, loungeMembers, selectedId, rollCallActive, recentGiftMemberId,
  catPurring, onPetCat, onSelectMember, onTeleportMember,
}: {
  world: AtelierWorldState; deskMembers: readonly AtelierMember[]; loungeMembers: readonly AtelierMember[];
  selectedId: string | null; rollCallActive: boolean; recentGiftMemberId: string | null;
  catPurring: boolean; onPetCat: () => void;
  onSelectMember: (member: AtelierMember) => void; onTeleportMember: (member: AtelierMember) => void;
}) {
  const memberById = new Map([...deskMembers, ...loungeMembers].map((m) => [m.id, m]));
  const actorById = new Map([...world.deskActors, ...world.actors].map((a) => [a.memberId, a]));
  const encounterLineByActor = new Map<string, string | null>();
  for (const enc of world.socialEncounters) {
    encounterLineByActor.set(enc.actorAId, enc.remainingMs > 2_900 ? enc.lineA : null);
    encounterLineByActor.set(enc.actorBId, enc.remainingMs <= 2_900 ? enc.lineB : null);
  }
  const placedBubbles: Array<{ xPct: number; yPct: number; tier: number }> = [];

  const renderCitizen = (actor: AtelierRoamingActor, _idx: number, isDeskRole: boolean) => {
    const member = memberById.get(actor.memberId);
    if (!member) return null;
    const isBlocked = member.status === "blocked";
    const isWorking = member.status === "working";
    const atDeskTyping = isDeskRole && !actor.moving && actor.currentNode === actor.homeNode && (isWorking || Boolean(member.nativeBotId));
    const giftedNow = recentGiftMemberId === member.id;
    const inEncounter = encounterLineByActor.has(member.id);
    const bubble = giftedNow
      ? null
      : isBlocked
        ? `等待确认 · ${member.projectLabel}`
        : rollCallActive
          ? `${townZoneLabelForNode(actor.currentNode)} · ${member.projectLabel}`
          : inEncounter
            ? encounterLineByActor.get(member.id) ?? null
            : actor.bubbleText;

    let bubbleTier = 0;
    if (bubble) {
      while (bubbleTier < 2 && placedBubbles.some((b) => b.tier === bubbleTier && Math.abs(b.xPct - actor.xPct) < 16 && Math.abs(b.yPct - actor.yPct) < 9)) bubbleTier++;
      placedBubbles.push({ xPct: actor.xPct, yPct: actor.yPct, tier: bubbleTier });
    }
    const bubbleTopClass = bubbleTier === 0 ? "-top-7" : bubbleTier === 1 ? "-top-12" : "-top-16";

    return (
      <button
        key={member.id} type="button" data-testid={isDeskRole ? `atelier-desk-${member.id}` : `atelier-lounge-${member.id}`}
        onClick={() => onSelectMember(member)} onDoubleClick={() => onTeleportMember(member)}
        style={{ left: `${actor.xPct.toFixed(2)}%`, top: `${actor.yPct.toFixed(2)}%`, zIndex: Math.round(actor.yPct) + (selectedId === member.id ? 25 : 5), willChange: actor.moving ? "left, top" : undefined }}
        className={cn("group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-2xl p-1 text-start transition-[left,top] duration-150 ease-linear motion-reduce:transition-none", SIMPLE_ROW_FOCUS, selectedId === member.id && "ring-2 ring-accent bg-accent/15")}
      >
        {giftedNow && (
          <span data-testid="atelier-espresso-toast" className="pointer-events-none absolute -top-9 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-warning/50 bg-panel px-2.5 py-0.5 text-[11px] font-semibold text-warning shadow-md"><Sparkles size={11} aria-hidden="true" /><span>+1 Espresso</span></span>
        )}
        {bubble && (
          <span dir="auto" className={cn("pointer-events-none absolute left-1/2 z-20 max-w-[164px] -translate-x-1/2 truncate whitespace-nowrap rounded-xl border px-2 py-0.5 text-[11px] font-medium shadow-sm", bubbleTopClass, isBlocked ? "border-warning bg-panel text-warning" : "border-edge bg-panel/95 text-ink")}>{bubble}</span>
        )}
        {isBlocked && (
          <span data-testid="atelier-service-bell" className="atelier-bell-ring pointer-events-none absolute -end-1 -top-1 z-20 flex size-5 items-center justify-center rounded-full bg-warning text-app shadow-sm">
            <span aria-hidden="true" className="atelier-beacon-ping absolute inset-0 rounded-full bg-warning opacity-65" /><AlertCircle size={12} aria-hidden="true" />
          </span>
        )}
        <div className="atelier-actor-surface flex flex-col items-center transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
          {member.rig === "bot" && member.botProfile ? (
            <div className={cn("relative flex flex-col items-center", actor.moving ? "atelier-walk-bob" : "atelier-breath-bob")}>
              <BotAvatar bot={member.botProfile} size={38} state={isWorking ? "working" : isBlocked ? "alerting" : "happy"} animated />
              <svg width="24" height="9" viewBox="0 0 24 9" aria-hidden="true" className="-mt-1"><ellipse cx="8" cy="5" rx="3.5" ry="2" fill="#334155" className={cn(actor.moving && "atelier-leg-stride-l")} /><ellipse cx="16" cy="5" rx="3.5" ry="2" fill="#334155" className={cn(actor.moving && "atelier-leg-stride-r")} /></svg>
            </div>
          ) : (
            <AtelierTownCitizenSvg rig={member.rig === "bot" ? "claude" : member.rig} facing={actor.facing} moving={actor.moving} typingAtDesk={atDeskTyping} />
          )}
          <span className="-mt-1 inline-flex max-w-[108px] items-center gap-1 rounded-full border border-hairline bg-panel/92 px-2 py-0.5 text-[11px] font-semibold text-ink shadow-2xs">
            {member.rig !== "bot" ? <AgentBrandIcon program={member.rig} size={11} className="shrink-0" /> : isDeskRole ? <span className={cn("size-2 shrink-0 rounded-full", isBlocked ? "bg-warning" : "bg-success")} /> : <Coffee size={10} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
            <span dir="auto" className="truncate">{member.name}</span>
          </span>
        </div>
      </button>
    );
  };

  const cat = world.cat;
  return (
    <div data-testid="atelier-roaming-layer" className="pointer-events-none absolute inset-0 z-15 overflow-hidden">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" data-testid="atelier-social-links" className="pointer-events-none absolute inset-0 h-full w-full">
        {world.socialEncounters.map((enc) => {
          const a = actorById.get(enc.actorAId); const b = actorById.get(enc.actorBId);
          if (!a || !b) return null;
          return <path key={enc.id} d={`M ${a.xPct} ${a.yPct} Q ${(a.xPct + b.xPct) / 2} ${Math.min(a.yPct, b.yPct) - 3.5} ${b.xPct} ${b.yPct}`} fill="none" stroke="#F59E0B" strokeWidth="0.45" strokeDasharray="1.2 1" className="atelier-chat-link" />;
        })}
      </svg>
      {world.deskActors.map((actor, idx) => renderCitizen(actor, idx, true))}
      {world.actors.map((actor, idx) => renderCitizen(actor, idx + world.deskActors.length, false))}
      <button type="button" data-testid="atelier-roaming-cat" onClick={onPetCat} aria-label="轻抚小镇橘猫阿斑" style={{ left: `${cat.xPct.toFixed(2)}%`, top: `${cat.yPct.toFixed(2)}%`, zIndex: Math.round(cat.yPct) + 6 }} className={cn("group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full p-1 transition-[left,top] duration-150 ease-linear motion-reduce:transition-none", SIMPLE_ROW_FOCUS)}>
        <div className="atelier-actor-surface relative flex flex-col items-center transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
          {catPurring && <span className="pointer-events-none absolute -top-5 flex items-center gap-0.5 rounded-full bg-panel/92 px-1.5 py-0.5 text-[10px] font-semibold text-warning shadow-xs"><Heart size={10} aria-hidden="true" /><span>呼噜</span></span>}
          <div className={cn(cat.facing === "left" && "-scale-x-100")}>
            <svg width="46" height="30" viewBox="0 0 54 34" aria-hidden="true" className={cn("overflow-visible", cat.moving && "atelier-cat-walk")}>
              <ellipse cx="27" cy="30" rx="14" ry="3" fill="#0F172A" opacity="0.22" /><ellipse cx="27" cy="20" rx="12" ry="6.5" fill="#E78A3E" /><circle cx={cat.moving ? "39" : "16"} cy="16" r="5.5" fill="#F09A4F" />
              <path d={cat.moving ? "M15 19 Q8 12 11 5" : "M38 21 Q45 15 42 9"} fill="none" stroke="#E78A3E" strokeWidth="3.2" strokeLinecap="round" className="atelier-cat-tail" />
              {cat.sleeping && !cat.moving && !catPurring && <text x="20" y="9" fill="#FFFBEB" fontSize="8.5" fontWeight="600" className="atelier-float-note">zZ</text>}
            </svg>
          </div>
        </div>
      </button>
    </div>
  );
}
