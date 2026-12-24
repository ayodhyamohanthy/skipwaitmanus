import { describe, expect, it } from "vitest";
import {
  SUPPLY_REWARD_RULES,
  SUPPLY_REWARD_V2_ENABLED,
  supplyRewardCycleKeySchema,
  supplyRewardExpiresAt,
  supplyRewardIsExpired,
  supplyRewardMonthKey,
  supplyRewardRefundUnits,
  supplyRewardStatusSchema,
  supplyRewardSummarySchema,
  supplyRewardUnlockStatus,
} from "./supplyReward";

const empty = {
  verifiedReferrersBroughtIn: 0,
  pendingFirstDecisionCount: 0,
  peopleHelpedByThem: 0,
  activeRewardRequestsRemaining: 0,
  nextExpiresAt: null,
  monthlyCompaniesUnlocked: 0,
  monthlyCompaniesCap: 3,
};
const populated = {
  ...empty,
  verifiedReferrersBroughtIn: 4,
  pendingFirstDecisionCount: 1,
  peopleHelpedByThem: 8,
  activeRewardRequestsRemaining: 9,
  nextExpiresAt: "2027-03-06T23:59:59.999Z",
  monthlyCompaniesUnlocked: 3,
};

describe("supply reward policy (D-457/D-473)", () => {
  it("is released with the exact immutable, non-cash rules", () => {
    expect(SUPPLY_REWARD_V2_ENABLED).toBe(true);
    expect(SUPPLY_REWARD_RULES).toEqual({
      requestsPerCompany: 3, monthlyCompaniesCap: 3, expiryDays: 90,
      cashValue: 0, refundable: false, transferable: false, convertible: false,
    });
    expect(Object.isFrozen(SUPPLY_REWARD_RULES)).toBe(true);
  });

  it("accepts exactly the four grant statuses, including a closed monthly cap", () => {
    const statuses = ["pending_first_decision", "unlocked", "capped", "expired"];
    expect(supplyRewardStatusSchema.options).toEqual(statuses);
    for (const status of statuses) expect(supplyRewardStatusSchema.parse(status)).toBe(status);
    for (const status of ["granted", "monthly_cap_reached", "pending", "UNLOCKED", "", null]) {
      expect(supplyRewardStatusSchema.safeParse(status).success).toBe(false);
    }
  });

  it("uses the unlock's UTC month rather than the local offset or verification month", () => {
    expect(supplyRewardMonthKey(new Date("2026-12-01T00:30:00+01:00"))).toBe("2026-11");
    expect(supplyRewardMonthKey(new Date("2026-11-30T23:30:00-01:00"))).toBe("2026-12");
    expect(supplyRewardMonthKey(new Date("2026-12-31T23:30:00-01:00"))).toBe("2027-01");
  });

  it("unlocks at most three companies in the supplied UTC month", () => {
    for (const count of [0, 1, 2]) expect(supplyRewardUnlockStatus(count)).toBe("unlocked");
    for (const count of [3, 4, Number.MAX_SAFE_INTEGER]) expect(supplyRewardUnlockStatus(count)).toBe("capped");
  });

  it("expires after exactly 90 elapsed days, at the boundary, without mutating dates", () => {
    const unlockedAt = new Date("2026-12-06T23:59:59.999Z");
    const expiresAt = supplyRewardExpiresAt(unlockedAt);
    expect(expiresAt.toISOString()).toBe("2027-03-06T23:59:59.999Z");
    expect(expiresAt.getTime() - unlockedAt.getTime()).toBe(90 * 24 * 60 * 60 * 1000);
    expect(unlockedAt.toISOString()).toBe("2026-12-06T23:59:59.999Z");
    expect(supplyRewardExpiresAt(new Date("2028-02-01T12:00:00.000Z")).toISOString()).toBe("2028-05-01T12:00:00.000Z");
    expect(supplyRewardIsExpired(expiresAt, new Date(expiresAt.getTime() - 1))).toBe(false);
    expect(supplyRewardIsExpired(expiresAt, new Date(expiresAt))).toBe(true);
    expect(supplyRewardIsExpired(expiresAt, new Date(expiresAt.getTime() + 1))).toBe(true);
  });

  it("never restores spent rewards, even for a full grant or an aggregate reversal", () => {
    for (const spent of [0, 1, 3, Number.MAX_SAFE_INTEGER]) expect(supplyRewardRefundUnits(spent)).toBe(0);
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity])("refuses invalid policy counts %s", count => {
    expect(() => supplyRewardUnlockStatus(count)).toThrow();
    expect(() => supplyRewardRefundUnits(count)).toThrow();
  });

  it("refuses invalid instants and an overflowing expiry", () => {
    const invalid = new Date(NaN);
    expect(() => supplyRewardMonthKey(invalid)).toThrow();
    expect(() => supplyRewardExpiresAt(invalid)).toThrow();
    expect(() => supplyRewardExpiresAt(new Date(8_640_000_000_000_000))).toThrow();
    expect(() => supplyRewardIsExpired(invalid, new Date(0))).toThrow();
    expect(() => supplyRewardIsExpired(new Date(0), invalid)).toThrow();
  });
});

