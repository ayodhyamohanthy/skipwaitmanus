// QA-final-privacy (D-481, packet §2.1): pure contracts, archive checks and admin-reject gates for the
// manual Live QA privacy mode. The browser runner is scripts/live-qa-privacy.mjs.
//
// The mode acts only as the fixed D-393 demo seeker on https://skipwait.me at 1280 and 390:
// - reads or requests the seeker's personal-data export, waits for the hourly sweep, downloads the ZIP and
//   verifies it belongs only to that account;
// - checks the account-deletion confirm and plain received state. It NEVER submits an account-deletion request
//   unless a signed-in administrator can decline it: the demo account has no other way to resolve one, and
//   erasure completion is forbidden on a demo account. It never completes erasure.
// Nothing here logs, prints or persists a secret, email address, export body or archive text; summaries keep
// allowlisted booleans, counts, closed codes and timestamps only.
import { unzipSync } from "fflate";
import { z } from "zod";

export const CANONICAL_ORIGIN = "https://skipwait.me";
export const SEEKER_EMAIL = "seeker@reviewer.skipwait.me";
export const ADMIN_EMAIL = "admin@reviewer.skipwait.me";
export const SUMMARY_PATH = "live-qa/privacy/summary.json";
export const CAPTURE_DIR = "live-qa/privacy";
export const EXPORT_FORMAT = "skipwait.me-personal-data-export-v1";
export const EXPORT_MAX_BYTES = 10 * 1024 * 1024;
export const EXPORT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const EXPORT_POLL_INTERVAL_MS = 20_000;
export const EXPORT_POLL_TIMEOUT_MS = 75 * 60 * 1000;
export const ADMIN_PROBE_ID = 2_147_483_647;
export const DECLINE_RESOLUTION = "QA privacy check: the demo account must survive; declined without erasure.";

export const VIEWPORTS = Object.freeze([
  Object.freeze({ label: "desktop", width: 1280, height: 900 }),
  Object.freeze({ label: "phone", width: 390, height: 844 }),
]);
export const VIEWPORT_LABELS = Object.freeze(VIEWPORTS.map(viewport => viewport.label));
export const PHASES = Object.freeze(["export", "deletion", "admin"]);

export const EXPORT_SECTIONS = Object.freeze([
  "account", "profile", "referralRequests", "uploadedDocuments", "acceptedConversations",
  "publishedOpportunities", "creditWallets", "creditTransactions", "privacyRequests", "pushDevices",
  "accountPreferences", "notifications", "savedRoles", "jobAlerts", "askDrafts", "verifiedEmployers",
  "loginAliases", "companySuggestions", "userFeedback", "blocks", "safetyReports", "alertChannels",
  "consents", "outcomeReports", "circles", "drives", "requestSaves", "requestPasses", "agentGrants",
  "referrerRequests", "passkeys", "shareCards", "fastTrackLinks", "personalInvites", "requestShareLinks",
  "wallLink", "verifiedHistoryLinks", "referralProofLinks", "driveCoHosts", "openReferralInterests",
  "referrerSearchInterests", "preAcceptQuestions", "landedJourney", "userFollows", "exportRequests",
  "employmentHistory", "moderationAppeals", "subscriptionCancellationFeedback", "seekerLevels",
  "trustScoreSnapshots", "agentDrafts", "agentEvents", "assistantConnections", "developerApps",
  "askInviteLinks", "referralReviewDeliveries", "referrerReviewEmailLinks", "companyClaimChallenges",
  "referralDocumentAccessGrants", "referralAvailabilitySlots", "askWorkItems", "askOrigins", "askCosts",
  "personalReferralRewards", "companyCoverageRewards", "planCreditGrants", "promoCreditGrants",
  "bandedReferralBalances", "billingInvoices", "billingCustomers", "companyBonusReports",
]);
export const EXPORT_FILES = Object.freeze([...EXPORT_SECTIONS.map(section => `${section}.json`), "README.txt"]);

const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)), "invalid_timestamp");
const positiveId = z.number().int().positive();

export const exportSummarySchema = z.strictObject({
  id: positiveId,
  status: z.enum(["requested", "ready", "failed", "expired"]),
  requestedAt: timestamp.nullable(),
  readyAt: timestamp.nullable(),
  expiresAt: timestamp.nullable(),
  byteSize: z.number().int().nonnegative(),
  fileName: z.string().nullable(),
});
export const exportLatestResponseSchema = z.strictObject({ export: exportSummarySchema.nullable() });
export const exportRequestResponseSchema = z.strictObject({ id: positiveId, alreadyRequested: z.boolean().optional() });
export const exportCooldownResponseSchema = z.object({ error: z.string().optional(), retryAfterSeconds: z.number().optional(), id: positiveId.optional() });

