import { createHash } from "node:crypto";
import express from "express";
import { getTableName, type Table } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyCoverageInvitations, companyCoverageRewards, companyDomains, jobs, notifications,
  profiles, referralDocumentAccessGrants, referralRequestPasses, referralRequests, referralTransitionEvents, referrerEmploymentEvents,
  tokenBalances, tokenTransactions, users, verifiedLoginAliases, workEmailOtpReceipts,
} from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { supplyRewardSummarySchema, type SupplyRewardSummary } from "../shared/supplyReward";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import type { LedgerTx } from "./creditLedger";
import {
  createPendingSupplyRewardTx, expireSupplyRewardGrantsTx, readMonthlySupplyRewardShare, readSupplyRewardSummaryTx,
  resolveCanonicalPersonIdTx, supplyRewardGrants, supplyRewardLedgerCycleKey, unlockSupplyRewardForDecisionTx,
} from "./supplyReward";
import { claimCompanyReferralRequest, completeWorkEmailOtpEnrollment, fulfillCompanyCoverageInvitation, getSupplyRewardSummary, oneClickReviewReferralRequest } from "./db";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const switches = vi.hoisted(() => ({ supplyRewardV2: true }));
vi.mock("../shared/supplyReward", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/supplyReward")>();
  return { ...actual, get SUPPLY_REWARD_V2_ENABLED() { return switches.supplyRewardV2; } };
});
const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

