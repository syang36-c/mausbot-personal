import { botCallVoice, GEMINI_LIVE_VOICE_OPTIONS, LIVE_VOICE_OPTIONS } from "../../shared/live-call";
import { t } from "@/lib/i18n";
import type { Bot, ConfigStatus } from "@/state/store";
import { Select } from "./Select";

export function botCallVoiceSource(bot: Pick<Bot, "liveOverride" | "voice">, config: ConfigStatus | null) {
  if (bot.liveOverride) return bot.liveOverride.provider === "openai" ? "openai" : null;
  const live = config?.live, tts = config?.tts;
  if (!live?.configured || live.provider === "codex" || live.provider === "fish" || live.provider === "elevenlabs") return null;
  if (live.provider === "gemini" && !live.freeTalk && tts?.configured && (tts.ready || bot.voice)) return "readAloud";
  return live.provider ?? "openai";
}

/** The bot's own Live call voice. Empty follows the app's default call voice; a saved voice of the other provider's kind shows as the default. */
export function BotLiveVoiceSelect({ bot, gemini, onChange }: {
  bot: Pick<Bot, "name" | "liveVoice">;
  gemini: boolean;
  onChange: (liveVoice: string) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2">
      <span className="text-ink-secondary">{t("call.live.botVoice", { name: bot.name })}</span>
      <Select size="sm" value={botCallVoice(bot.liveVoice, "", gemini)} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t("call.live.botVoiceDefault")}</option>
        {(gemini ? GEMINI_LIVE_VOICE_OPTIONS : LIVE_VOICE_OPTIONS).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </Select>
    </label>
  );
}
