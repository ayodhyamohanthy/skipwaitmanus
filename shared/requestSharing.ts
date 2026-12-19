import { z } from "zod";

/** Released by SHARE-waiting-request (D-427, D-497); setting it false is the one-line rollback. */
export const REQUEST_SHARING_ENABLED = true;
export const REQUEST_SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REQUEST_SHARE_WEEKLY_WINDOW_MS = REQUEST_SHARE_TTL_MS;
export const REQUEST_SHARE_WEEKLY_CAP = 5;
export const REQUEST_SHARE_TOKEN_BYTES = 32;
export const REQUEST_SHARE_PUBLIC_PER_MINUTE = 60;
export const REQUEST_SHARE_PUBLIC_MAX_ENTRIES = 5000;

const signedIdSchema = z.number().int().min(1).max(2147483647);
const shareIdSchema = z.number().int().min(1).max(4294967295);
export const requestShareOperationIdSchema = z.string().uuid().regex(/^[a-f0-9-]{36}$/);
const tokenBody = "[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]";
/** The last two encoding bits are zero for exactly 32 bytes. */
export const requestShareTokenSchema = z.string().regex(new RegExp(`^${tokenBody}$`));
export const requestShareUrlSchema = z.string().regex(new RegExp(`^https://skipwait\\.me/request-share/${tokenBody}$`));
export const requestShareReviewHrefSchema = z.string().regex(/^\/queue\?request=[1-9]\d{0,9}$/)
  .refine(value => Number(value.slice("/queue?request=".length)) <= 2147483647, "Invalid review target");
export const requestShareUtcTimestampSchema = z.string()
  .regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Invalid UTC timestamp");

const unsafeLabelPattern = new RegExp("[<>\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]", "u");
const safeLabelSchema = z.string().min(1).max(200)
  .refine(value => value === value.trim(), "Use a trimmed label")
  .refine(value => !unsafeLabelPattern.test(value), "Use a plain-text label")
  .refine(value => !/(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|[^\s@]+@[^\s@]+\.[^\s@]+)/i.test(value), "Do not publish an address");

const genericRoleTitles = new Set(["open referral request", "role from shared job link", "an open role"]);
const roleLabelSchema = safeLabelSchema.refine(value => !genericRoleTitles.has(value.toLowerCase()), "Use the explicit missing role");
const roleWitnessSchema = z.discriminatedUnion("source", [
  z.strictObject({ source: z.literal("catalog"), title: roleLabelSchema }),
  z.strictObject({ source: z.literal("presentation"), title: roleLabelSchema }),
  z.strictObject({ source: z.literal("missing") }),
]);

/** Internal trusted-source projection, never an authorization proof or a POST body. */
export const requestSharePublicationSchema = z.strictObject({
  companyName: safeLabelSchema,
  status: z.literal("pending"),
  visibility: z.enum(["waiting", "visible"]),
  kind: z.literal("company_request"),
  role: roleWitnessSchema,
});
export type RequestSharePublication = z.infer<typeof requestSharePublicationSchema>;

/** Only a safe, non-placeholder server-owned snapshot may become a public role label; anything else is the explicit fallback. */
export function requestShareRoleWitness(value: string | null | undefined): { source: "presentation"; title: string } | { source: "missing" } {
  if (value === null || value === undefined) return { source: "missing" };
  const parsed = roleLabelSchema.safeParse(value);
  return parsed.success ? { source: "presentation", title: parsed.data } : { source: "missing" };
}

export const requestShareFactsSchema = z.strictObject({ companyName: safeLabelSchema, roleTitle: safeLabelSchema });
export const requestSharePreparedPostSchema = z.strictObject({
  ...requestShareFactsSchema.shape,
  text: z.string().max(512),
}).refine(value => value.text === `Anyone at ${value.companyName} who can refer me for ${value.roleTitle}? I'm on SkipWait.`, "Prepared text must match the public facts");
export type RequestSharePreparedPost = z.infer<typeof requestSharePreparedPostSchema>;

export function prepareRequestShare(input: RequestSharePublication): RequestSharePreparedPost {
  const source = requestSharePublicationSchema.parse(input);
  const roleTitle = source.role.source === "missing" ? "an open role" : source.role.title;
  return {
    companyName: source.companyName,
    roleTitle,
    text: `Anyone at ${source.companyName} who can refer me for ${roleTitle}? I'm on SkipWait.`,
  };
}

export const requestSharePublicationDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export type RequestSharePublicationDigest = z.infer<typeof requestSharePublicationDigestSchema>;
/** The owner's exact server projection (D-507); the client echoes the digest on create and never computes it. */
export const requestSharePreviewSchema = requestSharePreparedPostSchema.safeExtend({ publicationDigest: requestSharePublicationDigestSchema });
export type RequestSharePreview = z.infer<typeof requestSharePreviewSchema>;
export const requestShareCreateInputSchema = z.strictObject({
  operationId: requestShareOperationIdSchema, publicationDigest: requestSharePublicationDigestSchema,
});
export type RequestShareCreateInput = z.infer<typeof requestShareCreateInputSchema>;
export const requestShareCreateResponseSchema = z.discriminatedUnion("state", [
  requestSharePreparedPostSchema.safeExtend({
    state: z.literal("created"), url: requestShareUrlSchema, expiresAt: requestShareUtcTimestampSchema,
  }),
  z.strictObject({ state: z.literal("already_created"), expiresAt: requestShareUtcTimestampSchema }),
]);
export type RequestShareCreateResponse = z.infer<typeof requestShareCreateResponseSchema>;

export const requestShareOwnerMetadataSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none"), expiresAt: z.null(), canCreate: z.boolean() }),
  z.strictObject({ state: z.literal("active"), expiresAt: requestShareUtcTimestampSchema, canCreate: z.literal(false), publicationCurrent: z.boolean() }),
  z.strictObject({ state: z.enum(["revoked", "expired"]), expiresAt: requestShareUtcTimestampSchema, canCreate: z.boolean() }),
]);
export type RequestShareOwnerMetadata = z.infer<typeof requestShareOwnerMetadataSchema>;
export const requestShareRevokeInputSchema = z.strictObject({});
export const requestShareRevokeResponseSchema = z.strictObject({ revoked: z.boolean() });
export const requestShareResolveInputSchema = z.strictObject({});

/** No request/actor IDs, private target, raw token, hash, note, file or eligibility. */
export const requestSharePublicSchema = z.strictObject({ state: z.literal("open"), ...requestShareFactsSchema.shape });
export type RequestSharePublic = z.infer<typeof requestSharePublicSchema>;
export const REQUEST_SHARE_RESOLVE_STATES = ["review", "waiting", "awaiting_reconfirm", "held", "not_available"] as const;
export const requestShareResolveResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("review"), nextHref: requestShareReviewHrefSchema }),
  z.strictObject({ state: z.enum(["waiting", "awaiting_reconfirm", "held", "not_available"]) }),
]);
export type RequestShareResolveResponse = z.infer<typeof requestShareResolveResponseSchema>;

export const requestShareErrorSchema = z.discriminatedUnion("error", [
  z.strictObject({ error: z.enum([
    "not_available", "not_shareable", "link_active", "invalid_input", "preview_changed", "sign_in_required",
    "work_email_code_required", "temporarily_unavailable", "rate_limited",
  ]) }),
  z.strictObject({ error: z.literal("weekly_link_cap"), nextSlotAt: requestShareUtcTimestampSchema }),
]);
export type RequestShareError = z.infer<typeof requestShareErrorSchema>;

/** The nullable unique-key value; not a delivery or BYOR reservation. */
export function requestShareActiveRequestKey(requestId: number): string {
  return `share:${signedIdSchema.parse(requestId)}`;
}

export const requestShareQuotaSchema = z.strictObject({
  canonicalPersonId: signedIdSchema, createdAt: requestShareUtcTimestampSchema,
});
export type RequestShareQuota = z.infer<typeof requestShareQuotaSchema>;

/** Row parser only. SQL uniqueness, locking and current authorization are separate. */
export const requestShareStoredLinkSchema = z.strictObject({
  id: shareIdSchema,
  requestId: signedIdSchema,
  canonicalPersonId: signedIdSchema,
  operationId: requestShareOperationIdSchema,
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  activeRequestKey: z.string().max(64).nullable(),
  state: z.enum(["active", "revoked", "expired"]),
  createdAt: requestShareUtcTimestampSchema,
  expiresAt: requestShareUtcTimestampSchema,
  revokedAt: requestShareUtcTimestampSchema.nullable(),
}).superRefine((row, ctx) => {
  if (Date.parse(row.expiresAt) - Date.parse(row.createdAt) !== REQUEST_SHARE_TTL_MS) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Link lifetime must be seven days" });
  }
  const coherent = row.state === "active"
    ? row.activeRequestKey === `share:${row.requestId}` && row.revokedAt === null
    : row.activeRequestKey === null && (row.state === "revoked"
      ? row.revokedAt !== null && Date.parse(row.revokedAt) >= Date.parse(row.createdAt)
      : row.revokedAt === null);
  if (!coherent) ctx.addIssue({ code: "custom", message: "Invalid link lifecycle" });
});
export type RequestShareStoredLink = z.infer<typeof requestShareStoredLinkSchema>;

/** D-507 publication receipt row parser; bound one-to-one to its link and compared on every read. */
export const requestShareStoredPublicationSchema = z.strictObject({
  linkId: shareIdSchema,
  companyId: signedIdSchema,
  publicationDigest: requestSharePublicationDigestSchema,
  createdAt: requestShareUtcTimestampSchema,
});
export type RequestShareStoredPublication = z.infer<typeof requestShareStoredPublicationSchema>;

/** Best-effort repeatable occurrences; never publication or unique conversion claims. */
export const requestShareActivitySchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("request_share.prepared"), resourceId: shareIdSchema, outcome: z.literal("created") }),
  z.strictObject({ action: z.literal("request_share.opened"), resourceId: shareIdSchema, outcome: z.literal("opened") }),
  z.strictObject({ action: z.literal("request_share.verified"), resourceId: shareIdSchema, outcome: z.literal("verified") }),
  z.strictObject({ action: z.literal("request_share.continued"), resourceId: shareIdSchema, outcome: z.enum(REQUEST_SHARE_RESOLVE_STATES) }),
]);
export type RequestShareActivity = z.infer<typeof requestShareActivitySchema>;
