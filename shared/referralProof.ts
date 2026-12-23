// REFERRAL-proof-link (D-556, D-558, D-569): shared contracts for the employer-checkable
// proof that an external referral is real. A proof link is created only with both sides'
// consent (referrer and seeker), is revocable at once by either side and expires after
// 90 days. Only these facts may ever leave SkipWait: the company, the role, the verified
// employee marker and the referral timestamp. Never a name, email, message or outcome.
import { z } from "zod";

export const REFERRAL_PROOF_TTL_DAYS = 90;
export const REFERRAL_PROOF_TTL_MS = REFERRAL_PROOF_TTL_DAYS * 24 * 60 * 60 * 1000;
export const REFERRAL_PROOF_TOKEN_BYTES = 32;
export const REFERRAL_PROOF_PUBLIC_PER_MINUTE = 60;
export const REFERRAL_PROOF_MAX_ITEMS = 100;
export const REFERRAL_PROOF_LIST_PATH = "/api/referral-proof";
export const REFERRAL_PROOF_PUBLIC_PREFIX = "/api/referral-proofs";
export const REFERRAL_PROOF_PAGE_PATH = "/referral-proof";
export const REFERRAL_PROOF_PUBLIC_PAGE_PREFIX = "/proof";
export const REFERRAL_PROOF_ORIGIN = "https://skipwait.me";

const tokenBody = "[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]";
/** 32 random bytes as unpadded base64url: the last two encoding bits are always zero. */
export const referralProofTokenSchema = z.string().regex(new RegExp(`^${tokenBody}$`));
export const referralProofUrlSchema = z.string().regex(new RegExp(`^https://skipwait\\.me/proof/${tokenBody}$`));
export const referralProofOperationIdSchema = z.string().uuid().regex(/^[a-f0-9-]{36}$/);
export const referralProofUtcTimestampSchema = z.string()
  .regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Invalid UTC timestamp");

const signedIdSchema = z.number().int().min(1).max(2_147_483_647);
const unsafeLabelPattern = new RegExp("[<>\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]", "u");
const safeLabelSchema = z.string().min(1).max(200)
  .refine(value => value === value.trim(), "Use a trimmed label")
  .refine(value => !unsafeLabelPattern.test(value), "Use a plain-text label")
  .refine(value => !/(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|[^\s@]+@[^\s@]+\.[^\s@]+)/i.test(value), "Do not publish an address");

export const REFERRAL_PROOF_STATES = ["awaiting_consent", "active", "revoked", "expired"] as const;
export const referralProofStateSchema = z.enum(REFERRAL_PROOF_STATES);
export type ReferralProofState = z.infer<typeof referralProofStateSchema>;
export const referralProofRoleSchema = z.enum(["seeker", "referrer"]);
export type ReferralProofRole = z.infer<typeof referralProofRoleSchema>;
export const referralProofStageSchema = z.enum(["accepted", "referred"]);
export type ReferralProofStage = z.infer<typeof referralProofStageSchema>;

/** The only public facts of a verified referral; no person, request id, token or outcome. */
export const referralProofPublicSchema = z.strictObject({
  state: z.literal("verified"),
  companyName: safeLabelSchema,
  roleTitle: safeLabelSchema,
  verifiedEmployee: z.literal(true),
  referralStage: referralProofStageSchema,
  referralAt: referralProofUtcTimestampSchema,
});
export type ReferralProofPublic = z.infer<typeof referralProofPublicSchema>;

export const referralProofLinkViewSchema = z.strictObject({
  id: signedIdSchema,
  state: referralProofStateSchema,
  createdAt: referralProofUtcTimestampSchema,
  expiresAt: referralProofUtcTimestampSchema,
  youConsented: z.boolean(),
  otherConsented: z.boolean(),
  url: referralProofUrlSchema.nullable(),
});
export type ReferralProofLinkView = z.infer<typeof referralProofLinkViewSchema>;

export const referralProofListItemSchema = z.strictObject({
  requestId: signedIdSchema,
  companyName: safeLabelSchema,
  roleTitle: safeLabelSchema,
  referralStage: referralProofStageSchema,
  referralAt: referralProofUtcTimestampSchema,
  yourRole: referralProofRoleSchema,
  link: referralProofLinkViewSchema.nullable(),
});
export type ReferralProofListItem = z.infer<typeof referralProofListItemSchema>;

export const referralProofListResponseSchema = z.strictObject({
  items: z.array(referralProofListItemSchema).max(REFERRAL_PROOF_MAX_ITEMS),
});
export type ReferralProofListResponse = z.infer<typeof referralProofListResponseSchema>;

export const referralProofCreateInputSchema = z.strictObject({
  requestId: signedIdSchema,
  operationId: referralProofOperationIdSchema,
});
export type ReferralProofCreateInput = z.infer<typeof referralProofCreateInputSchema>;

export const referralProofCreateResponseSchema = z.strictObject({
  state: z.enum(["created", "existing"]),
  link: referralProofLinkViewSchema,
});
export type ReferralProofCreateResponse = z.infer<typeof referralProofCreateResponseSchema>;

export const referralProofConsentInputSchema = z.strictObject({});
export const referralProofConsentResponseSchema = z.strictObject({ link: referralProofLinkViewSchema });
export type ReferralProofConsentResponse = z.infer<typeof referralProofConsentResponseSchema>;

