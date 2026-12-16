import { z } from "zod";
import { companySlugSchema } from "./companies";
import {
  OPEN_REFERRAL_LIMITS, openReferralConsentInputSchema, openReferralProfileSchema,
  openReferralTargetSchema,
} from "./openToReferrals";

/** Preview takes the exact grant body; revocation never creates a preview. */
export const openReferralPreviewInputSchema = openReferralConsentInputSchema.options[0];
export type OpenReferralPreviewInput = z.infer<typeof openReferralPreviewInputSchema>;

export const openReferralSeekerStateSchema = z.discriminatedUnion("consent", [
  z.strictObject({ consent: z.literal(false) }),
  z.strictObject({
    consent: z.literal(true), profile: openReferralProfileSchema,
    targets: z.array(openReferralTargetSchema).min(1).max(OPEN_REFERRAL_LIMITS.companies)
      .refine(targets => new Set(targets.map(target => target.companySlug)).size === targets.length, "Choose each company once"),
  }),
]);
export type OpenReferralSeekerState = z.infer<typeof openReferralSeekerStateSchema>;

const idSchema = z.number().int().min(1).max(2_147_483_647);
const titleSchema = z.string().trim().min(1).max(300);
export const openReferralOptionsQuerySchema = z.strictObject({
  companySlug: companySlugSchema.optional(),
  page: z.string().regex(/^(0|[1-9]\d{0,6})$/).transform(Number).optional(),
});
export const openReferralOptionsSchema = z.strictObject({
  companies: z.array(z.strictObject({ slug: companySlugSchema, name: z.string().trim().min(1).max(255) })),
  roles: z.array(z.strictObject({ id: idSchema, title: titleSchema })).max(50),
  page: z.number().int().nonnegative(), hasMore: z.boolean(),
});
export type OpenReferralOptions = z.infer<typeof openReferralOptionsSchema>;

/** D-471 ceiling only: no viewer reference, variant, cohort or token. */
export const openReferralPreviewSchema = z.strictObject({
  cards: z.array(z.strictObject({
    companySlug: companySlugSchema, companyName: z.string().trim().min(1).max(255),
    profile: openReferralProfileSchema,
    targetRole: z.strictObject({ catalogJobId: idSchema, title: titleSchema }),
  })).max(OPEN_REFERRAL_LIMITS.companies * OPEN_REFERRAL_LIMITS.rolesPerCompany)
    .refine(cards => new Set(cards.map(card => `${card.companySlug}:${card.targetRole.catalogJobId}`)).size === cards.length, "Choose each company role once"),
});
export type OpenReferralPreview = z.infer<typeof openReferralPreviewSchema>;
