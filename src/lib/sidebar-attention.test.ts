import { describe, expect, it, vi } from "vitest";

import { openBotRow } from "@/state/thread-navigation";
import { setTeamChats } from "@/state/team-chats";
import { sidebarAttentionLabel, sidebarBotAttention, sidebarSectionAttention } from "./sidebar-attention";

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

describe("collapsed sidebar attention", () => {
  it("keeps unread chats and approval waits visible at the section level", () => {
    const attention = sidebarSectionAttention(
      [
        { unread: true, activity: "waiting-on-you" },
        { busy: true, activity: "working" },
      ],
      [{ unread: true }, { busyBotId: "writer" }],
    );

    expect(attention).toEqual({ unread: 2, waiting: 1, working: 2, needsYou: 2 });
    expect(sidebarAttentionLabel(attention)).toBe(
      "1 waiting for you, 2 unread, 2 working",
    );
  });

  it("does not count a waiting bot twice as working", () => {
    expect(
      sidebarSectionAttention([{ busy: true, activity: "waiting-on-you" }], []),
    ).toEqual({ unread: 0, waiting: 1, working: 0, needsYou: 1 });
  });

  it("counts background waits before work and merges unread threads per bot", () => {
    expect(sidebarSectionAttention([
      { activity: "idle", tasks: [{ activity: "waiting-on-you" }, { busy: true, unread: true }] },
      { activity: "idle", tasks: [{ activity: "working" }, { busy: true }] },
      { tasks: [{ activity: "waiting-on-you", archivedAt: 1 }, { busy: true, routineRunId: "run" }] },
      { tasks: [{ busy: true, archivedAt: 1 }] },
    ], [])).toEqual({ unread: 1, waiting: 1, working: 2, needsYou: 1 });
  });

  it("counts each row that needs the person once, though a waiting bot is unread too", () => {
    const attention = sidebarSectionAttention(
      [{ unread: true, activity: "waiting-on-you" }, { unread: true }, { unread: true }, { activity: "waiting-on-you" }, { busy: true }],
      [{ unread: true }],
    );
    expect(attention).toMatchObject({ unread: 4, waiting: 2, needsYou: 5 });
  });
});
