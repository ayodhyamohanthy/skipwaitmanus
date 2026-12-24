import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askCosts, askInviteLinks, canonicalPeople, companies, companyDomains, identityEmailOwners, identityLinkAudits, jobs, notifications,
  operationalActivityLogs, personalReferralInvites, planCreditGrants, profiles, promoCreditGrants, referralAttachments,
  referralAvailabilitySlots, referralDocumentAccessGrants, referralRequestPasses, referralRequests, referralReviewDeliveries,
  referralShareCards, referralTransitionEvents, referrerContinuityIntents, referrerEmploymentEvents, referrerReviewEmailLinks,
  referrerSlackWebhooks, tokenBalances, tokenTransactions, userBlocks, users, verifiedLoginAliases, workEmailOtpReceipts,
} from "../drizzle/schema";
import { continuityIntentSchema, continuityResultSchema, REFERRER_CONTINUITY_ENABLED, REFERRER_EMPLOYMENT_CHANGE_ENABLED, type ContinuityIntent } from "../shared/referrerContinuity";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { referrerEmploymentAllowsDomains } from "./coverageDelivery";
import type { ContinuityTx } from "./identityEmailOwnership";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import {
  claimCompanyReferralRequest, claimReferralReviewDelivery, deliverWaitingAsksToReferrer, getAccessibleReferralAttachment,
  getClaimedCompanyReferralDetail, getOrCreateReferralShareCard, getPublicReferralShareCard, oneClickReviewReferralRequest,
  openCompanyReferralAvailability, prepareReferrerReviewEmailNotifications, readReferrerCallerEmploymentTx, resolveReferrerReviewEmailLink, reviewReferralRequest,
  tryDeliverWaitingAsk,
} from "./db";
import { isAcceptingReferrer, isReferrerDocumentAccessActive } from "./referrerDocumentAccess";
import { dispatchReferralReviewDeliveries } from "./referralReviewDispatch";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { employmentReceiptDigest } from "./referrerEmploymentStore";
import { workEmailStorageKeys } from "./workEmailKey";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const NOW = new Date("2026-12-16T12:00:00.000Z");
const EPOCH = new Date("2026-12-01T00:00:00.000Z");
const OLD_VERIFIED_AT = new Date("2026-12-10T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const PERSON = 11;
const REFERRER = 21;
const SEEKER = 7;
const LEGACY_REFERRER = 4;
const REQUEST_ID = 501;
const NEW_REQUEST_ID = 502;
const OLD_JOB = 11;
const NEW_JOB = 12;
const RESUME_ID = 77;
const SHARE_TOKEN = "shareTokenForEmploymentCallers01";
const oldEmail = "employee@acme.test";
const nextEmail = "employee@next.test";
const receipt = "A".repeat(43);
const digest = employmentReceiptDigest(receipt);
const nextFingerprint = workEmailStorageKeys(nextEmail).write;
const oldFingerprint = workEmailStorageKeys(oldEmail).write;
const intentId = "12345678-1234-4123-8123-123456789abc";
const operationId = "22345678-1234-4123-8123-123456789abc";
const source = { sourcePersonId: PERSON, sourceUserId: REFERRER, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: EPOCH.getTime(), expectedEmploymentVersion: 0 };
const disposition = { releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0, revokedGrants: 0, closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0 };

/** A validated committed-move/gap continuity receipt row, matching what commitEmploymentChangeTx writes. */
function committedIntent(kind: "moved" | "gap"): ContinuityIntent {
  const common = { version: 1, intentId, operationId, source, stateDigest: "b".repeat(64) };
  const gap = kind === "gap";
  const proof = gap
    ? { ...common, provedAt: NOW.toISOString(), kind: "gap" as const, personalLoginUsable: true as const }
    : { ...common, provedAt: NOW.toISOString(), kind: "work_email_otp" as const, purpose: "work_email_enrollment" as const, workEmailDomain: "next.test", workEmailFingerprint: nextFingerprint, receiptDigest: digest };
  const state = { version: 1 as const, personalLogin: "linked" as const, employment: gap ? "gap" as const : "verified" as const,
    companyDomain: gap ? null : "next.test", companyName: null, companyInitials: null, employmentVersion: 1, canChangeEmployment: true,
    history: { acceptedCount: 0, referredCount: 0 } };
  const result = continuityResultSchema.parse({ version: 1, kind: gap ? "employment_gap" : "employment_verified", state, disposition });
  return continuityIntentSchema.parse({
    ...common,
    target: gap ? { kind: "gap" } : { kind: "work_email_otp", workEmailDomain: "next.test", workEmailFingerprint: nextFingerprint, receiptDigest: digest },
    createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 600_000).toISOString(), attempts: 1, state: "committed",
    result, consumedAt: NOW.toISOString(), cancelledAt: null, expiredAt: null, proof,
  });
}

