import type { CloudAccountState } from "../../electron/cloud-account.mjs";
import type { CloudOffer } from "../../electron/cloud-home.mjs";
import { CLOUD_TEAM_TIERS } from "../../electron/cloud-team-plan.mjs";
import { usd } from "@/lib/cloud-plan";
import { t } from "@/lib/i18n";

/** Signed in to an account that had a plan of its own before (a Cloud of its own on its list, ended, or a plan last
 * verified): a first-month-only credit isn't theirs to promise. Signed out, nothing is known against it. */
function hadPlan(account: CloudAccountState | null | undefined): boolean {
  if (!account || account.status === "signed-out") return false;
  return Boolean(account.lastPlan) || (account.clouds ?? []).some(cloud => cloud.teamId === null);
}

export interface CloudOfferView {
  /** "Plans from $15 a month", from the cheapest plan sold to one person; null without an offer. */
  price: string | null;
  /** The first month comes with Claude credit: that cheapest plan includes some (a first-month-only credit not for an
   * account that had a plan before), or the trial does. */
  credit: boolean;
}

/** The popup's price lines, only from the offer the Admin gives: no offer, no price. */
export function cloudOfferView(offer: CloudOffer | null | undefined, account: CloudAccountState | null = null): CloudOfferView {
  const plans = (offer?.plans ?? []).filter(plan => !CLOUD_TEAM_TIERS.includes(plan.tier));
  if (!offer || plans.length === 0) return { price: null, credit: false };
  const cheapest = plans.reduce((low, plan) => (plan.amount < low.amount ? plan : low));
  return {
    price: t("cloudOffer.price", { price: usd(cheapest.amount / 100) }),
    credit: ((cheapest.allowances?.claudeCreditUsdPerMonth ?? 0) > 0 && !(cheapest.allowances?.claudeCreditFirstMonthOnly && hadPlan(account)))
      || (Boolean(cheapest.trialDays) && (offer.creditUsd ?? 0) > 0),
  };
}
