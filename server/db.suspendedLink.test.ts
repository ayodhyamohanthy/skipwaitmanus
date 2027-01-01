import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, jobs, notifications, profiles, referralAttachments, referralAvailabilitySlots, referralRequestPasses, referralRequests, referralReviewDeliveries, referrerFastTrackLinks, referrerReviewEmailLinks, tokenBalances, tokenTransactions, userBlocks, users } from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createCompanyReferralRequest, getPublicReferrerFastTrackLink, getPublicReferrerFastTrackVanityLink } from "./db";
import { PERSONAL_LINK_UNAVAILABLE } from "./blockedPairs";

/*
 * REFER-suspended-link-unavailable (D-32000000): a suspended verified referrer's
 * personal referral link (/fast/ code or vanity alias) must resolve unavailable
 * publicly and must never take, assign or charge a seeker's request. Suspension
 * is the product's own stop action (D-043 section 6) and every other
 * availability rule already treats a suspended referrer as unavailable (D-062,
 * D-840's isJoinedReferrer, the OPEN direct-referrer path, the BYOR claim).
 * Real server/db.ts calls over the in-memory database, as server/db.blockDelivery.test.ts does.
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

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const user = (id: number, name: string, email: string, over: Row = {}): Row => full(users, { id, openId: `user-${id}`, name, email, suspended: false, canonicalPersonId: null, ...over });
const employee = (id: number, userId: number): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(), paused: false, notifyNewAsk: true });
const seekerWallet = (id: number, userId: number): Row => full(tokenBalances, { id, userId, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 2, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(), plan: "free" });
const personalLink = (over: Row = {}): Row => full(referrerFastTrackLinks, { id: 1, referrerId: REFERRER, companyDomain: "acme.com", linkCode: LINK_CODE, vanityAlias: ALIAS, isActive: true, createdAt: new Date(), updatedAt: new Date(), deactivatedAt: null, ...over });
const attachment = full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "private/resume", mimeType: "application/pdf", fileSize: 3 });
const walletOf = (userId: number) => store.rows(tokenBalances).find(row => row.userId === userId);

function seed(options: { userSuspended?: boolean; personSuspended?: boolean } = {}) {
  store.reset([
    [users, [user(SEEKER, "Avery Example", "avery@example.com"), user(REFERRER, "Riya Referrer", "riya@acme.com", { canonicalPersonId: PERSON, suspended: options.userSuspended ?? false })]],
    [canonicalPeople, [full(canonicalPeople, { id: PERSON, suspended: options.personSuspended ?? false })]],
    [profiles, [employee(31, REFERRER)]],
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
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const sendViaCode = () => createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "suspended-link-key-0001", fastTrackCode: LINK_CODE });
const sendViaVanity = () => createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [77], idempotencyKey: "suspended-link-key-0002", fastTrackCompanySlug: "acme", fastTrackAlias: ALIAS });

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

describe("public resolution of a suspended referrer's personal link", () => {
  it("returns no link for a suspended account through both the /fast/ code and the vanity alias", async () => {
    seed({ userSuspended: true });
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toBeUndefined();
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toBeUndefined();
  });

  it("returns no link when the owner's canonical person is suspended", async () => {
    seed({ personSuspended: true });
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toBeUndefined();
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toBeUndefined();
  });

  it("still returns the active link when the owner is not suspended (control)", async () => {
    seed();
    expect(await getPublicReferrerFastTrackLink(LINK_CODE)).toMatchObject({ companyDomain: "acme.com", isActive: true });
    expect(await getPublicReferrerFastTrackVanityLink("acme", ALIAS)).toMatchObject({ companyDomain: "acme.com", isActive: true });
  });
});

describe("a request sent through a suspended referrer's personal link", () => {
  it("is refused with the inactive-link words and writes nothing through the /fast/ code", async () => {
    seed({ userSuspended: true });
    await expect(sendViaCode()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("is refused with the inactive-link words and writes nothing through the vanity alias", async () => {
    seed({ userSuspended: true });
    await expect(sendViaVanity()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("is refused when the owner's canonical person is suspended", async () => {
    seed({ personSuspended: true });
    await expect(sendViaCode()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    await expect(sendViaVanity()).rejects.toThrow(PERSONAL_LINK_UNAVAILABLE);
    expectNothingWritten();
  });

  it("still creates the charged, assigned ask for an active non-suspended link (control)", async () => {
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
});