describe("private aggregate supply reward summary", () => {
  it.each([empty, populated])("round trips exactly the seven packet keys %#", summary => {
    const parsed = supplyRewardSummarySchema.parse(summary);
    expect(supplyRewardSummarySchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(summary);
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(empty).sort());
  });

  it.each(["grantId", "employeeName", "email", "companyDomain", "joinerCanonicalPersonId", "timeline", "unexpected"])("rejects leaked or unknown field %s", key => {
    expect(supplyRewardSummarySchema.safeParse({ ...empty, [key]: "private" }).success).toBe(false);
  });

  it.each(["verifiedReferrersBroughtIn", "pendingFirstDecisionCount", "peopleHelpedByThem", "activeRewardRequestsRemaining", "monthlyCompaniesUnlocked"])("requires a nonnegative safe integer for %s", key => {
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, "1", null, undefined]) {
      expect(supplyRewardSummarySchema.safeParse({ ...populated, [key]: value }).success).toBe(false);
    }
  });

  it("does not truncate or coerce valid large aggregate counts", () => {
    expect(supplyRewardSummarySchema.parse({
      ...populated,
      verifiedReferrersBroughtIn: Number.MAX_SAFE_INTEGER,
      pendingFirstDecisionCount: Number.MAX_SAFE_INTEGER,
      peopleHelpedByThem: Number.MAX_SAFE_INTEGER,
      activeRewardRequestsRemaining: Number.MAX_SAFE_INTEGER,
    }).peopleHelpedByThem).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("bounds monthly companies at three and requires the literal approved cap", () => {
    for (const monthlyCompaniesUnlocked of [0, 1, 2, 3]) {
      expect(supplyRewardSummarySchema.safeParse({ ...empty, monthlyCompaniesUnlocked }).success).toBe(true);
    }
    expect(supplyRewardSummarySchema.safeParse({ ...empty, monthlyCompaniesUnlocked: 4 }).success).toBe(false);
    for (const monthlyCompaniesCap of [0, 2, 4, "3", null, undefined]) {
      expect(supplyRewardSummarySchema.safeParse({ ...empty, monthlyCompaniesCap }).success).toBe(false);
    }
  });

  it("has a UTC expiry exactly when spendable reward requests remain", () => {
    expect(supplyRewardSummarySchema.safeParse({ ...empty, nextExpiresAt: populated.nextExpiresAt }).success).toBe(false);
    expect(supplyRewardSummarySchema.safeParse({ ...populated, nextExpiresAt: null }).success).toBe(false);
    for (const nextExpiresAt of ["", "soon", "2027-02-29T00:00:00Z", "2027-03-06", "2027-03-06T12:00:00", "2027-03-06T12:00:00+01:00", 123, undefined]) {
      expect(supplyRewardSummarySchema.safeParse({ ...populated, nextExpiresAt }).success).toBe(false);
    }
  });
});

describe("supply grant cycle identity", () => {
  it.each(["supply:1", "supply:42", `supply:${Number.MAX_SAFE_INTEGER}`])("round trips canonical positive safe ID %s", key => {
    expect(supplyRewardCycleKeySchema.parse(key)).toBe(key);
  });

  it.each([null, "", "supply:", "supply:0", "supply:-1", "supply:01", "supply:1.0", "supply:1.5", "supply:1e3", "supply:+1", "supply: 1", "supply:1 ", " supply:1", "supply:1\n", "supply:Infinity", `supply:${Number.MAX_SAFE_INTEGER + 1}`, "supply:999999999999999999999999999999", "free:1", "2026-12"])("rejects malformed identity %s", key => {
    expect(supplyRewardCycleKeySchema.safeParse(key).success).toBe(false);
  });
});
