import type { AppConfig } from "./config.ts";
import { bootKeysFile } from "./keys-file.ts";
import { usableLiveKey } from "./live-config.ts";

/** Security: a hint is the last four characters of a key long enough that four reveal nothing useful, and only admins
 * receive one; withoutKeyHints() takes every hint off what a client session is sent. */
const HINT_MIN_LENGTH = 12;

/** `source: "env"`: the key is the one the data directory's .env set at boot, which wins over Settings at every start. */
export function keyHint(secret: string | undefined | null, name?: string): { last4?: string; source?: "env" } {
  const value = secret?.trim() ?? "";
  return { ...(value.length >= HINT_MIN_LENGTH ? { last4: value.slice(-4) } : {}), ...(value && name && bootKeysFile.loaded.includes(name) ? { source: "env" as const } : {}) };
}

export function keyStatus(secret: string | undefined | null, name?: string): { configured: boolean; last4?: string; source?: "env" } {
  return { configured: Boolean(secret?.trim()), ...keyHint(secret, name) };
}

export function nestedKeyStatus(cfg: AppConfig) {
  return {
    ttsKey: keyStatus(cfg.tts?.key, "OMB_TTS_KEY"),
    fishAudioKey: keyStatus(cfg.tts?.fishKey, "OMB_FISH_AUDIO_API_KEY"),
    geminiTtsKey: keyStatus(cfg.tts?.geminiKey, "OMB_GEMINI_API_KEY"),
    cartesiaTtsKey: keyStatus(cfg.tts?.cartesiaKey, "OMB_CARTESIA_API_KEY"),
    jevApiKey: keyStatus(cfg.decider?.key, "OMB_JEV_API_KEY"),
    openrouterDeciderKey: keyStatus(cfg.decider?.openrouterKey, "OMB_OPENROUTER_DECIDER_KEY"),
    workersAiToken: keyStatus(cfg.decider?.workersAiToken, "OMB_WORKERS_AI_TOKEN"),
    customDeciderKey: keyStatus(cfg.decider?.customKey, "OMB_CUSTOM_DECIDER_KEY"),
    openaiImageApiKey: keyStatus(cfg.imageGen?.key, "OMB_OPENAI_IMAGE_KEY"),
    customImageApiKey: keyStatus(cfg.imageGen?.customApiKey, "OMB_CUSTOM_IMAGE_KEY"),
    geminiImageApiKey: keyStatus(cfg.imageGen?.geminiKey, "OMB_GEMINI_IMAGE_KEY"),
    openaiLiveKey: keyStatus(usableLiveKey(cfg.live), "OMB_OPENAI_LIVE_KEY"),
  };
}

export function withoutKeyHints<T>(status: T): T {
  if (Array.isArray(status)) return status.map(withoutKeyHints) as T;
  if (!status || typeof status !== "object") return status;
  return Object.fromEntries(Object.entries(status).flatMap(([name, value]) => name === "last4" ? [] : [[name, withoutKeyHints(value)]])) as T;
}
