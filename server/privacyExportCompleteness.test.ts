// PRIVACY-export-completeness (D-917, D-481, D-153, D-437): the personal-data export must carry every
// person-owned section, only the signed-in person's own rows, and never a live token, hash, ciphertext,
// webhook URL or screenshot byte. Runs server/db.ts's real exportUserData over the in-memory drizzle seam.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountPreferences, alertChannelDestinations, askCosts, askDrafts, askInviteLinks, askOrigins, askWorkItems,
  assistantConnections, bandedReferralBalances, billingCustomers, billingInvoices, companies, companyBonusReports,
  companyClaimChallenges, companyCoverageRewards, companyDomains, companyOpportunities, companySuggestions,
  dataExports, developerApps, jobs, landedJourney, messages, moderationAppeals, notifications, openReferralConsents,
  openReferralInterests, passkeyCredentials, personalReferralInvites, personalReferralRewards, planCreditGrants,
  preAcceptQuestions, privacyRequests, profiles, promoCreditGrants, referralAttachments, referralAvailabilitySlots,
  referralCircleMembers, referralCircles, referralDocumentAccessGrants, referralDriveCoHosts, referralDriveRoles,
  referralDrives, referralOutcomeReports, referralProofLinks, referralRequestPasses, referralRequestSaves,
  referralRequests, referralReviewDeliveries, referralShareCards, referralTransitionEvents, requestShareLinks, referrerEmploymentEvents,
  referrerFastTrackLinks, referrerReviewEmailLinks, referrerSearchConsents, referrerSearchExclusions,
  referrerSearchInterests, safetyReports, savedRoles, seekerAgentControls, seekerAgentDrafts, seekerAgentEvents,
  seekerAgentGrants, seekerAlerts, seekerJobAlerts, seekerLevels, seekerTalentHides, seekerVerifiedEmployers,
  subscriptionCancellationFeedback, talentDiscoveryConsents, tokenBalances, tokenTransactions, trustScoreSnapshots,
  userBlocks, userFeedback, userFollows, users, verifiedHistoryLinks, verifiedLoginAliases, wallReferrerLinks,
  webPushSubscriptions,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { exportUserData } from "./db";
import { buildExportZip } from "./dataExport";

const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-20T10:00:00.000Z");
const SEEKER = 7;
const OTHER = 8;
const PERSON = 1;
const OTHER_PERSON = 2;
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, name: string, email: string, canonicalPersonId: number): Row => full(users, { id, openId: `person-${id}`, name, email, suspended: false, canonicalPersonId });

const NEW_SECTIONS = [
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
] as const;

const EXISTING_SECTIONS = [
  "account", "profile", "referralRequests", "uploadedDocuments", "acceptedConversations",
  "publishedOpportunities", "creditWallets", "creditTransactions", "privacyRequests", "pushDevices",
] as const;

// Every secret-shaped value seeded below must never appear in the export or its ZIP.
const SECRETS = [
  "share-token-secret", "fast-track-link-secret", "personal-invite-secret", "request-share-token-hash",
  "wall-link-token-secret", "verified-history-token-secret", "proof-token-hash-secret",
  "agent-key-hash-secret", "slack-webhook-secret", "assistant-token-hash-secret",
  "destination-ciphertext-secret", "destination-lookup-secret", "verification-code-hash-secret",
  "feedback-screenshot-key-secret", "feedback-screenshot-bytes-secret", "feedback-contact-email-secret@example.test",
  "export-zip-data-secret", "review-link-token-secret", "invite-link-token-hash-secret",
  "claim-challenge-token-hash-secret", "otp-code-hash-secret", "session-revocation-secret",
  "card-token-hash-secret", "operation-id-secret", "payload-digest-secret", "body-hash-secret",
  "fingerprint-secret", "provider-message-id-secret", "provider-customer-id-secret", "provider-invoice-id-secret",
];