const NOW = new Date("2026-12-15T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const SEEKER = 7;
const SEEKER_PERSON = 70;
const INVITER = 11;
const INVITER_PERSON = 110;
const JOINER = 12;
const JOINER_PERSON = 120;
const INVITE_CODE = "cov-1";
const REQUEST_ID = 501;
const earlier = new Date("2026-01-01T00:00:00.000Z");
const verifiedAt = new Date("2026-11-01T00:00:00.000Z");

const baseUsers = (extra: Row[] = [], overrides: Record<number, Row> = {}): Row[] => [
  { id: SEEKER, openId: "seeker-7", canonicalPersonId: SEEKER_PERSON, email: "seeker@example.com", name: "Sam Seeker", suspended: false, sessionsValidAfter: earlier },
  { id: INVITER, openId: "inviter-11", canonicalPersonId: INVITER_PERSON, email: "inviter@example.com", name: "Ines Inviter", suspended: false, sessionsValidAfter: earlier },
  { id: JOINER, openId: "joiner-12", canonicalPersonId: JOINER_PERSON, email: "joiner@acme.com", name: "Jay Joiner", suspended: false, sessionsValidAfter: earlier },
  ...extra,
].map(row => ({ ...row, ...(overrides[row.id as number] ?? {}) }));
const people = (): Row[] => [SEEKER_PERSON, INVITER_PERSON, JOINER_PERSON].map(id => ({ id, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, sessionsValidAfter: earlier }));
const grant = (id: number, extra: Row = {}): Row => ({
  id, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER, joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER,
  companyKey: "company:1", companyDomain: "acme.com", invitationId: 5, status: "pending_first_decision", grantedMonthKey: null,
  unitsGranted: 3, unitsRemaining: 0, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null,
  createdAt: earlier, updatedAt: earlier, ...extra,
});

function baseRows(overrides: Record<string, Row[]> = {}): Array<[MySqlTable, Row[]]> {
  const defaults: Array<[MySqlTable, Row[]]> = [
    [users, baseUsers()],
    [canonicalPeople, people()],
    [profiles, [{ id: 31, userId: JOINER, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt, paused: false, company: "acme.com", isOnboarded: true }]],
    [companies, [{ id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Software", location: "Remote", functions: "[]", blurb: "Acme", status: "listed", sortOrder: 0 }]],
    [companyDomains, [{ id: 1, companyId: 1, domain: "acme.com", isPrimary: true }, { id: 2, companyId: 1, domain: "us.acme.com", isPrimary: false }]],
    [jobs, [{ id: 11, company: "acme.com", title: "Engineer", targetRoleUrl: "https://careers.acme.com/jobs/1", jobFunction: null, description: "Build" }]],
    [referralRequests, [{ id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, referrerId: null, status: "pending", revision: 1, personalPitch: "Hi", referrerMessage: null, debitTransactionId: null, waitingForCoverage: false, coverageQueuedAt: null, coverageVisibleAt: null, coverageHeldAt: null, idempotencyKey: "req-1", requestFingerprint: "fp", opportunityId: null, firstLookReferrerId: null, firstLookUntil: null, askRulesVersion: null, askRuleAnswers: null, createdAt: new Date("2026-12-10T00:00:00.000Z") }]],
    [workEmailOtpReceipts, [{ id: 3, receiptHash: createHash("sha256").update("receipt-12").digest("hex"), email: "joiner@acme.com", userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null }]],
    [companyCoverageInvitations, [{ id: 5, inviteCode: INVITE_CODE, inviterUserId: INVITER, companyDomain: "acme.com", referralRequestId: null, status: "active", joinerUserId: null, completedAt: null, createdAt: earlier }]],
    [companyCoverageRewards, []], [notifications, []], [tokenTransactions, []], [tokenBalances, []], [supplyRewardGrants, []],
    [referralTransitionEvents, []], [referralDocumentAccessGrants, []], [referralRequestPasses, []], [referrerEmploymentEvents, []], [verifiedLoginAliases, []],
  ];
  return defaults.map(([table, rows]) => [table, overrides[getTableName(table)] ?? rows] as [MySqlTable, Row[]]);
}

const store = createInMemoryDrizzle();
const tx = () => store.db as unknown as LedgerTx;
const resetStore = (overrides: Record<string, Row[]> = {}) => store.reset(baseRows(overrides));

beforeEach(() => {
  switches.supplyRewardV2 = true;
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  dbMocks.createPool.mockResolvedValue({});
  dbMocks.drizzle.mockReturnValue(store.db);
  resetStore();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("D-473 pending supply grant at work-email verification", () => {
  it("creates one pending grant at an active invitation, notifies the inviter and grants no units yet", async () => {
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" });
    expect(result).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(store.rows(supplyRewardGrants)).toEqual([expect.objectContaining({
      inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER, joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER,
      companyKey: "company:1", companyDomain: "acme.com", invitationId: 5, status: "pending_first_decision", grantedMonthKey: null,
      unitsGranted: 3, unitsRemaining: 0, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null,
    })]);
    expect(store.rows(companyCoverageInvitations)[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
    expect(store.rows(notifications)).toEqual([expect.objectContaining({
      userId: INVITER, category: "system", title: "Supply reward pending",
      body: "A verified employee joined at acme.com. Your 3 extra referral requests unlock after their first decision on a request.",
      eventKey: "supply-reward-pending:5",
    })]);
    expect(store.rows(tokenTransactions)).toEqual([]);
    expect(store.rows(companyCoverageRewards)).toEqual([]);
  });

  it("does the same through work-email code enrollment", async () => {
    const result = await completeWorkEmailOtpEnrollment({ receipt: "receipt-12", email: "joiner@acme.com", userId: JOINER, inviteCode: INVITE_CODE });
    expect(result).toEqual({ workEmailDomain: "acme.com", reward: { rewarded: false, reason: "pending_first_decision" }, replayed: false });
    expect(store.rows(supplyRewardGrants)).toEqual([expect.objectContaining({ status: "pending_first_decision", unitsRemaining: 0, inviterUserId: INVITER, joinerUserId: JOINER })]);
    expect(store.rows(companyCoverageRewards)).toEqual([]);
    expect(store.rows(notifications).map(row => row.title)).toEqual(["Supply reward pending"]);
  });

  it("uses the directory company key across aliases and a domain key for an unlisted company", async () => {
    resetStore({
      companyCoverageInvitations: [{ id: 6, inviteCode: "cov-startup", inviterUserId: INVITER, companyDomain: "startup.io", referralRequestId: null, status: "active", joinerUserId: null, completedAt: null, createdAt: earlier }],
    });
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-startup", workEmailDomain: "startup.io" });
    expect(result).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({ companyKey: "domain:startup.io", companyDomain: "startup.io" });
  });

  it("refuses an inviter who already holds a verified work email at the company or its alias (D-414)", async () => {
    resetStore({
      profiles: [
        { id: 31, userId: JOINER, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt, paused: false, company: "acme.com", isOnboarded: true },
        { id: 32, userId: INVITER, accountType: "job_seeker", workEmailDomain: "us.acme.com", workEmailVerifiedAt: verifiedAt, paused: false, company: "Acme", isOnboarded: true },
      ],
    });
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" });
    expect(result).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("ineligible");
  });

  it("refuses the same canonical person, a sandbox party, a prior company grant and a prior joiner grant", async () => {
    resetStore({ users: baseUsers([], { [JOINER]: { canonicalPersonId: INVITER_PERSON } }) });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("ineligible");

    resetStore({ users: baseUsers([], { [JOINER]: { email: SANDBOX_SEEKER_EMAIL } }) });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(supplyRewardGrants)).toEqual([]);

    resetStore({ supplyRewardGrants: [grant(1, { joinerCanonicalPersonId: 999, joinerUserId: 999, status: "unlocked" })] });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "reward_limit" });
    expect(store.rows(supplyRewardGrants)).toHaveLength(1);
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("ineligible");

    resetStore({ supplyRewardGrants: [grant(2, { inviterCanonicalPersonId: 888, inviterUserId: 888, companyKey: "company:8" })] });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "reward_limit" });
    expect(store.rows(supplyRewardGrants)).toHaveLength(1);
  });

  it("keeps the legacy one-credit path untouched while the release switch is false", async () => {
    switches.supplyRewardV2 = false;
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" });
    expect(result).toEqual({ rewarded: true, tokenCount: 1 });
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(store.rows(companyCoverageRewards)).toHaveLength(1);
  });

  it("creates a canonical person for a legacy account without merging it", async () => {
    resetStore({ users: baseUsers([], { [INVITER]: { canonicalPersonId: null } }) });
    const personId = await resolveCanonicalPersonIdTx(tx(), INVITER, earlier);
    expect(personId).toBeGreaterThan(0);
    expect(personId).not.toBe(JOINER_PERSON);
    expect(store.rows(users).find(row => row.id === INVITER)?.canonicalPersonId).toBe(personId);
  });

  it("creates the pending grant for a listed sibling domain of the same company (D-956)", async () => {
    const outcome = await createPendingSupplyRewardTx(tx(), { invitationId: 5, joinerUserId: JOINER, workEmailDomain: "us.acme.com" });
    expect(outcome).toEqual({ outcome: "pending", grantId: expect.any(Number) });
    expect(store.rows(supplyRewardGrants)).toEqual([expect.objectContaining({
      inviterCanonicalPersonId: INVITER_PERSON, joinerCanonicalPersonId: JOINER_PERSON, companyKey: "company:1", companyDomain: "us.acme.com", status: "pending_first_decision",
    })]);
    expect(store.rows(companyCoverageInvitations)[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
  });

  it("refuses a domain not listed for the invitation's company (D-956)", async () => {
    const outcome = await createPendingSupplyRewardTx(tx(), { invitationId: 5, joinerUserId: JOINER, workEmailDomain: "other.com" });
    expect(outcome).toEqual({ outcome: "ineligible", reason: "ineligible" });
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
  });

  it("completes an acme.com invitation for a colleague verifying the listed sibling us.acme.com (D-956)", async () => {
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "us.acme.com" });
    expect(result).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(store.rows(supplyRewardGrants)).toEqual([expect.objectContaining({ companyKey: "company:1", companyDomain: "us.acme.com", status: "pending_first_decision" })]);
    expect(store.rows(companyCoverageInvitations)[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
  });

  it("refuses another company's domain at an acme.com invitation (D-956)", async () => {
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "other.com" });
    expect(result).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
  });

  it("keeps the invitation active after a wrong-domain attempt and lets the matching colleague complete it (REFER-coverage-invite-burn)", async () => {
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "other.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(store.rows(supplyRewardGrants)).toEqual([]);
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(store.rows(companyCoverageInvitations)[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
    expect(store.rows(supplyRewardGrants)).toEqual([expect.objectContaining({ status: "pending_first_decision", joinerUserId: JOINER, companyKey: "company:1" })]);
  });

  it("keeps the invitation active after a self attempt through createPendingSupplyRewardTx (REFER-coverage-invite-burn)", async () => {
    resetStore({
      companyCoverageInvitations: [{ id: 5, inviteCode: INVITE_CODE, inviterUserId: JOINER, companyDomain: "acme.com", referralRequestId: null, status: "active", joinerUserId: null, completedAt: null, createdAt: earlier }],
    });
    const outcome = await createPendingSupplyRewardTx(tx(), { invitationId: 5, joinerUserId: JOINER, workEmailDomain: "acme.com" });
    expect(outcome).toEqual({ outcome: "ineligible", reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(store.rows(supplyRewardGrants)).toEqual([]);
  });

  it("keeps the invitation active after the inviter opens their own invite through fulfillCompanyCoverageInvitation (REFER-coverage-invite-burn)", async () => {
    resetStore({
      companyCoverageInvitations: [{ id: 5, inviteCode: INVITE_CODE, inviterUserId: JOINER, companyDomain: "acme.com", referralRequestId: null, status: "active", joinerUserId: null, completedAt: null, createdAt: earlier }],
    });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: INVITE_CODE, workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(store.rows(supplyRewardGrants)).toEqual([]);
  });
});

describe("D-473 first-decision unlock", () => {
  it("unlocks three units for the inviter with an audit ledger row and a truthful notice; the deciding referrer gets nothing", async () => {
    resetStore({ supplyRewardGrants: [grant(31)] });
    const outcome = await unlockSupplyRewardForDecisionTx(tx(), { actorUserId: JOINER, eventId: 77, requestId: REQUEST_ID, now: NOW });
    expect(outcome).toEqual({ status: "unlocked" });
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({
      status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 3, unlockedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 90 * DAY), unlockTransitionEventId: 77,
    });
    expect(store.rows(tokenTransactions)).toEqual([expect.objectContaining({
      userId: INVITER, role: "job_seeker", tokenCount: 3, kind: "invite_reward_granted", source: "banded:supply_reward",
      sourceCycleKey: "supply:31", idempotencyKey: "supply-unlock:31",
    })]);
    expect(store.rows(notifications)).toEqual([expect.objectContaining({
      userId: INVITER, category: "system", title: "Supply reward unlocked",
      body: "3 extra referral requests unlocked (valid for 90 days).", eventKey: "supply-reward-unlocked:31",
    })]);
    expect(store.rows(tokenBalances)).toEqual([]);
    expect(store.rows(notifications).some(row => row.userId === JOINER)).toBe(false);
  });

  it("caps a fourth company in the same UTC month without carrying it into the next month", async () => {
    const unlocked = (id: number, month: string): Row => grant(id, { joinerCanonicalPersonId: 700 + id, joinerUserId: 700 + id, status: "unlocked", grantedMonthKey: month, unitsRemaining: 3, unlockedAt: earlier, expiresAt: new Date(NOW.getTime() + DAY) });
    resetStore({ supplyRewardGrants: [unlocked(41, "2026-12"), unlocked(42, "2026-12"), unlocked(43, "2026-12"), grant(44)] });
    expect(await unlockSupplyRewardForDecisionTx(tx(), { actorUserId: JOINER, eventId: 78, requestId: REQUEST_ID, now: NOW })).toEqual({ status: "capped" });
    expect(store.rows(supplyRewardGrants).find(row => row.id === 44)).toMatchObject({ status: "capped", unitsRemaining: 0, grantedMonthKey: null, unlockedAt: null, expiresAt: null });
    expect(store.rows(tokenTransactions)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);

    resetStore({ supplyRewardGrants: [unlocked(41, "2026-11"), unlocked(42, "2026-11"), unlocked(43, "2026-11"), grant(44)] });
    expect(await unlockSupplyRewardForDecisionTx(tx(), { actorUserId: JOINER, eventId: 79, requestId: REQUEST_ID, now: NOW })).toEqual({ status: "unlocked" });
    expect(store.rows(supplyRewardGrants).find(row => row.id === 44)).toMatchObject({ status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 3 });
  });

  it("never unlocks from a sandbox seeker or sandbox deciding referrer", async () => {
    resetStore({ users: baseUsers([], { [SEEKER]: { email: SANDBOX_SEEKER_EMAIL } }), supplyRewardGrants: [grant(31)] });
    expect(await unlockSupplyRewardForDecisionTx(tx(), { actorUserId: JOINER, eventId: 80, requestId: REQUEST_ID, now: NOW })).toBeNull();
    expect(store.rows(supplyRewardGrants)[0]?.status).toBe("pending_first_decision");
    expect(store.rows(tokenTransactions)).toEqual([]);

    resetStore({ users: baseUsers([], { [JOINER]: { email: SANDBOX_REFERRER_EMAIL } }), supplyRewardGrants: [grant(31)] });
    expect(await unlockSupplyRewardForDecisionTx(tx(), { actorUserId: JOINER, eventId: 81, requestId: REQUEST_ID, now: NOW })).toBeNull();
    expect(store.rows(supplyRewardGrants)[0]?.status).toBe("pending_first_decision");
  });

  it("unlocks inside the real approve decision transaction once, and a replay changes nothing", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00.000Z"));
    resetStore({ supplyRewardGrants: [grant(31)] });
    const first = await oneClickReviewReferralRequest(JOINER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    expect(first.status).toBe("approved");
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({ status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2026-12" });
    expect(store.rows(tokenTransactions)).toHaveLength(1);
    expect(store.rows(notifications).some(row => row.title === "Supply reward unlocked" && row.userId === INVITER)).toBe(true);
    const unlockedAt = store.rows(supplyRewardGrants)[0]?.unlockedAt;
    const replay = await oneClickReviewReferralRequest(JOINER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    expect(replay.status).toBe("approved");
    expect(store.rows(supplyRewardGrants)[0]?.unlockedAt).toEqual(unlockedAt);
    expect(store.rows(tokenTransactions)).toHaveLength(1);
    expect(store.rows(notifications).filter(row => row.title === "Supply reward unlocked")).toHaveLength(1);
  });

  it("unlocks on a pass decision too", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00.000Z"));
    resetStore({ supplyRewardGrants: [grant(31)] });
    const result = await oneClickReviewReferralRequest(JOINER, { requestId: REQUEST_ID, decision: "declined", declineReason: "timing" });
    expect(result.status).toBe("passed");
    expect(store.rows(referralRequestPasses).some(row => row.referrerId === JOINER)).toBe(true);
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({ status: "unlocked", unitsRemaining: 3 });
  });

  it("does not unlock on a claim alone", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00.000Z"));
    resetStore({ supplyRewardGrants: [grant(31)] });
    await claimCompanyReferralRequest(JOINER, REQUEST_ID);
    expect(store.rows(supplyRewardGrants)[0]?.status).toBe("pending_first_decision");
    expect(store.rows(tokenTransactions)).toEqual([]);
  });

  it("marks expired grants expired with no remaining units", async () => {
    resetStore({ supplyRewardGrants: [grant(31, { status: "unlocked", unitsRemaining: 2, grantedMonthKey: "2026-11", unlockedAt: earlier, expiresAt: NOW })] });
    expect(await expireSupplyRewardGrantsTx(store.db as never, NOW)).toBe(1);
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({ status: "expired", unitsRemaining: 0 });
  });
});

describe("D-473 private aggregate summary and 10% guardrail", () => {
  const summaryGrant = (id: number, extra: Row): Row => grant(id, { inviterCanonicalPersonId: SEEKER_PERSON, inviterUserId: SEEKER, companyKey: `company:${id}`, invitationId: 20 + id, ...extra });
  function summaryStore() {
    resetStore({
      users: baseUsers([{ id: 8, openId: "seeker-8", canonicalPersonId: SEEKER_PERSON, email: "alt@example.com", name: "Alt", suspended: false, sessionsValidAfter: earlier }, { id: 99, openId: "sandbox", canonicalPersonId: null, email: SANDBOX_REFERRER_EMAIL, name: "Demo", suspended: false, sessionsValidAfter: earlier }]),
      supplyRewardGrants: [
        summaryGrant(1, { joinerCanonicalPersonId: 501, joinerUserId: 12, status: "unlocked", unitsRemaining: 2, grantedMonthKey: "2026-12", unlockedAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 5 * DAY) }),
        summaryGrant(2, { joinerCanonicalPersonId: 502, joinerUserId: 13, status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2026-12", unlockedAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 12 * DAY) }),
        summaryGrant(3, { joinerCanonicalPersonId: 503, joinerUserId: 14, status: "pending_first_decision" }),
        summaryGrant(4, { joinerCanonicalPersonId: 504, joinerUserId: 15, status: "capped" }),
        summaryGrant(5, { joinerCanonicalPersonId: 505, joinerUserId: 16, status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2026-11", unlockedAt: earlier, expiresAt: new Date(NOW.getTime() - DAY) }),
        summaryGrant(6, { joinerCanonicalPersonId: 506, joinerUserId: 99, status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2026-12", unlockedAt: earlier, expiresAt: new Date(NOW.getTime() + 3 * DAY) }),
        summaryGrant(7, { joinerCanonicalPersonId: 507, joinerUserId: 18, status: "expired", grantedMonthKey: "2026-09" }),
      ],
      referralRequests: [
        { id: 601, jobSeekerId: 201, status: "approved" }, { id: 602, jobSeekerId: 201, status: "approved" }, { id: 603, jobSeekerId: 202, status: "closed" },
        { id: 604, jobSeekerId: 203, status: "approved" }, { id: 605, jobSeekerId: 99, status: "approved" }, { id: 606, jobSeekerId: 204, status: "pending" },
        { id: 607, jobSeekerId: 205, status: "approved" },
      ],
      referralTransitionEvents: [
        { id: 1, referralRequestId: 601, actorUserId: 12, action: "approve", resultingStatus: "approved" },
        { id: 2, referralRequestId: 602, actorUserId: 13, action: "progress", resultingStatus: "intro_made" },
        { id: 3, referralRequestId: 603, actorUserId: 12, action: "approve", resultingStatus: "approved" },
        { id: 4, referralRequestId: 604, actorUserId: 99, action: "approve", resultingStatus: "approved" },
        { id: 5, referralRequestId: 605, actorUserId: 12, action: "approve", resultingStatus: "approved" },
        { id: 6, referralRequestId: 606, actorUserId: 14, action: "claim", resultingStatus: "pending" },
        { id: 7, referralRequestId: 607, actorUserId: 777, action: "approve", resultingStatus: "approved" },
      ],
    });
  }

  it("returns the strict seven-key aggregate for the canonical person across linked accounts and hides sandbox rows", async () => {
    summaryStore();
    const expected: SupplyRewardSummary = {
      verifiedReferrersBroughtIn: 6, pendingFirstDecisionCount: 1, peopleHelpedByThem: 2,
      activeRewardRequestsRemaining: 5, nextExpiresAt: new Date(NOW.getTime() + 5 * DAY).toISOString(),
      monthlyCompaniesUnlocked: 2, monthlyCompaniesCap: 3,
    };
    const forPrimary = await readSupplyRewardSummaryTx(tx(), SEEKER, NOW);
    const forLinked = await readSupplyRewardSummaryTx(tx(), 8, NOW);
    expect(forPrimary).toEqual(expected);
    expect(forLinked).toEqual(expected);
    expect(Object.keys(forPrimary).sort()).toEqual(Object.keys(expected).sort());
    expect(supplyRewardSummarySchema.parse(forPrimary)).toEqual(expected);
    expect(store.rows(supplyRewardGrants).find(row => row.id === 5)).toMatchObject({ status: "expired", unitsRemaining: 0 });
  });

  it("serves the same summary through the database wrapper", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    summaryStore();
    // The wrapper reads the real clock, so the fixture's fixed NOW cannot be the oracle: its grants expired
    // at 2026-12-20T12:00Z and this test started failing the minute that passed (20 Dec 2026 17:30 IST).
    // Read the same store at the same clock instead, which is what "the same summary" means.
    const at = new Date();
    const summary = await getSupplyRewardSummary(SEEKER);
    expect(summary).toEqual(await readSupplyRewardSummaryTx(tx(), SEEKER, at));
  });

  it("counts monthly supply and paid extra sends and flags only a share strictly over 10%", async () => {
    const ledger = (id: number, source: string, at: Date): Row => ({ id, userId: SEEKER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source, sourceCycleKey: "supply:1", createdAt: at });
    resetStore({
      tokenTransactions: [
        ledger(1, "banded:supply_reward:mid", new Date("2026-12-02T00:00:00.000Z")),
        ledger(2, "banded:supply_reward:early", new Date("2026-12-31T23:59:59.000Z")),
        ledger(3, "banded:purchased:mid", new Date("2026-12-10T00:00:00.000Z")),
        ledger(4, "banded:purchased:mid", new Date("2026-11-30T23:59:59.000Z")),
        ledger(5, "banded:purchased:mid", new Date("2026-12-11T00:00:00.000Z")),
        ledger(6, "banded:purchased:mid", new Date("2026-12-12T00:00:00.000Z")),
        ledger(7, "banded:purchased:mid", new Date("2026-12-13T00:00:00.000Z")),
        ledger(8, "banded:purchased:mid", new Date("2026-12-14T00:00:00.000Z")),
        ledger(9, "banded:purchased:mid", new Date("2026-12-15T00:00:00.000Z")),
        ledger(10, "banded:purchased:mid", new Date("2026-12-16T00:00:00.000Z")),
        ledger(11, "banded:purchased:mid", new Date("2026-12-17T00:00:00.000Z")),
        ledger(12, "banded:purchased:mid", new Date("2026-12-18T00:00:00.000Z")),
        ledger(13, "banded:purchased:mid", new Date("2026-12-19T00:00:00.000Z")),
        { ...ledger(14, "banded:purchased:mid", new Date("2026-12-20T00:00:00.000Z")), kind: "purchase" },
      ],
    });
    expect(await readMonthlySupplyRewardShare(store.db as never, "2026-12")).toEqual({
      supplyRewardSends: 2, paidExtraSends: 10, ratio: 0.2, exceedsTenPercent: true,
    });
    resetStore({
      tokenTransactions: [
        ledger(1, "banded:supply_reward:mid", new Date("2026-12-02T00:00:00.000Z")),
        ...Array.from({ length: 10 }, (_, index) => ledger(index + 2, "banded:purchased:mid", new Date("2026-12-05T00:00:00.000Z"))),
      ],
    });
    expect(await readMonthlySupplyRewardShare(store.db as never, "2026-12")).toMatchObject({ supplyRewardSends: 1, paidExtraSends: 10, exceedsTenPercent: false });
    resetStore({ tokenTransactions: [ledger(1, "banded:supply_reward:mid", new Date("2026-12-02T00:00:00.000Z"))] });
    expect(await readMonthlySupplyRewardShare(store.db as never, "2026-12")).toMatchObject({ supplyRewardSends: 1, paidExtraSends: 0, exceedsTenPercent: true, ratio: Number.POSITIVE_INFINITY });
    resetStore();
    expect(await readMonthlySupplyRewardShare(store.db as never, "2026-12")).toEqual({ supplyRewardSends: 0, paidExtraSends: 0, ratio: 0, exceedsTenPercent: false });
    await expect(readMonthlySupplyRewardShare(store.db as never, "2026-13")).rejects.toThrow(/YYYY-MM/);
  });

  it("keeps the ledger cycle helper canonical for ordinary ids and bounded for signed-INT ids", () => {
    expect(supplyRewardLedgerCycleKey(31)).toBe("supply:31");
    expect(supplyRewardLedgerCycleKey(2_147_483_647)).toHaveLength(16);
  });
});

describe("GET /api/supply-rewards/me route", () => {
  const summary: SupplyRewardSummary = {
    verifiedReferrersBroughtIn: 2, pendingFirstDecisionCount: 1, peopleHelpedByThem: 4,
    activeRewardRequestsRemaining: 3, nextExpiresAt: "2027-02-01T00:00:00.000Z", monthlyCompaniesUnlocked: 1, monthlyCompaniesCap: 3,
  };
  function appFor(options: { identity?: { account: { id: number; openId: string } }; summary?: unknown } = {}) {
    const calls = { identity: 0, summary: 0 };
    const deps = new Proxy({
      resolveIdentity: async () => { calls.identity += 1; return options.identity; },
      getSupplyRewardSummary: async () => { calls.summary += 1; return options.summary ?? summary; },
    } as Record<string, unknown>, { get: (target, property) => target[property as string] });
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, deps as unknown as PrivateReferralRouteDeps);
    return { app, calls };
  }

  it("answers 404 with private no-store before identity or any read while the switch is off", async () => {
    switches.supplyRewardV2 = false;
    const { app, calls } = appFor({ identity: { account: { id: SEEKER, openId: "seeker-7" } } });
    const response = await request(app).get("/api/supply-rewards/me").expect(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls).toEqual({ identity: 0, summary: 0 });
  });

  it("requires a signed-in account when enabled", async () => {
    switches.supplyRewardV2 = true;
    const { app, calls } = appFor();
    const response = await request(app).get("/api/supply-rewards/me").expect(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls).toEqual({ identity: 1, summary: 0 });
  });

  it("returns only the strict aggregate summary", async () => {
    switches.supplyRewardV2 = true;
    const { app, calls } = appFor({ identity: { account: { id: SEEKER, openId: "seeker-7" } } });
    const response = await request(app).get("/api/supply-rewards/me").expect(200);
    expect(response.body).toEqual(summary);
    expect(Object.keys(response.body).sort()).toEqual(Object.keys(summary).sort());
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls).toEqual({ identity: 1, summary: 1 });
  });

  it("refuses a summary that violates the strict schema with a generic error", async () => {
    switches.supplyRewardV2 = true;
    const { app } = appFor({ identity: { account: { id: SEEKER, openId: "seeker-7" } }, summary: { ...summary, employeeName: "Private person" } });
    const response = await request(app).get("/api/supply-rewards/me").expect(500);
    expect(response.body).toEqual({ error: "We could not load your referral rewards" });
    expect(JSON.stringify(response.body)).not.toContain("Private person");
  });
});
