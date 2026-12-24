import { describe, expect, it, vi } from "vitest";

import { openBotRow } from "@/state/thread-navigation";
import { setTeamChats } from "@/state/team-chats";
import type { Group } from "@/state/store";
import { botMark, roomMark, sidebarBotAttention } from "./sidebar-attention";

describe("compact bot attention", () => {
  const idle = { threadId: "home", busy: false };
  const working = { threadId: "working", archivedAt: 1, busy: true };
  const waiting = { threadId: "waiting", archivedAt: 0, activity: "waiting-on-you" as const };
  const unread = { threadId: "unread", unread: true };
  const routine = { threadId: "run", routineRunId: "id", busy: true };
  it.each([
    { mark: "archived work", tasks: [working], target: "working", waits: false, works: true },
    { mark: "unread before archived work", tasks: [working, unread], target: "unread", waits: false, works: true },
    { mark: "unread before an archived idle wait", tasks: [waiting, unread], target: "unread", waits: false, works: false },
    { mark: "busy archived wait", tasks: [{ ...waiting, busy: true }, unread], target: "waiting", waits: true, works: false },
  ])("opens the marked thread for $mark", ({ tasks, target, waits, works }) => {
    const bot = { id: "bot", threadId: "home", tasks: [idle, routine, ...tasks] };
    const dispatch = vi.fn();
    expect(sidebarBotAttention(bot, true)).toEqual({ waiting: waits, working: works });
    openBotRow(dispatch, bot, true, false, true);
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: "bot", threadId: target, ...(waits ? { focusWait: true } : {}) });
  });

  it("ignores the current archived idle wait and running routine only on the compact rail", () => {
    const bot = { id: "bot", ...waiting, tasks: [waiting, routine] };
    expect(sidebarBotAttention(bot, true)).toEqual({ waiting: false, working: false });
    expect(sidebarBotAttention(bot)).toEqual({ waiting: true, working: false });
  });

  it("keeps the personal team route on a compact bot with an archived running thread", () => {
    const dispatch = vi.fn();
    const bot = { id: "bot", threadId: "home", tasks: [{ ...idle, private: true }, working] };
    setTeamChats({ teamId: "team", member: true, opened: [] });
    try {
      openBotRow(dispatch, bot, true, false, true);
      expect(dispatch).toHaveBeenLastCalledWith({ type: "switchTask", botId: bot.id, threadId: "home" });
    } finally {
      setTeamChats(null);
    }
  });
});

describe("the one mark", () => {
  const bots = [{ id: "writer", activity: "waiting-on-you" as const }, { id: "coder", activity: "working" as const }];
  const room = { id: "room", threadId: "main", name: "Room", memberIds: ["writer", "coder"] } as unknown as Group;

  it("marks a room waiting or working, and a wait wins", () => {
    expect(roomMark({ ...room, busyBotId: "coder" }, bots)).toBe("working");
    expect(roomMark({ ...room, busyBotId: "writer" }, bots)).toBe("needs");
    expect(roomMark({ ...room, unread: true, working: true }, bots)).toBe("needs");
    expect(roomMark(room, bots)).toBeNull();
  });

  it("counts a routine run as working", () => {
    expect(botMark({ tasks: [{ routineRunId: "run", busy: true }] })).toBe("working");
  });

  it("gives a read, finished reply no mark", () => {
    expect(botMark({ unread: false, busy: false, activity: "idle", tasks: [{ unread: false, busy: false, activity: "idle" }] })).toBeNull();
  });
});