const privacyRequestStatus = z.enum(["requested", "in_review", "completed", "declined"]);
export const privacyRequestSchema = z.strictObject({
  id: positiveId,
  kind: z.literal("erasure"),
  status: privacyRequestStatus,
  resolution: z.string().nullable().optional(),
  createdAt: timestamp.nullable().optional(),
  updatedAt: timestamp.nullable().optional(),
});
export const privacyRequestsResponseSchema = z.strictObject({ requests: z.array(privacyRequestSchema) });
export const erasureRequestResponseSchema = z.strictObject({
  request: z.strictObject({
    id: positiveId,
    kind: z.literal("erasure"),
    status: z.enum(["requested", "in_review"]),
    createdAt: timestamp.nullable().optional(),
    alreadyRequested: z.boolean(),
  }),
});
export const adminPrivacyRequestSchema = z.strictObject({
  id: positiveId,
  kind: z.literal("erasure"),
  status: privacyRequestStatus,
  source: z.string(),
  resolution: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  userId: positiveId,
  requesterName: z.string().nullable(),
  requesterEmail: z.string().nullable(),
  reviewedByUserId: positiveId.nullable(),
  reviewedAt: timestamp.nullable(),
});
export const adminPrivacyRequestsResponseSchema = z.strictObject({ requests: z.array(adminPrivacyRequestSchema) });
export const adminDeclineResponseSchema = z.strictObject({
  request: z.strictObject({ id: positiveId, status: z.literal("declined"), resolution: z.string().nullable().optional() }),
});
export const authMeSchema = z.object({ id: positiveId, email: z.string(), role: z.string().nullable().optional() });

export class PrivacyQaError extends Error {
  constructor(code) {
    super(code);
    this.name = "PrivacyQaError";
    this.code = code;
  }
}

