// D-057 continuity v1. Structural contracts only: trusted services acquire proof and enforce current authority.
import { z } from "zod";
import { companyDomainSchema, companyIdentityFieldsSchema } from "./companies";
import { normalizeVerifiedEmail } from "./loginIdentity";
import { PASSWORD_MAX, passwordPolicyError, resetTokenSchema } from "./passwordAuth";

import { runtimeFlag } from "./runtimeFlag";

// The defaults stay off; the deployed Worker overrides each from its own variable, so one
// can reverse without the other.
export const REFERRER_CONTINUITY_ENABLED = runtimeFlag("REFERRER_CONTINUITY_ENABLED", false);
export const REFERRER_EMPLOYMENT_CHANGE_ENABLED = runtimeFlag("REFERRER_EMPLOYMENT_CHANGE_ENABLED", false);
export const CONTINUITY_INTENT_TTL_MS = 10 * 60 * 1000;
export const REFERRER_CONTINUITY_BASE_PATH = "/api/account/referrer-continuity";
export const REFERRER_CONTINUITY_PATHS = {
  state: REFERRER_CONTINUITY_BASE_PATH,
  personalPasswordStart: `${REFERRER_CONTINUITY_BASE_PATH}/personal/password/start`,
  personalPasswordConfirm: `${REFERRER_CONTINUITY_BASE_PATH}/personal/password/confirm`,
  personalGoogleStart: `${REFERRER_CONTINUITY_BASE_PATH}/personal/google/start`,
  personalConfirm: `${REFERRER_CONTINUITY_BASE_PATH}/personal/confirm`,
  employmentStart: `${REFERRER_CONTINUITY_BASE_PATH}/employment/start`,
  employmentConfirm: `${REFERRER_CONTINUITY_BASE_PATH}/employment/confirm`,
  gap: `${REFERRER_CONTINUITY_BASE_PATH}/gap`,
  cancel: `${REFERRER_CONTINUITY_BASE_PATH}/cancel`,
  operation: `${REFERRER_CONTINUITY_BASE_PATH}/operations/:operationId`,
} as const;
export const continuityVersionSchema = z.literal(1);
export const continuityOperationIdSchema = z.uuid().refine(value => value === value.toLowerCase(), "Use a canonical UUID");
export const continuityIntentIdSchema = continuityOperationIdSchema;
export const continuityDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const base64url = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export const continuityChallengeSchema = z.string().min(43).max(171).regex(/^[A-Za-z0-9_-]+$/).refine(value => {
  const remainder = value.length % 4;
  const last = base64url.indexOf(value.charAt(value.length - 1));
  return remainder !== 1 && (remainder === 0 || last % (remainder === 2 ? 16 : 4) === 0);
}, "Use canonical unpadded base64url (32–128 random bytes)");
// Same normalization as server/db.ts normalizeVerifiedEmail; never Gmail/dot/plus equivalence.
export const continuityEmailSchema = z.string().transform(normalizeVerifiedEmail)
  .pipe(z.email().max(320));
export const continuityTimeSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const employmentVersion = count.max(4_294_967_295);
const identityId = z.number().int().positive().max(2_147_483_647);
const workosUserId = z.string().min(1).max(255).regex(/^[A-Za-z0-9_-]+$/);
const fingerprint = z.string().regex(/^h:[a-f0-9]{64}$/);
const workEmail = continuityEmailSchema.refine(email => companyDomainSchema.safeParse(email.split("@")[1]).success, "Use a work email");

export const personalLoginStartSchema = z.strictObject({
  operationId: continuityOperationIdSchema, method: z.enum(["password", "google"]), email: continuityEmailSchema,
});
export const continuityIntentActionSchema = z.strictObject({ intentId: continuityIntentIdSchema });
export const personalPasswordConfirmSchema = z.strictObject({
  intentId: continuityIntentIdSchema, resetToken: resetTokenSchema,
  password: z.string().max(PASSWORD_MAX).refine(value => passwordPolicyError(value, value) === undefined, "Use the existing password policy"),
});
export const employmentChangeStartSchema = z.strictObject({
  operationId: continuityOperationIdSchema, email: workEmail, expectedEmploymentVersion: employmentVersion,
});
export const employmentChangeConfirmSchema = z.strictObject({ intentId: continuityIntentIdSchema, email: workEmail, code: z.string().length(6).regex(/^\d{6}$/) });
export const employmentGapSchema = z.strictObject({ operationId: continuityOperationIdSchema, expectedEmploymentVersion: employmentVersion });
export type PersonalLoginStart = z.infer<typeof personalLoginStartSchema>;
export type ContinuityIntentAction = z.infer<typeof continuityIntentActionSchema>;
export type PersonalPasswordConfirm = z.infer<typeof personalPasswordConfirmSchema>;
export type EmploymentChangeStart = z.infer<typeof employmentChangeStartSchema>;
export type EmploymentChangeConfirm = z.infer<typeof employmentChangeConfirmSchema>;
export type EmploymentGap = z.infer<typeof employmentGapSchema>;

