import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudAccountState } from "../../electron/cloud-account.mjs";
import type { CloudOffer, CloudOfferPlan } from "../../electron/cloud-home.mjs";
import { setLocale } from "@/lib/i18n";
import { cloudOfferView } from "./cloud-offer-popup";

afterEach(() => { setLocale("en"); vi.clearAllMocks(); });

const signedOut: CloudAccountState = { status: "signed-out" };
const free: CloudAccountState = { status: "connected", account: { id: "a", email: "person@example.test" }, entitlement: { plan: "free", status: "inactive", expiresAt: null, version: 1 } };
describe("its price lines, only from the Admin's offer", () => {
  const plan = (tier: string, amount: number, credit?: number, more: Partial<CloudOfferPlan> = {}): CloudOfferPlan =>
    ({ tier, amount, ...(credit ? { allowances: { cpus: 1, memoryMb: 1024, diskGb: 10, maxDiskGb: 10, computers: 1, computerHours: 10, voiceCharacters: 1, claudeCreditUsdPerMonth: credit, claudeCreditFirstMonthOnly: true } } : {}), ...more });
  const offer = (plans: CloudOfferPlan[], more: Partial<CloudOffer> = {}): CloudOffer => ({ plans, recommended: plans[0]!.tier, ...more });

  it("the cheapest plan for one person, and the first month's Claude credit when that plan includes some", () => {
    expect(cloudOfferView(offer([plan("pro", 4900, 5), plan("starter", 1500, 3), plan("max", 9900, 10), plan("team", 1000)])))
      .toEqual({ price: "Plans from $15 a month", credit: true });
    expect(cloudOfferView(offer([plan("starter", 1450), plan("pro", 4900, 5)])), "cents, and no credit on the plan it quotes").toEqual({ price: "Plans from $14.50 a month", credit: false });
    expect(cloudOfferView(offer([plan("starter", 1500, undefined, { trialDays: 7 })], { creditUsd: 5 })), "a trial's credit").toEqual({ price: "Plans from $15 a month", credit: true });
  });

  it("a first-month-only credit isn't promised to a signed-in account that had a plan before; signed out or never paid, it is", () => {
    const sold = offer([plan("starter", 1500, 3)]);
    const ended = { id: "c1", name: "My Cloud", color: null, role: "owner" as const, tier: "pro", runsOn: "cloud" as const, status: "ended" as const, origin: null, teamId: null, primary: true, managed: true };
    expect(cloudOfferView(sold, signedOut).credit).toBe(true);
    expect(cloudOfferView(sold, free).credit, "never paid").toBe(true);
    expect(cloudOfferView(sold, { ...free, clouds: [ended] }).credit, "a Cloud of theirs that ended").toBe(false);
    expect(cloudOfferView(sold, { ...free, lastPlan: { tier: "pro", active: false } }).credit, "a plan last verified").toBe(false);
    const monthly = offer([{ ...plan("starter", 1500, 3), allowances: { ...plan("starter", 1500, 3).allowances!, claudeCreditFirstMonthOnly: undefined } }]);
    expect(cloudOfferView(monthly, { ...free, clouds: [ended] }).credit, "every month: theirs too").toBe(true);
  });

  it("no offer (unreadable, offline) or nothing sold to one person: no price line and no credit line", () => {
    expect(cloudOfferView(null)).toEqual({ price: null, credit: false });
    expect(cloudOfferView(undefined)).toEqual({ price: null, credit: false });
    expect(cloudOfferView(offer([plan("team", 4000, 5), plan("business", 9900)]))).toEqual({ price: null, credit: false });
  });

  it("in the person's language", () => {
    setLocale("pt-br");
    expect(cloudOfferView(offer([plan("starter", 1500, 3)])).price).toBe("Planos a partir de $15 por mês");
  });
});

it("speaks in each pack's own register: du in German, 你 in Traditional Chinese, 해요 in Korean, lower-case ty forms in Polish", async () => {
  const { readFileSync } = await import("node:fs");
  const pack = (code: string) => Object.entries(JSON.parse(readFileSync(`src/locales/${code}.json`, "utf8")) as Record<string, string>)
    .filter(([key]) => key.startsWith("cloudOffer.")).map(([, text]) => text);
  for (const text of pack("de")) expect(text, text).not.toMatch(/\b(Sie|Ihr|Ihre|Ihnen|Lassen)\b/);
  for (const text of pack("zh-tw")) expect(text, text).not.toContain("您");
  for (const text of pack("ko")) expect(text, text).not.toMatch(/니다$/);
  for (const text of pack("pl")) expect(text.replace(/^\S+/, ""), text).not.toMatch(/(Twoje|Twoich|Ciebie|Ci)(?![\p{L}])/u);
});