export class PrivacyQaConfigError extends Error {
  constructor(missing = [], invalid = []) {
    super("Privacy QA configuration is incomplete");
    this.name = "PrivacyQaConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

/** Reads only the named workflow secrets; reports names, never values. */
export function privacyConfig(env = {}) {
  const missing = [];
  const invalid = [];
  const seeker = typeof env.REVIEWER_SEEKER_PASSWORD === "string" ? env.REVIEWER_SEEKER_PASSWORD : "";
  const admin = typeof env.REVIEWER_ADMIN_PASSWORD === "string" ? env.REVIEWER_ADMIN_PASSWORD : "";
  if (!seeker.trim()) missing.push("REVIEWER_SEEKER_PASSWORD");
  else if (seeker.length > 256 || /[\r\n]/.test(seeker)) invalid.push("REVIEWER_SEEKER_PASSWORD");
  if (admin && (admin.length > 256 || /[\r\n]/.test(admin))) invalid.push("REVIEWER_ADMIN_PASSWORD");
  if (missing.length || invalid.length) throw new PrivacyQaConfigError(missing, invalid);
  return { seekerPassword: seeker, adminPassword: admin || null, adminProvided: Boolean(admin) };
}

/** Replaces every supplied secret and every email-shaped string before text is printed or persisted. */
export function redactText(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of [...secrets].filter(value => typeof value === "string" && value.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }
  return out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
}

const normalizeEmail = value => (typeof value === "string" ? value.trim().toLowerCase() : "");
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

const ACCOUNT_FIELDS = Object.freeze(["id", "name", "email", "createdAt", "updatedAt"]);
const PROFILE_FIELDS = Object.freeze([
  "accountType", "headline", "location", "bio", "company", "workEmailDomain", "workEmailVerifiedAt",
  "currentTitle", "skills", "experience", "expertise", "createdAt", "updatedAt",
]);
const SECTION_FIELDS = Object.freeze({
  referralRequests: Object.freeze(["id", "status", "personalPitch", "referrerMessage", "createdAt", "updatedAt", "targetRoleUrl", "companyDomain"]),
  uploadedDocuments: Object.freeze(["id", "fileName", "mimeType", "fileSize", "createdAt", "downloadPath"]),
  acceptedConversations: Object.freeze(["id", "referralRequestId", "senderId", "recipientId", "body", "readAt", "createdAt"]),
  publishedOpportunities: Object.freeze(["id", "companyDomain", "kind", "roleTitle", "targetRoleUrl", "location", "compensation", "walkInAt", "walkInEndsAt", "isActive", "createdAt", "updatedAt"]),
  creditWallets: Object.freeze(["role", "balance", "monthlyCreditsRemaining", "monthlyAllowance", "monthlyCycleKey", "plan", "subscriptionStatus", "subscriptionCurrency", "subscriptionCurrentTermEnd", "updatedAt"]),
  creditTransactions: Object.freeze(["role", "tokenCount", "kind", "createdAt"]),
  privacyRequests: Object.freeze(["id", "kind", "status", "source", "resolution", "createdAt", "updatedAt"]),
  pushDevices: Object.freeze(["id", "state", "generation", "consentVersion", "consentedAt", "confirmedAt", "expiresAt", "timeZone", "quietStartMinute", "quietEndMinute", "createdAt", "updatedAt"]),
  accountPreferences: Object.freeze(["timeZone", "dateFormat", "language", "signupLanguage", "givingCardEnabled", "givingCardShowOnLink", "givingCardShowOnLinkedIn", "givingCardShowBesideName", "updatedAt"]),
  notifications: Object.freeze(["id", "category", "title", "body", "kind", "refId", "readAt", "createdAt"]),
  savedRoles: Object.freeze(["id", "jobId", "createdAt"]),
  askDrafts: Object.freeze(["id", "companySlug", "targetRoleUrl", "note", "createdAt", "updatedAt"]),
  verifiedEmployers: Object.freeze(["companyName", "emailDomain", "verifiedAt", "createdAt"]),
  loginAliases: Object.freeze(["provider", "normalizedVerifiedEmail", "verifiedAt", "createdAt", "retiredAt"]),
  companySuggestions: Object.freeze(["id", "companyName", "website", "jobFunction", "role", "status", "createdAt"]),
  userFeedback: Object.freeze(["id", "feedbackType", "description", "stepsToReproduce", "status", "createdAt", "updatedAt"]),
  blocks: Object.freeze(["blockedUserId", "reason", "createdAt"]),
  safetyReports: Object.freeze(["id", "reason", "details", "status", "createdAt", "updatedAt"]),
  alertChannels: Object.freeze(["channel", "isActive", "verifiedAt", "destinationHint"]),
  outcomeReports: Object.freeze(["requestId", "reporterRole", "value", "shareWithPartner", "includeInCompanyCounts", "createdAt"]),
  circles: Object.freeze(["circleId", "role", "joinedAt", "leftAt"]),
  drives: Object.freeze(["title", "companyDomain", "state", "createdAt", "roleTitle"]),
  requestSaves: Object.freeze(["referralRequestId", "createdAt"]),
  requestPasses: Object.freeze(["referralRequestId", "reason", "createdAt"]),
  passkeys: Object.freeze(["deviceName", "transports", "createdAt", "lastUsedAt"]),
  shareCards: Object.freeze(["id", "referralRequestId", "isActive", "createdAt", "revokedAt"]),
  fastTrackLinks: Object.freeze(["id", "companyDomain", "vanityAlias", "isActive", "createdAt", "updatedAt", "deactivatedAt"]),
  personalInvites: Object.freeze(["id", "createdAt"]),
  requestShareLinks: Object.freeze(["id", "requestId", "state", "createdAt", "expiresAt", "revokedAt"]),
  wallLink: Object.freeze(["id", "isActive", "showFirstName", "shareLine", "createdAt", "updatedAt", "revokedAt"]),
  verifiedHistoryLinks: Object.freeze(["id", "createdAt", "expiresAt", "revokedAt"]),
  referralProofLinks: Object.freeze(["id", "requestId", "companyName", "roleTitle", "referralStage", "referralAt", "state", "seekerConsentAt", "referrerConsentAt", "createdAt", "expiresAt", "revokedAt"]),
  driveCoHosts: Object.freeze(["driveId", "verifiedDomain", "joinedAt"]),
  openReferralInterests: Object.freeze(["id", "publicRef", "state", "referralRequestId", "closedReason", "createdAt", "expiresAt", "decidedAt"]),
  referrerSearchInterests: Object.freeze(["interestRef", "role", "note", "state", "createdAt", "expiresAt", "closedAt", "referralRequestId"]),
  preAcceptQuestions: Object.freeze(["questionId", "referralRequestId", "questionText", "askedAt", "replyDeadlineAt", "replyText", "repliedAt"]),
  landedJourney: Object.freeze(["id", "referralRequestId", "thankYouMessage", "shareOnWall", "payForwardChoice", "deliveredAt", "createdAt", "updatedAt"]),
  userFollows: Object.freeze(["followerUserId", "followingUserId", "createdAt"]),
  exportRequests: Object.freeze(["id", "status", "fileName", "byteSize", "failureNote", "requestedAt", "readyAt", "expiresAt"]),
  employmentHistory: Object.freeze(["employmentVersion", "kind", "previousCompanyDomain", "nextCompanyDomain", "previousVerifiedAt", "verifiedAt", "endedAt", "createdAt"]),
  moderationAppeals: Object.freeze(["id", "decisionId", "statement", "submittedAt", "createdAt"]),
  subscriptionCancellationFeedback: Object.freeze(["id", "role", "reason", "outcome", "createdAt"]),
  seekerLevels: Object.freeze(["level", "updatedAt"]),
  trustScoreSnapshots: Object.freeze(["role", "scoringVersion", "revision", "confirmedReferrals", "corroboratedInterviews", "offersOrHires", "acceptedClaims", "completedClaims", "lapsedClaims", "reviewedTotal", "repliedWithin3Days", "decidedRequests", "waitingRequests", "pitchReadinessScore", "interviewYieldPct", "perInterviewRatio", "completionRatePct", "timelyResponsePct", "referralAcceptancePct", "score", "band", "computedAt"]),
  agentDrafts: Object.freeze(["id", "grantId", "companySlug", "targetRoleUrl", "note", "jobLevel", "creditCost", "status", "createdAt", "updatedAt"]),
  agentEvents: Object.freeze(["id", "grantId", "agentName", "action", "outcome", "detail", "createdAt"]),
  assistantConnections: Object.freeze(["id", "provider", "appName", "scopes", "status", "connectedAt", "lastUsedAt", "revokedAt", "createdAt"]),
  developerApps: Object.freeze(["id", "name", "kind", "description", "website", "redirectUrls", "scopes", "status", "clientId", "createdAt", "updatedAt"]),
  askInviteLinks: Object.freeze(["id", "referralRequestId", "status", "claimedAt", "expiresAt", "closedAt", "createdAt"]),
  referralReviewDeliveries: Object.freeze(["id", "referralRequestId", "channel", "grantVersion", "status", "sentAt", "createdAt"]),
  referrerReviewEmailLinks: Object.freeze(["id", "referralRequestId", "expiresAt", "consumedAt", "grantVersion", "rotatedAt", "createdAt"]),
  companyClaimChallenges: Object.freeze(["id", "domain", "createdAt", "expiresAt", "consumedAt"]),
  referralDocumentAccessGrants: Object.freeze(["id", "referralRequestId", "requestRevision", "grantVersion", "grantedAt", "expiresAt", "revokedAt", "revokeReason", "createdAt"]),
  referralAvailabilitySlots: Object.freeze(["id", "companyDomain", "referralRequestId", "status", "openedAt", "releasedAt"]),
  askWorkItems: Object.freeze(["referralRequestId", "title", "kind", "source", "url", "position", "createdAt"]),
  askOrigins: Object.freeze(["referralRequestId", "channel", "createdAt"]),
  askCosts: Object.freeze(["referralRequestId", "jobLevel", "creditCost", "source", "createdAt"]),
  personalReferralRewards: Object.freeze(["id", "invitationId", "tokenCount", "createdAt"]),
  companyCoverageRewards: Object.freeze(["id", "invitationId", "tokenCount", "createdAt"]),
  planCreditGrants: Object.freeze(["id", "role", "source", "planId", "cycleKey", "tokenCount", "creditsRemaining", "status", "grantedAt", "expiresAt", "closedAt", "createdAt"]),
  promoCreditGrants: Object.freeze(["id", "role", "tokenCount", "creditsRemaining", "status", "source", "grantedAt", "expiresAt", "consumedAt", "revokedAt", "revokedReason", "createdAt"]),
  bandedReferralBalances: Object.freeze(["level", "includedRemaining", "includedCycleKey", "includedExpiresAt", "purchasedRemaining", "updatedAt"]),
  billingInvoices: Object.freeze(["id", "provider", "role", "kind", "planId", "billingPeriod", "tokenCount", "amount", "amountRefunded", "currency", "status", "paidAt", "createdAt", "updatedAt"]),
  billingCustomers: Object.freeze(["id", "role", "provider", "createdAt", "updatedAt"]),
  companyBonusReports: Object.freeze(["id", "companyId", "reason", "note", "suggestedSourceUrl", "status", "createdAt", "reviewedAt"]),
});
const OBJECT_SECTIONS = Object.freeze({
  jobAlerts: Object.freeze({
    savedSearches: Object.freeze(["id", "query", "location", "workMode", "companySlug", "paused", "lastMatchedJobId", "lastDigestAt", "createdAt", "updatedAt"]),
    watchedCompanies: Object.freeze(["id", "companyDomain", "paused", "notifiedAt", "createdAt"]),
  }),
  consents: Object.freeze({
    openReferrals: Object.freeze(["consent", "source", "policyVersion", "createdAt"]),
    referrerSearch: Object.freeze(["consent", "policyVersion", "createdAt"]),
    referrerSearchExclusions: Object.freeze(["companyName", "companyDomain"]),
    talentDiscovery: Object.freeze(["policyVersion", "grantedAt", "revokedAt"]),
    hiddenCompanies: Object.freeze(["companyName", "companyDomain", "createdAt"]),
  }),
  agentGrants: Object.freeze({
    grants: Object.freeze(["id", "name", "keyPrefix", "canLookup", "canDraft", "canSend", "autoSend", "maxCreditsPerAsk", "maxCreditsPerDay", "maxCreditsPerWeek", "maxAsksPerDay", "expiresAt", "revokedAt", "lastUsedAt", "createdAt", "updatedAt", "paymentScopes", "allowPaidBalanceSpend", "maxReferralsPerGrant", "paidReferralsSpent", "allowedBands", "allowedPlanIds"]),
  }),
  referrerRequests: Object.freeze({
    requests: Object.freeze(["id", "status", "companyDomain", "targetRoleUrl", "createdAt", "updatedAt"]),
    transitions: Object.freeze(["referralRequestId", "action", "resultingStatus", "createdAt"]),
  }),
});
const SENSITIVE_KEY = /^(?:password|passwordHash|password_hash|openId|open_id|sessionToken|accessToken|refreshToken|secret|apiKey|otp|otpCode|codeHash|tokenHash|emailCode|keyHash|shareToken|linkCode|inviteCode|webhookUrl|destinationCiphertext|destinationLookup|verificationCodeHash|screenshotKey|screenshotBytes|zipData|linkToken|token|cardTokenHash|linkTokenHash|activeRequestKey|liveRequestKey|operationId|payloadDigest|bodyHash|fingerprint|providerMessageId|providerCustomerId|providerInvoiceId|subscriptionId|site|resourceVersion|grantKey|providerRef|joinerEmailHash|leaseOwner|lastError|rejectReasons|diagnosticsJson|adminNote|contactEmail|actorDigest|payloadHash|clientRequestId)$/i;
const EMAIL_KEY = /^(?:email|emailAddress|requesterEmail|userEmail|workEmail)$/i;
const OWNER_KEY = /^(?:userId|ownerId|jobSeekerId|seekerId)$/;

const decodeUtf8 = bytes => {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new PrivacyQaError("export_archive_unreadable"); }
};

/** Opens the downloaded ZIP and validates its exact section list, JSON syntax and section shapes. */
export function readExportArchive(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!data || data.byteLength === 0 || data.byteLength > EXPORT_MAX_BYTES) throw new PrivacyQaError("export_archive_unreadable");
  let entries;
  try { entries = unzipSync(data); } catch { throw new PrivacyQaError("export_archive_unreadable"); }
  const names = Object.keys(entries);
  const expected = new Set(EXPORT_FILES);
  if (names.length !== expected.size) throw new PrivacyQaError("export_archive_shape");
  for (const name of names) {
    if (!expected.has(name) || /[\\/]/.test(name) || !entries[name]?.byteLength) throw new PrivacyQaError("export_archive_shape");
  }
  const sections = {};
  for (const section of EXPORT_SECTIONS) {
    let value;
    try { value = JSON.parse(decodeUtf8(entries[`${section}.json`])); } catch (error) { if (error instanceof PrivacyQaError) throw error; throw new PrivacyQaError("export_archive_unreadable"); }
    sections[section] = value;
  }
  const readme = decodeUtf8(entries["README.txt"]);
  return { sections, readme };
}