function seedPerson(id: number, canonicalPersonId: number, marker: string): Array<readonly [MySqlTable, readonly Row[]]> {
  const other = id === SEEKER ? OTHER : 9;
  const otherPerson = id === SEEKER ? OTHER_PERSON : 3;
  const isSeeker = id === SEEKER;
  const requestId = isSeeker ? 501 : 502;
  const driveId = isSeeker ? 601 : 602;
  const circleId = isSeeker ? 701 : 702;
  const consentId = isSeeker ? 801 : 802;
  const searchConsentId = isSeeker ? 811 : 812;
  const grantId = isSeeker ? 901 : 902;
  const companyId = isSeeker ? 100 : 200;
  const jobId = isSeeker ? 11 : 12;
  const rows: Array<readonly [MySqlTable, readonly Row[]]> = [
    [accountPreferences, [full(accountPreferences, { id, userId: id, timeZone: `Zone/${marker}`, dateFormat: "DMY", language: "en", signupLanguage: "en", givingCardEnabled: true, givingCardShowOnLink: true, givingCardShowOnLinkedIn: false, givingCardShowBesideName: true, updatedAt: NOW })]],
    [notifications, [full(notifications, { id: id * 10 + 1, userId: id, category: "referral", title: `Title ${marker}`, body: `Body ${marker}`, eventKey: `event-${marker}`, kind: "ask_new", refId: requestId, readAt: null, createdAt: NOW })]],
    [savedRoles, [full(savedRoles, { id: id * 10 + 2, jobSeekerId: id, jobId, createdAt: NOW })]],
    [seekerJobAlerts, [full(seekerJobAlerts, { id: id * 10 + 3, canonicalPersonId, userId: id, query: `Query ${marker}`, location: `Location ${marker}`, workMode: "remote", companySlug: `company-${marker}`, paused: false, lastMatchedJobId: jobId, lastDigestAt: NOW, createdAt: NOW, updatedAt: NOW })]],
    [seekerAlerts, [full(seekerAlerts, { id: id * 10 + 4, userId: id, companyDomain: `${marker}.example`, paused: false, notifiedAt: NOW, createdAt: NOW })]],
    [askDrafts, [full(askDrafts, { id: id * 10 + 5, userId: id, companySlug: `draft-${marker}`, targetRoleUrl: `https://careers.${marker}.example/job`, note: `Draft ${marker}`, createdAt: NOW, updatedAt: NOW })]],
    [seekerVerifiedEmployers, [full(seekerVerifiedEmployers, { id: id * 10 + 6, userId: id, companyName: `Employer ${marker}`, emailDomain: `${marker}.example`, verifiedAt: NOW, createdAt: NOW })]],
    [verifiedLoginAliases, [full(verifiedLoginAliases, { id: id * 10 + 7, provider: "work_email", subject: `subject-${marker}`, openId: `alias-open-${marker}`, canonicalPersonId, canonicalUserId: id, normalizedVerifiedEmail: `${marker}@example.test`, verifiedAt: NOW, createdAt: NOW, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null })]],
    [companySuggestions, [full(companySuggestions, { id: id * 10 + 8, submitterUserId: id, companyName: `Suggested ${marker}`, website: `https://${marker}.example`, jobFunction: "Engineering", role: "seeker", status: "pending", createdAt: NOW })]],
    [userFeedback, [full(userFeedback, { id: id * 10 + 9, publicRef: `FB-${marker}`, clientRequestId: `client-${marker}`, actorDigest: `digest-${marker}`, payloadHash: `payload-${marker}`, feedbackType: "bug", description: `Feedback ${marker}`, stepsToReproduce: `Steps ${marker}`, userId: id, canonicalPersonId, contactEmail: `feedback-contact-email-secret@example.test`, contactEmailVerified: true, screenshotKey: "feedback-screenshot-key-secret", screenshotMime: "image/png", screenshotBytes: "feedback-screenshot-bytes-secret", diagnosticsJson: "{}", status: "open", adminNote: "admin note", reviewedByUserId: null, reviewedAt: null, createdAt: NOW, updatedAt: NOW })]],
    [userBlocks, [full(userBlocks, { id: id * 10 + 10, blockerUserId: id, blockedUserId: other, reason: `Block ${marker}`, createdAt: NOW })]],
    [safetyReports, [full(safetyReports, { id: id * 10 + 11, reporterUserId: id, reason: `Report ${marker}`, details: `Details ${marker}`, referralRequestId: requestId, reportedUserId: other, urgent: false, status: "open", severity: "normal", dueAt: null, createdAt: NOW, updatedAt: NOW })]],
    [alertChannelDestinations, [full(alertChannelDestinations, { id: id * 10 + 12, canonicalPersonId, userId: id, channel: "slack", destinationCiphertext: "destination-ciphertext-secret", destinationLookup: "destination-lookup-secret", destinationHint: `hint-${marker}`, isActive: true, verifiedAt: NOW, verificationCodeHash: "verification-code-hash-secret", verificationExpiresAt: NOW, verificationAttempts: 0, verificationSentAt: NOW, createdAt: NOW, updatedAt: NOW })]],
    [openReferralConsents, [full(openReferralConsents, { id: consentId, canonicalPersonId, actorUserId: id, idempotencyKey: `open-${marker}`, bodyHash: "body-hash-secret", policyVersion: "v1", consent: "granted", source: `source-${marker}`, jobFunction: "Engineering", levelBand: "mid", preferenceKind: "remote", countryCode: "IN", createdAt: NOW })]],
    [referrerSearchConsents, [full(referrerSearchConsents, { id: searchConsentId, canonicalPersonId, actorUserId: id, operationId: "operation-id-secret", payloadDigest: "payload-digest-secret", policyVersion: "v1", consent: "granted", profileJson: "{}", createdAt: NOW })]],
    [referrerSearchExclusions, [full(referrerSearchExclusions, { consentId: searchConsentId, companyId })]],
    [talentDiscoveryConsents, [full(talentDiscoveryConsents, { id: id * 10 + 13, seekerUserId: id, policyVersion: "v1", disclosedFields: "[]", audience: "employers", purpose: "talent", retentionDays: 90, contactFlow: "consent", paidUnlockInvolved: false, source: `talent-${marker}`, grantedAt: NOW, revokedAt: null, revocationReason: null, createdAt: NOW })]],
    [seekerTalentHides, [full(seekerTalentHides, { id: id * 10 + 14, seekerUserId: id, companyId, companyKey: `key-${marker}`, companyName: `Hidden ${marker}`, companyDomain: `hidden-${marker}.example`, createdAt: NOW })]],
    [referralOutcomeReports, [full(referralOutcomeReports, { id: id * 10 + 15, requestId, acceptEventId: `accept-${marker}`, reporterPersonId: canonicalPersonId, actorUserId: id, reporterRole: "seeker", operationId: "operation-id-secret", bodyHash: "body-hash-secret", revision: 1, value: `outcome-${marker}`, shareWithPartner: true, includeInCompanyCounts: false, createdAt: NOW })]],
    [referralCircleMembers, [full(referralCircleMembers, { circleId, canonicalPersonId, role: "member", joinOperationId: "operation-id-secret", leaveOperationId: null, joinedAt: NOW, leftAt: null })]],
    [referralDrives, [full(referralDrives, { id: driveId, slug: `drive-${marker}`, canonicalPersonId, operationId: "operation-id-secret", companyDomain: `${marker}.example`, title: `Drive ${marker}`, teamSummary: `Team ${marker}`, state: "active", publishAttestation: "attested", createdAt: NOW, publishedAt: NOW, expiresAt: NOW, closedAt: null })]],
    [referralDriveRoles, [full(referralDriveRoles, { id: id * 10 + 16, driveId, position: 0, title: `Role ${marker}`, provenance: "career_portal_confirmed", roleUrl: `https://careers.${marker}.example/role` })]],
    [referralRequestSaves, [full(referralRequestSaves, { id: id * 10 + 17, referralRequestId: requestId, referrerId: id, createdAt: NOW })]],
    [referralRequestPasses, [full(referralRequestPasses, { id: id * 10 + 18, referralRequestId: requestId, referrerId: id, reason: `Pass ${marker}`, reasonCode: "role_not_a_fit", createdAt: NOW })]],
    [seekerAgentGrants, [full(seekerAgentGrants, { id: grantId, userId: id, name: `Grant ${marker}`, keyPrefix: `sk_${marker}`, keyHash: "agent-key-hash-secret", canLookup: true, canDraft: true, canSend: false, autoSend: false, maxCreditsPerAsk: 1, maxCreditsPerDay: 2, maxCreditsPerWeek: 3, maxAsksPerDay: 4, expiresAt: NOW, revokedAt: null, lastUsedAt: NOW, createdAt: NOW, updatedAt: NOW, paymentScopes: "[]", allowPaidBalanceSpend: false, maxReferralsPerGrant: 5, paidReferralsSpent: 0, allowedBands: "[]", allowedPlanIds: "[]" })]],
    [seekerAgentControls, [full(seekerAgentControls, { id, userId: id, pausedAt: NOW, updatedAt: NOW })]],
    [passkeyCredentials, [full(passkeyCredentials, { id: id * 10 + 19, openId: `person-${id}`, credentialId: `credential-${marker}`, publicKey: `public-key-${marker}`, counter: 1, transports: "internal", deviceName: `Device ${marker}`, createdAt: NOW, lastUsedAt: NOW })]],
    [referralShareCards, [full(referralShareCards, { id: id * 10 + 20, referralRequestId: requestId, createdByUserId: id, shareToken: "share-token-secret", isActive: true, createdAt: NOW, revokedAt: null })]],
    [referrerFastTrackLinks, [full(referrerFastTrackLinks, { id: id * 10 + 21, referrerId: id, companyDomain: `${marker}.example`, linkCode: "fast-track-link-secret", vanityAlias: `alias-${marker}`, isActive: true, createdAt: NOW, updatedAt: NOW, deactivatedAt: null })]],
    [personalReferralInvites, [full(personalReferralInvites, { id: id * 10 + 22, inviteCode: "personal-invite-secret", inviterUserId: id, createdAt: NOW })]],
    [requestShareLinks, [full(requestShareLinks, { id: id * 10 + 23, requestId, canonicalPersonId, operationId: "operation-id-secret", tokenHash: "request-share-token-hash", activeRequestKey: `share-${marker}`, state: "active", createdAt: NOW, expiresAt: NOW, revokedAt: null })]],
    [wallReferrerLinks, [full(wallReferrerLinks, { id: id * 10 + 24, referrerId: id, token: "wall-link-token-secret", isActive: true, showFirstName: true, shareLine: `Share ${marker}`, createdAt: NOW, updatedAt: NOW, revokedAt: null })]],
    [verifiedHistoryLinks, [full(verifiedHistoryLinks, { id: id * 10 + 25, userId: id, token: "verified-history-token-secret", createdAt: NOW, expiresAt: NOW, revokedAt: null })]],
    [referralProofLinks, [full(referralProofLinks, { id: id * 10 + 26, requestId, companyId, companyName: `Proof Co ${marker}`, roleTitle: `Proof Role ${marker}`, referralStage: "referred", referralAt: NOW, seekerCanonicalPersonId: canonicalPersonId, referrerCanonicalPersonId: canonicalPersonId, createdByCanonicalPersonId: canonicalPersonId, operationId: "operation-id-secret", tokenHash: "proof-token-hash-secret", liveRequestKey: `live-${marker}`, state: "active", seekerConsentAt: NOW, referrerConsentAt: NOW, createdAt: NOW, expiresAt: NOW, revokedAt: null })]],
    [referralDriveCoHosts, [full(referralDriveCoHosts, { driveId, canonicalPersonId, verifiedDomain: `${marker}.example`, joinedAt: NOW })]],
    [openReferralInterests, [full(openReferralInterests, { id: id * 10 + 27, publicRef: `OI-${marker}`, referrerPersonId: canonicalPersonId, seekerPersonId: otherPerson, consentId, companyId, catalogJobId: jobId, cardTokenHash: "card-token-hash-secret", idempotencyKey: "operation-id-secret", state: "sent", openSlot: 1, referralRequestId: null, closedReason: null, createdAt: NOW, expiresAt: NOW, decidedAt: null })]],
    [referrerSearchInterests, [full(referrerSearchInterests, { interestRef: `RI-${marker}`, cardRef: "card-token-hash-secret", seekerPersonId: otherPerson, referrerPersonId: canonicalPersonId, companyId, operationId: "operation-id-secret", payloadDigest: "payload-digest-secret", jobJson: "{}", role: `Search Role ${marker}`, note: `Search Note ${marker}`, state: "sent", createdAt: NOW, expiresAt: NOW, closedAt: null, referralRequestId: null, decisionOperationId: null, decisionDigest: null, withdrawOperationId: null, withdrawDigest: null, liveSeekerPersonId: otherPerson })]],
    [preAcceptQuestions, [full(preAcceptQuestions, { questionId: `Q-${marker}`, referralRequestId: requestId, claimEventId: `claim-${marker}`, referrerCanonicalPersonId: canonicalPersonId, seekerCanonicalPersonId: otherPerson, questionText: `Question ${marker}`, askedAt: NOW, replyDeadlineAt: NOW, questionIdempotencyKey: "operation-id-secret", questionFingerprint: "fingerprint-secret", replyText: `Reply ${marker}`, repliedAt: NOW, replyIdempotencyKey: "operation-id-secret", replyFingerprint: "fingerprint-secret" })]],
    [landedJourney, [full(landedJourney, { id: id * 10 + 28, referralRequestId: requestId, seekerUserId: id, referrerUserId: other, thankYouMessage: `Thanks ${marker}`, shareOnWall: true, payForwardChoice: "yes", deliveredAt: NOW, conversationMessageId: 1, createdAt: NOW, updatedAt: NOW })]],
    [userFollows, [full(userFollows, { id: id * 10 + 29, followerUserId: id, followingUserId: other, createdAt: NOW })]],
    [dataExports, [full(dataExports, { id: id * 10 + 30, userId: id, status: "ready", activeKey: null, fileName: `export-${marker}.zip`, byteSize: 1234, zipData: "export-zip-data-secret", failureNote: null, requestedAt: NOW, readyAt: NOW, expiresAt: NOW })]],
    [referrerEmploymentEvents, [full(referrerEmploymentEvents, { canonicalPersonId, canonicalUserId: id, employmentVersion: 1, operationId: "operation-id-secret", intentId: `intent-${marker}`, version: 1, kind: "verified", previousCompanyDomain: `prev-${marker}.example`, nextCompanyDomain: `${marker}.example`, previousWorkEmailFingerprint: "fingerprint-secret", nextWorkEmailFingerprint: "fingerprint-secret", previousVerifiedAt: NOW, verifiedAt: NOW, endedAt: null, createdAt: NOW })]],
    [moderationAppeals, [full(moderationAppeals, { id: id * 10 + 31, decisionId: id * 100, userId: id, statement: `Appeal ${marker}`, submittedAt: NOW, createdAt: NOW })]],
    [subscriptionCancellationFeedback, [full(subscriptionCancellationFeedback, { id: id * 10 + 32, userId: id, role: "seeker", subscriptionId: "sub-secret", reason: `Reason ${marker}`, outcome: "cancelled", createdAt: NOW })]],
    [seekerLevels, [full(seekerLevels, { id: id * 10 + 33, userId: id, level: 3, updatedAt: NOW })]],
    [trustScoreSnapshots, [full(trustScoreSnapshots, { id: id * 10 + 34, personId: canonicalPersonId, role: "referrer", scoringVersion: "v1", revision: 1, confirmedReferrals: 1, corroboratedInterviews: 0, offersOrHires: 0, acceptedClaims: 1, completedClaims: 0, lapsedClaims: 0, reviewedTotal: 1, repliedWithin3Days: 1, decidedRequests: 1, waitingRequests: 0, pitchReadinessScore: 80, interviewYieldPct: 0, perInterviewRatio: 0, completionRatePct: 0, timelyResponsePct: 100, referralAcceptancePct: 100, score: 80, band: "good", checkLowInterviewYield: false, checkHighClaimLapse: false, checkLowTimelyReply: false, checkWeakPitchReadiness: false, computedAt: NOW })]],
    [seekerAgentDrafts, [full(seekerAgentDrafts, { id: id * 10 + 35, grantId, userId: id, companySlug: `agent-draft-${marker}`, targetRoleUrl: `https://careers.${marker}.example/agent`, note: `Agent draft ${marker}`, jobLevel: 3, creditCost: 1, status: "draft", createdAt: NOW, updatedAt: NOW })]],
    [seekerAgentEvents, [full(seekerAgentEvents, { id: id * 10 + 36, userId: id, grantId, agentName: `Agent ${marker}`, action: "lookup", outcome: "ok", detail: `Detail ${marker}`, createdAt: NOW })]],
    [assistantConnections, [full(assistantConnections, { id: id * 10 + 37, userId: id, provider: "mcp", appName: `App ${marker}`, scopes: "[]", status: "connected", connectedAt: NOW, lastUsedAt: NOW, revokedAt: null, createdAt: NOW })]],
    [developerApps, [full(developerApps, { id: id * 10 + 38, userId: id, name: `Dev App ${marker}`, kind: "mcp", description: `Desc ${marker}`, website: `https://${marker}.example`, redirectUrls: "[]", scopes: "[]", status: "active", rejectReasons: "[]", webhookUrl: "slack-webhook-secret", clientId: `client-${marker}`, createdAt: NOW, updatedAt: NOW })]],
    [askInviteLinks, [full(askInviteLinks, { id: id * 10 + 39, referralRequestId: requestId, createdByUserId: id, linkTokenHash: "invite-link-token-hash-secret", status: "active", claimedByUserId: null, claimedAt: null, reservationExpiresAt: null, activeRequestKey: `invite-${marker}`, expiresAt: NOW, closedAt: null, createdAt: NOW })]],
    [referralReviewDeliveries, [full(referralReviewDeliveries, { id: id * 10 + 40, referralRequestId: requestId, referrerId: id, channel: "email", grantVersion: 1, status: "sent", attemptCount: 1, leaseOwner: "lease-secret", leaseExpiresAt: NOW, nextAttemptAt: NOW, ownerAlertStatus: null, ownerAlertLeaseOwner: null, ownerAlertLeaseExpiresAt: null, ownerAlertSentAt: null, providerMessageId: "provider-message-id-secret", lastError: "error-secret", sentAt: NOW, createdAt: NOW, updatedAt: NOW })]],
    [referrerReviewEmailLinks, [full(referrerReviewEmailLinks, { id: id * 10 + 41, referralRequestId: requestId, referrerId: id, linkToken: "review-link-token-secret", expiresAt: NOW, consumedAt: null, grantVersion: 1, rotatedAt: null, createdAt: NOW })]],
    [companyClaimChallenges, [full(companyClaimChallenges, { id: id * 10 + 42, userId: id, domain: `${marker}.example`, tokenHash: "claim-challenge-token-hash-secret", createdAt: NOW, expiresAt: NOW, consumedAt: null })]],
    [referralDocumentAccessGrants, [full(referralDocumentAccessGrants, { id: id * 10 + 43, referralRequestId: requestId, referrerId: id, requestRevision: 1, grantVersion: 1, grantedAt: NOW, expiresAt: NOW, revokedAt: null, revokeReason: null, createdAt: NOW })]],
    [referralAvailabilitySlots, [full(referralAvailabilitySlots, { id: id * 10 + 44, referrerId: id, companyDomain: `${marker}.example`, referralRequestId: requestId, status: "open", activeRequestKey: `slot-${marker}`, openedAt: NOW, releasedAt: null })]],
    [askWorkItems, [full(askWorkItems, { id: id * 10 + 45, referralRequestId: requestId, workItemId: id * 1000, title: `Work ${marker}`, kind: "link", source: "portfolio", url: `https://${marker}.example/work`, position: 0, createdAt: NOW })]],
    [askOrigins, [full(askOrigins, { referralRequestId: requestId, channel: "web", agentGrantId: null, createdAt: NOW })]],
    [askCosts, [full(askCosts, { id: id * 10 + 46, referralRequestId: requestId, jobLevel: 3, creditCost: 1, source: "plan", createdAt: NOW })]],
    [personalReferralRewards, [full(personalReferralRewards, { id: id * 10 + 47, invitationId: id * 100, inviterUserId: id, joinerUserId: other, joinerEmailHash: "fingerprint-secret", tokenCount: 1, createdAt: NOW })]],
    [companyCoverageRewards, [full(companyCoverageRewards, { id: id * 10 + 48, invitationId: id * 100, inviterUserId: id, joinerUserId: other, tokenCount: 1, createdAt: NOW })]],
    [planCreditGrants, [full(planCreditGrants, { id: id * 10 + 49, userId: id, role: "seeker", source: "plan", grantKey: `grant-${marker}`, planId: "early", subscriptionId: "sub-secret", cycleKey: "2026-12", tokenCount: 3, creditsRemaining: 2, status: "active", grantedAt: NOW, expiresAt: NOW, closedAt: null, createdAt: NOW })]],
    [promoCreditGrants, [full(promoCreditGrants, { id: id * 10 + 50, userId: id, role: "seeker", tokenCount: 1, creditsRemaining: 1, status: "active", source: "promo", providerRef: "provider-ref-secret", grantedAt: NOW, expiresAt: NOW, consumedAt: null, revokedAt: null, revokedReason: null, createdAt: NOW })]],
    [bandedReferralBalances, [full(bandedReferralBalances, { id: id * 10 + 51, userId: id, level: 3, includedRemaining: 2, includedCycleKey: "2026-12", includedExpiresAt: NOW, purchasedRemaining: 1, updatedAt: NOW })]],
    [billingInvoices, [full(billingInvoices, { id: id * 10 + 52, provider: "chargebee", site: "site-secret", providerInvoiceId: "provider-invoice-id-secret", userId: id, role: "seeker", kind: "subscription", subscriptionId: "sub-secret", planId: "early", billingPeriod: "monthly", tokenCount: 3, amount: 449, amountRefunded: 0, currency: "USD", status: "paid", paidAt: NOW, resourceVersion: "v1", createdAt: NOW, updatedAt: NOW })]],
    [billingCustomers, [full(billingCustomers, { id: id * 10 + 53, userId: id, role: "seeker", provider: "chargebee", site: "site-secret", providerCustomerId: "provider-customer-id-secret", createdAt: NOW, updatedAt: NOW })]],
    [companyBonusReports, [full(companyBonusReports, { id: id * 10 + 54, companyId, reporterUserId: id, reason: `Bonus ${marker}`, note: `Bonus note ${marker}`, suggestedSourceUrl: `https://${marker}.example/bonus`, status: "open", createdAt: NOW, reviewedAt: null, reviewedByUserId: null })]],
    [referralTransitionEvents, [full(referralTransitionEvents, { id: id * 10 + 60, referralRequestId: isSeeker ? 502 : 501, operationKey: `op-${marker}`, actorUserId: id, action: isSeeker ? "accepted" : "passed", fromStatus: "pending", resultingStatus: isSeeker ? "approved" : "declined", resultingRevision: 1, referenceId: null, vouchBasis: null, createdAt: NOW })]],
  ];
  return rows;
}

