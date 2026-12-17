import { requestNotificationPermission } from "@/lib/notify";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { type Bot } from "@/state/store";
import { Select } from "../Select";
import { BotLiveVoiceSelect, botCallVoiceSource } from "../BotLiveVoiceSelect";
import { Switch } from "../SettingsPrimitives";
import { VoiceSettings } from "../VoiceSettings";
import type { useBotSettingsDerived } from "./useBotSettingsDerived";
import { useBotEditor } from "./BotEditorContext";
import { useStoreSelector } from "@/state/store-select";

type VoiceProps = {
  bot: Bot;
  derived: ReturnType<typeof useBotSettingsDerived>;
};

export function BotVoices({ bot, derived }: VoiceProps) {
  const { patch } = derived;
  const { draft } = useBotEditor();
  const source = useStoreSelector((s) => botCallVoiceSource(bot, s.config));
  const advanced = useAdvancedMode();
  const override = bot.liveOverride;
  // Simple mode still shows a choice already made, so it can be undone there.
  const canChooseService = useOwnerOrAdmin() === true && (advanced || override !== undefined);
  const provider = source === "readAloud" ? null : source;

  return (
    <>
      <VoiceSettings bot={bot} onPatch={patch} workspaceConfigurationLocked />

      {!draft && (canChooseService || source) && (
        <div data-live-call-voice className="flex flex-col gap-2 rounded-xl bg-card p-4 text-[13px]">
          <div>
            <div className="text-[15px] font-medium text-ink">{t("voice.liveCall.title")}</div>
            <div className="mt-0.5 text-ink-secondary">{t(source === "readAloud" ? "voice.liveCall.readAloud" : "voice.liveCall.help")}</div>
          </div>
          {canChooseService && <label className="flex items-center justify-between gap-2">
            <span className="text-ink-secondary">{t("call.live.provider")}</span>
            <Select size="sm" value={override?.provider ?? ""} onChange={(event) => {
              const provider = event.target.value;
              patch({ liveOverride: provider === "fish" || provider === "openai" ? { provider } : null });
            }}>
              <option value="">{t("voice.liveCall.workspaceProvider")}</option>
              <option value="openai">{t("call.live.provider.openai")}</option>
              <option value="fish">{t("call.live.provider.fish")}</option>
            </Select>
          </label>}
          {provider && <BotLiveVoiceSelect bot={bot} gemini={provider === "gemini"} onChange={(liveVoice) => patch({ liveVoice })} />}
          {provider && <div className="text-[12px] text-ink-tertiary">{t("call.live.voiceNext")}</div>}
        </div>
      )}
    </>
  );
}

export function VoiceSection({ bot, derived }: VoiceProps) {
  const { patch } = derived;
  const { draft } = useBotEditor();
  return (
    <div className="flex flex-col gap-4">
      <BotVoices bot={bot} derived={derived} />
      <div className="flex items-center justify-between gap-4 rounded-xl bg-card p-4">
        <div>
          <div className="text-[15px] font-medium text-ink">{t("voice.notifications.title")}</div>
          <div className="mt-0.5 text-[13px] text-ink-secondary">
            {t("voice.notifications.help")}
          </div>
        </div>
        <Switch
          checked={bot.notifications}
          aria-label={t("voice.notifications.label")}
          onClick={() => {
            const enabled = !bot.notifications;
            if (enabled && !draft) void requestNotificationPermission();
            patch({ notifications: enabled });
          }}
        />
      </div>
    </div>
  );
}
