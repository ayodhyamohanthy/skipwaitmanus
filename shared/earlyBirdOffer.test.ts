import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CLAIM_OFFER_HREF,
  EARLY_BIRD_COPY,
  EARLY_BIRD_OFFER_ENABLED,
  shouldShowClaimOffer,
} from "./earlyBirdOffer";
import {
  FREE_REFERRALS_PER_MONTH,
  planFamilyEntry,
  type PlanFamilyEntry,
  type PlanFamilyId,
} from "./planFamily";

describe("early bird offer contract (D-474)", () => {
  it("starts dark and links only to the existing plans entry point", () => {
    expect(EARLY_BIRD_OFFER_ENABLED).toBe(false);
    expect(CLAIM_OFFER_HREF).toBe("/plans?offer=early-bird");
  });

  it("shares the approved claim label, pricing label, badges and rate line", () => {
    expect(EARLY_BIRD_COPY.claim).toBe("Claim offer");
    expect(EARLY_BIRD_COPY.pricingLabel).toBe("BETA · Early bird pricing");
    expect(EARLY_BIRD_COPY.cardBadge).toBe("Beta early bird");
    expect(EARLY_BIRD_COPY.featuredCardBadge).toBe("Beta early bird · Most popular");
    expect(EARLY_BIRD_COPY.rateLine).toBe("Beta early bird rate — locked while active");
  });

  it("describes total founding caps, a continuous-membership lock and the separate monthly allowance", () => {
    const early = planFamilyEntry("early_to_mid");
    const mid = planFamilyEntry("mid_to_senior");
    expect(EARLY_BIRD_COPY.offerSummary).toContain(
      `first ${early.foundingCap} ${early.label} and ${mid.foundingCap} ${mid.label} members`,
    );
    expect(EARLY_BIRD_COPY.priceLockLine).toContain("while your membership stays continuously active");
    expect(EARLY_BIRD_COPY.offerSummary).toContain(EARLY_BIRD_COPY.priceLockLine);
    expect(EARLY_BIRD_COPY.offerSummary).toContain(`${FREE_REFERRALS_PER_MONTH} free referral requests`);
    expect(EARLY_BIRD_COPY.offerSummary).toContain("each month");
  });

  it("quotes no prices, current availability, lifetime promises or manufactured urgency", () => {
    const copy = Object.values(EARLY_BIRD_COPY).join(" ");
    expect(copy).not.toMatch(/\p{Sc}|\b(?:INR|USD)\b/u);
    expect(copy).not.toMatch(/\b(?:live|on sale|remaining|spots? left|for life|lifetime|forever|countdown|hurry|act fast|discount|guaranteed|priority)\b/i);
    expect(copy).not.toMatch(/\b(?:asks?|credits?)\b/i);
  });

  it("documents the source-controlled switch without adding a deployment variable", () => {
    const template = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    expect(template).toMatch(/^# .*EARLY_BIRD_OFFER_ENABLED=false.*shared\/earlyBirdOffer\.ts/m);
    expect(template).not.toMatch(/^\s*EARLY_BIRD_OFFER_ENABLED\s*=/m);
  });

  it("reads alternate configured caps, labels and allowance instead of hardcoding them", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => {
      const actual = await importOriginal<typeof import("./planFamily")>();
      const overrides: Partial<Record<PlanFamilyId, Pick<PlanFamilyEntry, "label" | "foundingCap">>> = {
        early_to_mid: { label: "Senior to Executive", foundingCap: 17 },
        mid_to_senior: { label: "Early to Mid", foundingCap: 29 },
      };
      return {
        ...actual,
        FREE_REFERRALS_PER_MONTH: 7,
        planFamilyEntry: (id: PlanFamilyId): PlanFamilyEntry => ({
          ...actual.planFamilyEntry(id),
          ...overrides[id],
        }),
      };
    });
    try {
      const { EARLY_BIRD_COPY: alternate } = await import("./earlyBirdOffer");
      expect(alternate.offerSummary).toContain("first 17 Senior to Executive and 29 Early to Mid members");
      expect(alternate.offerSummary).toContain("7 free referral requests");
      expect(alternate.offerSummary).toContain(alternate.priceLockLine);
    } finally {
      vi.doUnmock("./planFamily");
      vi.resetModules();
    }
  });
});

// Every combination: enabled, referrer surface, plans route, active paid plan, visible.
const visibilityCases: ReadonlyArray<readonly [boolean, boolean, boolean, boolean, boolean]> = [
  [false, false, false, false, false],
  [false, false, false, true, false],
  [false, false, true, false, false],
  [false, false, true, true, false],
  [false, true, false, false, false],
  [false, true, false, true, false],
  [false, true, true, false, false],
  [false, true, true, true, false],
  [true, false, false, false, true],
  [true, false, false, true, false],
  [true, false, true, false, false],
  [true, false, true, true, false],
  [true, true, false, false, false],
  [true, true, false, true, false],
  [true, true, true, false, false],
  [true, true, true, true, false],
];

describe("claim offer visibility", () => {
  it.each(visibilityCases)(
    "enabled=%s referrer=%s plans=%s paid=%s → visible=%s",
    (enabled, onReferrerSurface, onPlansRoute, hasActivePaidPlan, visible) => {
      expect(shouldShowClaimOffer({ enabled, onReferrerSurface, onPlansRoute, hasActivePaidPlan })).toBe(visible);
    },
  );
});
