import { announcementStore } from "../announcements/feed.ts";
import { releaseNotesStore } from "../announcements/release-notes.ts";
import { threadRowsFlagStore } from "../thread-rows/flag.ts";
import { threadRowsEnvOff } from "../thread-rows-switch.ts";
import { PASS, type RouteHandler } from "./pass.ts";

export const ANNOUNCEMENTS_PATH = "/api/announcements";

export const announcementRoutes: RouteHandler = async ({ res, path, method, json }) => {
  if (path !== ANNOUNCEMENTS_PATH) return PASS;
  if (method !== "GET") return json(res, 405, { error: "Use GET." });
  const store = announcementStore();
  const notes = releaseNotesStore();
  // The thread-rows flag rides on the same ask (besides its own hourly one); never with OMB_THREAD_ROWS=off, which it
  // cannot change.
  const [feed] = await Promise.all([store.cardsForPage(), notes.ready(), threadRowsEnvOff() ? undefined : threadRowsFlagStore().ready()]);
  const cards = feed.filter((card) => card.kind !== "sponsor");
  return json(res, 200, store.disabled ? { cards, disabled: true } : { cards, updatedAt: store.current().updatedAt, releases: notes.releases() });
};
