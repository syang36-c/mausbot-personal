import { useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useDesktopCapabilities } from "./DesktopCapabilities";

type Provider = NonNullable<NonNullable<ConfigStatus["tts"]>["provider"]>;

export function VoiceProviderSetting({ onSelected }: { onSelected?: (next: Provider) => void }) {
  const tts = useStoreSelector((state) => state.config?.tts);
  const dispatch = useStoreDispatch();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { capabilities } = useDesktopCapabilities();
  const windowsVoices = capabilities.host.platform === "win32";
  const systemVoicesAvailable = capabilities.host.platform === "darwin" || windowsVoices;
  const builtInLabel = t(windowsVoices ? "voice.windowsBuiltIn" : "voice.macBuiltIn");
  if (!tts) return null;
  const provider = tts.provider ?? "elevenlabs";
  const setProvider = (next: Provider) => {
    if (next === provider || switching || (next === "system" && !systemVoicesAvailable)) return;
    setSwitching(true);
    setError(null);
    api("/api/config", { method: "PUT", body: JSON.stringify({ tts: { provider: next } }) })
      .then((status: ConfigStatus) => {
        onSelected?.(next);
        dispatch({ type: "configStatus", config: status });
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setSwitching(false));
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
            disabled={switching || !option.available}
            title={!option.available ? t("voice.builtInPlatforms") : undefined}
            onClick={() => setProvider(option.value)}
            className={cn(
              "min-w-0 rounded-lg px-2 py-1.5 text-[13px] leading-tight transition-colors disabled:opacity-50",
              provider === option.value ? "bg-raised text-ink shadow" : "text-ink-secondary hover:text-ink",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      {error && <div role="alert" className="text-[13px] text-danger">{error}</div>}
    </div>
  );
}