function employmentEvent(kind: "moved" | "gap"): Row {
  const gap = kind === "gap";
  return full(referrerEmploymentEvents, {
    canonicalPersonId: PERSON, canonicalUserId: REFERRER, employmentVersion: 1, operationId, intentId, version: 1, kind,
    previousCompanyDomain: "acme.test", nextCompanyDomain: gap ? null : "next.test",
    previousWorkEmailFingerprint: oldFingerprint, nextWorkEmailFingerprint: gap ? null : nextFingerprint,
    previousVerifiedAt: OLD_VERIFIED_AT, verifiedAt: gap ? null : NOW, endedAt: NOW, createdAt: NOW,
  });
}

const user = (id: number, email: string, over: Row = {}): Row => full(users, { id, openId: `user-${id}`, name: `User ${id}`, email, suspended: false, role: "user", sessionsValidAfter: EPOCH, ...over });
const employee = (id: number, userId: number, domain: string | null, over: Row = {}): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: domain === null ? null : OLD_VERIFIED_AT, paused: false, referralCapacity: 3, notifyNewAsk: true, ...over });
const workAlias = (id: number, email: string, over: Row = {}): Row => full(verifiedLoginAliases, { id, provider: "work_email_otp", subject: email, openId: `workemail:${email}`, canonicalPersonId: PERSON, canonicalUserId: REFERRER, normalizedVerifiedEmail: email, verifiedAt: OLD_VERIFIED_AT, createdAt: OLD_VERIFIED_AT, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null, ...over });
const personalAlias = (id: number, provider: "workos" | "workos_password", over: Row = {}): Row => full(verifiedLoginAliases, { id, provider, subject: "personal_subject", openId: `personal-${provider}`, canonicalPersonId: PERSON, canonicalUserId: REFERRER, normalizedVerifiedEmail: provider === "workos" ? "person@example.test" : null, verifiedAt: EPOCH, createdAt: EPOCH, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null, ...over });
const job = (id: number, company: string): Row => full(jobs, { id, company, title: "Product Designer", targetRoleUrl: `https://careers.${company}/role`, jobFunction: null });
const ask = (over: Row = {}): Row => full(referralRequests, { id: REQUEST_ID, jobId: OLD_JOB, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: false, coverageVisibleAt: new Date(NOW.getTime() - 3600_000), coverageHeldAt: null, debitTransactionId: 61, createdAt: new Date(NOW.getTime() - 3600_000), updatedAt: new Date(NOW.getTime() - 3600_000), ...over });
const acceptanceEvent = (actorUserId: number): Row => full(referralTransitionEvents, { id: 40, referralRequestId: REQUEST_ID, operationKey: `one-click:${actorUserId}:approved`, actorUserId, action: "approve", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, referenceId: null, vouchBasis: null, createdAt: new Date(NOW.getTime() - 1800_000) });
const grant = (referrerId: number): Row => full(referralDocumentAccessGrants, { id: 9, referralRequestId: REQUEST_ID, referrerId, requestRevision: 2, grantVersion: 1, grantedAt: new Date(NOW.getTime() - 1800_000), expiresAt: new Date(NOW.getTime() + 30 * DAY), revokedAt: null, revokeReason: null });
const attachment = (): Row => full(referralAttachments, { id: RESUME_ID, ownerId: SEEKER, referralRequestId: REQUEST_ID, fileName: "Avery-Example-Resume.pdf", fileKey: "private/avery.pdf", mimeType: "application/pdf", fileSize: 2048 });
const wallet = (): Row => full(tokenBalances, { id: 81, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 2, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(NOW), plan: "free" });
const debit = (): Row => full(tokenTransactions, { id: 61, userId: SEEKER, role: "job_seeker", tokenCount: -1, kind: "direct_request", source: "monthly_allowance", sourceCycleKey: currentMonthlyCycleKey(NOW), reversesTransactionId: null, idempotencyKey: `ask:${REQUEST_ID}`, referenceType: "referral_request", referenceId: String(REQUEST_ID) });
const reviewLink = (referrerId: number, requestId = REQUEST_ID): Row => full(referrerReviewEmailLinks, { id: 51, referralRequestId: requestId, referrerId, linkToken: "a".repeat(48), expiresAt: new Date(NOW.getTime() + 7 * DAY), consumedAt: null, grantVersion: 1, rotatedAt: null });
const reviewDelivery = (referrerId: number, requestId = REQUEST_ID): Row => full(referralReviewDeliveries, { id: 71, referralRequestId: requestId, referrerId, channel: "email", grantVersion: 1, status: "pending", leaseOwner: null, leaseExpiresAt: null, attemptCount: 0, nextAttemptAt: null, createdAt: NOW });

