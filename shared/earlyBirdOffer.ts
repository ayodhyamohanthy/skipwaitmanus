import {
  FOUNDING_TERMS,
  FREE_ALLOWANCE_NO_CARRY_FORWARD,
  FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD,
  FREE_REFERRALS_PER_MONTH,
  PLAN_FAMILY,
} from "./planFamily";

/** Presentation only; on: shared/earlyBirdOffer.ts:10, EARLY_BIRD_OFFER_ENABLED = true (OFFER-early-bird-release, D-474), never checkout eligibility. Rollback: set false. */
export const EARLY_BIRD_OFFER_ENABLED = true;
export const CLAIM_OFFER_HREF = "/plans?offer=early-bird";

const freeAllowance = `${FREE_REFERRALS_PER_MONTH} free referrals every month at any level${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? ", with a verified card" : ""}${FREE_ALLOWANCE_NO_CARRY_FORWARD ? "; no carry-forward" : ""}.`;
const foundingCaps = PLAN_FAMILY.map(entry =>
  `${entry.label}: ${entry.foundingCap} founding memberships${entry.byApplication ? " (by application)" : ""}`,
).join("; ");
const capTerms = FOUNDING_TERMS.capsCumulative && !FOUNDING_TERMS.capsRecycle
  ? "Caps count memberships ever issued, not places remaining, and are not recycled."
  : "These are total membership caps, not places remaining.";

/** Static catalog facts, not live availability, sales status or an outcome promise. */
export const EARLY_BIRD_OFFER_COPY = Object.freeze({
  heading: "BETA · Early bird pricing",
  cardBadge: "Beta early bird",
  rateLock: FOUNDING_TERMS.basePriceLock === "continuously_active"
    ? "Your base monthly rate stays locked only while your membership remains continuously active. A lapse ends the rate lock."
    : "See the plan terms for rate-lock conditions.",
  summary: `${foundingCaps}. ${capTerms} ${freeAllowance}`,
  freeAllowance,
});

export type ClaimOfferVisibility = Readonly<{
  enabled: boolean;
  onReferrerSurface: boolean;
  onPlansRoute: boolean;
  hasActivePaidPlan: boolean;
}>;

/** Callers must suppress unresolved audience/subscription state, not assume eligibility. */
export function shouldShowClaimOffer(input: ClaimOfferVisibility): boolean {
  return input?.enabled === true
    && input?.onReferrerSurface === false
    && input?.onPlansRoute === false
    && input?.hasActivePaidPlan === false;
}
