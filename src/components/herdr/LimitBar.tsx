import { CircleAlert } from "lucide-react";
import { clockOptions } from "@/lib/clock-time";
import { intlLocale, t } from "@/lib/i18n";
import type { ExternalAgentStep } from "../../../shared/external-agents";

/** Says that the last message was refused for a usage limit, whose and until when, and offers another model. */
export function LimitBar({ limit: { model, resetsAt }, onChange }: { limit: NonNullable<ExternalAgentStep["limit"]>; onChange: () => void }) {
  const locale = intlLocale();
  return (
    <div role="alert" data-limit="" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-edge bg-warning/10 px-4 py-2.5 text-[13px] leading-[18px] text-ink">
      <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden="true" />
      <p dir="auto" className="min-w-48 flex-1 break-words">
        {model ? t("externalAgents.limit.model", { model }) : t("externalAgents.limit.account")}
        {resetsAt !== undefined && ` ${t("externalAgents.limit.until", { time: new Date(resetsAt).toLocaleString(locale, { month: "short", day: "numeric", ...clockOptions(locale) }) })}`}
        {` ${t(model ? "externalAgents.limit.change" : "externalAgents.limit.wait")}`}
      </p>
      {model && <button type="button" onClick={onChange} className="ui-button ui-button-sm ui-button-pill ui-button-primary touch:h-11!">{t("externalAgents.limit.pick")}</button>}
    </div>
  );
}