/** Allowlisted row counts for evidence; never content. */
export function exportCounts(sections) {
  return Object.fromEntries(EXPORT_SECTIONS.map(section => {
    const value = sections[section];
    if (Array.isArray(value)) return [section, value.length];
    if (plain(value)) {
      if (section === "agentGrants") return [section, Array.isArray(value.grants) ? value.grants.length : 0];
      if (Object.prototype.hasOwnProperty.call(OBJECT_SECTIONS, section)) return [section, Object.values(value).reduce((sum, item) => sum + (Array.isArray(item) ? item.length : 0), 0)];
      return [section, 1];
    }
    return [section, value ? 1 : 0];
  }));
}

/**
 * Proves the archive describes only this account: the account record is the signed-in identity, no structured
 * email field names anyone else, every ownership field is this account, messages involve this account, document
 * paths match their ids, and no password/token/secret field or unexpected section field exists.
 */
export function exportOwnershipProblems(archive, identity) {
  const problems = new Set();
  const email = normalizeEmail(identity?.email);
  const accountId = identity?.accountId;
  if (!Number.isInteger(accountId) || accountId <= 0 || !email) return ["identity_invalid"];
  const { sections, readme } = archive ?? {};
  if (typeof readme !== "string" || !readme.includes("Your skipwait.me personal data export.") || !readme.includes(`Format: ${EXPORT_FORMAT}`)) problems.add("readme_invalid");
  for (const section of EXPORT_SECTIONS) if (typeof readme !== "string" || !readme.includes(`- ${section}.json`)) problems.add("readme_invalid");

  const account = sections?.account;
  if (!plain(account) || account.id !== accountId || normalizeEmail(account.email) !== email) problems.add("account_identity_mismatch");
  if (plain(account) && Object.keys(account).some(key => !ACCOUNT_FIELDS.includes(key))) problems.add("account_unexpected_field");

  const profile = sections?.profile;
  if (profile !== null && (!plain(profile) || Object.keys(profile).some(key => !PROFILE_FIELDS.includes(key)))) problems.add("profile_shape_invalid");

  for (const [section, fields] of Object.entries(SECTION_FIELDS)) {
    const rows = sections?.[section];
    if (!Array.isArray(rows)) { problems.add("section_shape_invalid"); continue; }
    for (const row of rows) {
      if (!plain(row)) { problems.add("section_shape_invalid"); continue; }
      if (Object.keys(row).some(key => !fields.includes(key))) problems.add("section_unexpected_field");
    }
  }
  for (const [section, shape] of Object.entries(OBJECT_SECTIONS)) {
    const value = sections?.[section];
    if (!plain(value)) { problems.add("section_shape_invalid"); continue; }
    if (section === "agentGrants") {
      if (Object.keys(value).some(key => !["grants", "pausedAt", "updatedAt"].includes(key))) problems.add("section_unexpected_field");
      if (value.pausedAt !== null && typeof value.pausedAt !== "string") problems.add("section_shape_invalid");
      if (value.updatedAt !== null && typeof value.updatedAt !== "string") problems.add("section_shape_invalid");
      if (!Array.isArray(value.grants)) { problems.add("section_shape_invalid"); continue; }
      for (const row of value.grants) {
        if (!plain(row)) { problems.add("section_shape_invalid"); continue; }
        if (Object.keys(row).some(key => !shape.grants.includes(key))) problems.add("section_unexpected_field");
      }
      continue;
    }
    if (Object.keys(value).some(key => !Object.prototype.hasOwnProperty.call(shape, key))) problems.add("section_unexpected_field");
    for (const [key, fields] of Object.entries(shape)) {
      const rows = value[key];
      if (!Array.isArray(rows)) { problems.add("section_shape_invalid"); continue; }
      for (const row of rows) {
        if (!plain(row)) { problems.add("section_shape_invalid"); continue; }
        if (Object.keys(row).some(field => !fields.includes(field))) problems.add("section_unexpected_field");
      }
    }
  }

  const visit = value => {
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (!plain(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) problems.add("sensitive_field");
      if (EMAIL_KEY.test(key) && typeof child === "string" && child.includes("@") && normalizeEmail(child) !== email) problems.add("foreign_email_field");
      if (OWNER_KEY.test(key) && child !== accountId) problems.add("foreign_owner_field");
      visit(child);
    }
  };
  visit(sections);

  const documents = Array.isArray(sections?.uploadedDocuments) ? sections.uploadedDocuments : [];
  for (const row of documents) {
    if (!plain(row) || row.downloadPath !== `/api/documents/${row.id}`) problems.add("document_path_invalid");
  }
  const messages = Array.isArray(sections?.acceptedConversations) ? sections.acceptedConversations : [];
  for (const row of messages) {
    if (!plain(row) || row.senderId !== accountId && row.recipientId !== accountId) problems.add("message_outside_account");
  }
  const requests = Array.isArray(sections?.privacyRequests) ? sections.privacyRequests : [];
  for (const row of requests) {
    if (!plain(row) || row.kind !== "erasure" || !["requested", "in_review", "completed", "declined"].includes(row.status)) problems.add("privacy_request_invalid");
  }
  const blocks = Array.isArray(sections?.blocks) ? sections.blocks : [];
  for (const row of blocks) {
    if (!plain(row) || row.blockedUserId === accountId) problems.add("block_invalid");
  }
  return [...problems].sort();
}

