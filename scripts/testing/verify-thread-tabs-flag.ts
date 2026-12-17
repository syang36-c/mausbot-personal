import { expect } from "vitest";
import { runControlOmb } from "../control-omb.ts";
import { fixtureApi } from "./preview-fixture.ts";

export async function verifyThreadTabsFlag(info: { ui: string; url: string }) {
  const api = fixtureApi(info.url);
  for (const threadTabs of [true, false]) {
    const flagged = await runControlOmb(["ui", "flag", "--ui", info.ui, "--set", `features.threadTabs=${threadTabs}`]);
    expect(flagged).toMatchObject({ ok: true, features: { threadTabs, skillAuthoring: true } });
    expect(await api("GET", "/api/config")).toMatchObject({ features: { threadTabs } });
  }
}