/** Private aggregates, not referrer authorization. Unavailable history is an error, never a zero fallback. */
export const continuityStateSchema = z.strictObject({
  version: continuityVersionSchema, personalLogin: z.enum(["absent", "linked"]),
  employment: z.enum(["verified", "gap", "unverified"]), companyDomain: companyDomainSchema.max(255).nullable(),
  companyName: companyIdentityFieldsSchema.shape.companyName.nonoptional(),
  companyInitials: companyIdentityFieldsSchema.shape.companyInitials.nonoptional(),
  employmentVersion, canChangeEmployment: z.boolean(),
  history: z.strictObject({ acceptedCount: count, referredCount: count }),
}).superRefine((value, ctx) => {
  if ((value.employment === "verified" && value.companyDomain === null)
    || (value.employment !== "verified" && (value.companyDomain !== null || value.companyName !== null || value.companyInitials !== null))) {
    ctx.addIssue({ code: "custom", message: "Only verified current employment has company identity" });
  }
  if ((value.employment === "gap" || value.canChangeEmployment) && value.personalLogin !== "linked") {
    ctx.addIssue({ code: "custom", message: "A gap or employment change needs a usable personal login" });
  }
  if (value.history.referredCount > value.history.acceptedCount) ctx.addIssue({ code: "custom", message: "Referred history must be a subset of accepted history" });
});
export type ContinuityState = z.infer<typeof continuityStateSchema>;
export const employmentDispositionSchema = z.strictObject({
  releasedUnaccepted: count, reopenedAccepted: count, retainedReferred: count,
  revokedGrants: count, closedPosts: count, releasedAllocations: count, cancelledDispatches: count,
});
export type EmploymentDisposition = z.infer<typeof employmentDispositionSchema>;
export const continuityResultSchema = z.strictObject({
  version: continuityVersionSchema, kind: z.enum(["personal_linked", "employment_verified", "employment_gap"]), state: continuityStateSchema,
  disposition: employmentDispositionSchema.optional(), // Older v1 receipts remain readable; new employment writes include it.
}).superRefine((value, ctx) => {
  if ((value.kind === "personal_linked" && value.state.personalLogin !== "linked")
    || (value.kind === "employment_verified" && value.state.employment !== "verified")
    || (value.kind === "employment_gap" && value.state.employment !== "gap")) ctx.addIssue({ code: "custom", message: "Result contradicts its state" });
  if (value.kind === "personal_linked" && value.disposition !== undefined) ctx.addIssue({ code: "custom", message: "Personal linking has no employment disposition" });
});
export type ContinuityResult = z.infer<typeof continuityResultSchema>;
const operationFields = {
  version: continuityVersionSchema, operationId: continuityOperationIdSchema,
  intentId: continuityIntentIdSchema, expiresAt: continuityTimeSchema,
};
/** No provider subject, target email, credential, source binding or proof crosses this public boundary. */
export const continuityOperationResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({ ...operationFields, state: z.literal("pending") }),
  z.strictObject({ ...operationFields, state: z.literal("proven") }),
  z.strictObject({ ...operationFields, state: z.literal("committed"), result: continuityResultSchema }),
  z.strictObject({ ...operationFields, state: z.literal("cancelled") }),
  z.strictObject({ ...operationFields, state: z.literal("expired") }),
]);
export type ContinuityOperationResponse = z.infer<typeof continuityOperationResponseSchema>;
/** Personal start returns the operation plus, for Google only, the provider authorization URL. */
export const personalLoginStartResponseSchema = z.strictObject({
  response: continuityOperationResponseSchema,
  authorizationUrl: z.string().max(2048).url().nullable(),
});
export type PersonalLoginStartResponse = z.infer<typeof personalLoginStartResponseSchema>;
export function referrerContinuityOperationPath(operationId: string): string {
  return `${REFERRER_CONTINUITY_BASE_PATH}/operations/${continuityOperationIdSchema.parse(operationId)}`;
}
export const continuityRefusalSchema = z.enum([
  "not_available", "reauth_required", "session_mismatch", "proof_invalid", "proof_expired", "alias_conflict",
  "identity_review_required", "stale_employment", "personal_login_required", "active_referrals_require_policy", "rate_limited", "provider_unavailable",
]);
export type ContinuityRefusal = z.infer<typeof continuityRefusalSchema>;
export const continuityRefusalHttpStatus = {
  not_available: 404, reauth_required: 403, session_mismatch: 403, proof_invalid: 403, proof_expired: 403,
  alias_conflict: 409, identity_review_required: 409, stale_employment: 409, personal_login_required: 409,
  active_referrals_require_policy: 409, rate_limited: 429, provider_unavailable: 503,
} as const satisfies Readonly<Record<ContinuityRefusal, number>>;
export const continuityRefusalResponseSchema = z.strictObject({
  version: continuityVersionSchema, code: continuityRefusalSchema, retryAfterSeconds: count.positive().nullable(),
}).refine(value => (value.code === "rate_limited") === (value.retryAfterSeconds !== null), "Only rate limits require Retry-After seconds");
export type ContinuityRefusalResponse = z.infer<typeof continuityRefusalResponseSchema>;

