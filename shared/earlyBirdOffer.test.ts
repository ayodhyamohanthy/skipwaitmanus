import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAIM_OFFER_HREF,
  EARLY_BIRD_OFFER_COPY,
  EARLY_BIRD_OFFER_ENABLED,
  shouldShowClaimOffer,
  type ClaimOfferVisibility,
} from "./earlyBirdOffer";
import {
  FREE_ALLOWANCE_NO_CARRY_FORWARD,
  FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD,
  FREE_REFERRALS_PER_MONTH,
  PLAN_FAMILY,
} from "./planFamily";

const eligibleVisitor: ClaimOfferVisibility = {
  enabled: true,
  onReferrerSurface: false,
  onPlansRoute: false,
  hasActivePaidPlan: false,
};
const flagNames: readonly (keyof ClaimOfferVisibility)[] = [
  "enabled", "onReferrerSurface", "onPlansRoute", "hasActivePaidPlan",
];

afterEach(() => {
  vi.doUnmock("./planFamily");
  vi.resetModules();
});

describe("early bird offer visibility", () => {
  it("is switched on for release and links only to the existing plan comparison", () => {
    expect(EARLY_BIRD_OFFER_ENABLED).toBe(true);
    expect(CLAIM_OFFER_HREF).toBe("/plans?offer=early-bird");
    expect(shouldShowClaimOffer({ ...eligibleVisitor, enabled: EARLY_BIRD_OFFER_ENABLED })).toBe(true);
  });

  const truthTable = Array.from({ length: 16 }, (_, mask) => ({
    enabled: Boolean(mask & 8),
    onReferrerSurface: Boolean(mask & 4),
    onPlansRoute: Boolean(mask & 2),
    hasActivePaidPlan: Boolean(mask & 1),
    expected: mask === 8,
  }));
  it.each(truthTable)("requires eligible explicit booleans: %j", ({ expected, ...input }) => {
    expect(shouldShowClaimOffer(input)).toBe(expected);
  });

  it.each(flagNames)("suppresses when %s is missing", field => {
    const partial = Object.fromEntries(Object.entries(eligibleVisitor).filter(([key]) => key !== field));
    expect(Reflect.apply(shouldShowClaimOffer, undefined, [partial])).toBe(false);
  });

  it.each(flagNames)("suppresses every nonboolean value for %s", field => {
    for (const value of [undefined, null, "true", "false", "", 0, 1, [], {}, () => false]) {
      expect(Reflect.apply(shouldShowClaimOffer, undefined, [{ ...eligibleVisitor, [field]: value }])).toBe(false);
    }
  });

  it.each([undefined, null, false, true, 0, 1, "eligible", [], {}])("suppresses malformed input %j", input => {
    expect(Reflect.apply(shouldShowClaimOffer, undefined, [input])).toBe(false);
  });

  it("suppresses a call without an input", () => {
    expect(Reflect.apply(shouldShowClaimOffer, undefined, [])).toBe(false);
  });
});

describe("truthful catalog-derived early bird copy", () => {
  it("uses neutral labels and keeps the copy immutable", () => {
    expect(EARLY_BIRD_OFFER_COPY.heading).toBe("BETA · Early bird pricing");
    expect(EARLY_BIRD_OFFER_COPY.cardBadge).toBe("Beta early bird");
    expect(Object.isFrozen(EARLY_BIRD_OFFER_COPY)).toBe(true);
    for (const text of Object.values(EARLY_BIRD_OFFER_COPY)) {
      expect(text).not.toMatch(/most popular|\blive\b|checkout available|spots? (?:left|remaining)|for life|regular price|guaranteed referral|referrer reward|[₹$]/i);
    }
  });

  it("describes total issued-membership caps, never current availability", () => {
    for (const entry of PLAN_FAMILY) {
      expect(EARLY_BIRD_OFFER_COPY.summary).toContain(`${entry.label}: ${entry.foundingCap} founding memberships`);
      if (entry.byApplication) {
        expect(EARLY_BIRD_OFFER_COPY.summary).toContain(`${entry.foundingCap} founding memberships (by application)`);
      }
    }
    expect(EARLY_BIRD_OFFER_COPY.summary).toMatch(/memberships ever issued/);
    expect(EARLY_BIRD_OFFER_COPY.summary).toMatch(/not places remaining/);
    expect(EARLY_BIRD_OFFER_COPY.summary).toMatch(/not recycled/);
  });

  it("limits the base monthly rate lock to continuously active membership and names lapse", () => {
    expect(EARLY_BIRD_OFFER_COPY.rateLock).toMatch(/base monthly rate.*locked only while.*continuously active/i);
    expect(EARLY_BIRD_OFFER_COPY.rateLock).toMatch(/lapse ends.*rate lock/i);
  });

  it("qualifies the catalog's monthly allowance at every level", () => {
    expect(EARLY_BIRD_OFFER_COPY.freeAllowance).toContain("First referral request free, no card.");
    // FIRST-REQUEST-FREE: the sentence is shared now, so the clause is the shared one and follows the same switch.
    expect(EARLY_BIRD_OFFER_COPY.freeAllowance).toContain("a month with a verified card");
    expect(EARLY_BIRD_OFFER_COPY.freeAllowance.includes("no carry-forward")).toBe(FREE_ALLOWANCE_NO_CARRY_FORWARD);
    expect(EARLY_BIRD_OFFER_COPY.summary).toContain(EARLY_BIRD_OFFER_COPY.freeAllowance);
  });

  it("follows altered catalog labels, caps, application flags and allowance rather than duplicating facts", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => {
      const actual = await importOriginal<typeof import("./planFamily")>();
      return {
        ...actual,
        PLAN_FAMILY: actual.PLAN_FAMILY.map((entry, index) => ({
          ...entry,
          label: `Fixture ${entry.label}`,
          foundingCap: 17 + index,
          byApplication: entry.id === "early_to_mid",
        })),
        FREE_REFERRALS_PER_MONTH: 11,
        FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
        FREE_ALLOWANCE_NO_CARRY_FORWARD: false,
      };
    });
    const { EARLY_BIRD_OFFER_COPY: copy } = await import("./earlyBirdOffer");
    expect(copy.summary).toContain("Fixture Early to Mid: 17 founding memberships (by application)");
    expect(copy.summary).toContain("Fixture Mid to Senior: 18 founding memberships");
    expect(copy.summary).toContain("Fixture Senior to Executive: 19 founding memberships");
    expect(copy.summary).not.toContain("19 founding memberships (by application)");
    expect(copy.freeAllowance).toBe("First referral request free, no card.");
    expect(copy.summary).toContain(copy.freeAllowance);
  });
});

describe("documented source-controlled switch", () => {
  it("matches the example's true value and documents no environment override", () => {
    const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    expect(example.match(/^EARLY_BIRD_OFFER_ENABLED=(.*)$/m)?.[1]).toBe(String(EARLY_BIRD_OFFER_ENABLED));
    expect(example).toMatch(/# OFFER-early-bird-release[^\n]*source-controlled EARLY_BIRD_OFFER_ENABLED in shared\/earlyBirdOffer\.ts is true\.\r?\n# Not read from the environment and never forwarded to the Worker\/container; set the constant false to roll back\.\r?\nEARLY_BIRD_OFFER_ENABLED=true/);
    const source = readFileSync(new URL("./earlyBirdOffer.ts", import.meta.url), "utf8");
    expect(source).toMatch(/export const EARLY_BIRD_OFFER_ENABLED = true;/);
    expect(source).not.toMatch(/process\.env|import\.meta\.env/);
  });
});
