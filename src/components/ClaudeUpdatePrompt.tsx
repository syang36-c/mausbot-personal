import { useState } from "react";
import { useStoreActions } from "@/state/store-select";
import { Check, Download, Loader2, RefreshCw } from "lucide-react";

import { t } from "@/lib/i18n";
import { api, ApiError, type InstanceInfo } from "@/state/store";

type Phase =
  | { kind: "ask" }
  | { kind: "updating" }
  | { kind: "updated"; version: string }
  | { kind: "busy" }
  | { kind: "failed"; error: string };

export function ClaudeUpdatePrompt({
  instance,
  onRetry,
}: {
  instance: InstanceInfo;
  onRetry?: () => void;
}) {
  const { refreshInstances } = useStoreActions();
  const [phase, setPhase] = useState<Phase>({ kind: "ask" });

  const update = () => {
    if (phase.kind === "updating") return;
    setPhase({ kind: "updating" });
    api<{ version: string }>(`/api/instances/${encodeURIComponent(instance.instanceId)}/claude-update`, {
      method: "POST",
      body: JSON.stringify({}),
    })
      .then(async ({ version }) => {
        setPhase({ kind: "updated", version });
        await Promise.resolve(refreshInstances()).catch(() => {});
      })
      .catch((error: unknown) =>
        setPhase(error instanceof ApiError && error.status === 409 && error.body?.code === "busy"
          ? { kind: "busy" }
          : { kind: "failed", error: error instanceof Error ? error.message : String(error) }),
      );
  };

  return (
    <div className="mt-2 rounded-lg border border-hairline/30 bg-card/60 px-3 py-2.5 text-[13px] text-ink" role="group" aria-label={t("chat.claudeUpdate.aria")}>
      {phase.kind === "ask" && (
        <>
          <p className="leading-relaxed">{t("chat.claudeUpdate.offer")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={update}
              className="ui-button-primary flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[13px] font-medium text-white hover:brightness-110"
            >
              <Download size={12} aria-hidden="true" /> {t("chat.claudeUpdate.doIt")}
            </button>
          </div>
        </>
      )}
      {phase.kind === "updating" && (
        <p className="flex items-center gap-2 text-ink-secondary" aria-live="polite">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" /> {t("chat.claudeUpdate.updating")}
        </p>
      )}
      {phase.kind === "updated" && (
        <>
          <p className="flex items-center gap-1.5 text-success" aria-live="polite">
            <Check size={13} aria-hidden="true" /> {t("engines.claudeUpdated", { version: phase.version })}
          </p>
          {onRetry && (
            <div className="mt-2">
              <button
                type="button"
                onClick={onRetry}
                className="flex items-center gap-1.5 rounded-full border border-hairline/40 px-2.5 py-1 text-[13px] text-ink hover:bg-raised-hover"
              >
                <RefreshCw size={12} aria-hidden="true" /> {t("chat.retry")}
              </button>
            </div>
          )}
        </>
      )}
      {(phase.kind === "busy" || phase.kind === "failed") && (
        <>
          <p className="leading-relaxed text-ink-secondary">{t(phase.kind === "busy" ? "chat.claudeUpdate.busy" : "chat.claudeUpdate.failed")}</p>
          {phase.kind === "failed" && (
            <details className="mt-1 text-[12px] text-ink-secondary">
              <summary className="cursor-pointer">{t("chat.error.details")}</summary>
              <p className="mt-1 break-words">{phase.error}</p>
            </details>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={update}
              className="rounded-full border border-hairline/40 px-2.5 py-1 text-[13px] text-ink-secondary hover:bg-raised-hover hover:text-ink"
            >
              {t("chat.claudeUpdate.tryAgain")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
