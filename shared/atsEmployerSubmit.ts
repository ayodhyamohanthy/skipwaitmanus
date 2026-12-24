import { z } from "zod";

/**
 * Employer-authorized ATS submission contracts (D-179, D-553 (3b); packet docs/plans/ATS-employer-submit.md,
 * row ATS-EMPLOYER-contracts). Pure schemas and truthful copy only: no route, network call, credential or money
 * path. ATS_EMPLOYER_SUBMIT_ENABLED is on since ATS-EMPLOYER-release; false is the one-line rollback at every row.
 *
 * Only Greenhouse and Ashby document a referral attributed to the referring employee (see the capability matrix).
 * Lever and Workable expose a source tag only and are never labeled an attributed referral.
 */
export const ATS_EMPLOYER_SUBMIT_ENABLED = true;
export const ATS_EMPLOYER_PROVIDERS = ["greenhouse", "ashby", "lever", "workable"] as const;
export const atsEmployerProviderSchema = z.enum(ATS_EMPLOYER_PROVIDERS);
export type AtsEmployerProvider = z.infer<typeof atsEmployerProviderSchema>;
export const ATS_EMPLOYER_ATTRIBUTED_PROVIDERS = ["greenhouse", "ashby"] as const;
export const atsEmployerAttributedProviderSchema = z.enum(ATS_EMPLOYER_ATTRIBUTED_PROVIDERS);
export type AtsEmployerAttributedProvider = z.infer<typeof atsEmployerAttributedProviderSchema>;
export const ATS_EMPLOYER_SOURCE_TAG_PROVIDERS = ["lever", "workable"] as const;
export const atsEmployerSourceTagProviderSchema = z.enum(ATS_EMPLOYER_SOURCE_TAG_PROVIDERS);
export type AtsEmployerSourceTagProvider = z.infer<typeof atsEmployerSourceTagProviderSchema>;
export const atsEmployerCapabilitySchema = z.enum(["attributed_referral", "source_tag_only"]);
export type AtsEmployerCapability = z.infer<typeof atsEmployerCapabilitySchema>;

const GREENHOUSE_REQUIRED_SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
] as const;
const ASHBY_REQUIRED_SCOPES = ["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"] as const;
export const ATS_EMPLOYER_SCOPES = [...GREENHOUSE_REQUIRED_SCOPES, "harvest:referrers:create", ...ASHBY_REQUIRED_SCOPES] as const;
export const atsEmployerScopeSchema = z.enum(ATS_EMPLOYER_SCOPES);
export type AtsEmployerScope = z.infer<typeof atsEmployerScopeSchema>;

export type AtsEmployerCapabilityEntry = {
  readonly provider: AtsEmployerProvider;
  readonly displayName: string;
  readonly capability: AtsEmployerCapability;
  readonly requiredScopes: readonly AtsEmployerScope[];
  readonly optionalScopes: readonly AtsEmployerScope[];
  readonly documentedPath: string;
};

/** Current official-doc capability matrix (packet §2, read 2026-12-18); scopes are the minimum each adapter needs. */
export const ATS_EMPLOYER_CAPABILITIES = {
  greenhouse: {
    provider: "greenhouse", displayName: "Greenhouse", capability: "attributed_referral",
    requiredScopes: GREENHOUSE_REQUIRED_SCOPES, optionalScopes: ["harvest:referrers:create"] as const,
    documentedPath: "Harvest v3 POST /v3/candidates or POST /v3/applications with referrer_id",
  },
  ashby: {
    provider: "ashby", displayName: "Ashby", capability: "attributed_referral",
    requiredScopes: ASHBY_REQUIRED_SCOPES, optionalScopes: [] as const,
    documentedPath: "POST https://api.ashbyhq.com/referral.create with creditedToUserId",
  },
  lever: {
    provider: "lever", displayName: "Lever", capability: "source_tag_only",
    requiredScopes: [] as const, optionalScopes: [] as const,
    documentedPath: "POST /opportunities with origin: referred and sources or POST /postings/:posting/apply with source; no documented referral-create endpoint",
  },
  workable: {
    provider: "workable", displayName: "Workable", capability: "source_tag_only",
    requiredScopes: [] as const, optionalScopes: [] as const,
    documentedPath: "POST jobs/{shortcode}/candidates with sourced and domain source; no documented referral create",
  },
} as const satisfies Record<AtsEmployerProvider, AtsEmployerCapabilityEntry>;

