import type { Task } from "@/state/store";
import { botShowsUnread } from "./bot-unread";
import { t } from "./i18n";

export type SidebarAttentionBot = Pick<Task, "unread" | "busy" | "activity"> & {
  tasks?: ReadonlyArray<Pick<Task, "unread" | "busy" | "activity" | "archivedAt" | "routineRunId" | "openAsks">> | null;
};

export type SidebarAttentionGroup = {
  unread?: boolean;
  busyBotId?: string | null;
  tasks?: Array<{ busyBotId?: string | null }>;
};

export type SidebarSectionAttention = {
  unread: number;
  waiting: number;
  working: number;
  /** Rows that are unread or wait on the person, each counted once (a waiting bot is often unread too). */
  needsYou?: number;
};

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

export function sidebarSectionAttention(
  bots: SidebarAttentionBot[],
  groups: SidebarAttentionGroup[],
): SidebarSectionAttention {
  const unread = groups.filter((group) => group.unread).length;
  const working = groups.filter((group) => group.busyBotId || group.tasks?.some((task) => task.busyBotId)).length;
  const counts = { unread, working, waiting: 0, needsYou: unread };
  for (const bot of bots) {
    const status = sidebarBotAttention(bot);
    const hasUnread = botShowsUnread(bot);
    if (hasUnread) counts.unread++;
    if (status.waiting) counts.waiting++;
    if (hasUnread || status.waiting) counts.needsYou++;
    if (status.working) counts.working++;
  }
  return counts;
}

export function sidebarAttentionLabel(attention: SidebarSectionAttention): string {
  const parts: string[] = [];
  if (attention.waiting > 0) {
    parts.push(t("sidebar.attention.waiting", { count: attention.waiting }));
  }
  if (attention.unread > 0) {
    parts.push(t("sidebar.attention.unread", { count: attention.unread }));
  }
  if (attention.working > 0) {
    parts.push(t("sidebar.attention.working", { count: attention.working }));
  }
  return parts.join(", ");
}
