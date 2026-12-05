import { FREE_REFERRALS_PER_MONTH, planFamilyEntry } from "./planFamily";

/** Source-controlled display switch; enable only in the dedicated release row. */
export const EARLY_BIRD_OFFER_ENABLED = false;

export const CLAIM_OFFER_HREF = "/plans?offer=early-bird";

const earlyToMid = planFamilyEntry("early_to_mid");
const midToSenior = planFamilyEntry("mid_to_senior");
const priceLockLine = "Your monthly rate stays locked while your membership stays continuously active.";

export const EARLY_BIRD_COPY = {
  claim: "Claim offer",
  pricingLabel: "BETA · Early bird pricing",
  cardBadge: "Beta early bird",
  featuredCardBadge: "Beta early bird · Most popular",
  rateLine: "Beta early bird rate — locked while active",
  priceLockLine,
  offerSummary: `Founding rates are limited to the first ${earlyToMid.foundingCap} ${earlyToMid.label} and ${midToSenior.foundingCap} ${midToSenior.label} members. ${priceLockLine} The ${FREE_REFERRALS_PER_MONTH} free referral requests available each month are separate from your plan.`,
} as const;

export type ClaimOfferVisibility = Readonly<{
  enabled: boolean;
  onReferrerSurface: boolean;
  onPlansRoute: boolean;
  hasActivePaidPlan: boolean;
}>;

/** Require the release switch and suppress the link where it is irrelevant or ineligible. */
export function shouldShowClaimOffer(input: ClaimOfferVisibility): boolean {
  return input.enabled && !input.onReferrerSurface && !input.onPlansRoute && !input.hasActivePaidPlan;
}
