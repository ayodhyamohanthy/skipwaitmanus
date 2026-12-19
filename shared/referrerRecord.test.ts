// RECORD-referrer-home (D-552, packet docs/plans/STICKY-homes.md): the referrer's private record contract.
// Pure shapes and copy only: no storage, no identity, no network.
import { describe, expect, it } from "vitest";
import {
  REFERRER_RECORD_BONUS_CHECK_LINE,
  REFERRER_RECORD_NO_PAY_LINE,
  REFERRER_RECORD_PATH,
  bonusPayableDate,
  referrerRecordOutcomeLabel,
  referrerRecordResponseSchema,
  referrerRecordStateLabel,
  referrerRecordStateOf,
  referrerRecordWaitingLine,
} from "./referrerRecord";

const SHA_DAY = "2026-12-17T10:00:00.000Z";

const person = (over: Record<string, unknown> = {}) => ({
  requestId: 9,
  roleTitle: "Senior Backend Engineer",
  companyDomain: "acme.com",
  companyName: "Acme",
  referredAt: SHA_DAY,
  state: "referred",
  outcome: null,
  bonus: null,
  ...over,
});

const response = (over: Record<string, unknown> = {}) => ({
  generatedAt: SHA_DAY,
  company: { domain: "acme.com", name: "Acme", slug: "acme" },
  waiting: { state: "count", people: 4 },
  people: [person()],
  outcomesEnabled: false,
  bonusEnabled: true,
  ...over,
});

describe("referrer record contract", () => {
  it("pins the read path and the two honest copy lines", () => {
    expect(REFERRER_RECORD_PATH).toBe("/api/referrer/record");
    expect(REFERRER_RECORD_BONUS_CHECK_LINE).toBe("Check your employer's referral programme");
    expect(REFERRER_RECORD_NO_PAY_LINE).toBe("Your employer sets and pays its referral programme. skipwait.me never pays referrers.");
  });

  it("maps a referred request's status to its record state and skips non-referred statuses", () => {
    expect(referrerRecordStateOf("intro_made")).toBe("referred");
    expect(referrerRecordStateOf("interview")).toBe("interview");
    expect(referrerRecordStateOf("offer")).toBe("offer");
    expect(referrerRecordStateOf("closed")).toBe("hired");
    expect(referrerRecordStateOf("approved")).toBe("referred");
    for (const status of ["pending", "declined", "withdrawn", "unknown"]) expect(referrerRecordStateOf(status)).toBeNull();
  });

  it("labels states and outcomes in plain words", () => {
    expect(referrerRecordStateLabel("referred")).toBe("Referred");
    expect(referrerRecordStateLabel("interview")).toBe("Interview");
    expect(referrerRecordStateLabel("offer")).toBe("Offer");
    expect(referrerRecordStateLabel("hired")).toBe("Hired");
    expect(referrerRecordOutcomeLabel("referred")).toBe("Referred");
    expect(referrerRecordOutcomeLabel("interview")).toBe("Interview");
    expect(referrerRecordOutcomeLabel("offer")).toBe("Offer");
    expect(referrerRecordOutcomeLabel("hired")).toBe("Hired");
    expect(referrerRecordOutcomeLabel("no_news")).toBe("No news yet");
  });

  it("computes a payable day only when the sourced fact states a payout period", () => {
    expect(bonusPayableDate(SHA_DAY, null)).toBeNull();
    expect(bonusPayableDate(SHA_DAY, 0)).toBeNull();
    expect(bonusPayableDate(SHA_DAY, -30)).toBeNull();
    expect(bonusPayableDate(SHA_DAY, 30.5)).toBeNull();
    expect(bonusPayableDate("not-a-date", 30)).toBeNull();
    expect(bonusPayableDate(SHA_DAY, 30)).toBe("2027-01-16");
  });

  it("bands waiting demand at the D-086 floor of three and never invents a number", () => {
    expect(referrerRecordWaitingLine({ state: "count", people: 4 }, "Acme")).toBe("4 people are asking for a referral at Acme.");
    expect(referrerRecordWaitingLine({ state: "few" }, "Acme")).toBe("A few people are asking for a referral at Acme.");
    expect(referrerRecordWaitingLine({ state: "none" }, "Acme")).toBe("No one is waiting for a referral at Acme right now.");
    expect(referrerRecordWaitingLine({ state: "none" }, null)).toBe("No one is waiting for a referral at your company right now.");
  });

  it("accepts a complete record and rejects extra fields, a below-floor count and bad identities", () => {
    expect(referrerRecordResponseSchema.parse(response())).toEqual(response());
    expect(referrerRecordResponseSchema.safeParse({ ...response(), extra: true }).success).toBe(false);
    expect(referrerRecordResponseSchema.safeParse(response({ waiting: { state: "count", people: 2 } })).success).toBe(false);
    expect(referrerRecordResponseSchema.safeParse(response({ generatedAt: "2026-12-17" })).success).toBe(false);
    expect(referrerRecordResponseSchema.safeParse(response({ people: [person({ state: "pending" })] })).success).toBe(false);
    expect(referrerRecordResponseSchema.safeParse(response({ people: [person({ requestId: 0 })] })).success).toBe(false);
  });

  it("accepts a shared outcome and a sourced bonus with or without a payout period", () => {
    const bonus = {
      companyName: "Acme", companySlug: "acme", amountMinor: 5_000_000, currency: "INR", upTo: false,
      scopeNote: null, sourceUrl: "https://www.acme.com/careers/referrals", sourceHost: "www.acme.com",
      checkedAt: SHA_DAY, payoutPeriodDays: null, payableBy: null,
    };
    const parsed = referrerRecordResponseSchema.parse(response({
      outcomesEnabled: true,
      people: [person({ outcome: { value: "hired", updatedAt: SHA_DAY }, bonus })],
    }));
    expect(parsed.people[0]?.outcome).toEqual({ value: "hired", updatedAt: SHA_DAY });
    expect(parsed.people[0]?.bonus).toEqual(bonus);
    expect(referrerRecordResponseSchema.safeParse(response({ people: [person({ outcome: { value: "maybe", updatedAt: SHA_DAY } })] })).success).toBe(false);
    expect(referrerRecordResponseSchema.safeParse(response({ people: [person({ bonus: { ...bonus, currency: "usd" } })] })).success).toBe(false);
  });
});
