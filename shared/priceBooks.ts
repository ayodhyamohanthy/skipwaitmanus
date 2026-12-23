/**
 * The two price books, as data (PPP regional pricing, first slice).
 *
 * skipwait.me sells one global USD price and one India price in INR (D-007, D-219). Until now every amount
 * was a literal inside shared/planCatalog.ts, so a second price book could only exist by editing the
 * catalog. These books are that data: `shared/planCatalog.ts` reads its amounts from here, so a price is
 * stated once, per currency, and the catalog can never disagree with itself.
 *
 * This is plumbing only. Every amount below is exactly the frozen price the catalog already sold: nothing
 * here changes a live price, and a test pins each number so a later edit has to be a decision, not a typo.
 *
 * Amounts are minor units: cents for USD, paise for INR. A currency is present for a key only when that
 * key is sold in it (pack_2 is INR only, pack_5 is USD only), which is what keeps the catalog's
 * per-currency pack set exactly as it was.
 */
export const PRICE_BOOK_CURRENCIES = ["USD", "INR"] as const;
export type PriceBookCurrency = (typeof PRICE_BOOK_CURRENCIES)[number];

/** The plans that carry a price. Kept beside the books so this module imports nothing from the catalog. */
export const PRICE_BOOK_PLAN_IDS = ["keep_warm", "start", "momentum", "land_focus", "land_sprint", "land_concierge"] as const;
export type PriceBookPlanId = (typeof PRICE_BOOK_PLAN_IDS)[number];
export const PRICE_BOOK_PACK_IDS = ["pack_2", "pack_5", "pack_25", "pack_60", "pack_150"] as const;
export type PriceBookPackId = (typeof PRICE_BOOK_PACK_IDS)[number];
export const PRICE_BOOK_SESSION_IDS = ["written_review", "live_session"] as const;
export type PriceBookSessionId = (typeof PRICE_BOOK_SESSION_IDS)[number];

/** A plan is sold for a 30-day pass, a 90-day pass, or a year (Keep warm only). */
export const PRICE_BOOK_PLAN_TERMS = ["30d", "90d", "yearly"] as const;
export type PriceBookPlanTerm = (typeof PRICE_BOOK_PLAN_TERMS)[number];

/** The banded plans (shared/planFamily.ts) carry a monthly price per band and a top-up price per level. */
export const PRICE_BOOK_BAND_IDS = ["early_to_mid", "mid_to_senior", "senior_to_executive"] as const;
export type PriceBookBandId = (typeof PRICE_BOOK_BAND_IDS)[number];
export const PRICE_BOOK_REFERRAL_LEVELS = ["early", "mid", "senior", "executive"] as const;
export type PriceBookReferralLevel = (typeof PRICE_BOOK_REFERRAL_LEVELS)[number];

export type PriceBookKey =
  | `${PriceBookPlanId}.${PriceBookPlanTerm}`
  | `${PriceBookBandId}.monthly`
  | `topup.${PriceBookReferralLevel}`
  | PriceBookPackId
  | PriceBookSessionId;

/** The key a plan term's price lives under, e.g. "momentum.30d". */
export const planTermKey = (plan: PriceBookPlanId, term: PriceBookPlanTerm): PriceBookKey => `${plan}.${term}`;

type PriceBook = Readonly<Partial<Record<PriceBookKey, number>>>;

/** Cents. A key is absent when that thing is not sold in USD. */
export const USD_PRICE_BOOK: PriceBook = Object.freeze({
  "keep_warm.yearly": 2_900,
  "start.30d": 800, "start.90d": 1_900,
  "momentum.30d": 2_400, "momentum.90d": 5_900,
  "land_focus.30d": 10_000, "land_focus.90d": 24_900,
  "land_sprint.30d": 20_000, "land_sprint.90d": 49_900,
  "land_concierge.30d": 75_000, "land_concierge.90d": 199_000,
  pack_5: 500,
  pack_25: 2_200,
  pack_60: 4_800,
  pack_150: 10_500,
  written_review: 4_900,
  live_session: 9_900,
  "early_to_mid.monthly": 449,
  "mid_to_senior.monthly": 1_799,
  "senior_to_executive.monthly": 2_599,
  "topup.early": 100,
  "topup.mid": 400,
  "topup.senior": 800,
  "topup.executive": 1_600,
});

/** Paise. A key is absent when that thing is not sold in INR. */
export const INR_PRICE_BOOK: PriceBook = Object.freeze({
  "keep_warm.yearly": 99_900,
  "start.30d": 29_900, "start.90d": 69_900,
  "momentum.30d": 99_900, "momentum.90d": 249_900,
  "land_focus.30d": 599_900, "land_focus.90d": 1_399_900,
  "land_sprint.30d": 1_199_900, "land_sprint.90d": 2_799_900,
  "land_concierge.30d": 3_499_900, "land_concierge.90d": 8_499_900,
  pack_2: 9_900,
  pack_25: 119_900,
  pack_60: 259_900,
  pack_150: 599_900,
  written_review: 79_900,
  live_session: 149_900,
  "early_to_mid.monthly": 22_900,
  "mid_to_senior.monthly": 89_900,
  "senior_to_executive.monthly": 129_900,
  "topup.early": 4_900,
  "topup.mid": 19_900,
  "topup.senior": 39_900,
  "topup.executive": 79_900,
});

/** One currency's book. The two books are separate data: neither is computed from the other. */
export function priceBook(currency: PriceBookCurrency): PriceBook {
  return currency === "INR" ? INR_PRICE_BOOK : USD_PRICE_BOOK;
}

/** That currency's amount for a key, or undefined when the key is not sold in it. */
export function bookPrice(currency: PriceBookCurrency, key: PriceBookKey): number | undefined {
  return priceBook(currency)[key];
}

/** The currencies and amounts a key is sold for, in book order: both for a plan or session, one for a single-currency pack. */
export function bookAmounts(key: PriceBookKey): Partial<Record<PriceBookCurrency, number>> {
  const amounts: Partial<Record<PriceBookCurrency, number>> = {};
  for (const currency of PRICE_BOOK_CURRENCIES) {
    const amount = bookPrice(currency, key);
    if (amount !== undefined) amounts[currency] = amount;
  }
  return amounts;
}

/**
 * Both currencies for a key that must be sold in both (every plan term, every human session). A key missing
 * from one book is a broken price book, not a sold-out currency, so it throws rather than shipping half a price.
 */
export function bookAmountsBoth(key: PriceBookKey): Record<PriceBookCurrency, number> {
  const amounts = bookAmounts(key);
  const usd = amounts.USD;
  const inr = amounts.INR;
  if (usd === undefined || inr === undefined) throw new Error(`price book is missing ${key} in ${usd === undefined ? "USD" : "INR"}`);
  return { USD: usd, INR: inr };
}
