import { z } from "zod";
import { acceptedAskCostSchema } from "./acceptedAskCost";
import { ASK_NOTE_MAX_LENGTH } from "./askNote";
import { companySlugSchema } from "./companies";
import { jobFunctionSchema } from "./jobFunctions";
import { REFERRAL_LEVELS } from "./planFamily";

/** D-425, released by OPEN-release (D-497): on for every listed company; false is the one-line rollback. */
export const OPEN_TO_REFERRALS_ENABLED = true;
/** D-425 pilot allowlist, retired by OPEN-release (D-497): empty admits every listed company. */
export const OPEN_REFERRAL_PILOT_COMPANIES: readonly string[] = Object.freeze([]);
export const OPEN_REFERRAL_POLICY_VERSION = "open-referrals-v1";
export const OPEN_REFERRAL_LIMITS = Object.freeze({
  companies: 5, rolesPerCompany: 10, anonymity: 3, interestsPerWeek: 5, interestDays: 14,
});
export const OPEN_REFERRAL_SEEKER_INTERESTS_PATH = "/api/open-referrals/seeker/interests";
export const OPEN_REFERRAL_SEEKER_INBOX_LIMITS = Object.freeze({ interests: 100, resumes: 25 });
export const OPEN_REFERRAL_TABS = ["Interested in you", "Pending", "Shortlisted", "Closed"] as const;
export const OPEN_REFERRAL_EVENTS = [
  "open_referrals.consent_granted", "open_referrals.consent_revoked",
  "open_referrals.cards_viewed", "open_referrals.interest_created",
  "open_referrals.interest_accepted", "open_referrals.interest_closed",
  "open_referrals.request_created",
] as const;
export const openReferralEventSchema = z.strictObject({ name: z.enum(OPEN_REFERRAL_EVENTS) });
export type OpenReferralEvent = z.infer<typeof openReferralEventSchema>;

const idSchema = z.number().int().min(1).max(2_147_483_647);
const referenceSchema = z.uuid();
/** UUID validation prevents an opaque reference from introducing URL path segments. */
export function openReferralSeekerInterestDecisionPath(interestRef: string): string {
  const validatedInterestRef = referenceSchema.parse(interestRef);
  return `${OPEN_REFERRAL_SEEKER_INTERESTS_PATH}/${encodeURIComponent(validatedInterestRef)}/decision`;
}
const levelBandSchema = z.enum(REFERRAL_LEVELS);
const preferenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("remote") }),
  z.strictObject({ kind: z.literal("region"), countryCode: z.string().regex(/^[A-Z]{2}$/) }),
]);
export const openReferralProfileSchema = z.strictObject({
  jobFunction: jobFunctionSchema, levelBand: levelBandSchema, preference: preferenceSchema,
});
export type OpenReferralProfile = z.infer<typeof openReferralProfileSchema>;

export const openReferralTargetSchema = z.strictObject({
  companySlug: companySlugSchema,
  roleIds: z.array(idSchema).min(1).max(OPEN_REFERRAL_LIMITS.rolesPerCompany)
    .refine(ids => new Set(ids).size === ids.length, "Choose each role once"),
});
export type OpenReferralTarget = z.infer<typeof openReferralTargetSchema>;
const consentFields = {
  policyVersion: z.literal(OPEN_REFERRAL_POLICY_VERSION),
  source: z.enum(["after_request", "settings"]),
  idempotencyKey: referenceSchema,
};
/** No identity in the body: the signed-in canonical person owns grant and revoke. */
export const openReferralConsentInputSchema = z.discriminatedUnion("consent", [
  z.strictObject({
    ...consentFields, consent: z.literal(true), profile: openReferralProfileSchema,
    targets: z.array(openReferralTargetSchema).min(1).max(OPEN_REFERRAL_LIMITS.companies)
      .refine(targets => new Set(targets.map(target => target.companySlug)).size === targets.length, "Choose each company once"),
  }),
  z.strictObject({ ...consentFields, consent: z.literal(false) }),
]);
export type OpenReferralConsentInput = z.infer<typeof openReferralConsentInputSchema>;

const cardFields = {
  cardRef: referenceSchema, jobFunction: jobFunctionSchema, levelBand: levelBandSchema,
};
/** Title comes from the validated, open catalog row, never from seeker input. */
const targetRoleSchema = z.strictObject({ catalogJobId: idSchema, title: z.string().trim().min(1).max(300) });
/**
 * Compute k after consent, work-email, own-employer and block filtering.
 * Coarse cards omit region AND role. cardRef is random and bound to this
 * viewing referrer/company/consent, never a user id.
 */
