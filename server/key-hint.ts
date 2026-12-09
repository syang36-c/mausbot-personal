import type { AppConfig } from "./config.ts";
import { bootKeysFile } from "./keys-file.ts";
import { usableLiveKey } from "./live-config.ts";

/** Security: a hint is the last four characters of a key long enough that four reveal nothing useful, and only admins
 * receive one; withoutKeyHints() takes every hint off what a client session is sent. */
const HINT_MIN_LENGTH = 12;

/** `source: "env"`: the key is the one the data directory's .env set at boot, which wins over Settings at every start. */
export function keyHint(secret: string | undefined | null): { last4?: string; source?: "env" } {
  const value = secret?.trim() ?? "";
  return { ...(value.length >= HINT_MIN_LENGTH ? { last4: value.slice(-4) } : {}), ...(value && bootKeysFile.values.has(value) ? { source: "env" as const } : {}) };
}

export function keyStatus(secret: string | undefined | null): { configured: boolean; last4?: string; source?: "env" } {
  return { configured: Boolean(secret?.trim()), ...keyHint(secret) };
}

export function nestedKeyStatus(cfg: AppConfig) {
  return {
    ttsKey: keyStatus(cfg.tts?.key),
    fishAudioKey: keyStatus(cfg.tts?.fishKey),
    geminiTtsKey: keyStatus(cfg.tts?.geminiKey),
    cartesiaTtsKey: keyStatus(cfg.tts?.cartesiaKey),
    jevApiKey: keyStatus(cfg.decider?.key),
    openrouterDeciderKey: keyStatus(cfg.decider?.openrouterKey),
    workersAiToken: keyStatus(cfg.decider?.workersAiToken),
    customDeciderKey: keyStatus(cfg.decider?.customKey),
    openaiImageApiKey: keyStatus(cfg.imageGen?.key),
    customImageApiKey: keyStatus(cfg.imageGen?.customApiKey),
    geminiImageApiKey: keyStatus(cfg.imageGen?.geminiKey),
    openaiLiveKey: keyStatus(usableLiveKey(cfg.live)),
  };
}

export function withoutKeyHints<T>(status: T): T {
  if (Array.isArray(status)) return status.map(withoutKeyHints) as T;
  if (!status || typeof status !== "object") return status;
  return Object.fromEntries(Object.entries(status).flatMap(([name, value]) => name === "last4" ? [] : [[name, withoutKeyHints(value)]])) as T;
}