export const referralProofRevokeInputSchema = z.strictObject({});
export const referralProofRevokeResponseSchema = z.strictObject({ revoked: z.boolean() });
export type ReferralProofRevokeResponse = z.infer<typeof referralProofRevokeResponseSchema>;

export const referralProofErrors = [
  "not_available", "invalid_input", "sign_in_required", "link_active", "link_inactive",
  "rate_limited", "temporarily_unavailable",
] as const;
export const referralProofErrorSchema = z.strictObject({ error: z.enum(referralProofErrors) });
export type ReferralProofError = z.infer<typeof referralProofErrorSchema>;

/** Row parser only; SQL uniqueness, locking and current eligibility are separate. */
export const referralProofStoredLinkSchema = z.strictObject({
  id: signedIdSchema,
  requestId: signedIdSchema,
  companyId: signedIdSchema,
  companyName: safeLabelSchema,
  roleTitle: safeLabelSchema,
  referralStage: referralProofStageSchema,
  referralAt: referralProofUtcTimestampSchema,
  seekerCanonicalPersonId: signedIdSchema,
  referrerCanonicalPersonId: signedIdSchema,
  createdByCanonicalPersonId: signedIdSchema,
  operationId: referralProofOperationIdSchema,
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  liveRequestKey: z.string().max(64).nullable(),
  state: referralProofStateSchema,
  seekerConsentAt: referralProofUtcTimestampSchema.nullable(),
  referrerConsentAt: referralProofUtcTimestampSchema.nullable(),
  createdAt: referralProofUtcTimestampSchema,
  expiresAt: referralProofUtcTimestampSchema,
  revokedAt: referralProofUtcTimestampSchema.nullable(),
}).superRefine((row, ctx) => {
  if (Date.parse(row.expiresAt) - Date.parse(row.createdAt) !== REFERRAL_PROOF_TTL_MS) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Proof link lifetime must be 90 days" });
  }
  if (row.seekerCanonicalPersonId === row.referrerCanonicalPersonId) {
    ctx.addIssue({ code: "custom", path: ["referrerCanonicalPersonId"], message: "Seeker and referrer must be different people" });
  }
  if (row.createdByCanonicalPersonId !== row.seekerCanonicalPersonId && row.createdByCanonicalPersonId !== row.referrerCanonicalPersonId) {
    ctx.addIssue({ code: "custom", path: ["createdByCanonicalPersonId"], message: "Creator must be a participant" });
  }
  const both = row.seekerConsentAt !== null && row.referrerConsentAt !== null;
  const exactlyOne = (row.seekerConsentAt !== null) !== (row.referrerConsentAt !== null);
  const consentsAfterCreation = [row.seekerConsentAt, row.referrerConsentAt]
    .every(value => value === null || Date.parse(value) >= Date.parse(row.createdAt));
  if (!consentsAfterCreation || Date.parse(row.referralAt) > Date.parse(row.createdAt)) {
    ctx.addIssue({ code: "custom", path: ["createdAt"], message: "Invalid proof-link timestamps" });
  }
  const liveKey = `proof:${row.requestId}`;
  const coherent = row.state === "awaiting_consent"
    ? row.liveRequestKey === liveKey && row.revokedAt === null && exactlyOne
    : row.state === "active"
      ? row.liveRequestKey === liveKey && row.revokedAt === null && both
      : row.liveRequestKey === null && (row.state === "revoked"
        ? row.revokedAt !== null && Date.parse(row.revokedAt) >= Date.parse(row.createdAt)
        : row.revokedAt === null);
  if (!coherent) ctx.addIssue({ code: "custom", message: "Invalid proof-link lifecycle" });
});
export type ReferralProofStoredLink = z.infer<typeof referralProofStoredLinkSchema>;

/** The unique live-link key held while a link is awaiting consent or active; NULL once it ends. */
export function referralProofLiveRequestKey(requestId: number): string {
  return `proof:${signedIdSchema.parse(requestId)}`;
}

/** Current state with the wall clock applied: an awaiting or active link past its expiry is expired. */
export function referralProofEffectiveState(
  row: Pick<ReferralProofStoredLink, "state" | "expiresAt">,
  nowMs: number,
): ReferralProofState {
  if ((row.state === "awaiting_consent" || row.state === "active") && Date.parse(row.expiresAt) <= nowMs) return "expired";
  return row.state;
}

/** Which side of the proof the given canonical person is, or null when they are not a participant. */
export function referralProofRoleForPerson(
  row: Pick<ReferralProofStoredLink, "seekerCanonicalPersonId" | "referrerCanonicalPersonId">,
  personId: number,
): ReferralProofRole | null {
  if (personId === row.seekerCanonicalPersonId) return "seeker";
  if (personId === row.referrerCanonicalPersonId) return "referrer";
  return null;
}

/** Whether this side has already recorded consent on the link. */
export function referralProofConsentForRole(row: Pick<ReferralProofStoredLink, "seekerConsentAt" | "referrerConsentAt">, role: ReferralProofRole): boolean {
  return role === "seeker" ? row.seekerConsentAt !== null : row.referrerConsentAt !== null;
}

/** The web address for a derived token; the token itself is never stored. */
export function referralProofUrl(token: string): string {
  return `${REFERRAL_PROOF_ORIGIN}/proof/${referralProofTokenSchema.parse(token)}`;
}
