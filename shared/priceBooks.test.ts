import { describe, expect, it } from "vitest";
import {
  INR_PRICE_BOOK, PRICE_BOOK_BAND_IDS, PRICE_BOOK_CURRENCIES, PRICE_BOOK_PACK_IDS, PRICE_BOOK_PLAN_IDS,
  PRICE_BOOK_PLAN_TERMS, PRICE_BOOK_REFERRAL_LEVELS, PRICE_BOOK_SESSION_IDS, USD_PRICE_BOOK, bookAmounts,
  bookAmountsBoth, bookPrice, planTermKey, priceBook,
} from "./priceBooks";
import { PLAN_FAMILY, PLAN_FAMILY_IDS, REFERRAL_LEVELS, TOPUP_PRICE } from "./planFamily";
import {
  CATALOG_PACK_IDS, CATALOG_PLAN_IDS, HUMAN_SESSION_IDS, CATALOG_PLANS, CREDIT_PACKS, HUMAN_SESSIONS,
} from "./planCatalog";

/** Today's frozen prices, in minor units, written out so a changed number has to be a decision (D-219). */
const FROZEN: Array<[string, number | undefined, number | undefined]> = [
  ["keep_warm.yearly", 2_900, 99_900],
  ["start.30d", 800, 29_900],
  ["start.90d", 1_900, 69_900],
  ["momentum.30d", 2_400, 99_900],
  ["momentum.90d", 5_900, 249_900],
  ["land_focus.30d", 10_000, 599_900],
  ["land_focus.90d", 24_900, 1_399_900],
  ["land_sprint.30d", 20_000, 1_199_900],
  ["land_sprint.90d", 49_900, 2_799_900],
  ["land_concierge.30d", 75_000, 3_499_900],
  ["land_concierge.90d", 199_000, 8_499_900],
  ["pack_2", undefined, 9_900],
  ["pack_5", 500, undefined],
  ["pack_25", 2_200, 119_900],
  ["pack_60", 4_800, 259_900],
  ["pack_150", 10_500, 599_900],
  ["written_review", 4_900, 79_900],
  ["live_session", 9_900, 149_900],
  ["early_to_mid.monthly", 449, 22_900],
  ["mid_to_senior.monthly", 1_799, 89_900],
  ["senior_to_executive.monthly", 2_599, 129_900],
  ["topup.early", 100, 4_900],
  ["topup.mid", 400, 19_900],
  ["topup.senior", 800, 39_900],
  ["topup.executive", 1_600, 79_900],
];

