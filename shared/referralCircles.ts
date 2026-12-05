import { z } from "zod";
import { companySlugSchema } from "./companies";

export const REFERRAL_CIRCLES_ENABLED = false;
export const REFERRAL_CIRCLE_KINDS = ["friends", "alumni", "cohort", "community", "layoff_pod"] as const;
export const REFERRAL_CIRCLE_MAX_MEMBERS = 500;
/** D-086/D-429 privacy floor, also required by D-476's circle k-anonymity gate. */
export const REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE = 3;

const circleIdSchema = z.number().int().min(1).max(2_147_483_647);
const idempotencyKeySchema = z.uuid();
const circleNameSchema = z.string().trim().min(1).max(80);
const inviteCodePattern = /^[A-Za-z0-9_-]{43}$/;

export const referralCircleKindSchema = z.enum(REFERRAL_CIRCLE_KINDS);
export type ReferralCircleKind = z.infer<typeof referralCircleKindSchema>;

export const referralCircleCreateInputSchema = z.strictObject({
  name: circleNameSchema,
  kind: referralCircleKindSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleCreateInput = z.infer<typeof referralCircleCreateInputSchema>;

/** 32 random bytes, base64url and unpadded. Only the hash is stored by the backend. */
export const referralCircleInviteCodeSchema = z.string().regex(inviteCodePattern);
export const referralCircleInvitePathSchema = z.string().regex(/^\/circles\/join\/[A-Za-z0-9_-]{43}$/);

export const referralCircleJoinInputSchema = z.strictObject({
  inviteCode: referralCircleInviteCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleJoinInput = z.infer<typeof referralCircleJoinInputSchema>;

/** Revocation is scoped to a circle the signed-in canonical person owns. */
export const referralCircleRevokeInviteInputSchema = z.strictObject({
  circleId: circleIdSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleRevokeInviteInput = z.infer<typeof referralCircleRevokeInviteInputSchema>;

/** A member's circle list never includes another member's identity or profile. */
export const referralCircleMembershipSchema = z.strictObject({
  circleId: circleIdSchema,
  name: circleNameSchema,
  kind: referralCircleKindSchema,
  role: z.enum(["owner", "member"]),
  joinedAt: z.iso.datetime(),
});
export type ReferralCircleMembership = z.infer<typeof referralCircleMembershipSchema>;

export const referralCircleCreateResponseSchema = z.strictObject({
  circle: referralCircleMembershipSchema,
  /** Bearer link; return only to an authorized circle member and keep revocable server-side. */
  invitePath: referralCircleInvitePathSchema,
});
export type ReferralCircleCreateResponse = z.infer<typeof referralCircleCreateResponseSchema>;

/** Counts are distinct canonical people after viewer-specific privacy exclusions. */
export const referralCircleAggregateCountSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }),
  z.strictObject({ state: z.literal("few") }),
  z.strictObject({
    state: z.literal("count"),
    people: z.number().int().min(REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE),
  }),
]);
export type ReferralCircleAggregateCount = z.infer<typeof referralCircleAggregateCountSchema>;

export const referralCircleCompanyAggregateSchema = z.strictObject({
  companySlug: companySlugSchema,
  companyName: z.string().trim().min(1).max(160),
  verifiedInsiders: referralCircleAggregateCountSchema,
  /** Distinct people with an open request, never the number or ids of their requests. */
  requestingPeople: referralCircleAggregateCountSchema,
});
export type ReferralCircleCompanyAggregate = z.infer<typeof referralCircleCompanyAggregateSchema>;

/**
 * Counts are viewer-scoped: the server deduplicates canonical people and applies
 * own-employer (D-414), block and suspension exclusions before applying the k=3 floor.
 */
export const referralCircleSummarySchema = z.strictObject({
  circle: referralCircleMembershipSchema,
  companies: z.array(referralCircleCompanyAggregateSchema)
    .refine(companies => new Set(companies.map(company => company.companySlug)).size === companies.length, "List each company once"),
});
export type ReferralCircleSummary = z.infer<typeof referralCircleSummarySchema>;

/** No member, seeker, request or document identity is accepted in aggregate responses. */
export const referralCircleSummariesResponseSchema = z.strictObject({
  circles: z.array(referralCircleSummarySchema),
});
export type ReferralCircleSummariesResponse = z.infer<typeof referralCircleSummariesResponseSchema>;

/** A seeker attaches one of their own circles; membership and consent are checked by the server. */
export const referralCircleTagInputSchema = z.strictObject({ circleId: circleIdSchema });
export type ReferralCircleTagInput = z.infer<typeof referralCircleTagInputSchema>;

/** Only the shared circle name crosses into an eligible referrer's request view. */
export const sharedCircleBadgeSchema = z.strictObject({ circleName: circleNameSchema });
export type SharedCircleBadge = z.infer<typeof sharedCircleBadgeSchema>;

/** Render no exact count below the distinct-person privacy floor. */
export function toReferralCircleAggregateCount(people: number): ReferralCircleAggregateCount {
  if (!Number.isSafeInteger(people) || people < 0) throw new RangeError("Circle aggregate people must be a nonnegative safe integer");
  if (people === 0) return { state: "none" };
  if (people < REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE) return { state: "few" };
  return { state: "count", people };
}
