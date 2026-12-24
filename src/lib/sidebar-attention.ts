import type { Bot, Group, Task } from "@/state/store";
import { botShowsUnread } from "./bot-unread";
import { roomThreadAttention, roomThreadWorking } from "./room-threads";

export type SidebarAttentionBot = Pick<Task, "unread" | "busy" | "activity"> & {
  tasks?: ReadonlyArray<Pick<Task, "unread" | "busy" | "activity" | "archivedAt" | "routineRunId" | "openAsks">> | null;
};

/** "needs": something waits on the person, or stopped and nobody else will move it. "working": something is at work. */
export type Mark = "needs" | "working" | null;

export const markOf = ({ needs, working }: { needs: boolean; working: boolean }): Mark => (needs ? "needs" : working ? "working" : null);

/** Of several: one that needs the person wins over any at work. */
export const topMark = (marks: readonly Mark[]): Mark => markOf({ needs: marks.includes("needs"), working: marks.includes("working") });

export function sidebarThreadAttention(task: { activity?: string; busy?: boolean; archivedAt?: unknown; routineRunId?: unknown }) {
  if (task.routineRunId) return null;
  if (task.activity === "waiting-on-you" && (task.archivedAt === undefined || task.busy)) return "waiting";
  return task.busy || task.activity === "working" ? "working" : null;
}

export function sidebarBotAttention(bot: SidebarAttentionBot, compact = false) {
  const includeCurrent = !compact || !bot.tasks?.length;
  const waiting = (includeCurrent && bot.activity === "waiting-on-you") || Boolean(bot.tasks?.some((task) => sidebarThreadAttention(task) === "waiting"));
  const working = !waiting && ((includeCurrent && (bot.activity === "working" || Boolean(bot.busy))) || Boolean(bot.tasks?.some((task) => sidebarThreadAttention(task) === "working")));
  return { waiting, working };
}

/** The server leaves a plain reply read, so what is unread asks for a look. */
export function botMark(bot: SidebarAttentionBot, compact = false): Mark {
  const { waiting, working } = sidebarBotAttention(bot, compact);
  return markOf({ needs: waiting || botShowsUnread(bot), working: working || Boolean(bot.tasks?.some((task) => task.routineRunId && task.archivedAt === undefined && (task.busy || task.activity === "working"))) });
}

export function roomMark(group: Group, bots: readonly Pick<Bot, "id" | "activity">[]): Mark {
  const tasks = group.tasks ?? [{ threadId: group.threadId }];
  return topMark(tasks.map((task) => {
    const { waiting, unread } = roomThreadAttention(group, task, bots);
    return markOf({ needs: waiting || Boolean(unread), working: roomThreadWorking(group, task.threadId) });
  }));
}