export const openReferralCardSchema = z.discriminatedUnion("detail", [
  z.strictObject({ ...cardFields, detail: z.literal("coarse") }),
  z.strictObject({ ...cardFields, detail: z.literal("matched"), preference: preferenceSchema, targetRole: targetRoleSchema }),
]);
export type OpenReferralCard = z.infer<typeof openReferralCardSchema>;
export const openReferralCardsSchema = z.strictObject({
  cards: z.array(openReferralCardSchema).max(50)
    .refine(cards => new Set(cards.map(card => card.cardRef)).size === cards.length, "Card references must be unique"),
  nextCursor: z.string().min(3).max(2048).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).nullable(),
});
export type OpenReferralCards = z.infer<typeof openReferralCardsSchema>;

export const openReferralInterestInputSchema = z.strictObject({
  cardRef: referenceSchema, catalogJobId: idSchema, idempotencyKey: referenceSchema,
});
export type OpenReferralInterestInput = z.infer<typeof openReferralInterestInputSchema>;
/** Existing quote confirmation is mandatory; this creates no price or free path. */
export const openReferralDecisionInputSchema = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("accept"), idempotencyKey: referenceSchema, acceptedCost: acceptedAskCostSchema,
    attachmentIds: z.array(idSchema).min(1).max(3)
      .refine(ids => new Set(ids).size === ids.length, "Choose each attachment once"),
    personalPitch: z.string().trim().min(1).max(ASK_NOTE_MAX_LENGTH),
  }),
  z.strictObject({ decision: z.literal("decline"), idempotencyKey: referenceSchema }),
]);
export type OpenReferralDecisionInput = z.infer<typeof openReferralDecisionInputSchema>;

/** Seeker-owned inbox; referrers get no close reason. */
export const openReferralInterestSchema = z.strictObject({
  interestRef: referenceSchema, companySlug: companySlugSchema,
  /** Exact directory name from the server; never a slug or domain fallback. */
  companyName: z.string().trim().min(1).max(160), targetRole: targetRoleSchema,
  state: z.enum(["open", "accepted", "closed"]),
  createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), referralRequestId: idSchema.nullable(),
}).superRefine((interest, context) => {
  const duration = Date.parse(interest.expiresAt) - Date.parse(interest.createdAt);
  if (duration !== OPEN_REFERRAL_LIMITS.interestDays * 86_400_000) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Interest closes 14 days after creation" });
  }
  if ((interest.state === "accepted") !== (interest.referralRequestId !== null)) {
    context.addIssue({ code: "custom", path: ["referralRequestId"], message: "Only accepted interest has a referral request" });
  }
});
export type OpenReferralInterest = z.infer<typeof openReferralInterestSchema>;

/** Owned resume choices expose identifiers and display names only, never storage locations. */
export const openReferralOwnedResumeSchema = z.strictObject({
  id: idSchema, fileName: z.string().trim().min(1).max(255),
});
export type OpenReferralOwnedResume = z.infer<typeof openReferralOwnedResumeSchema>;

/** Seeker-only inbox payload; each list is bounded and resume storage keys stay server-side. */
export const openReferralSeekerInboxSchema = z.strictObject({
  interests: z.array(openReferralInterestSchema).max(OPEN_REFERRAL_SEEKER_INBOX_LIMITS.interests)
    .refine(interests => new Set(interests.map(interest => interest.interestRef)).size === interests.length, "Interest references must be unique"),
  resumes: z.array(openReferralOwnedResumeSchema).max(OPEN_REFERRAL_SEEKER_INBOX_LIMITS.resumes)
    .refine(resumes => new Set(resumes.map(resume => resume.id)).size === resumes.length, "Resume identifiers must be unique"),
});
export type OpenReferralSeekerInbox = z.infer<typeof openReferralSeekerInboxSchema>;

/** Only accept returns a request; decline closes the interest without creating one. */
export const openReferralDecisionResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("accepted"), requestId: idSchema, replayed: z.boolean() }),
  z.strictObject({ state: z.literal("closed"), requestId: z.null() }),
]);
export type OpenReferralDecisionResult = z.infer<typeof openReferralDecisionResultSchema>;

/** UTC Monday date for a durable per-person weekly counter. */
export function openReferralWeekStart(now: Date): string {
  if (!Number.isFinite(now.getTime())) throw new Error("A valid clock is required");
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}
