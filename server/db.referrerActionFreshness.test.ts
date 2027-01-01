// REFER-action-freshness (D-494, D-12000000000000000000): a stale (>30 days) or bounced
// work email is refused by every referrer action service, with the same refusal shape the
// service already uses for a missing verification. Real server/db.ts calls over the
// in-memory drizzle client with REVERIFY_ENFORCE=true.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askInviteLinks, askOrigins, askWorkItems, canonicalPeople, companies, companyDomains, companyOpportunities,
  jobs, messages, notifications, operationalActivityLogs, profiles, referralAttachments, referralAvailabilitySlots,
  referralDocumentAccessGrants, referralRequestPasses, referralRequestSaves, referralRequests,
  referralTransitionEvents, referrerEmploymentEvents, referrerReviewEmailLinks, tokenBalances, tokenTransactions,
  userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  claimCompanyReferralRequest, countWaitingPoolRequestsForReferrer, getClaimedCompanyReferralDetail,
  getUnclaimedCompanyReferralPreview, listCompanyReferralInboxByState, oneClickReviewReferralRequest,
  openCompanyReferralAvailability, resolveReferrerReviewEmailLink, reviewReferralRequest, saveCompanyReferralRequest,
} from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;
const SEEKER = 7;
const REFERRER = 2;
const OTHER_REFERRER = 4;
const REQUEST_ID = 501;
const JOB_ID = 11;
const LINK_TOKEN = "tok_referrer_freshness_1";
const VERIFY_SAVE = "Verify your work email before saving referrals";
const VERIFY_CLAIM = "Verify your work email before claiming referrals";
const VERIFY_REVIEW = "Verify your work email before reviewing referrals";
const VERIFY_AVAILABILITY = "Verify your company email before opening referral capacity";
const LINK_UNAVAILABLE = "This private review link is unavailable";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

type Freshness = { workEmailVerifiedAt: Date; workEmailBouncedAt?: Date | null };
const FRESH: Freshness = { workEmailVerifiedAt: new Date(NOW - DAY_MS), workEmailBouncedAt: null };
const STALE: Freshness = { workEmailVerifiedAt: new Date(NOW - 31 * DAY_MS), workEmailBouncedAt: null };
const BOUNCED: Freshness = { workEmailVerifiedAt: new Date(NOW - DAY_MS), workEmailBouncedAt: new Date(NOW - 60_000) };

const employeeProfile = (id: number, userId: number, freshness: Freshness, domain = "acme.com"): Row =>
  full(profiles, { id, userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: freshness.workEmailVerifiedAt, workEmailBouncedAt: freshness.workEmailBouncedAt ?? null, paused: false, notifyNewAsk: true });

const waitingRequest = full(referralRequests, { id: 502, jobId: JOB_ID, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: true, createdAt: new Date(NOW - DAY_MS), updatedAt: new Date(NOW - DAY_MS) });