type SeedOptions = {
  asks?: readonly Row[]; jobs?: readonly Row[]; profiles?: readonly Row[]; grants?: readonly Row[]; transitions?: readonly Row[];
  attachments?: readonly Row[]; notifications?: readonly Row[]; reviewLinks?: readonly Row[]; reviewDeliveries?: readonly Row[]; shareCards?: readonly Row[];
  change?: "moved" | "gap";
};
function defaultProfiles(change?: "moved" | "gap"): Row[] {
  if (change === "gap") return [employee(31, REFERRER, null), employee(33, LEGACY_REFERRER, "acme.test")];
  if (change === "moved") return [employee(31, REFERRER, "next.test", { workEmailVerifiedAt: NOW }), employee(33, LEGACY_REFERRER, "acme.test")];
  return [employee(31, REFERRER, "acme.test"), employee(33, LEGACY_REFERRER, "acme.test")];
}
function defaultAliases(change?: "moved" | "gap"): Row[] {
  const personal = [personalAlias(52, "workos"), personalAlias(53, "workos_password")];
  if (!change) return [workAlias(51, oldEmail), ...personal];
  const retired = workAlias(51, oldEmail, { retiredAt: NOW, retiredEmploymentVersion: 1, retirementReason: change });
  return change === "moved" ? [retired, workAlias(54, nextEmail, { verifiedAt: NOW, createdAt: NOW }), ...personal] : [retired, ...personal];
}
function seedRows(options: SeedOptions = {}): Seed {
  const change = options.change;
  return [
    [canonicalPeople, [full(canonicalPeople, { id: PERSON, normalizedVerifiedEmail: "person@example.test", suspended: false, reviewReason: null, sessionsValidAfter: EPOCH })]],
    [users, [
      user(REFERRER, "person@example.test", { canonicalPersonId: PERSON, openId: "canonical-account" }),
      user(SEEKER, "seeker@example.com"),
      user(LEGACY_REFERRER, "colleague@acme.test"),
    ]],
    [profiles, options.profiles ?? defaultProfiles(change)],
    [verifiedLoginAliases, defaultAliases(change)],
    [identityEmailOwners, []], [identityLinkAudits, []],
    [referrerContinuityIntents, change ? [encodeContinuityIntent(committedIntent(change)) as unknown as Row] : []],
    [referrerEmploymentEvents, change ? [employmentEvent(change)] : []],
    [workEmailOtpReceipts, [full(workEmailOtpReceipts, { id: 41, receiptHash: digest, email: nextFingerprint, userId: REFERRER, purpose: "work_email_enrollment", createdAt: NOW, expiresAt: new Date(NOW.getTime() + 600_000), usedAt: null })]],
    [jobs, options.jobs ?? [job(OLD_JOB, "acme.test")]],
    [referralRequests, options.asks ?? []],
    [referralAttachments, options.attachments ?? []],
    [referralDocumentAccessGrants, options.grants ?? []],
    [referralTransitionEvents, options.transitions ?? []],
    [referralRequestPasses, []],
    [notifications, options.notifications ?? []],
    [operationalActivityLogs, []],
    [referralAvailabilitySlots, []],
    [tokenBalances, [wallet()]],
    [tokenTransactions, [debit()]],
    [planCreditGrants, []], [promoCreditGrants, []],
    [askCosts, []], [askInviteLinks, []], [userBlocks, []],
    [referrerReviewEmailLinks, options.reviewLinks ?? []],
    [referralReviewDeliveries, options.reviewDeliveries ?? []],
    [referrerSlackWebhooks, []],
    [referralShareCards, options.shareCards ?? []],
    [personalReferralInvites, []],
    [companies, []], [companyDomains, []],
  ];
}

