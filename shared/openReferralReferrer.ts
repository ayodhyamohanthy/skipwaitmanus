import { z } from "zod";
import { companySlugSchema } from "./companies";
import {
  OPEN_REFERRAL_LIMITS, openReferralCardSchema, openReferralCardsSchema, openReferralInterestSchema,
} from "./openToReferrals";

export const OPEN_REFERRAL_CARDS_PATH = "/api/open-referrals/referrer/cards";
export const OPEN_REFERRAL_ROLES_PATH = "/api/open-referrals/referrer/roles";
export const OPEN_REFERRAL_INTEREST_PATH = "/api/open-referrals/referrer/interests";

/** Viewer and company always come from the verified work-email session. */
export const openReferralCardsQuerySchema = z.strictObject({
  cursor: openReferralCardsSchema.shape.nextCursor.unwrap().optional(),
});
export type OpenReferralCardsQuery = z.infer<typeof openReferralCardsQuerySchema>;

export const openReferralReferrerCardsSchema = z.strictObject({
  companySlug: companySlugSchema,
  companyName: z.string().trim().min(1).max(255),
  cards: openReferralCardsSchema.shape.cards,
  nextCursor: openReferralCardsSchema.shape.nextCursor,
});
export type OpenReferralReferrerCards = z.infer<typeof openReferralReferrerCardsSchema>;

const pageSchema = z.number().int().nonnegative();
/** Search all open roles at the viewer's company, never a coarse card's targets. */
export const openReferralRolesQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  page: z.string().regex(/^(0|[1-9]\d{0,6})$/).transform(Number)
    .pipe(pageSchema.max(1_000_000)).optional(),
});
export type OpenReferralRolesQuery = z.infer<typeof openReferralRolesQuerySchema>;

const targetRoleSchema = openReferralCardSchema.options[1].shape.targetRole;
export const openReferralReferrerRolesSchema = z.strictObject({
  companySlug: companySlugSchema,
  roles: z.array(targetRoleSchema).max(50)
    .refine(roles => new Set(roles.map(role => role.catalogJobId)).size === roles.length, "Choose each role once"),
  page: pageSchema,
  hasMore: z.boolean(),
});
export type OpenReferralReferrerRoles = z.infer<typeof openReferralReferrerRolesSchema>;

/** Immutable creation receipt: exact retries remain valid after grant or interest expiry. */
export const openReferralInterestReceiptSchema = z.strictObject({
  interestRef: openReferralInterestSchema.shape.interestRef,
  createdAt: openReferralInterestSchema.shape.createdAt,
  expiresAt: openReferralInterestSchema.shape.expiresAt,
}).superRefine((receipt, context) => {
  const duration = Date.parse(receipt.expiresAt) - Date.parse(receipt.createdAt);
  if (!Number.isFinite(duration) || duration !== OPEN_REFERRAL_LIMITS.interestDays * 86_400_000) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Interest closes 14 days after creation" });
  }
}).readonly();
export type OpenReferralInterestReceipt = z.infer<typeof openReferralInterestReceiptSchema>;