/** Problems with a ready export summary itself (never any content). */
export function readyExportProblems(summary, nowMs = Date.now()) {
  const problems = [];
  if (!exportSummarySchema.safeParse(summary).success) return ["export_state_invalid"];
  if (summary.status !== "ready") problems.push("not_ready");
  const requested = Date.parse(summary.requestedAt ?? "");
  const ready = Date.parse(summary.readyAt ?? "");
  const expires = Date.parse(summary.expiresAt ?? "");
  if (!Number.isFinite(requested)) problems.push("requested_at_missing");
  if (!Number.isFinite(ready) || (Number.isFinite(requested) && ready < requested) || (Number.isFinite(ready) && ready > nowMs + 60_000)) problems.push("ready_at_invalid");
  if (!Number.isFinite(expires) || expires <= nowMs) problems.push("export_expired");
  if (Number.isFinite(ready) && Number.isFinite(expires) && Math.abs((expires - ready) - EXPORT_TTL_MS) > 60_000) problems.push("export_ttl_invalid");
  if (!Number.isInteger(summary.byteSize) || summary.byteSize <= 0) problems.push("empty_export");
  if (typeof summary.fileName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.zip$/.test(summary.fileName) || summary.fileName.includes("..")) problems.push("file_name_invalid");
  return problems;
}

