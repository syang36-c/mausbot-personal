// The owner's bedtime, 23:00 to 8:00 Beijing time, held by this computer's clock: the phone app shuts itself
// (android SleepHours.kt), and this shuts out an older app, another client, and an app that has the hour wrong.
import type { IncomingHttpHeaders } from "node:http";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Sent by an app that shuts itself at night and shows only the reminders the person set. */
export const BEDTIME_HEADER = "x-openmausbot-bedtime";

/** Beijing keeps UTC+8 all year. */
const timeOfDay = (at: number) => (at + 8 * HOUR) % DAY;

export const asleep = (at: number): boolean => timeOfDay(at) >= 23 * HOUR || timeOfDay(at) < 8 * HOUR;

export const untilBedtime = (at: number): number => (23 * HOUR - timeOfDay(at) + DAY) % DAY;

/** What keeps the event stream up, for the reminders, what answers one, and what lets the bots go on using the phone's own apps. */
const AT_NIGHT: ReadonlyArray<{ methods: string; path: RegExp }> = [
  { methods: "GET", path: /^\/api\/(?:events|bots|instances|companion\/endpoints)$/ },
  { methods: "POST", path: /^\/api\/todos\/ops$/ },
  { methods: "GET PUT DELETE", path: /^\/api\/phones\/self$/ },
  { methods: "GET", path: /^\/api\/phones\/self\/jobs$/ },
  { methods: "POST", path: /^\/api\/phones\/self\/jobs\/[\w-]+\/(?:lease|result)$/ },
];

/** Whether a request may also be made, and go on, at night. */
export const allowedAtNight = (method: string, path: string, headers: IncomingHttpHeaders): boolean =>
  (method === "GET" && path === "/api/health")
  || (headers[BEDTIME_HEADER] === "1" && AT_NIGHT.some((route) => route.methods.split(" ").includes(method) && route.path.test(path)));