function seed(options: { freshness?: Freshness; request?: Row; extraRequests?: Row[] } = {}) {
  const freshness = options.freshness ?? FRESH;
  store.reset([
    [users, [
      full(users, { id: SEEKER, openId: "user-seeker", email: "seeker@example.com", name: "Avery Example", suspended: false }),
      full(users, { id: REFERRER, openId: "user-referrer", email: "riya@acme.com", name: "Riya Referrer", suspended: false }),
      full(users, { id: OTHER_REFERRER, openId: "user-other", email: "colin@acme.com", name: "Colin Colleague", suspended: false }),
    ]],
    [profiles, [employeeProfile(31, REFERRER, freshness), employeeProfile(33, OTHER_REFERRER, FRESH)]],
    [jobs, [full(jobs, { id: JOB_ID, company: "acme.com", title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", jobFunction: "Design", description: "Design role" })]],
    [referralRequests, [
      full(referralRequests, { id: REQUEST_ID, jobId: JOB_ID, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: false, createdAt: new Date(NOW - DAY_MS), updatedAt: new Date(NOW - DAY_MS), ...options.request }),
      ...(options.extraRequests ?? []),
    ]],
    [referralRequestPasses, []],
    [referralRequestSaves, []],
    [referralTransitionEvents, []],
    [referralAttachments, []],
    [notifications, []],
    [referralAvailabilitySlots, []],
    [referralDocumentAccessGrants, []],
    [referrerReviewEmailLinks, [full(referrerReviewEmailLinks, { id: 1, referralRequestId: REQUEST_ID, referrerId: REFERRER, linkToken: LINK_TOKEN, grantVersion: 1, expiresAt: new Date(NOW + DAY_MS), consumedAt: null, status: "pending" })]],
    [companies, []],
    [companyDomains, []],
    [askOrigins, []],
    [askWorkItems, []],
    [askInviteLinks, []],
    [companyOpportunities, []],
    [messages, []],
    [tokenBalances, [full(tokenBalances, { id: 81, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 2, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" })]],
    [tokenTransactions, []],
    [userBlocks, []],
    [operationalActivityLogs, []],
    [canonicalPeople, []],
    [verifiedLoginAliases, []],
    [referrerEmploymentEvents, []],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("REVERIFY_ENFORCE", "true");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("D-494: a stale or bounced work email is refused by every referrer action service", () => {
  const cases: Array<[string, Freshness]> = [["a work email verified 31+ days ago", STALE], ["a bounced work email with a recent verification", BOUNCED]];

  for (const [label, freshness] of cases) {
    describe(label, () => {
      it("lists no inbox, no unclaimed preview and no waiting-pool count", async () => {
        seed({ freshness, extraRequests: [waitingRequest] });
        expect(await listCompanyReferralInboxByState(REFERRER, "new")).toEqual([]);
        expect(await getUnclaimedCompanyReferralPreview(REFERRER, REQUEST_ID)).toBeUndefined();
        expect(await countWaitingPoolRequestsForReferrer(REFERRER)).toBe(0);
      });

      it("refuses save, claim, review, one-click review and opening availability without changing the request", async () => {
        seed({ freshness, request: { referrerId: REFERRER } });
        const before = store.rows(referralRequests);
        await expect(saveCompanyReferralRequest(REFERRER, REQUEST_ID, true)).rejects.toThrow(VERIFY_SAVE);
        await expect(claimCompanyReferralRequest(REFERRER, REQUEST_ID)).rejects.toThrow(VERIFY_CLAIM);
        await expect(reviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "declined" })).rejects.toThrow(VERIFY_REVIEW);
        await expect(oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "declined", declineReason: "cannot_support" })).rejects.toThrow(VERIFY_REVIEW);
        await expect(openCompanyReferralAvailability(REFERRER, { slotCount: 1 })).rejects.toThrow(VERIFY_AVAILABILITY);
        expect(store.rows(referralRequests)).toEqual(before);
        expect(store.rows(referralRequestSaves)).toEqual([]);
        expect(store.rows(referralTransitionEvents)).toEqual([]);
      });

      it("refuses the review email link and the claimed request detail", async () => {
        seed({ freshness });
        await expect(resolveReferrerReviewEmailLink(REFERRER, LINK_TOKEN)).rejects.toThrow(LINK_UNAVAILABLE);
        seed({ freshness, request: { referrerId: REFERRER } });
        expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toBeUndefined();
      });
    });
  }

  it("keeps today's answers while REVERIFY_ENFORCE is off (one-line rollback)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "false");
    seed({ freshness: STALE, extraRequests: [waitingRequest] });
    expect(await listCompanyReferralInboxByState(REFERRER, "new")).toHaveLength(1);
    expect(await countWaitingPoolRequestsForReferrer(REFERRER)).toBe(1);
    expect(await getUnclaimedCompanyReferralPreview(REFERRER, REQUEST_ID)).toMatchObject({ id: REQUEST_ID });
  });
});

describe("D-494: a fresh work email keeps today's answers", () => {
  it("lists the inbox, previews the request and counts the waiting pool", async () => {
    seed({ extraRequests: [waitingRequest] });
    expect(await listCompanyReferralInboxByState(REFERRER, "new")).toMatchObject([{ id: REQUEST_ID }]);
    expect(await getUnclaimedCompanyReferralPreview(REFERRER, REQUEST_ID)).toMatchObject({ id: REQUEST_ID });
    expect(await countWaitingPoolRequestsForReferrer(REFERRER)).toBe(1);
  });

  it("saves the request", async () => {
    seed();
    expect(await saveCompanyReferralRequest(REFERRER, REQUEST_ID, true)).toEqual({ requestId: REQUEST_ID, saved: true });
    expect(store.rows(referralRequestSaves)).toMatchObject([{ referralRequestId: REQUEST_ID, referrerId: REFERRER }]);
  });

  it("opens referral capacity", async () => {
    seed();
    expect(await openCompanyReferralAvailability(REFERRER, { slotCount: 1 })).toEqual({ companyDomain: "acme.com", requestedSlotCount: 1, allocatedRequestIds: [], allocatedCount: 0 });
  });

  it("resolves the review email link and the claimed request detail", async () => {
    seed();
    expect(await resolveReferrerReviewEmailLink(REFERRER, LINK_TOKEN)).toMatchObject({ requestId: REQUEST_ID });
    seed({ request: { referrerId: REFERRER } });
    expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toMatchObject({ id: REQUEST_ID });
  });

  it("claims, reviews and one-click declines as today", async () => {
    seed();
    expect(await claimCompanyReferralRequest(REFERRER, REQUEST_ID)).toMatchObject({ requestId: REQUEST_ID, claimed: true });
    seed({ request: { referrerId: REFERRER } });
    expect(await reviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "declined" })).toMatchObject({ status: "passed" });
    seed();
    expect(await oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "declined", declineReason: "cannot_support" })).toMatchObject({ status: "passed" });
  });
});
