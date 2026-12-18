import { describe, expect, it, vi } from "vitest";
import {
  OPEN_REFERRAL_CARDS_PATH, OPEN_REFERRAL_ROLES_PATH, OPEN_REFERRAL_INTEREST_PATH,
  openReferralCardsQuerySchema, openReferralReferrerCardsSchema,
  openReferralRolesQuerySchema, openReferralReferrerRolesSchema, openReferralInterestReceiptSchema,
} from "./openReferralReferrer";
import {
  OPEN_TO_REFERRALS_ENABLED, OPEN_REFERRAL_PILOT_COMPANIES, openReferralInterestInputSchema,
} from "./openToReferrals";

const reference = "7205fd41-1026-4e3e-818d-d006bc468a73";
const cursor = "cGF5bG9hZA.c2lnbmF0dXJl";
const company = { companySlug: "fictional-company", companyName: "Fictional Company" };
const coarse = { detail: "coarse", cardRef: reference, jobFunction: "Engineering", levelBand: "mid" };
const role = { catalogJobId: 11, title: "Software engineer" };
const matched = {
  ...coarse, cardRef: "7205fd41-1026-4e3e-818d-d006bc468a74", detail: "matched",
  preference: { kind: "remote" }, targetRole: role,
};
const cards = { ...company, cards: [coarse, matched], nextCursor: cursor };
const roles = { companySlug: company.companySlug, roles: [role], page: 0, hasMore: false };
const receipt = {
  interestRef: reference, createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2026-12-15T12:00:00.000Z",
};