/** Decides whether this run requests, waits for or reuses (downloads) the account's export. */
export function exportPlan(latest, nowMs = Date.now()) {
  if (latest === null) return { action: "request" };
  if (!exportSummarySchema.safeParse(latest).success) return { action: "unavailable", reason: "export_state_invalid" };
  if (latest.status === "requested") return { action: "wait", exportId: latest.id };
  if (latest.status === "failed" || latest.status === "expired") return { action: "request" };
  if (latest.status === "ready") {
    const problems = readyExportProblems(latest, nowMs);
    return problems.length ? { action: "unavailable", reason: problems[0] } : { action: "download", exportId: latest.id };
  }
  return { action: "unavailable", reason: "export_state_invalid" };
}

/**
 * Bounded polling for the hourly export sweep. `readLatest` returns the authenticated
 * GET /api/privacy/export-requests/latest reply; `sleep(ms)` and `nowMs()` are injectable.
 */
export async function pollExportReady({
  readLatest, requestId, nowMs = Date.now, sleep, timeoutMs = EXPORT_POLL_TIMEOUT_MS, intervalMs = EXPORT_POLL_INTERVAL_MS, onPoll = () => {},
} = {}) {
  const id = positiveId.safeParse(requestId);
  if (!id.success) return { outcome: "error", reason: "export_not_found" };
  if (typeof readLatest !== "function" || typeof sleep !== "function" || !Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(intervalMs) || intervalMs <= 0) return { outcome: "error", reason: "invalid_config" };
  const started = nowMs();
  for (;;) {
    let reply;
    try { reply = await readLatest(); } catch { return { outcome: "error", reason: "latest_read_failed" }; }
    if (!reply || reply.status !== 200) return { outcome: "error", reason: "latest_read_failed" };
    const parsed = exportLatestResponseSchema.safeParse(reply.body);
    if (!parsed.success) return { outcome: "error", reason: "latest_malformed" };
    const current = parsed.data.export;
    if (!current || current.id !== id.data) return { outcome: "error", reason: "export_not_found" };
    if (current.status === "ready") {
      const problems = readyExportProblems(current, nowMs());
      return problems.length ? { outcome: "error", reason: problems[0] } : { outcome: "ready", export: current };
    }
    if (current.status === "failed") return { outcome: "failed" };
    if (current.status === "expired") return { outcome: "error", reason: "export_expired" };
    if (current.status !== "requested") return { outcome: "error", reason: "latest_malformed" };
    const elapsed = nowMs() - started;
    if (elapsed >= timeoutMs) return { outcome: "timeout", waitedMs: elapsed };
    onPoll(current, elapsed);
    await sleep(intervalMs);
  }
}

