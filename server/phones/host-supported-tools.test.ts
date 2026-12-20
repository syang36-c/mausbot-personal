import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { flushDecisionLog } from "../decision-log.ts";
import type { BotRecord } from "../store.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createPhoneHost } from "./host.ts";
import { PhoneJobs } from "./jobs.ts";
import { PhoneRegistry, phoneRegistration, type PhoneRegistration } from "./registry.ts";

const TURN = { botId: "helper", threadId: "thread-1", generation: "gen-1" };
const android: PhoneRegistration = {
  installId: "install-0001", name: "Pixel", platform: "android", appVersion: "1.0.0", timeZone: "UTC",
  capabilities: { calendar: "full", contacts: "full" }, tools: ["PHONE_LIST_EVENTS", "PHONE_SEARCH_CONTACTS"],
};
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function fixture(registration: PhoneRegistration) {
  const dir = mkdtempSync(join(tmpdir(), "phone-host-tools-"));
  const registry = new PhoneRegistry(join(dir, "phones.json"));
  const jobs = new PhoneJobs();
  cleanups.push(async () => { jobs.close(); await flushDecisionLog(dir); await removeTempDir(dir); });
  registry.register("session:phone-1", "owner", registration);
  const bot = { id: "helper", name: "Helper", phoneApps: { calendar: "write", contacts: "write" } } as BotRecord;
  return createPhoneHost({
    registry, jobs, dataDir: dir, bot: () => bot, turnOwner: () => "owner", owner: () => "owner",
    inRoom: () => false, appendMessage: () => {}, active: () => true,
  });
}

describe("a phone that names the tools it implements", () => {
  it("lists only those tools to the bot", async () => {
    const listed = await fixture(android).handle({ method: "tools/list" }, TURN, () => {}) as { tools: Array<{ name: string }> };
    expect(listed.tools.map((tool) => tool.name)).toEqual(["PHONE_LIST_EVENTS", "PHONE_SEARCH_CONTACTS"]);
  });

  it("refuses a call to a tool it does not implement without sending it a job", async () => {
    const result = await fixture(android).handle({ method: "tools/call", params: { name: "PHONE_GET_EVENT", arguments: { id: "e1" } } }, TURN, () => {});
    expect(result).toMatchObject({ isError: true });
  });

  it("keeps the tool list through the registration schema", () => {
    expect(phoneRegistration.parse(android).tools).toEqual(["PHONE_LIST_EVENTS", "PHONE_SEARCH_CONTACTS"]);
  });
});
