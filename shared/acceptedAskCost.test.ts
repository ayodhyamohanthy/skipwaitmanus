import { describe, expect, it } from "vitest";
import { acceptedAskCostSchema, sameAcceptedAskCost } from "./acceptedAskCost";
import { REFERRAL_LEVELS } from "./planFamily";

describe("accepted banded referral allocation", () => {
  const included = { units: 1, band: "early", source: [{ bucket: "included", units: 1, cycleKey: "cycle-one" }] };
  it("round trips the actual source and cycle", () => {
    const cost = acceptedAskCostSchema.parse(included);
    expect(acceptedAskCostSchema.parse(JSON.parse(JSON.stringify(cost)))).toEqual(cost);
    expect(sameAcceptedAskCost(cost, cost)).toBe(true);
    expect(sameAcceptedAskCost(cost, { ...cost, source: [{ bucket: "included", units: 1, cycleKey: "cycle-two" }] })).toBe(false);
    expect(sameAcceptedAskCost(cost, { ...cost, band: "senior" })).toBe(false);
  });
  it.each([
    { ...included, units: 2 },
    { ...included, units: 0 },
    { ...included, band: null },
    { ...included, unexpected: true },
    { ...included, source: [{ bucket: "included", units: 1, cycleKey: null }] },
    { ...included, source: [{ bucket: "purchased", units: 1, cycleKey: "cycle" }] },
    { ...included, source: [{ bucket: "free", units: 1, cycleKey: "" }] },
  ])("rejects malformed confirmations %#", value => {
    expect(acceptedAskCostSchema.safeParse(value).success).toBe(false);
  });
  it("accepts a no-charge waiting representation", () => {
    expect(acceptedAskCostSchema.parse({ units: 0, band: "executive", source: [] })).toEqual({ units: 0, band: "executive", source: [] });
  });
});

describe("supply reward allocation identity", () => {
  const supply = { units: 1, band: "early", source: [{ bucket: "supply_reward", units: 1, cycleKey: "supply:42" }] };

  it.each(REFERRAL_LEVELS)("round trips supply rewards at %s, including outside a plan's band", band => {
    const value = { ...supply, band };
    expect(acceptedAskCostSchema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
  });

  it.each(["supply:1", `supply:${Number.MAX_SAFE_INTEGER}`])("accepts safe grant identity %s", cycleKey => {
    const value = { ...supply, source: [{ bucket: "supply_reward", units: 1, cycleKey }] };
    expect(acceptedAskCostSchema.parse(value)).toEqual(value);
  });

  it.each([null, "", "2026-12", "included:42", "free:42", "supply:", "supply:0", "supply:-1", "supply:01", "supply:1.0", "supply:1.5", "supply:1e3", "supply:+1", "supply: 1", "supply:1 ", " supply:1", "supply:1\n", `supply:${Number.MAX_SAFE_INTEGER + 1}`, "supply:999999999999999999999999999999"])("refuses noncanonical source-cycle %s", cycleKey => {
    expect(acceptedAskCostSchema.safeParse({ ...supply, source: [{ bucket: "supply_reward", units: 1, cycleKey }] }).success).toBe(false);
  });

  it("binds confirmation to both source and grant, even when counts match", () => {
    const cost = acceptedAskCostSchema.parse(supply);
    expect(sameAcceptedAskCost(cost, acceptedAskCostSchema.parse(JSON.parse(JSON.stringify(cost))))).toBe(true);
    expect(sameAcceptedAskCost(cost, { ...cost, source: [{ bucket: "supply_reward", units: 1, cycleKey: "supply:43" }] })).toBe(false);
    expect(sameAcceptedAskCost(cost, { ...cost, source: [{ bucket: "free", units: 1, cycleKey: "supply:42" }] })).toBe(false);
    expect(sameAcceptedAskCost(cost, { ...cost, source: [{ bucket: "purchased", units: 1, cycleKey: null }] })).toBe(false);
  });

  it("retains the accepted wire shape; ledger creditGrantId is not a public cost field", () => {
    expect(acceptedAskCostSchema.safeParse({ ...supply, creditGrantId: 42 }).success).toBe(false);
    expect(acceptedAskCostSchema.safeParse({ ...supply, source: [{ ...supply.source[0], creditGrantId: 42 }] }).success).toBe(false);
  });

  it("keeps a single-request allocation rather than accepting grant-sized counts", () => {
    for (const units of [-1, 0, 2, 3, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(acceptedAskCostSchema.safeParse({ ...supply, units }).success).toBe(false);
      expect(acceptedAskCostSchema.safeParse({ ...supply, source: [{ bucket: "supply_reward", units, cycleKey: "supply:42" }] }).success).toBe(false);
    }
    expect(acceptedAskCostSchema.safeParse({ ...supply, source: [...supply.source, ...supply.source] }).success).toBe(false);
    expect(acceptedAskCostSchema.safeParse({ ...supply, source: [] }).success).toBe(false);
  });
});

describe("legacy accepted allocation compatibility", () => {
  it.each(REFERRAL_LEVELS)("retains every old source and waiting allocation at %s", band => {
    for (const bucket of ["included", "free"] as const) {
      for (const cycleKey of ["cycle-one", "2026-12", "a".repeat(128), " "]) {
        const cost = { units: 1, band, source: [{ bucket, units: 1, cycleKey }] };
        expect(acceptedAskCostSchema.parse(cost)).toEqual(cost);
      }
      for (const cycleKey of [null, "", "a".repeat(129)]) {
        expect(acceptedAskCostSchema.safeParse({ units: 1, band, source: [{ bucket, units: 1, cycleKey }] }).success).toBe(false);
      }
    }
    const purchased = { units: 1, band, source: [{ bucket: "purchased", units: 1, cycleKey: null }] };
    expect(acceptedAskCostSchema.parse(purchased)).toEqual(purchased);
    expect(acceptedAskCostSchema.parse({ units: 0, band, source: [] })).toEqual({ units: 0, band, source: [] });
  });
});
