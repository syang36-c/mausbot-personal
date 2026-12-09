import { afterEach, describe, expect, it } from "vitest";

import { privacyStatus } from "../shared/privacy.ts";
import { boxEnvironment } from "./bot-box/env.ts";
import { bindPrivacy, currentPrivacy, ENGINE_TELEMETRY_OPT_OUT, usageDataOn, withEngineTelemetryChoice } from "./privacy.ts";

afterEach(() => bindPrivacy(() => ({})));

describe("the privacy switches in force", () => {
  it("usage data is off by default in this fork, and on only when config.json says so", () => {
    expect(privacyStatus(undefined, {})).toMatchObject({ usageData: false, usageDataChoice: false });
    expect(privacyStatus({}, {})).toMatchObject({ usageData: false });
    expect(privacyStatus({ usageData: false }, {})).toMatchObject({ usageData: false });
    expect(privacyStatus({ usageData: true }, {})).toMatchObject({ usageData: true, usageDataChoice: true });
    expect(privacyStatus(undefined, {})).not.toHaveProperty("dailyCheckin");
  });

  it("OMB_TELEMETRY=0 or DO_NOT_TRACK=1 forces usage data off for the server and says which, whatever config.json says", () => {
    expect(privacyStatus({ usageData: true }, { OMB_TELEMETRY: "0" })).toMatchObject({ usageData: false, usageDataForcedBy: "OMB_TELEMETRY" });
    expect(privacyStatus({ usageData: true }, { OMB_TELEMETRY: "false" })).toMatchObject({ usageData: false, usageDataForcedBy: "OMB_TELEMETRY" });
    expect(privacyStatus({ usageData: true }, { DO_NOT_TRACK: "1" })).toMatchObject({ usageData: false, usageDataForcedBy: "DO_NOT_TRACK" });
    for (const env of [{ OMB_TELEMETRY: "1" }, { DO_NOT_TRACK: "0" }, { DO_NOT_TRACK: "" }, { DO_NOT_TRACK: "false" }]) {
      expect(privacyStatus({ usageData: true }, env), JSON.stringify(env)).toMatchObject({ usageData: true });
    }
  });

  it("reads the live config on every use", () => {
    const cfg: { privacy?: { usageData?: boolean } } = {};
    bindPrivacy(() => cfg);
    expect(usageDataOn({})).toBe(false);
    cfg.privacy = { usageData: true };
    expect(usageDataOn({})).toBe(true);
    expect(currentPrivacy({})).toMatchObject({ usageData: true });
  });
});

describe("Off the grid", () => {
  it("is off by default, and on, holds usage data off while keeping its own choice to come back", () => {
    expect(privacyStatus(undefined, {})).toMatchObject({ offTheGrid: false });
    expect(privacyStatus({ offTheGrid: true, usageData: true }, {})).toEqual({ offTheGrid: true, usageDataChoice: true, usageData: false });
    // Turned off again, the detailed choice is back as it was.
    expect(privacyStatus({ offTheGrid: false, usageData: true }, {})).toMatchObject({ usageData: true });
  });

  it("OMB_OFF_THE_GRID=1 forces it on for the server and every page, whatever config.json says", () => {
    expect(privacyStatus({ offTheGrid: false, usageData: true }, { OMB_OFF_THE_GRID: "1" })).toMatchObject({ offTheGrid: true, offTheGridForcedBy: "OMB_OFF_THE_GRID", usageData: false });
    expect(privacyStatus({ usageData: true }, { OMB_OFF_THE_GRID: "0" })).toMatchObject({ offTheGrid: false, usageData: true });
  });

  it("turns @devs off and gives the engines their opt-outs, through usage data", () => {
    const cfg: { privacy?: { offTheGrid?: boolean; usageData?: boolean } } = { privacy: { offTheGrid: true, usageData: true } };
    bindPrivacy(() => cfg);
    expect(usageDataOn({})).toBe(false);
    expect(withEngineTelemetryChoice({ PATH: "/bin" })).toMatchObject(ENGINE_TELEMETRY_OPT_OUT);
    cfg.privacy = { offTheGrid: false, usageData: true };
    expect(usageDataOn({})).toBe(true);
  });
});

describe("the engines' own telemetry", () => {
  it("gets Gemini CLI's, Qwen Code's and Kimi CLI's documented opt-outs only while usage data is off, and nothing of Claude Code's", () => {
    expect(withEngineTelemetryChoice({ PATH: "/bin" }, true)).toEqual({ PATH: "/bin" });
    expect(withEngineTelemetryChoice({ PATH: "/bin" }, false)).toEqual({ PATH: "/bin", GEMINI_TELEMETRY_ENABLED: "false", QWEN_TELEMETRY_ENABLED: "false",
      QWEN_USAGE_STATISTICS_ENABLED: "false", KIMI_DISABLE_TELEMETRY: "1" });
    for (const claude of ["DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"]) expect(ENGINE_TELEMETRY_OPT_OUT).not.toHaveProperty(claude);
  });

  it("reaches an engine inside the bot box", () => {
    expect(boxEnvironment({ ...ENGINE_TELEMETRY_OPT_OUT })).toEqual(ENGINE_TELEMETRY_OPT_OUT);
  });
});