export function parsePrivacyRequests(body) {
  const parsed = privacyRequestsResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.requests : null;
}

const newestFirst = (left, right) => {
  const leftAt = Date.parse(left.createdAt ?? "") || 0;
  const rightAt = Date.parse(right.createdAt ?? "") || 0;
  return rightAt - leftAt || right.id - left.id;
};

/** The one active request the server's activeKey also treats as active. */
export function activeErasure(requests) {
  return [...requests].filter(request => request.status === "requested" || request.status === "in_review").sort(newestFirst)[0] ?? null;
}

export function latestErasure(requests) {
  return [...requests].sort(newestFirst)[0] ?? null;
}

export function deletionReceivedMessage(alreadyRequested) {
  return alreadyRequested ? "Your deletion request is already awaiting review." : "Your account deletion request is now awaiting review.";
}

export function deletionRowText(status, resolution) {
  return `Deletion request · ${String(status).replace("_", " ")}${resolution ? ` · ${resolution}` : ""}`;
}

/** Existing active request vs a new request; both walk the same confirm UI and idempotent endpoint. */
export function deletionPlan(requests) {
  const active = activeErasure(requests);
  return active ? { action: "already_active", requestId: active.id } : { action: "request" };
}

export function adminDeclinePayload() {
  return { status: "declined", resolution: DECLINE_RESOLUTION };
}

/**
 * Requires a signed-in administrator, an accessible admin privacy queue and a decline-capable review endpoint
 * (probed with a nonexistent request id: 404 means the status is accepted, current 409 means it is not).
 */
export function adminRejectReadiness({ adminProvided = false, adminSignInStatus = null, identityOk = false, listStatus = null, probeStatus = null } = {}) {
  if (!adminProvided) return { ready: false, code: "admin_credentials_missing" };
  if (adminSignInStatus !== 200) return { ready: false, code: "admin_sign_in_unavailable" };
  if (!identityOk) return { ready: false, code: "admin_identity_unverified" };
  if (listStatus !== 200) return { ready: false, code: "admin_access_unverified" };
  if (probeStatus === 404) return { ready: true, code: null };
  if (probeStatus === 409) return { ready: false, code: "erasure_decline_unavailable" };
  return { ready: false, code: "admin_decline_probe_failed" };
}