describe("the two price books are data", () => {
  it("holds the frozen price in each currency, unchanged", () => {
    for (const [key, usd, inr] of FROZEN) {
      expect(bookPrice("USD", key as never), `${key} USD`).toBe(usd);
      expect(bookPrice("INR", key as never), `${key} INR`).toBe(inr);
    }
  });

  it("states every amount as a positive whole number of minor units", () => {
    for (const currency of PRICE_BOOK_CURRENCIES) {
      for (const [key, amount] of Object.entries(priceBook(currency))) {
        expect(Number.isInteger(amount), `${currency} ${key}`).toBe(true);
        expect(amount, `${currency} ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the two books separate data, not one computed from the other", () => {
    expect(priceBook("USD")).toBe(USD_PRICE_BOOK);
    expect(priceBook("INR")).toBe(INR_PRICE_BOOK);
    expect(USD_PRICE_BOOK).not.toBe(INR_PRICE_BOOK);
    // A fixed conversion would make every pair the same multiple; a real regional book does not.
    const ratios = FROZEN.filter(([, usd, inr]) => usd !== undefined && inr !== undefined)
      .map(([, usd, inr]) => (inr as number) / (usd as number));
    expect(new Set(ratios.map(ratio => ratio.toFixed(2))).size).toBeGreaterThan(1);
  });

  it("is frozen, so a reader cannot rewrite a live price", () => {
    expect(Object.isFrozen(USD_PRICE_BOOK)).toBe(true);
    expect(Object.isFrozen(INR_PRICE_BOOK)).toBe(true);
  });

  it("sells a single-currency pack in that currency only", () => {
    expect(bookAmounts("pack_2")).toEqual({ INR: 9_900 });
    expect(bookAmounts("pack_5")).toEqual({ USD: 500 });
    expect(bookAmounts("pack_25")).toEqual({ USD: 2_200, INR: 119_900 });
  });

  it("refuses to answer for a key one book does not carry", () => {
    expect(() => bookAmountsBoth("pack_2")).toThrow(/price book is missing pack_2 in USD/);
    expect(() => bookAmountsBoth("pack_5")).toThrow(/price book is missing pack_5 in INR/);
  });

  it("names exactly the plans, packs and sessions the catalog sells", () => {
    expect([...PRICE_BOOK_PLAN_IDS]).toEqual([...CATALOG_PLAN_IDS]);
    expect([...PRICE_BOOK_PACK_IDS]).toEqual([...CATALOG_PACK_IDS]);
    expect([...PRICE_BOOK_SESSION_IDS]).toEqual([...HUMAN_SESSION_IDS]);
  });
});

describe("the catalog reads its prices from the books", () => {
  it("prices every plan term from the books", () => {
    for (const plan of CATALOG_PLANS) {
      for (const [term, prices] of Object.entries(plan.prices)) {
        expect(prices, `${plan.id}.${term}`).toEqual(bookAmountsBoth(planTermKey(plan.id as never, term as never)));
      }
    }
  });

  it("prices every credit pack from the books, including the single-currency ones", () => {
    for (const pack of CREDIT_PACKS) {
      expect(pack.prices, pack.id).toEqual(bookAmounts(pack.id));
    }
  });

  it("prices every human session from the books", () => {
    for (const session of HUMAN_SESSIONS) {
      expect(session.prices, session.id).toEqual(bookAmountsBoth(session.id));
    }
  });

  it("sells every plan in both currencies for every term it lists", () => {
    for (const plan of CATALOG_PLANS) {
      for (const term of Object.keys(plan.prices)) {
        expect(Object.keys(plan.prices[term as never] ?? {}).sort()).toEqual(["INR", "USD"]);
      }
    }
  });

  it("has a price in at least one currency for every term a plan advertises", () => {
    for (const plan of CATALOG_PLANS) {
      for (const term of Object.keys(plan.prices)) {
        const key = planTermKey(plan.id as never, term as never);
        expect(PRICE_BOOK_PLAN_TERMS).toContain(term as never);
        expect(bookAmounts(key)).not.toEqual({});
      }
    }
  });
});

describe("the banded books read from the same module", () => {
  it("names exactly the bands and levels the banded plans sell", () => {
    expect([...PRICE_BOOK_BAND_IDS]).toEqual([...PLAN_FAMILY_IDS]);
    expect([...PRICE_BOOK_REFERRAL_LEVELS]).toEqual([...REFERRAL_LEVELS]);
  });

  it("prices every band's monthly fee from the books", () => {
    for (const plan of PLAN_FAMILY) {
      const amounts = bookAmountsBoth(`${plan.id}.monthly`);
      expect(plan.monthlyUsdCents, `${plan.id} USD`).toBe(amounts.USD);
      expect(plan.monthlyInrPaise, `${plan.id} INR`).toBe(amounts.INR);
    }
  });

  it("prices every top-up from the books", () => {
    for (const level of REFERRAL_LEVELS) {
      const amounts = bookAmountsBoth(`topup.${level}`);
      expect(TOPUP_PRICE[level].usdCents, `${level} USD`).toBe(amounts.USD);
      expect(TOPUP_PRICE[level].inrPaise, `${level} INR`).toBe(amounts.INR);
    }
  });

  it("keeps both catalogs on one shape: every plan, band and top-up is priced in both books", () => {
    const keys = [
      ...CATALOG_PLANS.flatMap(plan => Object.keys(plan.prices).map(term => planTermKey(plan.id as never, term as never))),
      ...PLAN_FAMILY.map(plan => `${plan.id}.monthly` as const),
      ...REFERRAL_LEVELS.map(level => `topup.${level}` as const),
    ];
    for (const key of keys) {
      expect(bookAmounts(key), key).toEqual({ USD: expect.any(Number), INR: expect.any(Number) });
    }
  });
});