function seed() {
  const seekerRows = seedPerson(SEEKER, PERSON, "A");
  const otherRows = seedPerson(OTHER, OTHER_PERSON, "Bprivate");
  const merge = (table: MySqlTable) => [...seekerRows, ...otherRows].filter(([t]) => t === table).flatMap(([, rows]) => rows);
  store.reset([
    [users, [person(SEEKER, "Seeker A", "a@example.test", PERSON), person(OTHER, "Other B", "b@example.test", OTHER_PERSON)]],
    [profiles, [full(profiles, { id: 1, userId: SEEKER, accountType: "job_seeker", headline: "A headline", location: "A city", bio: "A bio", company: null, workEmailDomain: null, workEmailVerifiedAt: null, currentTitle: null, skills: null, experience: null, expertise: null, createdAt: NOW, updatedAt: NOW })]],
    [companies, [full(companies, { id: 100, slug: "acme-a", name: "Acme A", initials: "AA", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0 }), full(companies, { id: 200, slug: "acme-other", name: "Acme Other", initials: "AO", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0 })]],
    [companyDomains, [full(companyDomains, { id: 1, companyId: 100, domain: "acme-a.example", isPrimary: true }), full(companyDomains, { id: 2, companyId: 200, domain: "acme-other.example", isPrimary: true })]],
    [jobs, [full(jobs, { id: 11, company: "acme-a.example", title: "Role A", targetRoleUrl: "https://careers.acme-a.example/role" }), full(jobs, { id: 12, company: "acme-other.example", title: "Role Other", targetRoleUrl: "https://careers.acme-other.example/role" })]],
    [referralRequests, [full(referralRequests, { id: 501, jobId: 11, jobSeekerId: SEEKER, referrerId: OTHER, personalPitch: "Pitch A", status: "approved", revision: 1, referrerMessage: "Message A", createdAt: NOW, updatedAt: NOW }), full(referralRequests, { id: 502, jobId: 12, jobSeekerId: OTHER, referrerId: SEEKER, personalPitch: "Pitch B", status: "approved", revision: 1, referrerMessage: "Message B", createdAt: NOW, updatedAt: NOW })]],
    [referralAttachments, [full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: 501, fileName: "resume-a.pdf", fileKey: "key-a", mimeType: "application/pdf", fileSize: 10, createdAt: NOW })]],
    [messages, [full(messages, { id: 1, referralRequestId: 501, senderId: SEEKER, recipientId: OTHER, body: "Hello A", readAt: null, createdAt: NOW })]],
    [companyOpportunities, []],
    [tokenBalances, [full(tokenBalances, { id: 81, userId: SEEKER, role: "seeker", balance: 1, monthlyCreditsRemaining: 1, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free", updatedAt: NOW })]],
    [tokenTransactions, [full(tokenTransactions, { id: 1, userId: SEEKER, role: "seeker", tokenCount: 1, kind: "grant", createdAt: NOW })]],
    [privacyRequests, [full(privacyRequests, { id: 7, userId: SEEKER, kind: "erasure", status: "declined", source: "account_settings", resolution: null, createdAt: NOW, updatedAt: NOW })]],
    [webPushSubscriptions, []],
    ...Array.from(new Map([...seekerRows, ...otherRows].map(([table]) => [table, table])).entries()).map(([, table]) => [table, merge(table)] as const),
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("personal-data export completeness", () => {
  it("returns every new person-owned section and keeps the existing sections", async () => {
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    for (const section of [...EXISTING_SECTIONS, ...NEW_SECTIONS]) expect(exported, `missing section ${section}`).toHaveProperty(section);
    expect(exported.format).toBe("skipwait.me-personal-data-export-v1");
    expect(exported.account).toMatchObject({ id: SEEKER, name: "Seeker A", email: "a@example.test" });
    expect(exported.account).not.toHaveProperty("openId");
    expect(exported.account).not.toHaveProperty("canonicalPersonId");
  });

  it("returns only the signed-in person's own rows in every new section", async () => {
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    const text = JSON.stringify(exported);
    expect(text).toContain("A");
    expect(text).not.toContain("Bprivate");
    expect(text).not.toContain("Other B");
    expect(text).not.toContain("b@example.test");
    expect(text).not.toContain("Pitch B");
    expect(text).not.toContain("Message B");
    // Spot-check the shapes of the grouped sections.
    expect(exported.accountPreferences).toEqual([expect.objectContaining({ timeZone: "Zone/A" })]);
    expect(exported.jobAlerts).toEqual({ savedSearches: [expect.objectContaining({ query: "Query A" })], watchedCompanies: [expect.objectContaining({ companyDomain: "A.example" })] });
    expect(exported.consents).toEqual({
      openReferrals: [expect.objectContaining({ source: "source-A" })],
      referrerSearch: [expect.objectContaining({ consent: "granted" })],
      referrerSearchExclusions: [expect.objectContaining({ companyName: "Acme A", companyDomain: "acme-a.example" })],
      talentDiscovery: [expect.objectContaining({ policyVersion: "v1", grantedAt: NOW, revokedAt: null })],
      hiddenCompanies: [expect.objectContaining({ companyName: "Hidden A" })],
    });
    expect(exported.agentGrants).toEqual({ grants: [expect.objectContaining({ name: "Grant A", keyPrefix: "sk_A" })], pausedAt: NOW, updatedAt: NOW });
    expect(exported.referrerRequests).toEqual({ requests: [expect.objectContaining({ id: 502, companyDomain: "acme-other.example" })], transitions: [expect.objectContaining({ referralRequestId: 502, action: "accepted" })] });
    expect(exported.passkeys).toEqual([expect.objectContaining({ deviceName: "Device A" })]);
    expect(exported.blocks).toEqual([expect.objectContaining({ blockedUserId: OTHER, reason: "Block A" })]);
    expect(exported.referrerRequests.requests[0]).not.toHaveProperty("personalPitch");
    expect(exported.referrerRequests.requests[0]).not.toHaveProperty("referrerMessage");
  });

  it("never includes a live token, hash, ciphertext, webhook URL, screenshot byte or provider secret", async () => {
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    const text = JSON.stringify(exported);
    for (const secret of SECRETS) expect(text, `leaked ${secret}`).not.toContain(secret);
    expect(text).not.toContain("credential-A");
    expect(text).not.toContain("public-key-A");
    expect(text).not.toContain("alias-open-A");
    expect(text).not.toContain("person-7");
    expect(text).not.toContain("person-8");
  });

  it("builds a ZIP whose README lists every section and whose files carry no secret", async () => {
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    const zip = buildExportZip(exported);
    const files = unzipSync(new Uint8Array(zip));
    const readme = strFromU8(files["README.txt"]);
    for (const section of [...EXISTING_SECTIONS, ...NEW_SECTIONS]) {
      expect(files[`${section}.json`], `missing ${section}.json`).toBeDefined();
      expect(readme).toContain(`- ${section}.json`);
    }
    const all = Object.values(files).map(bytes => strFromU8(bytes)).join("\n");
    for (const secret of SECRETS) expect(all, `leaked ${secret}`).not.toContain(secret);
  });

  it("returns user-keyed rows and empty canonical-person sections when the account has no canonical person", async () => {
    store.reset([[users, [person(SEEKER, "Solo", "solo@example.test", null as unknown as number)]], [accountPreferences, [full(accountPreferences, { id: 1, userId: SEEKER, timeZone: "UTC", updatedAt: NOW })]], [notifications, []]]);
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    expect(exported.accountPreferences).toEqual([expect.objectContaining({ timeZone: "UTC" })]);
    expect(exported.consents).toEqual({ openReferrals: [], referrerSearch: [], referrerSearchExclusions: [], talentDiscovery: [], hiddenCompanies: [] });
    expect(exported.circles).toEqual([]);
    expect(exported.drives).toEqual([]);
    expect(exported.passkeys).toEqual([]);
  });
});
