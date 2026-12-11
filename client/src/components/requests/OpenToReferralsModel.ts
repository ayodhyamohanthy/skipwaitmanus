import type { OpenReferralPreview, OpenReferralPreviewInput, OpenReferralSeekerState } from "@shared/openReferralSeeker";
import { openReferralConsentInputSchema, type OpenReferralConsentInput, type OpenReferralProfile, type OpenReferralTarget } from "@shared/openToReferrals";
import { isOpenReferralCountry } from "./OpenToReferralsCountries";

export function sameOpenReferralProfile(left: OpenReferralProfile, right: OpenReferralProfile): boolean {
  return left.jobFunction === right.jobFunction && left.levelBand === right.levelBand &&
    left.preference.kind === right.preference.kind && (left.preference.kind === "remote" ||
      (right.preference.kind === "region" && left.preference.countryCode === right.preference.countryCode));
}
const pairs = (targets: OpenReferralTarget[]) => targets.flatMap(target => target.roleIds.map(id => `${target.companySlug}:${id}`));
/** The transport permits an empty list. Consent requires every selected pair, exactly once. */
export function completeOpenReferralPreview(body: OpenReferralPreviewInput, preview: OpenReferralPreview): boolean {
  const expected = new Set(pairs(body.targets));
  if (!expected.size || preview.cards.length !== expected.size) return false;
  for (const card of preview.cards) {
    if (!sameOpenReferralProfile(body.profile, card.profile) || !expected.delete(`${card.companySlug}:${card.targetRole.catalogJobId}`)) return false;
  }
  return expected.size === 0;
}
export function matchingOpenReferralState(body: OpenReferralConsentInput, state: OpenReferralSeekerState): boolean {
  if (!body.consent) return !state.consent;
  if (!state.consent || !sameOpenReferralProfile(body.profile, state.profile)) return false;
  return pairs(body.targets).sort().join("|") === pairs(state.targets).sort().join("|");
}
export function openReferralSelectionBody(input: {
  source: OpenReferralConsentInput["source"]; idempotencyKey: string; policyVersion: string;
  jobFunction: string; levelBand: string; preference: string; targets: OpenReferralTarget[];
}): OpenReferralPreviewInput | null {
  if (input.preference !== "remote" && !isOpenReferralCountry(input.preference)) return null;
  const parsed = openReferralConsentInputSchema.safeParse({
    consent: true, source: input.source, idempotencyKey: input.idempotencyKey, policyVersion: input.policyVersion,
    profile: { jobFunction: input.jobFunction, levelBand: input.levelBand, preference: input.preference === "remote" ? { kind: "remote" } : { kind: "region", countryCode: input.preference } },
    targets: input.targets,
  });
  return parsed.success && parsed.data.consent ? parsed.data : null;
}