/** Finds the exact request row in the administrator queue and proves it belongs to the demo seeker. */
export function adminRequestRow(rows, requestId, email) {
  if (!Array.isArray(rows)) return null;
  return rows.find(row => adminPrivacyRequestSchema.safeParse(row).success && row.id === requestId && normalizeEmail(row.requesterEmail) === normalizeEmail(email)) ?? null;
}

const crossOriginAsset = /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico)(?:$)/i;
const unsafeUrlCharacters = /[\\\u0000-\u001f\u007f-\u009f]/u;

/** Same-origin app traffic is allowed; cross-origin subresources are read-only https assets; navigations stay canonical. */
export function allowedPrivacyBrowserRequest({ method, url, navigation } = {}) {
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method) || typeof url !== "string" || typeof navigation !== "boolean") return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || unsafeUrlCharacters.test(url)) return false;
  if (parsed.origin === CANONICAL_ORIGIN) return true;
  if (navigation || !["GET", "HEAD"].includes(method) || parsed.protocol !== "https:") return false;
  return crossOriginAsset.test(parsed.pathname) || (parsed.hostname === "fonts.googleapis.com" && /^\/css2?$/.test(parsed.pathname));
}

const artifactName = z.string().min(1).refine(value => !/[\\/\u0000-\u001f\u007f]|\.\./.test(value), "invalid_artifact");
const stepSchema = z.object({
  viewport: z.enum(VIEWPORT_LABELS),
  phase: z.enum(PHASES),
  step: z.string().min(1),
  status: z.literal(200),
  captures: z.array(artifactName).min(1),
  snapshots: z.array(artifactName).min(1),
  fails: z.array(z.string()).length(0),
});

/** Committed evidence required for a complete canonical run; any gap or failure code fails the run. */
export function completenessProblems(summary) {
  if (!summary || typeof summary !== "object") return ["Incomplete canonical privacy QA evidence"];
  const fails = [];
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
  if (summary.mode !== "privacy" || summary.origin !== CANONICAL_ORIGIN) fails.push("Not a canonical privacy QA run");
  if (!sha(summary.release?.api) || !sha(summary.release?.web) || summary.stableRelease !== true) fails.push("Exact stable API and web releases were not proved");
  if (summary.signIn?.ok !== true || summary.signIn?.identityVerified !== true || summary.signIn?.status !== 200) fails.push("The demo seeker identity was not verified");
  const phases = summary.phases ?? {};
  const exportPhase = phases.export ?? {};
  if (exportPhase.status !== "verified" || exportPhase.verified !== true) fails.push("The data export was not verified");
  if (!Number.isInteger(exportPhase.byteSize) || exportPhase.byteSize <= 0) fails.push("The data export archive size was not verified");
  if (!exportPhase.counts || EXPORT_SECTIONS.some(section => !Number.isInteger(exportPhase.counts[section]))) fails.push("The data export sections were not verified");
  const parsedSteps = [];
  for (const entry of Array.isArray(summary.steps) ? summary.steps : []) {
    const checked = stepSchema.safeParse(entry);
    if (!checked.success) return [...fails, "A privacy QA step is incomplete"];
    parsedSteps.push(checked.data);
  }
  const artifacts = new Set();
  for (const entry of parsedSteps) for (const name of [...entry.captures, ...entry.snapshots]) {
    if (artifacts.has(name)) fails.push("Duplicate privacy QA evidence artifact");
    artifacts.add(name);
  }
  const find = (viewport, step) => parsedSteps.filter(entry => entry.viewport === viewport && entry.step === step);
  for (const viewport of VIEWPORT_LABELS) {
    if (find(viewport, "export-ready").length !== 1) fails.push(`Missing complete export-ready evidence at ${viewport}`);
    if (viewport === "desktop" && exportPhase.requestedInRun === true && find(viewport, "export-start").length !== 1) fails.push("Missing export request evidence");
    if (phases.deletion?.status === "verified") {
      for (const step of ["deletion-confirm", "deletion-received", "deletion-relisted", "admin-found", "admin-declined", "deletion-declined"]) {
        if (find(viewport, step).length !== 1) fails.push(`Missing complete ${step} evidence at ${viewport}`);
      }
    } else if (phases.deletion?.status === "blocked") {
      if (find(viewport, "deletion-preview").length !== 1) fails.push(`Missing deletion preview evidence at ${viewport}`);
      fails.push("The account-deletion journey is blocked");
    } else {
      fails.push("The account-deletion journey was not accounted for");
    }
  }
  if (phases.deletion?.status === "verified" && (phases.admin?.status !== "verified" || phases.admin?.declineSupported !== true)) fails.push("An administrator decline was not proved");
  if (phases.deletion?.status === "blocked" && phases.admin?.status !== "blocked") fails.push("The blocked deletion journey has no administrator blocker");
  if (typeof summary.failureCode === "string" && summary.failureCode) fails.push(`Privacy QA failed closed: ${summary.failureCode}`);
  return fails;
}