// Internal persistence only. Services derive the active source from the selected credential/session, check
// actual scoped/global revocation and assertFreshInteractiveSession (15 min). Parsing is not attestation.
export const continuitySourceBindingSchema = z.strictObject({
  sourcePersonId: identityId, sourceUserId: identityId, sessionKeyDigest: continuityDigestSchema,
  sourceRevocationEpoch: count, expectedEmploymentVersion: employmentVersion,
});
export type ContinuitySourceBinding = z.infer<typeof continuitySourceBindingSchema>;
const proofFields = {
  version: continuityVersionSchema, intentId: continuityIntentIdSchema, operationId: continuityOperationIdSchema,
  source: continuitySourceBindingSchema, stateDigest: continuityDigestSchema, provedAt: continuityTimeSchema,
};
export const continuityProofReceiptSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...proofFields, kind: z.literal("google"), authenticationMethod: z.literal("GoogleOAuth"),
    workosUserId, email: continuityEmailSchema, emailVerified: z.literal(true), impersonated: z.literal(false),
  }),
  z.strictObject({
    ...proofFields, kind: z.literal("password"), workosUserId, email: continuityEmailSchema,
    emailVerified: z.literal(true), resetTokenDigest: continuityDigestSchema,
    setterWitness: z.strictObject({
      provider: z.literal("workos_password"), workosUserId, email: continuityEmailSchema, resetTokenDigest: continuityDigestSchema,
      inboxDelivered: z.literal(true), passwordSet: z.literal(true), setAt: continuityTimeSchema,
    }),
  }),
  z.strictObject({
    ...proofFields, kind: z.literal("work_email_otp"), purpose: z.literal("work_email_enrollment"),
    workEmailDomain: companyDomainSchema.max(255), workEmailFingerprint: fingerprint, receiptDigest: continuityDigestSchema,
  }),
  // Local safe-gap validation, not a credential or company-access grant.
  z.strictObject({ ...proofFields, kind: z.literal("gap"), personalLoginUsable: z.literal(true) }),
]).superRefine((value, ctx) => {
  if (value.kind !== "password") return;
  const witness = value.setterWitness;
  if (witness.workosUserId !== value.workosUserId || witness.email !== value.email
    || witness.resetTokenDigest !== value.resetTokenDigest || witness.setAt > value.provedAt) {
    ctx.addIssue({ code: "custom", message: "Inbox setter witness must match subject, email, reset digest and proof time" });
  }
});
export type ContinuityProofReceipt = z.infer<typeof continuityProofReceiptSchema>;
export const continuityTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("google"), email: continuityEmailSchema, expectedWorkosUserId: workosUserId.nullable() }),
  z.strictObject({ kind: z.literal("password"), email: continuityEmailSchema, expectedWorkosUserId: workosUserId.nullable(), resetTokenDigest: continuityDigestSchema.nullable() }),
  z.strictObject({ kind: z.literal("work_email_otp"), workEmailDomain: companyDomainSchema.max(255), workEmailFingerprint: fingerprint, receiptDigest: continuityDigestSchema.nullable() }),
  z.strictObject({ kind: z.literal("gap") }),
]).superRefine((target, ctx) => {
  if (target.kind === "password" && (target.expectedWorkosUserId === null) !== (target.resetTokenDigest === null)) {
    ctx.addIssue({ code: "custom", message: "Password setup pins must be paired" });
  }
});
export type ContinuityTarget = z.infer<typeof continuityTargetSchema>;
export const continuityIntentSchema = z.strictObject({
  ...operationFields, source: continuitySourceBindingSchema, target: continuityTargetSchema, stateDigest: continuityDigestSchema,
  createdAt: continuityTimeSchema, attempts: z.number().int().min(0).max(65_535),
  state: z.enum(["pending", "proven", "committed", "cancelled", "expired"]),
  proof: continuityProofReceiptSchema.nullable(), result: continuityResultSchema.nullable(),
  consumedAt: continuityTimeSchema.nullable(), cancelledAt: continuityTimeSchema.nullable(), expiredAt: continuityTimeSchema.nullable(),
}).superRefine((value, ctx) => {
  const { proof, result, target, source } = value;
  const reject = (message: string) => ctx.addIssue({ code: "custom", message });
  const withinIntent = (time: string) => time >= value.createdAt && time < value.expiresAt;
  if (Date.parse(value.expiresAt) - Date.parse(value.createdAt) !== CONTINUITY_INTENT_TTL_MS
    || source.sourceRevocationEpoch > Date.parse(value.createdAt)) reject("Invalid absolute expiry or revocation snapshot");
  if ((value.state === "pending" && proof !== null)
    || ((value.state === "proven" || value.state === "committed") && proof === null)
    || (value.state === "committed") !== (result !== null)
    || (value.state === "committed") !== (value.consumedAt !== null)
    || (value.state === "cancelled") !== (value.cancelledAt !== null)
    || (value.state === "expired") !== (value.expiredAt !== null)) reject("Intent state contradicts its receipts");
  if (proof) {
    if (proof.intentId !== value.intentId || proof.operationId !== value.operationId || proof.stateDigest !== value.stateDigest
      || proof.source.sourcePersonId !== source.sourcePersonId || proof.source.sourceUserId !== source.sourceUserId
      || proof.source.sessionKeyDigest !== source.sessionKeyDigest || proof.source.sourceRevocationEpoch !== source.sourceRevocationEpoch
      || proof.source.expectedEmploymentVersion !== source.expectedEmploymentVersion || !withinIntent(proof.provedAt)) {
      reject("Proof belongs to another source, ceremony or time");
    }
    switch (target.kind) {
      case "google":
        if (proof.kind !== "google" || proof.workosUserId !== target.expectedWorkosUserId || proof.email !== target.email) reject("Google target mismatch");
        break;
      case "password":
        if (proof.kind !== "password" || proof.workosUserId !== target.expectedWorkosUserId || proof.email !== target.email
          || proof.resetTokenDigest !== target.resetTokenDigest || !withinIntent(proof.setterWitness.setAt)) reject("Password target/setter mismatch");
        break;
      case "work_email_otp":
        if (proof.kind !== "work_email_otp" || proof.workEmailDomain !== target.workEmailDomain
          || proof.workEmailFingerprint !== target.workEmailFingerprint || proof.receiptDigest !== target.receiptDigest) reject("Enrollment target mismatch");
        break;
      case "gap":
        if (proof.kind !== "gap") reject("Gap requires usable-personal-login validation");
        break;
    }
  }
  if ((value.consumedAt !== null && (!withinIntent(value.consumedAt) || (proof !== null && value.consumedAt < proof.provedAt)))
    || (value.cancelledAt !== null && (!withinIntent(value.cancelledAt) || (proof !== null && value.cancelledAt < proof.provedAt)))
    || (value.expiredAt !== null && value.expiredAt < value.expiresAt)) reject("Invalid terminal time");
  if (result) {
    const personal = target.kind === "google" || target.kind === "password";
    const expectedKind = personal ? "personal_linked" : target.kind === "gap" ? "employment_gap" : "employment_verified";
    if (result.kind !== expectedKind || result.state.employmentVersion !== source.expectedEmploymentVersion + (personal ? 0 : 1)
      || (target.kind === "work_email_otp" && result.state.companyDomain !== target.workEmailDomain)) reject("Committed result target/version mismatch");
  }
});
export type ContinuityIntent = z.infer<typeof continuityIntentSchema>;
