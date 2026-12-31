import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, jobs, notifications, profiles, referralAttachments, referralAvailabilitySlots, referralRequestPasses, referralRequests, referralReviewDeliveries, referrerFastTrackLinks, referrerReviewEmailLinks, tokenBalances, tokenTransactions, userBlocks, users } from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createCompanyReferralRequest, createPreparedCompanyReferralRequestInTx, getPublicReferrerFastTrackLink, getPublicReferrerFastTrackVanityLink, prepareCompanyReferralRequestOutsideTx } from "./db";
import { PERSONAL_LINK_UNAVAILABLE } from "./blockedPairs";

/*
 * REFER-stale-link-unavailable (D-27000000001): a referrer whose work email is
 * stale (verified more than 30 days ago) or bounced has an active personal
 * referral link. D-494 says nothing is routed to a stale or bounced referrer,
 * so the link must resolve unavailable publicly and never take, assign or
 * charge a request — the same shape server/db.suspendedLink.test.ts pins for
 * suspension (D-32000000). Real server/db.ts calls over the in-memory database.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), capture: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: mocks.capture }));
vi.mock("./referralTitle", async importOriginal => ({ ...(await importOriginal<typeof import("./referralTitle")>()), resolveReferralRoleTitle: vi.fn(async () => null) }));

const SEEKER = 7;
const REFERRER = 2;
const PERSON = 22;
const LINK_CODE = "personal-link-code-0001";
const ALIAS = "ref-example";
const URL_ = "https://careers.acme.com/jobs/design";
const DAY_MS = 24 * 60 * 60 * 1000;
const staleVerifiedAt = () => new Date(Date.now() - 31 * DAY_MS);
const SANDBOX_REFERRER_EMAIL = "referrer@reviewer.skipwait.me";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const user = (id: number, name: string, email: string, over: Row = {}): Row => full(users, { id, openId: `user-${id}`, name, email, suspended: false, canonicalPersonId: null, ...over });
const employee = (id: number, userId: number, over: Row = {}): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(), workEmailBouncedAt: null, paused: false, notifyNewAsk: true, ...over });
const seekerWallet = (id: number, userId: number): Row => full(tokenBalances, { id, userId, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 2, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(), plan: "free" });
const personalLink = (over: Row = {}): Row => full(referrerFastTrackLinks, { id: 1, referrerId: REFERRER, companyDomain: "acme.com", linkCode: LINK_CODE, vanityAlias: ALIAS, isActive: true, createdAt: new Date(), updatedAt: new Date(), deactivatedAt: null, ...over });
const attachment = full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "private/resume", mimeType: "application/pdf", fileSize: 3 });
const walletOf = (userId: number) => store.rows(tokenBalances).find(row => row.userId === userId);

function seed(options: { workEmailVerifiedAt?: Date; workEmailBouncedAt?: Date | null; email?: string } = {}) {
  store.reset([
    [users, [user(SEEKER, "Avery Example", "avery@example.com"), user(REFERRER, "Riya Referrer", options.email ?? "riya@acme.com", { canonicalPersonId: PERSON })]],
    [canonicalPeople, [full(canonicalPeople, { id: PERSON, suspended: false })]],
    [profiles, [employee(31, REFERRER, {
      workEmailVerifiedAt: options.workEmailVerifiedAt ?? new Date(),
      workEmailBouncedAt: options.workEmailBouncedAt ?? null,
    })]],
    [jobs, []],
    [referralRequests, []],
    [tokenBalances, [seekerWallet(81, SEEKER)]],
    [tokenTransactions, []],
    [referralAttachments, [attachment]],
    [referralAvailabilitySlots, []],
    [referralRequestPasses, []],
    [referrerReviewEmailLinks, []],
    [referralReviewDeliveries, []],
    [referrerFastTrackLinks, [personalLink()]],
    [notifications, []],
    [userBlocks, []],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("REVERIFY_ENFORCE", "true");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const sendViaCode = () => createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "stale-link-key-0001", fastTrackCode: LINK_CODE });
const sendViaVanity = () => createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "stale-link-key-0002", fastTrackCompanySlug: "acme", fastTrackAlias: ALIAS });

/** Nothing charged, no ask, job, notification or review grant written, the resume still unattached. */
function expectNothingWritten() {
  expect(store.rows(referralRequests)).toEqual([]);
  expect(store.rows(jobs)).toEqual([]);
  expect(store.rows(tokenTransactions)).toEqual([]);
  expect(walletOf(SEEKER)).toMatchObject({ monthlyCreditsRemaining: 2 });
  expect(store.rows(notifications)).toEqual([]);
  expect(store.rows(referrerReviewEmailLinks)).toEqual([]);
  expect(store.rows(referralReviewDeliveries)).toEqual([]);
  expect(store.rows(referralAvailabilitySlots)).toEqual([]);
  expect(store.rows(referralAttachments)[0]).toMatchObject({ referralRequestId: null });
}

