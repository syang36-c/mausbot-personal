import { track } from "@/lib/analytics";

export type ModelgoOfferAction = "shown" | "get_key" | "add_key" | "not_now" | "close";
export type ModelgoOfferPlace = "popup" | "onboarding" | "settings";

export function reportModelgoOffer(action: ModelgoOfferAction, place: ModelgoOfferPlace, campaign?: string) {
  track("modelgo_offer", { action, place, ...(campaign ? { campaign } : {}) });
}

/** This fork shows no sponsor card, as it shows no Cloud plan (settings-context.ts, main's cloudOffersAllowed()). */
export function modelgoOfferable(): boolean {
  return false;
}
