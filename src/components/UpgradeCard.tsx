import { type ReactNode } from "react";
import { Loader2, X } from "lucide-react";

import { NoteLine, type UpgradeUi } from "./CloudUsageMeter";
import { t } from "@/lib/i18n";
import { type UpgradeCardView as View } from "@/lib/upgrade-card";

/** The card as it looks: what just happened, what the next plan has for it and its price, one Upgrade, and a small ✕ that
 * hides this kind for a week. After an upgrade, its one line and Got it. Never a dialog: the chat stays usable under it. */
export function UpgradeCardView({ view, upgrade, upgraded, onDismiss, onDone, children }: {
  view: View | null; upgrade: UpgradeUi; upgraded: boolean; onDismiss: () => void; onDone: () => void; children?: ReactNode;
}) {
  if (!view && !upgraded) return <>{children}</>;
  return (
    <div className="pointer-events-none mx-5 mb-2 flex justify-center">
      <section aria-label={t("upgradeCard.label")} data-upgrade-card={upgraded ? "upgraded" : view!.kind}
        className="pointer-events-auto w-full max-w-[560px] rounded-xl border border-hairline/50 bg-card p-3 text-start text-ink shadow-sm">
        {upgraded ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1"><NoteLine note={upgrade.note} /></div>
            <button type="button" className="ui-button shrink-0 justify-center" onClick={onDone}>{t("roomCard.gotIt")}</button>
          </div>
        ) : (<>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium leading-5 text-ink">{view!.cause}</p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-ink-secondary">{view!.offer} {view!.price}</p>
              <p role="status" aria-live="polite" className="sr-only">{view!.cause} {view!.offer}</p>
            </div>
            <button type="button" onClick={onDismiss} aria-label={t("upgradeCard.dismiss")} title={t("upgradeCard.dismiss")} className="ui-icon-button -me-1 -mt-0.5 shrink-0"><X size={14} /></button>
          </div>
          <button type="button" className="ui-button ui-button-primary mt-2.5 justify-center gap-1.5" disabled={upgrade.busy !== null} onClick={() => upgrade.onUpgrade(view!.tier)}>
            {upgrade.busy === "preview" && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            {view!.action}
          </button>
          {upgrade.note && <div className="mt-2"><NoteLine note={upgrade.note} /></div>}
        </>)}
        {children}
      </section>
    </div>
  );
}