describe("referrer open-referral API contracts", () => {
  it("names the three private paths and ships released for every listed company", () => {
    expect(OPEN_REFERRAL_CARDS_PATH).toBe("/api/open-referrals/referrer/cards");
    expect(OPEN_REFERRAL_ROLES_PATH).toBe("/api/open-referrals/referrer/roles");
    expect(OPEN_REFERRAL_INTEREST_PATH).toBe("/api/open-referrals/referrer/interests");
    expect(OPEN_TO_REFERRALS_ENABLED).toBe(true);
    expect(OPEN_REFERRAL_PILOT_COMPANIES).toEqual([]);
  });

  it("accepts an initial or signed-cursor card query without coercing malformed input", () => {
    expect(openReferralCardsQuerySchema.parse({})).toEqual({});
    expect(openReferralCardsQuerySchema.parse({ cursor })).toEqual({ cursor });
    for (const value of [null, "", "unsigned", "a.b.c", ".b", "a.", "a=.b", "a+b.c", "a.b c", `a.${"b".repeat(2047)}`, [cursor], { token: cursor }, 1]) {
      expect(openReferralCardsQuerySchema.safeParse({ cursor: value }).success).toBe(false);
    }
  });

  it.each(["companySlug", "companyId", "domain", "userId", "canonicalPersonId", "seekerId", "cardRef", "policyVersion"])("refuses query scope override %s", key => {
    expect(openReferralCardsQuerySchema.safeParse({ [key]: "override" }).success).toBe(false);
    expect(openReferralRolesQuerySchema.safeParse({ [key]: "override" }).success).toBe(false);
  });

  it("accepts trimmed role searches and canonical zero-based page strings", () => {
    expect(openReferralRolesQuerySchema.parse({})).toEqual({});
    expect(openReferralRolesQuerySchema.parse({ q: " Engineer ", page: "0" })).toEqual({ q: "Engineer", page: 0 });
    expect(openReferralRolesQuerySchema.parse({ q: " ", page: "1000000" })).toEqual({ q: "", page: 1_000_000 });
    expect(openReferralRolesQuerySchema.parse({ q: "x".repeat(100), page: "1" }).page).toBe(1);
    for (const q of ["x".repeat(101), ["Engineer"], { text: "Engineer" }, null, 1]) {
      expect(openReferralRolesQuerySchema.safeParse({ q }).success).toBe(false);
    }
  });

  it.each(["", "01", "-0", "-1", "+1", "1.0", "1e3", " 1", "1 ", "1000001", "9999999", "10000000"])("refuses noncanonical or out-of-bounds page %s", page => {
    expect(openReferralRolesQuerySchema.safeParse({ page }).success).toBe(false);
  });

  it("refuses arrays, objects, numbers and null instead of coercing query values", () => {
    for (const page of [["0"], { page: "0" }, 0, null]) {
      expect(openReferralRolesQuerySchema.safeParse({ page }).success).toBe(false);
    }
    for (const query of [[], "", 0, null]) {
      expect(openReferralCardsQuerySchema.safeParse(query).success).toBe(false);
      expect(openReferralRolesQuerySchema.safeParse(query).success).toBe(false);
    }
  });

  it("round trips empty and populated responses without widening coarse cards", () => {
    expect(openReferralReferrerCardsSchema.parse(JSON.parse(JSON.stringify(cards)))).toEqual(cards);
    expect(openReferralReferrerCardsSchema.parse({ ...company, cards: [], nextCursor: null })).toEqual({ ...company, cards: [], nextCursor: null });
    expect(openReferralReferrerRolesSchema.parse(JSON.parse(JSON.stringify(roles)))).toEqual(roles);
    expect(openReferralReferrerRolesSchema.parse({ ...roles, roles: [] }).roles).toEqual([]);
    expect(openReferralInterestReceiptSchema.parse(JSON.parse(JSON.stringify(receipt)))).toEqual(receipt);
    for (const patch of [{ preference: matched.preference }, { targetRole: role }, { detail: "other" }, { cardRef: "11" }]) {
      expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [{ ...coarse, ...patch }] }).success).toBe(false);
    }
  });

  it("keeps company identity strict and names trimmed and bounded", () => {
    expect(openReferralReferrerCardsSchema.parse({ ...cards, companyName: " Fictional Company " }).companyName).toBe(company.companyName);
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, companyName: "x".repeat(255) }).success).toBe(true);
    for (const patch of [{ companySlug: "Uppercase" }, { companySlug: "x".repeat(49) }, { companyName: " " }, { companyName: "x".repeat(256) }, { companyName: undefined }]) {
      expect(openReferralReferrerCardsSchema.safeParse({ ...cards, ...patch }).success).toBe(false);
    }
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, companySlug: "Uppercase" }).success).toBe(false);
  });

  it("bounds each page at 50 and refuses duplicate cards and catalog roles", () => {
    const cardRows = Array.from({ length: 50 }, (_, i) => ({ ...coarse, cardRef: `7205fd41-1026-4e3e-818d-${String(i).padStart(12, "0")}` }));
    const roleRows = Array.from({ length: 50 }, (_, i) => ({ ...role, catalogJobId: i + 1 }));
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: cardRows }).success).toBe(true);
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [...cardRows, coarse] }).success).toBe(false);
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [coarse, { ...matched, cardRef: reference }] }).success).toBe(false);
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: roleRows }).success).toBe(true);
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: [...roleRows, { ...role, catalogJobId: 51 }] }).success).toBe(false);
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: [role, { ...role, title: "Another title" }] }).success).toBe(false);
  });

  it("validates response cursors and pagination rather than trusting server output", () => {
    for (const nextCursor of [undefined, "unsigned", "a.b.c", [cursor], 1]) {
      expect(openReferralReferrerCardsSchema.safeParse({ ...cards, nextCursor }).success).toBe(false);
    }
    for (const patch of [{ page: -1 }, { page: 1.1 }, { page: "0" }, { page: Number.NaN }, { hasMore: "false" }, { hasMore: undefined }]) {
      expect(openReferralReferrerRolesSchema.safeParse({ ...roles, ...patch }).success).toBe(false);
    }
  });

  it("shares signed catalog identifiers and title validation for picker and matched cards", () => {
    expect(openReferralReferrerRolesSchema.parse({ ...roles, roles: [{ ...role, title: " Engineer " }] }).roles[0]?.title).toBe("Engineer");
    for (const patch of [{ catalogJobId: 0 }, { catalogJobId: -1 }, { catalogJobId: 1.1 }, { catalogJobId: 2_147_483_648 }, { catalogJobId: "11" }, { title: undefined }, { title: " " }, { title: "x".repeat(301) }]) {
      const targetRole = { ...role, ...patch };
      expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: [targetRole] }).success).toBe(false);
      expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [{ ...matched, targetRole }] }).success).toBe(false);
    }
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: [{ catalogJobId: 2_147_483_647, title: "x".repeat(300) }] }).success).toBe(true);
  });

  it.each(["name", "email", "resume", "documentUrl", "seekerId", "canonicalPersonId", "companyId", "eligibilityCount", "remainingQuota", "closedReason", "state"])("refuses private or volatile extra field %s without stripping", key => {
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, [key]: "private" }).success).toBe(false);
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [{ ...coarse, [key]: "private" }] }).success).toBe(false);
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, [key]: "private" }).success).toBe(false);
    expect(openReferralReferrerRolesSchema.safeParse({ ...roles, roles: [{ ...role, [key]: "private" }] }).success).toBe(false);
    expect(openReferralInterestReceiptSchema.safeParse({ ...receipt, [key]: "private" }).success).toBe(false);
  });

  it("refuses nested card leaks and seeker-owned interest projections", () => {
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [{ ...matched, preference: { ...matched.preference, city: "private" } }] }).success).toBe(false);
    expect(openReferralReferrerCardsSchema.safeParse({ ...cards, cards: [{ ...matched, targetRole: { ...role, url: "https://example.test" } }] }).success).toBe(false);
    for (const patch of [{ companySlug: company.companySlug }, { targetRole: role }, { referralRequestId: 11 }, { seekerUserId: 11 }]) {
      expect(openReferralInterestReceiptSchema.safeParse({ ...receipt, ...patch }).success).toBe(false);
    }
    const input = { cardRef: reference, catalogJobId: 11, idempotencyKey: reference };
    expect(openReferralInterestInputSchema.parse(input)).toEqual(input);
    expect(openReferralInterestInputSchema.safeParse({ ...input, companySlug: company.companySlug }).success).toBe(false);
    expect(openReferralInterestInputSchema.safeParse({ ...input, seekerId: 11 }).success).toBe(false);
  });

  it("requires a UUID and real UTC ISO timestamps exactly 14 days apart", () => {
    for (const patch of [
      { interestRef: "11" }, { interestRef: undefined }, { createdAt: undefined }, { createdAt: "invalid" },
      { createdAt: "2026-02-30T12:00:00.000Z" }, { createdAt: "2026-12-01T12:00:00" },
      { createdAt: "2026-12-01T12:00:00+00:00" }, { createdAt: new Date(receipt.createdAt) },
      { expiresAt: "2026-13-15T12:00:00.000Z" }, { expiresAt: receipt.createdAt },
      { expiresAt: "2026-12-15T11:59:59.999Z" }, { expiresAt: "2026-12-15T12:00:00.001Z" },
      { expiresAt: "2026-12-16T12:00:00.000Z" }, { expiresAt: null },
    ]) expect(openReferralInterestReceiptSchema.safeParse({ ...receipt, ...patch }).success).toBe(false);
    expect(openReferralInterestReceiptSchema.safeParse({ ...receipt, createdAt: "2026-12-25T00:00:00.000Z", expiresAt: "2027-01-08T00:00:00.000Z" }).success).toBe(true);
  });

  it("keeps the receipt immutable and replayable after the grant and interest expire", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(receipt.createdAt));
      const original = openReferralInterestReceiptSchema.parse(receipt);
      expect(Object.isFrozen(original)).toBe(true);
      expect(Reflect.set(original, "expiresAt", "2026-12-16T12:00:00.000Z")).toBe(false);
      vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
      expect(openReferralInterestReceiptSchema.parse(JSON.parse(JSON.stringify(original)))).toEqual(receipt);
      expect(original).toEqual(receipt);
    } finally {
      vi.useRealTimers();
    }
  });
});
