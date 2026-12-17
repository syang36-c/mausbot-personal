import type { AppConfig } from "./config.ts";

// Connection sections stay on the destination whole: a restored URL must never redirect an API key kept from that device.
const PORTABLE_CONFIG_KEYS = [
  "profile", "everyBotRules", "language", "budgets", "billing", "rooms", "threads",
  "localVm", "features", "browserProfiles",
] as const;

export function portableSettings(config: AppConfig): Record<string, unknown> {
  return {
    ...Object.fromEntries(PORTABLE_CONFIG_KEYS.filter((key) => config[key] !== undefined).map((key) => [key, config[key]])),
    ...(config.threadTitles?.followUp === undefined ? {} : { threadTitles: { followUp: config.threadTitles.followUp } }),
  };
}

/** The config.json fields whose secret the desktop app keeps in this computer's sealed credential store. */
export const SEALED_CREDENTIALS = [
  ["openai", "key"], ["anthropic", "key"], ["openrouter", "key"], ["mistral", "key"], ["minimax", "key"],
  ["cerebras", "key"], ["groq", "key"], ["greenference", "key"], ["modelgo", "key"], ["meta", "key"],
  ["deepseek", "key"], ["openaiCompat", "key"], ["xai", "key"], ["box", "token"], ["tts", "key"],
  ["tts", "fishKey"], ["tts", "geminiKey"], ["tts", "cartesiaKey"], ["decider", "key"],
  ["decider", "openrouterKey"], ["decider", "workersAiToken"], ["decider", "customKey"], ["imageGen", "key"],
  ["imageGen", "customApiKey"], ["imageGen", "geminiKey"], ["live", "key"], ["treg", "key"], ["postiz", "key"],
  ["opencodeGo", "apiKey"],
] as const;

/** A dated copy of this computer's settings put back over the readable current ones. Security: a section whose key this
 * computer keeps sealed (empty or absent in the file) stays as it is, so a restored address never receives that key. */
export function restoreOnThisComputer(copy: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
  const restored = { ...copy };
  for (const [section, field] of SEALED_CREDENTIALS) {
    const home = current[section];
    if (!home || typeof home !== "object" || Array.isArray(home)) continue;
    const secret = (home as Record<string, unknown>)[field];
    if (!(typeof secret === "string" && secret.trim())) restored[section] = home;
  }
  return restored;
}

// Computer sharing opens routes and a desktop connector here: a restore never turns it on or off.
const DESTINATION_FEATURES = ["sharedComputers"] as const;

export function restoreSettings(source: AppConfig, destination: unknown): Record<string, unknown> {
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) throw new Error("Invalid destination workspace configuration; connections were not changed.");
  const merged = { ...destination } as Record<string, unknown>;
  for (const key of PORTABLE_CONFIG_KEYS) delete merged[key];
  delete merged.threadTitles;
  const restored = { ...merged, ...portableSettings(source) };
  const model = (destination as { threadTitles?: { model?: unknown } }).threadTitles?.model;
  if (model !== undefined) restored.threadTitles = { ...(restored.threadTitles as object | undefined), model };
  const own = (destination as { features?: Record<string, unknown> }).features ?? {};
  const features: Record<string, unknown> = { ...(restored.features as Record<string, unknown> | undefined) };
  for (const key of DESTINATION_FEATURES) {
    delete features[key];
    if (own[key] !== undefined) features[key] = own[key];
  }
  if (Object.keys(features).length) restored.features = features;
  else delete restored.features;
  return restored;
}
