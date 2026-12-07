import { describe, expect, it } from "vitest";
import { chargedReferralLine, quoteLine, sameSkippieQuote } from "./skippieSeekerCost";

describe("Skippy allocation labels", () => {
  it.each([
    ["included", "your included allowance", "cycle-one"],
    ["free", "your monthly free allowance", "2026-12"],
    ["supply_reward", "your supply rewards", "supply:42"],
    ["purchased", "your purchased referrals", null],
  ] as const)("names the supplied %s source in the quote and actual charge", (bucket, label, cycleKey) => {
    const acceptedCost = { units: 1, band: "mid", source: [{ bucket, units: 1, cycleKey }] } as const;
    const cost = { ...acceptedCost, source: [...acceptedCost.source] };
    expect(quoteLine({ level: 4, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost: cost })).toBe(`This referral request uses 1 Mid referral from ${label}. You have 3 available. Send it?`);
    expect(chargedReferralLine(cost)).toBe(`1 Mid referral was used from ${label}.`);
  });

  it("keeps waiting, unknown-charge and no-charge copy truthful", () => {
    expect(quoteLine({ level: 4, cost: 0, totalAvailable: 0, shortfall: 0, coverageStatus: "waiting_for_company_coverage", acceptedCost: { units: 0, band: "mid", source: [] } })).toBe("This referral request waits at no cost until a verified employee can see it. Nothing is used now. Send it?");
    expect(chargedReferralLine(undefined)).toBe("Track the request and your referral balance under My requests.");
    expect(chargedReferralLine({ units: 0, band: "mid", source: [] })).toBe("No referral was used.");
  });

  it("requires confirmation again when the reward grant or allocation source changes", () => {
    const acceptedCost = { units: 1, band: "mid", source: [{ bucket: "supply_reward", units: 1, cycleKey: "supply:42" }] } as const;
    const confirmed = { level: 4, cost: 1, totalAvailable: 3, shortfall: 0, acceptedCost: { ...acceptedCost, source: [...acceptedCost.source] } };
    expect(sameSkippieQuote(confirmed, confirmed)).toBe(true);
    expect(sameSkippieQuote(confirmed, { ...confirmed, acceptedCost: { units: 1, band: "mid", source: [{ bucket: "supply_reward", units: 1, cycleKey: "supply:43" }] } })).toBe(false);
    expect(sameSkippieQuote(confirmed, { ...confirmed, acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "supply:42" }] } })).toBe(false);
  });
});