function commitEmployment(kind: "moved" | "gap", options: SeedOptions = {}) {
  store.reset(seedRows({ ...options, change: kind }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("current-employment eligibility contract", () => {
  it("keeps legacy accounts on the existing profile checks and scopes managed accounts to their current company", () => {
    expect(referrerEmploymentAllowsDomains({ managed: false }, ["acme.test"])).toBe(true);
    expect(referrerEmploymentAllowsDomains({ managed: true, companyDomain: "next.test", employmentVersion: 1 }, ["NEXT.test"])).toBe(true);
    expect(referrerEmploymentAllowsDomains({ managed: true, companyDomain: "next.test", employmentVersion: 1 }, ["acme.test"])).toBe(false);
  });

  it("closes the shared document-access predicate when current employment is refused, preserving legacy omission", () => {
    const input = { actorUserId: REFERRER, referrerId: REFERRER, requestStatus: "approved", passedByActor: false, grant: { revokedAt: null, expiresAt: new Date(NOW.getTime() + DAY) }, acceptedByActorAt: new Date(NOW.getTime() - 3600_000), now: NOW };
    expect(isAcceptingReferrer(input)).toBe(true);
    expect(isReferrerDocumentAccessActive(input)).toBe(true);
    expect(isAcceptingReferrer({ ...input, employmentVerified: true })).toBe(true);
    expect(isReferrerDocumentAccessActive({ ...input, employmentVerified: true })).toBe(true);
    expect(isAcceptingReferrer({ ...input, employmentVerified: false })).toBe(false);
    expect(isReferrerDocumentAccessActive({ ...input, employmentVerified: false })).toBe(false);
  });

  it("reads managed moved and gap authority strictly while leaving legacy accounts unmanaged", async () => {
    expect(REFERRER_CONTINUITY_ENABLED).toBe(false);
    expect(REFERRER_EMPLOYMENT_CHANGE_ENABLED).toBe(false);
    store.reset(seedRows());
    expect(await store.db.transaction(tx => readReferrerCallerEmploymentTx(tx, { userId: REFERRER, now: NOW }))).toEqual({ managed: false });
    expect(await store.db.transaction(tx => readReferrerCallerEmploymentTx(tx, { userId: LEGACY_REFERRER, now: NOW }))).toEqual({ managed: false });
    await commitEmployment("moved");
    expect(await store.db.transaction(tx => readReferrerCallerEmploymentTx(tx, { userId: REFERRER, now: NOW }))).toEqual({ managed: true, companyDomain: "next.test", employmentVersion: 1 });
    await commitEmployment("gap");
    await expect(store.db.transaction(tx => readReferrerCallerEmploymentTx(tx, { userId: REFERRER, now: NOW }))).rejects.toMatchObject({ code: "stale_employment" });
  });
});

describe("claim: current employment is asserted before the request lock", () => {
  it("keeps legacy profile-verified claims working", async () => {
    store.reset(seedRows({ asks: [ask({ referrerId: null })] }));
    const result = await claimCompanyReferralRequest(LEGACY_REFERRER, REQUEST_ID);
    expect(result).toMatchObject({ requestId: REQUEST_ID, claimed: true, companyDomain: "acme.test" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: LEGACY_REFERRER });
    expect(store.rows(referralTransitionEvents)).toEqual([expect.objectContaining({ actorUserId: LEGACY_REFERRER, action: "claim", resultingStatus: "pending" })]);
  });

  it("refuses an old-company claim after a move with no state change", async () => {
    await commitEmployment("moved", { asks: [ask({ referrerId: null })] });
    await expect(claimCompanyReferralRequest(REFERRER, REQUEST_ID)).rejects.toMatchObject({ code: "stale_employment" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, status: "pending", revision: 0 });
    expect(store.rows(referralTransitionEvents)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("allows a claim at the new current company after a move", async () => {
    await commitEmployment("moved", { jobs: [job(OLD_JOB, "acme.test"), job(NEW_JOB, "next.test")], asks: [ask({ referrerId: null, jobId: NEW_JOB })] });
    const result = await claimCompanyReferralRequest(REFERRER, REQUEST_ID);
    expect(result).toMatchObject({ claimed: true, companyDomain: "next.test" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: REFERRER });
  });

  it("refuses a claim after a gap without touching the ask", async () => {
    await commitEmployment("gap", { asks: [ask({ referrerId: null })] });
    await expect(claimCompanyReferralRequest(REFERRER, REQUEST_ID)).rejects.toMatchObject({ code: "stale_employment" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, status: "pending" });
    expect(store.rows(referralTransitionEvents)).toEqual([]);
  });
});

describe("allocation and delivery: ended employment receives no queue allocation or notice", () => {
  const waitingAsk = (over: Row = {}) => ask({ referrerId: null, waitingForCoverage: true, coverageQueuedAt: new Date(NOW.getTime() - DAY), coverageVisibleAt: null, coverageHeldAt: null, debitTransactionId: null, ...over });

  it("hands no old-company waiting ask to a moved-away employee", async () => {
    await commitEmployment("moved", { asks: [waitingAsk()] });
    expect(await deliverWaitingAsksToReferrer(REFERRER, "acme.test")).toEqual({ delivered: 0, held: 0, skipped: 0 });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, waitingForCoverage: true });
    expect(store.rows(referralAvailabilitySlots)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);
    expect(store.rows(tokenTransactions).filter(row => row.idempotencyKey?.startsWith("ask-delivery"))).toEqual([]);
  });

  it("hands no ask to an employee in a gap", async () => {
    await commitEmployment("gap", { asks: [waitingAsk()] });
    expect(await deliverWaitingAsksToReferrer(REFERRER, "acme.test")).toEqual({ delivered: 0, held: 0, skipped: 0 });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, waitingForCoverage: true });
    expect(store.rows(referralAvailabilitySlots)).toEqual([]);
  });

  it("delivers a new-company waiting ask after the move and through the hourly sweep", async () => {
    await commitEmployment("moved", { jobs: [job(OLD_JOB, "acme.test"), job(NEW_JOB, "next.test")], asks: [waitingAsk({ jobId: NEW_JOB })] });
    expect(await deliverWaitingAsksToReferrer(REFERRER, "next.test")).toEqual({ delivered: 1, held: 0, skipped: 0 });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: REFERRER, waitingForCoverage: false });
    expect(store.rows(referralAvailabilitySlots)).toEqual([expect.objectContaining({ referrerId: REFERRER, referralRequestId: REQUEST_ID, status: "allocated" })]);
    expect(store.rows(notifications)).toEqual(expect.arrayContaining([expect.objectContaining({ userId: REFERRER, kind: "ask_new" })]));

    store.reset(seedRows({ change: "moved", jobs: [job(OLD_JOB, "acme.test"), job(NEW_JOB, "next.test")], asks: [waitingAsk({ jobId: NEW_JOB })] }));
    expect(await tryDeliverWaitingAsk(REQUEST_ID)).toEqual(expect.objectContaining({ outcome: "delivered", referrerId: REFERRER, companyDomain: "next.test" }));
  });

  it("keeps the waiting ask untouched when the sweep sees only an ended-employment employee", async () => {
    await commitEmployment("moved", { asks: [waitingAsk()], profiles: [employee(31, REFERRER, "next.test", { workEmailVerifiedAt: NOW })] });
    expect(await tryDeliverWaitingAsk(REQUEST_ID)).toEqual({ outcome: "waiting", requestId: REQUEST_ID, returnedToWaiting: false });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, waitingForCoverage: true });
    expect(store.rows(referralAvailabilitySlots)).toEqual([]);
  });

  it("refuses opening queue capacity for a managed gap account", async () => {
    await commitEmployment("gap", { asks: [waitingAsk()] });
    await expect(openCompanyReferralAvailability(REFERRER, { slotCount: 1 })).rejects.toThrow(/verify your (work|company) email/i);
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ referrerId: null, waitingForCoverage: true });
    expect(store.rows(referralAvailabilitySlots)).toEqual([]);
  });
});

