/**
 * Price sentences for the public policy pages (/terms, /refunds, /cancellations).
 *
 * Razorpay's reviewer reads these pages, so each one has to state what is
 * actually sold and at what price. The amounts come from shared/planFamily.ts
 * and shared/priceBooks.ts and are never typed into a page, so a price change
 * reaches the policies in the same commit that changes it (D-042: copy never
 * states what the product does not charge).
 */
import {
  BAND_LEVELS,
  LEVEL_DISPLAY_NAME,
  PLAN_FAMILY,
  TOPUP_PRICE,
  VOLUME_DISCOUNTS,
  type PlanFamilyEntry,
  type ReferralLevel,
} from "./planFamily";

const money = (minor: number, currency: "INR" | "USD"): string => {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(minor / 100);
};

/** One monthly fee in both price books: India in INR, everywhere else in USD (D-122). */
export const bothBooks = (inrMinor: number, usdMinor: number): string =>
  `${money(inrMinor, "INR")} in India / ${money(usdMinor, "USD")} elsewhere`;

/** "₹229 in India / $4.49 elsewhere a month". */
export const planMonthlyPrice = (entry: PlanFamilyEntry): string => `${bothBooks(entry.monthlyInrPaise, entry.monthlyUsdCents)} a month`;

/** "3 Early and 1 Mid referrals a month". */
export const planIncludedReferrals = (entry: PlanFamilyEntry): string => {
  const counts = BAND_LEVELS[entry.id].map(level => `${entry.includedReferrals[level] ?? 0} ${LEVEL_DISPLAY_NAME[level]}`).filter(Boolean);
  return `${counts.join(" and ")} referrals a month`;
};

export type PlanPriceLine = { label: string; detail: string };

/** One line per banded plan: name, monthly fee in both books, what the fee includes. */
export const PLAN_PRICE_LINES: readonly PlanPriceLine[] = PLAN_FAMILY.map(entry => ({
  label: entry.label,
  detail: `${planMonthlyPrice(entry)}${entry.byApplication ? ", by application" : ""}, including ${planIncludedReferrals(entry)}`,
}));

export const extraReferralPrice = (level: ReferralLevel): string =>
  `${LEVEL_DISPLAY_NAME[level]} ${bothBooks(TOPUP_PRICE[level].inrPaise, TOPUP_PRICE[level].usdCents)} per referral`;

/** One line per referral level: the top-up price a plan member pays inside their band. */
export const EXTRA_REFERRAL_PRICE_LINES: readonly string[] = (Object.keys(TOPUP_PRICE) as ReferralLevel[]).map(extraReferralPrice);

/** The volume ladder, read from the same table checkout applies. */
export const VOLUME_DISCOUNT_LINE = `Volume discounts apply to a mixed cart: ${VOLUME_DISCOUNTS.map(rung => `${rung.savePct}% from ${rung.minQuantity} referrals`).join(", ")}.`;

/** "3" — the free monthly allowance, so no policy page retypes the number. */
export { FREE_REFERRALS_PER_MONTH } from "./planFamily";
