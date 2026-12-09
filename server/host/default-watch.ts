import { byLanguage } from "../language.ts";
import type { Routine } from "../routines.ts";

const en = {
  name: "Keep an eye on my day",
  instructions: [
    "Keep an eye on my day for me.",
    "- Email: pick what I must not miss: mail that needs my reply, mail from someone I meet today, and anything with a deadline. Leave out newsletters, receipts and notifications.",
    "- Meetings: before a meeting with other people, prepare me in a few lines: who they are, why we are meeting, what is still open, and one next step.",
  ].join("\n"),
};

/** The default watch as made in the language set in Settings, so the person reads its name and instructions in it. */
const WATCH = {
  en,
  zh: {
    name: "留意我的一天",
    instructions: [
      "留意今天的日程和邮件。",
      "- 邮件：挑出我不能错过的：需要我回复的邮件、今天要见的人发来的邮件，以及任何有截止日期的事。不要列出新闻简报、收据和通知。",
      "- 会议：在和其他人开会之前，用几句话帮我准备：他们是谁、为什么开会、还有什么没解决，以及一个下一步。",
    ].join("\n"),
  },
  "zh-tw": {
    name: "留意我的一天",
    instructions: [
      "留意今天的行程和郵件。",
      "- 郵件：挑出我不能錯過的：需要我回覆的郵件、今天要見的人寄來的郵件，以及任何有截止日期的事。不要列出電子報、收據和通知。",
      "- 會議：在和其他人開會之前，用幾句話幫我準備：他們是誰、為什麼開會、還有什麼沒解決，以及一個下一步。",
    ].join("\n"),
  },
};

export const WATCH_NAME = en.name;
export const WATCH_EVERY_MINUTES = 15;

export const watchWords = (language: string | undefined): { name: string; instructions: string } => byLanguage(WATCH, language);

/** The default watch as the server made it, in any language: on, and named, worded and timed as made. One the person
 * paused or changed is theirs. */
export function watchAsMade(routine: Pick<Routine, "name" | "prompt" | "enabled" | "deliver" | "schedule">): boolean {
  return routine.deliver === "brief" && routine.enabled && Object.values(WATCH).some((words) => routine.name === words.name && routine.prompt === words.instructions)
    && routine.schedule.type === "interval" && routine.schedule.everyMinutes === WATCH_EVERY_MINUTES;
}
