// MausBot's privacy switches, as config.json keeps them and GET /api/config reports them: Off the grid over the detailed
// one.

/** The server's environment variable that turned a switch off for the server and every page of it. */
export type UsageDataForcedBy = "OMB_TELEMETRY" | "DO_NOT_TRACK";
export type OffTheGridForcedBy = "OMB_OFF_THE_GRID";

/**
 * GET /api/config `privacy`. `usageData`: "Share usage data and fetch website icons": @devs feedback, website icons and
 * the engines' own telemetry (this fork sends no product events). The value in force, after `usageDataForcedBy`, which is
 * present only while the server's environment holds it off. `offTheGrid`: MausBot sends nothing about the person; the
 * detailed switch is then in force as off, while its kept choice (`usageDataChoice`) stays as it was, to come back when it
 * is turned off again. Both are absent from servers older than Off the grid.
 */
export interface PrivacyStatus {
  offTheGrid?: boolean;
  offTheGridForcedBy?: OffTheGridForcedBy;
  usageDataChoice?: boolean;
  usageData: boolean;
  usageDataForcedBy?: UsageDataForcedBy;
}

/** config.json `privacy`: absent means off, for usage data and Off the grid alike: this fork shares nothing until asked. */
export interface PrivacyConfig {
  offTheGrid?: boolean;
  usageData?: boolean;
}

type Env = Record<string, string | undefined>;

const OFF = new Set(["0", "false", "off", "no"]);
const ON = new Set(["1", "true", "on", "yes"]);
const offValue = (value: string | undefined) => value !== undefined && OFF.has(value.trim().toLowerCase());
const onValue = (value: string | undefined) => value !== undefined && ON.has(value.trim().toLowerCase());
/** DO_NOT_TRACK (consoledonottrack.com): set to anything but empty, "0" or "false". */
const doNotTrack = (value: string | undefined) => value !== undefined && value.trim() !== "" && !offValue(value);

export function usageDataForcedBy(env: Env): UsageDataForcedBy | undefined {
  if (offValue(env.OMB_TELEMETRY)) return "OMB_TELEMETRY";
  if (doNotTrack(env.DO_NOT_TRACK)) return "DO_NOT_TRACK";
  return undefined;
}

/** OMB_OFF_THE_GRID=1 holds Off the grid on for the server and every page of it. */
export function offTheGridForcedBy(env: Env): OffTheGridForcedBy | undefined {
  return onValue(env.OMB_OFF_THE_GRID) ? "OMB_OFF_THE_GRID" : undefined;
}

export function privacyStatus(config: PrivacyConfig | undefined, env: Env): PrivacyStatus {
  const usageForced = usageDataForcedBy(env), gridForced = offTheGridForcedBy(env);
  const offTheGrid = Boolean(gridForced) || config?.offTheGrid === true;
  const usageDataChoice = config?.usageData === true;
  return {
    offTheGrid,
    ...(gridForced ? { offTheGridForcedBy: gridForced } : {}),
    usageDataChoice,
    usageData: !offTheGrid && !usageForced && usageDataChoice,
    ...(usageForced ? { usageDataForcedBy: usageForced } : {}),
  };
}

/** The Settings page the switches are on, by its page id. */
export const PRIVACY_SETTINGS_PAGE = "privacy";
