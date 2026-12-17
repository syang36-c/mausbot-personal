import { useEffect, useState } from "react";
import { imeComposing } from "@/lib/send-key";
import { Select } from "./Select";
import { FISH_TTS_MODELS, type FishTtsModel } from "../../shared/fish-voice";
import type { LocaleKey } from "@/locales";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useDesktopCapabilities } from "./DesktopCapabilities";

type Provider = NonNullable<NonNullable<ConfigStatus["tts"]>["provider"]>;

const fishModelLabel: Record<FishTtsModel, LocaleKey> = {
  "s2.1-pro": "voice.fish.modelPro",
  "s2.1-pro-free": "voice.fish.modelFree",
  "s3-pro-free": "voice.fish.modelS3Free",
  "drama-3": "voice.fish.modelDrama",
};

export function VoiceProviderSetting({ onSelected }: { onSelected?: (next: Provider) => void }) {
  const tts = useStoreSelector((state) => state.config?.tts);
  const dispatch = useStoreDispatch();
  const [saving, setSaving] = useState(false);
  const [model, setModel] = useState("");
  useEffect(() => setModel(tts?.model ?? ""), [tts?.provider, tts?.model]);
  const [error, setError] = useState<string | null>(null);
  const { capabilities } = useDesktopCapabilities();
  const windowsVoices = capabilities.host.platform === "win32";
  const systemVoicesAvailable = capabilities.host.platform === "darwin" || windowsVoices;
  const builtInLabel = t(windowsVoices ? "voice.windowsBuiltIn" : "voice.macBuiltIn");
  if (!tts) return null;
  const provider = tts.provider ?? "elevenlabs";
  const save = (patch: { provider: Provider } | { model: string } | { fishModel: FishTtsModel }) => {
    if (saving) return;
    if ("provider" in patch && (patch.provider === provider || (patch.provider === "system" && !systemVoicesAvailable))) return;
    setSaving(true);
    setError(null);
    api("/api/config", { method: "PUT", body: JSON.stringify({ tts: patch }) })
      .then((status: ConfigStatus) => {
        if ("provider" in patch) onSelected?.(patch.provider);
        dispatch({ type: "configStatus", config: status });
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-4">
      <div className="mb-2 text-[13px] text-ink-secondary">{t("voice.engine")}</div>
      <p className="mb-2 text-[13px] text-ink-secondary">{t("voice.providerReset")}</p>
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-inset p-1" role="radiogroup" aria-label={t("voice.engine")}>
        {([
          { value: "elevenlabs", label: t("voice.elevenlabs.label"), available: true },
          { value: "fish", label: t("voice.fish.label"), available: true },
          { value: "openai", label: "OpenAI", available: true },
          { value: "xai", label: t("voice.grok.label"), available: true },
          { value: "gemini", label: "Gemini", available: true },
          { value: "system", label: builtInLabel, available: systemVoicesAvailable },
          { value: "chatterbox", label: t("voice.chatterboxLocal"), available: true },
          { value: "deepseek", label: "DeepSeek", available: true },
          { value: "cartesia", label: "Cartesia", available: true },
        ] as const).map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={provider === option.value}
            disabled={saving || !option.available}
            title={!option.available ? t("voice.builtInPlatforms") : undefined}
            onClick={() => save({ provider: option.value })}
            className={cn(
              "col-span-1 min-w-0 rounded-lg px-2 py-1.5 text-[13px] leading-tight transition-colors disabled:opacity-50",
              provider === option.value ? "bg-raised text-ink shadow" : "text-ink-secondary hover:text-ink",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      {provider === "fish" && (
        <div className="mt-4">
          <div className="mb-1.5 text-[13px] text-ink-secondary">{t("voice.fish.model")}</div>
          <Select
            value={tts.fishModel ?? "s2.1-pro"}
            onChange={(e) => save({ fishModel: e.target.value as FishTtsModel })}
            disabled={saving}
            aria-label={t("voice.fish.model")}
            className="w-full"
          >
            {FISH_TTS_MODELS.map((model) => (
              <option key={model} value={model}>
                {t(fishModelLabel[model])}
              </option>
            ))}
          </Select>
          <div className="mt-1.5 text-[12px] leading-relaxed text-ink-secondary">{t("voice.fish.modelHint")}</div>
        </div>
      )}

      {provider === "gemini" && (
        <label className="mt-4 block text-[13px] text-ink-secondary">
          {t("voice.gemini.model")}
          <Select value={tts.model || "gemini-3.8-flash-lite-tts"} className="mt-2 w-full" disabled={saving}
            onChange={(event) => save({ model: event.target.value })}>
            <option value="gemini-3.8-flash-lite-tts">Gemini 3.8 Flash-Lite TTS</option>
            <option value="gemini-3.8-flash-tts">Gemini 3.8 Flash TTS</option>
          </Select>
        </label>
      )}

      {provider === "chatterbox" && (
        <div className="mt-4 flex gap-2">
          <input
            type="text"
            value={model}
            disabled={saving}
            onChange={(event) => setModel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !imeComposing(event.nativeEvent)) save({ model: model.trim() });
            }}
            placeholder={t("voice.chatterboxModelPlaceholder")}
            aria-label={t("voice.chatterboxModel")}
            autoComplete="off"
            spellCheck={false}
            className="w-full rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none"
          />
          <button type="button" disabled={saving || model.trim() === (tts.model ?? "")} onClick={() => save({ model: model.trim() })}
            className="shrink-0 rounded-lg bg-control px-3 py-2 text-[13px] text-ink hover:bg-raised-hover disabled:opacity-50">
            {t("common.save")}
          </button>
        </div>
      )}
      {error && <div role="alert" className="text-[13px] text-danger">{error}</div>}
    </div>
  );
}
