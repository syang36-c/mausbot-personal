import { expect, it, vi } from "vitest";
import { announcementRoutes } from "../routes/announcements.ts";
import { ANNOUNCEMENTS_DISABLE_ENV } from "./remote-file.ts";

it("GET /api/announcements never delivers plan pitches", async () => {
  const ask = async () => {
    let body: any;
    await announcementRoutes({ res: {}, path: "/api/announcements", method: "GET", json: (_res: unknown, _status: number, value: unknown) => { body = value; } } as never);
    return body;
  };
  expect((await ask()).prompts, "the suite switches announcements off for every server").toBeUndefined();
  vi.stubEnv(ANNOUNCEMENTS_DISABLE_ENV, "0"); vi.stubEnv("OMB_THREAD_ROWS", "off"); vi.stubEnv("OMB_UPGRADE_PROMPTS", "off");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in tests"); }));
  try {
    expect((await ask()).prompts).toBeUndefined();
    vi.stubEnv("OMB_UPGRADE_PROMPTS", "");
    expect((await ask()).prompts).toBeUndefined();
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});