/** True only for the providers whose current API records the referring employee on the referral. */
export function atsEmployerSupportsAttributedReferral(provider: AtsEmployerProvider): boolean {
  return ATS_EMPLOYER_CAPABILITIES[provider].capability === "attributed_referral";
}

const domainSchema = z.string().min(3).max(253).toLowerCase()
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
// Preserve the local part: plus/dot removal or case folding could match another mailbox.
const emailSchema = z.email().max(254).transform(value => {
  const at = value.lastIndexOf("@");
  return value.slice(0, at + 1) + value.slice(at + 1).toLowerCase();
});
const timestampSchema = z.iso.datetime({ offset: false });
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const dbIdSchema = z.number().int().positive().max(2_147_483_647);
const externalIdSchema = z.string().trim().min(1).max(200);
const companyNameSchema = z.string().trim().min(1).max(160);
const customIssue = (ctx: { addIssue: (issue: { code: "custom"; path: (string | number)[]; message: string }) => void }, path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

export const atsEmployerConnectionStatusSchema = z.enum(["active", "needs_reauth", "scope_missing", "revoked"]);
export type AtsEmployerConnectionStatus = z.infer<typeof atsEmployerConnectionStatusSchema>;

/** Employer-side consent: who connected the workspace (verified work email at the company domain), when, under which agreement. */
export const atsEmployerConnectionConsentSchema = z.strictObject({
  connectedByEmail: emailSchema,
  agreedAt: timestampSchema,
  agreementVersion: z.string().trim().min(1).max(80),
});
export type AtsEmployerConnectionConsent = z.infer<typeof atsEmployerConnectionConsentSchema>;

export const atsEmployerConnectionSchema = z.strictObject({
  provider: atsEmployerProviderSchema,
  workspaceId: externalIdSchema,
  companyDomain: domainSchema,
  scopes: z.array(atsEmployerScopeSchema).max(20),
  consent: atsEmployerConnectionConsentSchema,
  status: atsEmployerConnectionStatusSchema,
  lastVerifiedAt: timestampSchema,
  credentialRef: externalIdSchema.nullable(),
}).superRefine((connection, ctx) => {
  const capability = ATS_EMPLOYER_CAPABILITIES[connection.provider];
  const allowed = new Set<AtsEmployerScope>([...capability.requiredScopes, ...capability.optionalScopes]);
  if (new Set(connection.scopes).size !== connection.scopes.length) customIssue(ctx, ["scopes"], "scopes must not repeat");
  for (const scope of connection.scopes) {
    if (!allowed.has(scope)) customIssue(ctx, ["scopes"], `scope ${scope} is not allowed for ${connection.provider}`);
  }
  if (connection.status === "active") {
    for (const scope of capability.requiredScopes) {
      if (!connection.scopes.includes(scope)) customIssue(ctx, ["scopes"], `active connection requires ${scope}`);
    }
  }
  if (connection.status === "revoked" && connection.credentialRef !== null) customIssue(ctx, ["credentialRef"], "a revoked connection keeps no stored credential");
  if (connection.status !== "revoked" && connection.credentialRef === null) customIssue(ctx, ["credentialRef"], "the connection needs an opaque credential reference");
  const email = connection.consent.connectedByEmail;
  const emailDomain = email.slice(email.lastIndexOf("@") + 1);
  if (emailDomain !== connection.companyDomain && !emailDomain.endsWith(`.${connection.companyDomain}`)) customIssue(ctx, ["consent", "connectedByEmail"], "the connecting work email must belong to the company domain");
});
export type AtsEmployerConnection = z.infer<typeof atsEmployerConnectionSchema>;

/** The only candidate fields a submission may carry; EEO/demographic answers, salary and other requests stay out. */
export const ATS_EMPLOYER_CONSENT_FIELDS = ["full_name", "email", "phone", "resume", "note"] as const;
export const atsEmployerConsentFieldSchema = z.enum(ATS_EMPLOYER_CONSENT_FIELDS);
export type AtsEmployerConsentField = z.infer<typeof atsEmployerConsentFieldSchema>;

/**
 * Two-sided consent per submission: the referrer's explicit send action and the seeker's approval of the exact
 * fields sent, bound to one digest. Neither side silently consents; a withdrawn consent cannot be used.
 */
export const atsEmployerSubmissionConsentSchema = z.strictObject({
  referrerActionAt: timestampSchema,
  seekerApprovedAt: timestampSchema,
  approvedFields: z.array(atsEmployerConsentFieldSchema).min(1).max(ATS_EMPLOYER_CONSENT_FIELDS.length),
  fieldsDigest: digestSchema,
  seekerWithdrawnAt: timestampSchema.nullable(),
}).superRefine((consent, ctx) => {
  if (new Set(consent.approvedFields).size !== consent.approvedFields.length) {
    customIssue(ctx, ["approvedFields"], "approved fields must not repeat");
  }
  for (const required of ["full_name", "email"] as const) {
    if (!consent.approvedFields.includes(required)) customIssue(ctx, ["approvedFields"], `approved fields must include ${required}`);
  }
  if (consent.seekerWithdrawnAt !== null && Date.parse(consent.seekerWithdrawnAt) < Date.parse(consent.seekerApprovedAt)) {
    customIssue(ctx, ["seekerWithdrawnAt"], "withdrawal cannot precede the seeker's approval");
  }
});
export type AtsEmployerSubmissionConsent = z.infer<typeof atsEmployerSubmissionConsentSchema>;

/** True while the seeker has approved and not withdrawn; a submission never runs on a withdrawn consent. */
export function atsEmployerConsentIsActive(consent: AtsEmployerSubmissionConsent): boolean {
  return consent.seekerWithdrawnAt === null;
}

/** Closed failure codes from packet §6 and the pre-flight checks; never a free-form provider string. */
export const atsEmployerSubmitErrorCodeSchema = z.enum([
  "auth_expired", "connection_not_active", "duplicate_application", "form_field_missing",
  "job_closed", "job_company_mismatch", "job_not_found", "permission_denied",
  "provider_unavailable", "provider_unsupported", "rate_limited", "referrer_not_matched",
  "request_not_accepted", "scope_missing", "seeker_consent_missing", "validation_failed",
]);
export type AtsEmployerSubmitErrorCode = z.infer<typeof atsEmployerSubmitErrorCodeSchema>;

export const ATS_EMPLOYER_SUBMISSION_STATES = ["queued", "sending", "sent", "failed", "needs_reauth", "reconcile_pending"] as const;
export const atsEmployerSubmissionStateSchema = z.enum(ATS_EMPLOYER_SUBMISSION_STATES);
export type AtsEmployerSubmissionState = z.infer<typeof atsEmployerSubmissionStateSchema>;

/**
 * Minimal persisted receipt (packet §5): provider ids, idempotency and field digests, closed state and timestamps.
 * It never holds a resume, form payload, token or candidate email. A sent state requires the provider's
 * application or referral id after it acknowledged the attributed referral.
 */
export const atsEmployerSubmissionReceiptSchema = z.strictObject({
  requestId: dbIdSchema,
  connectionId: dbIdSchema,
  provider: atsEmployerProviderSchema,
  atsJobId: externalIdSchema,
  atsCandidateId: externalIdSchema.nullable(),
  atsApplicationId: externalIdSchema.nullable(),
  atsReferralId: externalIdSchema.nullable(),
  idempotencyKeyHash: digestSchema,
  fieldsDigest: digestSchema,
  state: atsEmployerSubmissionStateSchema,
  errorCode: atsEmployerSubmitErrorCodeSchema.nullable(),
  attemptCount: z.number().int().min(0),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  sentAt: timestampSchema.nullable(),
}).superRefine((receipt, ctx) => {
  if (!atsEmployerSupportsAttributedReferral(receipt.provider)) {
    customIssue(ctx, ["provider"], "only Greenhouse and Ashby record an attributed referral");
  }
  if (Date.parse(receipt.updatedAt) < Date.parse(receipt.createdAt)) customIssue(ctx, ["updatedAt"], "updatedAt cannot precede createdAt");
  if (receipt.state === "sent") {
    if (receipt.errorCode !== null) customIssue(ctx, ["errorCode"], "a sent receipt carries no error code");
    if (receipt.sentAt === null) customIssue(ctx, ["sentAt"], "a sent receipt requires sentAt");
    if (receipt.atsApplicationId === null && receipt.atsReferralId === null) {
      customIssue(ctx, ["atsApplicationId"], "a sent receipt requires the provider's application or referral id");
    }
  } else {
    if (receipt.sentAt !== null) customIssue(ctx, ["sentAt"], "only a sent receipt carries sentAt");
    if (receipt.state === "failed" && receipt.errorCode === null) customIssue(ctx, ["errorCode"], "a failed receipt requires a closed error code");
    if ((receipt.state === "queued" || receipt.state === "sending") && receipt.errorCode !== null) {
      customIssue(ctx, ["errorCode"], "queued and sending receipts carry no error code");
    }
  }
  if (receipt.sentAt !== null) {
    const sentAt = Date.parse(receipt.sentAt);
    if (sentAt < Date.parse(receipt.createdAt) || sentAt > Date.parse(receipt.updatedAt)) {
      customIssue(ctx, ["sentAt"], "sentAt must fall between createdAt and updatedAt");
    }
  }
});
export type AtsEmployerSubmissionReceipt = z.infer<typeof atsEmployerSubmissionReceiptSchema>;

/**
 * Truth-label facts (packet §4, §7). `sent_to_ats` exists only for Greenhouse/Ashby; Lever and Workable are
 * `source_tag_only` and never carry a referral-sent label. `reported_by_referrer` stays distinct from ATS-sent
 * (D-179). Timestamps are carried for the UI to format; the copy helper keeps the claim unchanged.
 */
export const atsEmployerTruthLabelSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("not_connected"), companyName: companyNameSchema }),
  z.strictObject({ state: z.literal("unsupported_provider"), companyName: companyNameSchema, provider: atsEmployerSourceTagProviderSchema }),
  z.strictObject({ state: z.literal("referrer_not_matched"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema }),
  z.strictObject({ state: z.literal("awaiting_seeker_consent"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema }),
  z.strictObject({ state: z.literal("ready_to_send"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema, seekerFirstName: z.string().trim().min(1).max(80) }),
  z.strictObject({ state: z.literal("sending"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema }),
  z.strictObject({ state: z.literal("sent_to_ats"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema, sentAt: timestampSchema, providerReference: externalIdSchema.nullable() }),
  z.strictObject({ state: z.literal("failed"), companyName: companyNameSchema, provider: atsEmployerProviderSchema, errorCode: atsEmployerSubmitErrorCodeSchema }),
  z.strictObject({ state: z.literal("reconcile_pending"), companyName: companyNameSchema, provider: atsEmployerAttributedProviderSchema }),
  z.strictObject({ state: z.literal("reported_by_referrer"), companyName: companyNameSchema }),
]);
export type AtsEmployerTruthLabel = z.infer<typeof atsEmployerTruthLabelSchema>;

export type AtsEmployerTruthCopy = { readonly referrer: string | null; readonly seeker: string | null };

const FAILURE_COPY: Record<AtsEmployerSubmitErrorCode, string> = {
  auth_expired: "We couldn't confirm the connection. {company} needs to reconnect {provider}.",
  connection_not_active: "We couldn't confirm the connection. {company} needs to reconnect {provider}.",
  scope_missing: "We couldn't confirm the connection. {company} needs to reconnect {provider} with the required permissions.",
  permission_denied: "We couldn't confirm the connection. {company} needs to reconnect {provider} with the required permissions.",
  job_closed: "{provider} didn't accept this referral: the job is no longer open.",
  job_not_found: "{provider} didn't accept this referral: the job is no longer open.",
  job_company_mismatch: "This job does not belong to {company}'s {provider} connection. Mark it as referred yourself and apply through {company}'s careers site.",
  form_field_missing: "We couldn't send this referral: a required detail didn't match {provider}'s form. Check the preview and try again.",
  validation_failed: "We couldn't send this referral: a required detail didn't match {provider}'s form. Check the preview and try again.",
  rate_limited: "{provider} is busy right now. We'll retry safely.",
  provider_unavailable: "Something went wrong on {provider}'s side; we'll retry safely.",
  duplicate_application: "{provider} already has an application for this job.",
  provider_unsupported: "{company}'s {provider} connection cannot record an attributed referral. Mark it as referred yourself and apply through {company}'s careers site.",
  referrer_not_matched: "We couldn't confirm your employee record at {company} in {provider}. Mark it as referred yourself and apply through {company}'s careers site.",
  seeker_consent_missing: "The seeker has not allowed sending this referral yet.",
  request_not_accepted: "This request is not active, so it can't be sent to {provider}.",
};

/** Plain-language truthful copy for a closed truth label; null where that audience has nothing to show yet. */
export function atsEmployerTruthLabels(label: AtsEmployerTruthLabel): AtsEmployerTruthCopy {
  const company = label.companyName;
  const providerName = (provider: AtsEmployerProvider) => ATS_EMPLOYER_CAPABILITIES[provider].displayName;
  switch (label.state) {
    case "not_connected":
      return { referrer: `${company} has not connected an ATS here yet.`, seeker: null };
    case "unsupported_provider":
      return { referrer: `${company}'s ${providerName(label.provider)} connection cannot record an attributed referral. Mark it as referred yourself and apply through ${company}'s careers site.`, seeker: null };
    case "referrer_not_matched":
      return { referrer: `We couldn't confirm your employee record at ${company} in ${providerName(label.provider)}. Mark it as referred yourself and apply through ${company}'s careers site.`, seeker: null };
    case "awaiting_seeker_consent":
      return { referrer: null, seeker: `Your referrer can send your application into ${company}'s ${providerName(label.provider)} as their referral. You choose whether to share these fields.` };
    case "ready_to_send":
      return { referrer: `Send ${label.seekerFirstName} to ${company}'s ${providerName(label.provider)} as your referral`, seeker: null };
    case "sending":
      return { referrer: `Sending to ${providerName(label.provider)}…`, seeker: null };
    case "sent_to_ats": {
      const provider = providerName(label.provider);
      const reference = label.providerReference ? ` (reference ${label.providerReference})` : "";
      return {
        referrer: `Sent to ${company}'s ${provider} as your referral${reference}`,
        seeker: `Your referrer sent your application to ${company}'s ${provider} as their referral`,
      };
    }
    case "failed":
      return {
        referrer: FAILURE_COPY[label.errorCode].replaceAll("{company}", company).replaceAll("{provider}", providerName(label.provider)),
        seeker: null,
      };
    case "reconcile_pending":
      return { referrer: `We're checking this submission with ${providerName(label.provider)}.`, seeker: null };
    case "reported_by_referrer":
      return {
        referrer: `Reported by you — not confirmed by ${company}'s system`,
        seeker: `Your referrer reported submitting your referral — not confirmed by ${company}'s system.`,
      };
  }
}
