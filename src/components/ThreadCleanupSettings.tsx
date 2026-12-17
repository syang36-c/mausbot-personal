import { useEffect, useRef, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { t } from "@/lib/i18n";
import { SETTINGS_INLINE_INPUT, SettingRow, SettingsGroup, SettingsRows, Switch } from "./SettingsPrimitives";
import { cn } from "@/lib/cn";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** Server bounds from server/config.ts, mirrored to reject out-of-range input before the round trip. */
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;
const DEFAULT_RETENTION_DAYS = 30;

export function ThreadCleanupSettings() {
  const confirmed = useStoreSelector((state) => state.config?.threads?.eventLogRetentionDays ?? null);
  const dispatch = useStoreDispatch();
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const value = draft ?? String(confirmed ?? DEFAULT_RETENTION_DAYS);

  useEffect(() => {
    if (confirmed === null || draft === String(confirmed)) setDraft(null);
  }, [confirmed, draft]);

  const save = async (days: number | null) => {
    if (saving.current) return;
    if (days !== null && (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS)) {
      setError(t("settings.threadCleanup.invalidRetention"));
      return;
    }
    setError("");
    if (days === confirmed) {
      setDraft(null);
      return;
    }
    saving.current = true;
    setPending(true);
    try {
      const config: ConfigStatus = await api("/api/config", {
        method: "PATCH",
        body: JSON.stringify({ threads: { eventLogRetentionDays: days } }),
      });
      dispatch({ type: "configStatus", config });
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("settings.threadCleanup.error"));
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  const field = (
    <span className="mt-1 flex items-center gap-2 text-[13px] leading-5 text-ink-secondary">
      <input
        id="thread-log-retention-days" type="number" min={MIN_RETENTION_DAYS} max={MAX_RETENTION_DAYS}
        step={1} inputMode="numeric" value={value} disabled={pending} aria-invalid={Boolean(error)}
        aria-label={t("settings.threadCleanup.retention.enable")}
        onChange={(event) => { setDraft(event.target.value); setError(""); }}
        onBlur={() => void save(Number(value))}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        className={cn(SETTINGS_INLINE_INPUT, error && "border-danger/60")}
      />
      {t("settings.threadCleanup.retention.unit")}
    </span>
  );

  return (
    <SettingsGroup label={t("settings.threadCleanup.title")} block="cleanup">
      <SettingsRows>
        <SettingRow title={t("settings.threadCleanup.retention.title")} subtitle={confirmed !== null ? <>{t("settings.threadCleanup.retention.short")}{field}</> : t("settings.threadCleanup.retention.plain")}
          message={pending ? <span role="status">{t("settings.threadCleanup.saving")}</span> : error && <span role="alert" className="text-danger">{error}</span>}>
          <Switch id="thread-log-retention-enabled" checked={confirmed !== null} disabled={pending}
            aria-label={t("settings.threadCleanup.retention.title")} onClick={() => void save(confirmed === null ? DEFAULT_RETENTION_DAYS : null)} />
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
  );
}
