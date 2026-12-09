// The privacy switches in force on this server: config.json `privacy` under what the server's environment forces
// (shared/privacy.ts). Read per use, so a Settings save applies to the next report or spawn.
import { privacyStatus, type PrivacyConfig, type PrivacyStatus } from "../shared/privacy.ts";

let config: () => { privacy?: PrivacyConfig } = () => ({});

export function bindPrivacy(provider: () => { privacy?: PrivacyConfig }): void {
  config = provider;
}

export function currentPrivacy(env: NodeJS.ProcessEnv = process.env): PrivacyStatus {
  return privacyStatus(config().privacy, env);
}

/** "Share usage data and fetch website icons": @devs feedback and some engines' own telemetry follow it. */
export const usageDataOn = (env: NodeJS.ProcessEnv = process.env): boolean => currentPrivacy(env).usageData;

/**
 * The opt-outs the engines' CLIs document, set on an engine's process while usage data is off. Only names that stop
 * telemetry and nothing else. Gemini CLI: GEMINI_TELEMETRY_ENABLED (its usage statistics have no variable). Qwen Code
 * 0.29: QWEN_TELEMETRY_ENABLED, QWEN_USAGE_STATISTICS_ENABLED. Kimi CLI: KIMI_DISABLE_TELEMETRY. Not Claude Code: its
 * DISABLE_TELEMETRY also turns off its feature flags, which some of its features need, so Claude Code's own settings
 * govern its telemetry. Codex reads no variable for its analytics.
 */
export const ENGINE_TELEMETRY_OPT_OUT: Readonly<Record<string, string>> = Object.freeze({
  GEMINI_TELEMETRY_ENABLED: "false",
  QWEN_TELEMETRY_ENABLED: "false",
  QWEN_USAGE_STATISTICS_ENABLED: "false",
  KIMI_DISABLE_TELEMETRY: "1",
});

/** `env`, with the engines' telemetry opt-outs while usage data is off. */
export function withEngineTelemetryChoice<T extends Record<string, string | undefined>>(env: T, on: boolean = usageDataOn()): T {
  if (!on) Object.assign(env, ENGINE_TELEMETRY_OPT_OUT);
  return env;
}