describe("public resolution of a stale or bounced referrer's personal link", () => {
  it("returns no link for a work email verified more than 30 days ago through both the /fast/ code and the vanity alias", async () => {
    seed({ workEmailVerifiedAt: staleVerifiedAt() });
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toBeUndefined();
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toBeUndefined();
  });

  it("returns no link when the work email bounced, even with a recent verification", async () => {
    seed({ workEmailBouncedAt: new Date() });
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toBeUndefined();
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toBeUndefined();
  });

  it("still returns the active link for a fresh work email (control)", async () => {
    seed();
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toMatchObject({ companyDomain: "acme.com", isActive: true });
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toMatchObject({ companyDomain: "acme.com", isActive: true });
  });

  it("keeps today's answer while REVERIFY_ENFORCE is off (control)", async () => {
    seed({ workEmailVerifiedAt: staleVerifiedAt() });
    vi.stubEnv("REVERIFY_ENFORCE", "false");
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toMatchObject({ companyDomain: "acme.com", isActive: true });
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toMatchObject({ companyDomain: "acme.com", isActive: true });
  });

  it("keeps the fixed sandbox referrer's link resolved with an old verification date (D-393 control)", async () => {
    seed({ email: SANDBOX_REFERRER_EMAIL, workEmailVerifiedAt: staleVerifiedAt() });
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toMatchObject({ companyDomain: "acme.com", isActive: true });
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toMatchObject({ companyDomain: "acme.com", isActive: true });
  });
});

describe("a request sent through a stale or bounced referrer's personal link", () => {
  it("is refused with the inactive-link words and writes nothing through the /fast/ code", async () => {
    seed({ workEmailVerifiedAt: staleVerifiedAt() });
    await expect(sendViaCode()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("is refused with the inactive-link words and writes nothing through the vanity alias", async () => {
    seed({ workEmailVerifiedAt: staleVerifiedAt() });
    await expect(sendViaVanity()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("is refused when the owner's work email bounced, even with a recent verification", async () => {
    seed({ workEmailBouncedAt: new Date() });
    await expect(sendViaCode()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    await expect(sendViaVanity()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("still creates the charged, assigned ask for a fresh work email (control)", async () => {
    seed();
    const result = await sendViaCode();
    expect(result).toMatchObject({ coverageStatus: "covered", fastTrack: true, notifiedEmployees: 1, replayed: false });
    expect(store.rows(referralRequests)[0]).toMatchObject({ jobSeekerId: SEEKER, referrerId: REFERRER, status: "pending", waitingForCoverage: false });
    expect(walletOf(SEEKER)).toMatchObject({ monthlyCreditsRemaining: 1 });
    expect(store.rows(tokenTransactions).filter(row => row.kind === "credit_spend")).toHaveLength(1);
    expect(store.rows(notifications)).toHaveLength(1);
    expect(store.rows(notifications)[0]).toMatchObject({ userId: REFERRER, kind: "ask_new" });
    expect(store.rows(referrerReviewEmailLinks)).toHaveLength(1);
    expect(store.rows(referralAttachments)[0]).toMatchObject({ referralRequestId: store.rows(referralRequests)[0].id });
  });

  it("keeps today's charged, assigned ask while REVERIFY_ENFORCE is off (control)", async () => {
    seed({ workEmailVerifiedAt: staleVerifiedAt() });
    vi.stubEnv("REVERIFY_ENFORCE", "false");
    const result = await sendViaCode();
    expect(result).toMatchObject({ coverageStatus: "covered", fastTrack: true, notifiedEmployees: 1 });
    expect(store.rows(referralRequests)[0]).toMatchObject({ referrerId: REFERRER, waitingForCoverage: false });
    expect(walletOf(SEEKER)).toMatchObject({ monthlyCreditsRemaining: 1 });
  });
});

describe("the create transaction re-checks the link owner's freshness (race guard)", () => {
  it("refuses a link whose owner turned stale between prepare and the transaction, writing nothing", async () => {
    seed();
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const handle = await prepareCompanyReferralRequestOutsideTx(SEEKER, {
      targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [77],
      idempotencyKey: "stale-link-race-key-0001", fastTrackCode: LINK_CODE, expectedCost: { units: 0, band: "mid", source: [] },
    });
    await store.db.update(profiles).set({ workEmailVerifiedAt: staleVerifiedAt() }).where(eq(profiles.userId, REFERRER));
    await expect(createPreparedCompanyReferralRequestInTx(store.db as never, handle)).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });
});