describe("accept and review: old-company authority ends at the move", () => {
  const claimedAsk = (over: Row = {}) => ask({ referrerId: REFERRER, jobId: OLD_JOB, ...over });

  it("refuses a claimed review on an old-company ask before any acceptance, grant or notice", async () => {
    await commitEmployment("moved", { asks: [claimedAsk()] });
    await expect(reviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" })).rejects.toMatchObject({ code: "stale_employment" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ status: "pending", revision: 0 });
    expect(store.rows(referralTransitionEvents)).toEqual([]);
    expect(store.rows(referralDocumentAccessGrants)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("refuses a one-click acceptance on an old-company ask and writes nothing", async () => {
    await commitEmployment("moved", { asks: [claimedAsk()] });
    await expect(oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" })).rejects.toMatchObject({ code: "stale_employment" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ status: "pending", referrerId: REFERRER });
    expect(store.rows(referralTransitionEvents)).toEqual([]);
    expect(store.rows(referralDocumentAccessGrants)).toEqual([]);
  });

  it("refuses an acceptance after a gap", async () => {
    await commitEmployment("gap", { asks: [claimedAsk()] });
    await expect(reviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" })).rejects.toMatchObject({ code: "stale_employment" });
    expect(store.rows(referralTransitionEvents)).toEqual([]);
    expect(store.rows(referralDocumentAccessGrants)).toEqual([]);
  });

  it("checks employment before reading the request: a gap account is refused stale, not not-found", async () => {
    await commitEmployment("gap");
    await expect(reviewReferralRequest(REFERRER, { requestId: 999999, decision: "approved", vouchBasis: "known_work" })).rejects.toMatchObject({ code: "stale_employment" });
  });

  it("allows acceptance at the new current company after a move", async () => {
    await commitEmployment("moved", { jobs: [job(OLD_JOB, "acme.test"), job(NEW_JOB, "next.test")], asks: [ask({ jobId: NEW_JOB, referrerId: REFERRER })] });
    const result = await oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    expect(result).toMatchObject({ status: "approved", companyDomain: "next.test" });
    expect(store.rows(referralRequests).find(row => row.id === REQUEST_ID)).toMatchObject({ status: "approved", referrerId: REFERRER });
    expect(store.rows(referralTransitionEvents)).toEqual([expect.objectContaining({ actorUserId: REFERRER, action: "approve", resultingStatus: "approved" })]);
    expect(store.rows(referralDocumentAccessGrants)).toEqual([expect.objectContaining({ referrerId: REFERRER, revokedAt: null })]);
  });
});

describe("document access follows current employment", () => {
  const acceptedOld = (actorUserId: number) => ({ asks: [ask({ referrerId: actorUserId, status: "approved", revision: 2 })], grants: [grant(actorUserId)], transitions: [acceptanceEvent(actorUserId)], attachments: [attachment()] });

  it("hides old-company detail and attachments from a moved-away accepting referrer", async () => {
    await commitEmployment("moved", acceptedOld(REFERRER));
    expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toBeUndefined();
    expect(await getAccessibleReferralAttachment(REFERRER, RESUME_ID)).toBeUndefined();
  });

  it("hides old-company detail and attachments after a gap", async () => {
    await commitEmployment("gap", acceptedOld(REFERRER));
    expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toBeUndefined();
    expect(await getAccessibleReferralAttachment(REFERRER, RESUME_ID)).toBeUndefined();
  });

  it("keeps legacy accepted access working without continuity events", async () => {
    store.reset(seedRows(acceptedOld(LEGACY_REFERRER)));
    expect(await getClaimedCompanyReferralDetail(LEGACY_REFERRER, REQUEST_ID)).toMatchObject({ id: REQUEST_ID, documentAccessActive: true });
    expect(await getAccessibleReferralAttachment(LEGACY_REFERRER, RESUME_ID)).toMatchObject({ id: RESUME_ID, fileName: "Avery-Example-Resume.pdf" });
  });

  it("keeps document access at the new current company after a move", async () => {
    await commitEmployment("moved", {
      jobs: [job(OLD_JOB, "acme.test"), job(NEW_JOB, "next.test")],
      asks: [ask({ referrerId: REFERRER, status: "approved", revision: 2, jobId: NEW_JOB })],
      grants: [grant(REFERRER)], transitions: [acceptanceEvent(REFERRER)], attachments: [attachment()],
    });
    expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toMatchObject({ id: REQUEST_ID, companyDomain: "next.test", documentAccessActive: true });
    expect(await getAccessibleReferralAttachment(REFERRER, RESUME_ID)).toMatchObject({ id: RESUME_ID });
  });
});

describe("deferred email/Slack dispatch rechecks current employment", () => {
  it("does not prepare or lease an old-company review link for a moved-away referrer", async () => {
    await commitEmployment("moved", {
      asks: [ask({ referrerId: REFERRER })], reviewLinks: [reviewLink(REFERRER)], reviewDeliveries: [reviewDelivery(REFERRER)],
    });
    expect(await prepareReferrerReviewEmailNotifications(REQUEST_ID)).toEqual([]);
    expect(await claimReferralReviewDelivery(REQUEST_ID, REFERRER, "email", "lease-1")).toBeUndefined();
    expect(store.rows(referralReviewDeliveries).find(row => row.id === 71)).toMatchObject({ status: "pending", leaseOwner: null, attemptCount: 0 });
  });

  it("does not lease after a gap", async () => {
    await commitEmployment("gap", {
      asks: [ask({ referrerId: REFERRER })], reviewLinks: [reviewLink(REFERRER)], reviewDeliveries: [reviewDelivery(REFERRER)],
    });
    expect(await claimReferralReviewDelivery(REQUEST_ID, REFERRER, "email", "lease-1")).toBeUndefined();
    expect(await claimReferralReviewDelivery(REQUEST_ID, REFERRER, "slack", "lease-2")).toBeUndefined();
    expect(store.rows(referralReviewDeliveries).find(row => row.id === 71)).toMatchObject({ status: "pending", leaseOwner: null });
  });

  it("keeps legacy review-email leasing working", async () => {
    store.reset(seedRows({ asks: [ask({ referrerId: LEGACY_REFERRER })], reviewLinks: [reviewLink(LEGACY_REFERRER)], reviewDeliveries: [reviewDelivery(LEGACY_REFERRER)] }));
    const lease = await claimReferralReviewDelivery(REQUEST_ID, LEGACY_REFERRER, "email", "lease-legacy");
    expect(lease).toMatchObject({ id: 71, leaseOwner: "lease-legacy" });
    expect(store.rows(referralReviewDeliveries).find(row => row.id === 71)).toMatchObject({ status: "leased", leaseOwner: "lease-legacy", attemptCount: 1 });
  });

  it("refuses an old-company review link after a move while a legacy link still resolves", async () => {
    await commitEmployment("moved", { asks: [ask({ referrerId: REFERRER })], reviewLinks: [reviewLink(REFERRER)] });
    await expect(resolveReferrerReviewEmailLink(REFERRER, "a".repeat(48))).rejects.toThrow(/review link is unavailable/i);
    store.reset(seedRows({ asks: [ask({ referrerId: LEGACY_REFERRER })], reviewLinks: [reviewLink(LEGACY_REFERRER)] }));
    expect(await resolveReferrerReviewEmailLink(LEGACY_REFERRER, "a".repeat(48))).toEqual({ requestId: REQUEST_ID });
  });

  it("initial dispatch sends no email or Slack to a moved-away old-company referrer", async () => {
    await commitEmployment("moved", { asks: [ask({ referrerId: REFERRER })], reviewLinks: [reviewLink(REFERRER)], reviewDeliveries: [reviewDelivery(REFERRER)] });
    const send = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const slack = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const dispatched = Promise.withResolvers<void>();
    const records: string[] = [];
    dispatchReferralReviewDeliveries({
      deps: {
        prepareReferrerReviewEmailNotifications, claimReferralReviewDelivery, completeReferralReviewDelivery: async () => ({ recorded: true }),
        sendReferrerReviewEmail: send, getActiveReferrerSlackWebhooks: async () => [{ referrerId: REFERRER, webhookUrl: "https://hooks.slack.com/fixture" }], sendReferrerSlackDelivery: slack,
      },
      record: record => { records.push(record.action); if (record.action.endsWith("review_email_dispatched")) dispatched.resolve(); },
      origin: "https://skipwait.me", result: { requestId: REQUEST_ID, companyDomain: "acme.test" }, actorUserId: SEEKER,
    });
    await dispatched.promise;
    expect(send).not.toHaveBeenCalled();
    expect(slack).not.toHaveBeenCalled();
    expect(records).toEqual(["company_referral.review_email_dispatched"]);
    expect(store.rows(referralReviewDeliveries).find(row => row.id === 71)).toMatchObject({ status: "pending", leaseOwner: null });
  });
});

describe("share cards follow current employment", () => {
  const accepted = { asks: [ask({ referrerId: REFERRER, status: "approved", revision: 2 })], grants: [grant(REFERRER)], transitions: [acceptanceEvent(REFERRER)] };
  const shareCard = (): Row => full(referralShareCards, { id: 91, referralRequestId: REQUEST_ID, createdByUserId: REFERRER, shareToken: SHARE_TOKEN, isActive: true, createdAt: NOW, revokedAt: null });

  it("refuses a moved-away referrer's share-card access and hides their public card", async () => {
    await commitEmployment("moved", { ...accepted, shareCards: [shareCard()] });
    await expect(getOrCreateReferralShareCard(REFERRER, REQUEST_ID)).rejects.toThrow(/not part of this private referral/i);
    expect(await getPublicReferralShareCard(SHARE_TOKEN)).toBeUndefined();
    expect(store.rows(referralShareCards)).toEqual([expect.objectContaining({ shareToken: SHARE_TOKEN, isActive: true })]);
  });

  it("refuses share-card access after a gap", async () => {
    await commitEmployment("gap", { ...accepted, shareCards: [shareCard()] });
    await expect(getOrCreateReferralShareCard(REFERRER, REQUEST_ID)).rejects.toThrow(/not part of this private referral/i);
    expect(await getPublicReferralShareCard(SHARE_TOKEN)).toBeUndefined();
  });
});
