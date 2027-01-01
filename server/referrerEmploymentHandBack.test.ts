import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, companyOpportunities, jobs, notifications,
  operationalActivityLogs, profiles, referralAvailabilitySlots, referralDocumentAccessGrants,
  referralRequestPasses, referralRequestSaves, referralRequests, referralReviewDeliveries,
  referralTransitionEvents, referrerReviewEmailLinks, tokenBalances, tokenTransactions, users,
} from "../drizzle/schema";
import { continuityOperationIdSchema, employmentDispositionSchema } from "../shared/referrerContinuity";
import { isReferrerExclusionCode } from "../shared/passReasons";
import { drizzleFlowBaselineSource } from "./flowBaselineSource";
import type { ContinuityTx } from "./identityEmailOwnership";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  deliverEmploymentHandBackEmails, employmentHandBackEmailKey, employmentHandBackSummary,
  handBackOldWorkTx,
} from "./referrerEmploymentHandBack";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});

const NOW = new Date("2026-12-17T12:00:00.000Z");
const EPOCH = new Date("2026-12-01T00:00:00.000Z");
const VERIFIED_AT = new Date("2026-12-10T12:00:00.000Z");
const PERSON = 11, LEAVER = 21, COLLEAGUE = 4, SEEKER = 7, SEEKER_2 = 8;
const OLD_JOB = 11, SIBLING_JOB = 12, OTHER_JOB = 13;
const OPERATION_ID = continuityOperationIdSchema.parse("22345678-1234-4123-8123-123456789abc");
const DISPOSITION = employmentDispositionSchema.parse({
  releasedUnaccepted: 4, reopenedAccepted: 1, retainedReferred: 1, revokedGrants: 2,
  closedPosts: 1, releasedAllocations: 4, cancelledDispatches: 3,
});

const user = (id: number, email: string, over: Row = {}): Row => full(users, {
  id, openId: `open-${id}`, name: `User ${id}`, email, suspended: false, role: "user",
  sessionsValidAfter: EPOCH, canonicalPersonId: id === LEAVER ? PERSON : null, ...over,
});
const job = (id: number, company: string): Row => full(jobs, {
  id, company, title: "Platform Engineer", targetRoleUrl: `https://${company}/jobs/1`, jobFunction: null,
});
const ask = (id: number, over: Row = {}): Row => full(referralRequests, {
  id, jobId: OLD_JOB, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.",
  status: "pending", revision: 0, waitingForCoverage: false, coverageVisibleAt: new Date(NOW.getTime() - 3_600_000),
  coverageHeldAt: null, debitTransactionId: 61, createdAt: new Date(NOW.getTime() - 86_400_000),
  updatedAt: new Date(NOW.getTime() - 3_600_000), firstLookReferrerId: null, firstLookUntil: null, ...over,
});
const transition = (over: Row = {}): Row => full(referralTransitionEvents, {
  id: 1, referralRequestId: 501, operationKey: "seed", actorUserId: LEAVER,
  action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1,
  referenceId: null, vouchBasis: null, createdAt: new Date(NOW.getTime() - 7_200_000), ...over,
});
const acceptance = (requestId: number, id: number, status: "approved" | "intro_made" = "approved"): Row => transition({
  id, referralRequestId: requestId, operationKey: `review:${LEAVER}:approved:${id}`, action: "review",
  fromStatus: "pending", resultingStatus: status, resultingRevision: status === "approved" ? 2 : 2,
});
const slot = (id: number, requestId: number, over: Row = {}): Row => full(referralAvailabilitySlots, {
  id, referrerId: LEAVER, companyDomain: "acme.test", referralRequestId: requestId, status: "allocated",
  activeRequestKey: `request:${requestId}`, openedAt: new Date(NOW.getTime() - 7_200_000), releasedAt: null, ...over,
});
const grant = (id: number, requestId: number, over: Row = {}): Row => full(referralDocumentAccessGrants, {
  id, referralRequestId: requestId, referrerId: LEAVER, requestRevision: 2, grantVersion: 1,
  grantedAt: new Date(NOW.getTime() - 7_200_000), expiresAt: new Date(NOW.getTime() + 30 * 86_400_000),
  revokedAt: null, revokeReason: null, ...over,
});
const post = (id: number, over: Row = {}): Row => full(companyOpportunities, {
  id, ownerId: LEAVER, companyDomain: "acme.test", kind: "hiring_now", roleTitle: "Platform Engineer",
  isActive: true, expiresAt: new Date(NOW.getTime() + 86_400_000), showPosterFirstName: false, createdAt: EPOCH, updatedAt: EPOCH, ...over,
});
const delivery = (id: number, requestId: number, over: Row = {}): Row => full(referralReviewDeliveries, {
  id, referralRequestId: requestId, referrerId: LEAVER, channel: "email", grantVersion: 1, status: "pending",
  attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: null, createdAt: EPOCH, ...over,
});
const link = (id: number, requestId: number, over: Row = {}): Row => full(referrerReviewEmailLinks, {
  id, referralRequestId: requestId, referrerId: LEAVER, linkToken: `${id}`.padEnd(48, "a"),
  expiresAt: new Date(NOW.getTime() + 7 * 86_400_000), consumedAt: null, grantVersion: 1, rotatedAt: null, ...over,
});
const pass = (id: number, requestId: number): Row => full(referralRequestPasses, {
  id, referralRequestId: requestId, referrerId: COLLEAGUE, reason: "cannot_support", reasonCode: null, createdAt: EPOCH,
});
const save = (id: number, requestId: number, referrerId: number): Row => full(referralRequestSaves, {
  id, referralRequestId: requestId, referrerId, createdAt: EPOCH,
});
const wallet = (): Row => full(tokenBalances, { id: 81, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 2, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" });
const debit = (): Row => full(tokenTransactions, { id: 61, userId: SEEKER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "monthly_allowance", sourceCycleKey: "2026-12", reversesTransactionId: null, idempotencyKey: "ask:501", referenceType: "referral_request", referenceId: "501" });

function seed(over: Row[] = [], extra: Record<string, Row[]> = {}) {
  store.reset([
    [canonicalPeople, [full(canonicalPeople, { id: PERSON, normalizedVerifiedEmail: "person@example.test", suspended: false, reviewReason: null, sessionsValidAfter: EPOCH })]],
    [users, [user(LEAVER, "person@example.test"), user(SEEKER, "seeker@example.test"), user(SEEKER_2, "seeker2@example.test"), user(COLLEAGUE, "colleague@acme.test")]],
    [profiles, []],
    [companies, [full(companies, { id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Tech", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 0, createdAt: EPOCH, updatedAt: EPOCH })]],
    [companyDomains, [
      full(companyDomains, { id: 1, companyId: 1, domain: "acme.test", isPrimary: true, createdAt: EPOCH }),
      full(companyDomains, { id: 2, companyId: 1, domain: "acme.io", isPrimary: false, createdAt: EPOCH }),
    ]],
    [jobs, [job(OLD_JOB, "acme.test"), job(SIBLING_JOB, "acme.io"), job(OTHER_JOB, "other.test")]],
    [referralRequests, over],
    [referralTransitionEvents, extra.transitions ?? []],
    [referralRequestPasses, extra.passes ?? []],
    [referralRequestSaves, extra.saves ?? []],
    [referralAvailabilitySlots, extra.slots ?? []],
    [referralDocumentAccessGrants, extra.grants ?? []],
    [companyOpportunities, extra.posts ?? []],
    [referralReviewDeliveries, extra.deliveries ?? []],
    [referrerReviewEmailLinks, extra.links ?? []],
    [notifications, []],
    [operationalActivityLogs, []],
    [tokenBalances, [wallet()]],
    [tokenTransactions, [debit()]],
  ]);
}

function fullScenario() {
  const asks = [
    ask(501, { referrerId: LEAVER, revision: 1, jobSeekerId: SEEKER }),
    ask(502, { referrerId: LEAVER, revision: 0, jobSeekerId: SEEKER_2 }),
    ask(503, { referrerId: LEAVER, revision: 2, status: "approved", jobSeekerId: SEEKER }),
    ask(504, { referrerId: LEAVER, revision: 3, status: "intro_made", jobSeekerId: SEEKER }),
    ask(505, { referrerId: null, firstLookReferrerId: LEAVER, firstLookUntil: new Date(NOW.getTime() + 7_200_000), jobSeekerId: SEEKER }),
    ask(506, { referrerId: COLLEAGUE, jobSeekerId: SEEKER }),
    ask(507, { referrerId: LEAVER, jobId: OTHER_JOB, jobSeekerId: SEEKER }),
    ask(508, { referrerId: LEAVER, jobId: SIBLING_JOB, jobSeekerId: SEEKER_2 }),
  ];
  const transitions = [
    transition({ id: 31, referralRequestId: 501, operationKey: `claim:${LEAVER}`, actorUserId: LEAVER }),
    acceptance(503, 32),
    acceptance(504, 33),
    transition({ id: 34, referralRequestId: 504, operationKey: `progress:${LEAVER}:intro_made`, action: "progress",
      fromStatus: "approved", resultingStatus: "intro_made", resultingRevision: 3 }),
  ];
  const slots = [
    slot(91, 501), slot(92, 502), slot(93, 506, { referrerId: COLLEAGUE, activeRequestKey: "request:506" }),
    slot(94, 508, { companyDomain: "acme.io" }), slot(95, 999, { activeRequestKey: "request:999" }),
  ];
  const grants = [
    grant(9, 503), grant(10, 504), grant(11, 506, { referrerId: COLLEAGUE }),
  ];
  const posts = [
    post(300), post(301, { ownerId: COLLEAGUE }), post(302, { companyDomain: "other.test" }),
  ];
  const deliveries = [
    delivery(71, 501), delivery(72, 502, { status: "leased", leaseOwner: "job-1", leaseExpiresAt: new Date(NOW.getTime() + 60_000) }),
    delivery(73, 503, { status: "sent", sentAt: EPOCH }), delivery(74, 505),
    delivery(75, 506, { referrerId: COLLEAGUE }),
  ];
  const links = [
    link(61, 501), link(62, 502), link(63, 503), link(64, 504), link(65, 505),
    link(66, 506, { referrerId: COLLEAGUE }),
  ];
  seed(asks, {
    transitions, slots, grants, posts, deliveries, links,
    passes: [pass(41, 506)],
    saves: [save(51, 501, LEAVER), save(52, 506, COLLEAGUE)],
  });
}

async function run() {
  return store.db.transaction(tx => handBackOldWorkTx(tx as unknown as ContinuityTx, {
    userId: LEAVER, personId: PERSON, companyDomain: "acme.test",
    employmentVersion: 0, nextEmploymentVersion: 1, operationId: OPERATION_ID, now: NOW, reason: "employment_change",
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const byId = (table: MySqlTable, id: number) => store.rows(table).find(row => row.id === id);

describe("D-433 old-company hand-back in the employment transaction", () => {
  it("hands back every old-company state atomically and returns the strict count-only disposition", async () => {
    fullScenario();
    const beforeLedger = store.rows(tokenTransactions);
    const result = await run();
    expect(result).toEqual(DISPOSITION);

    // Claimed, allocated, first-look and sibling-domain asks reopen to colleagues without the leaver.
    for (const id of [501, 502, 505, 508]) {
      expect(byId(referralRequests, id)).toMatchObject({ status: "pending", referrerId: null, firstLookReferrerId: null, firstLookUntil: null });
    }
    expect(byId(referralRequests, 501)?.revision).toBe(2);
    // Accepted-not-Referred reopens exactly like the D-038 referred lapse; finished referral keeps history.
    expect(byId(referralRequests, 503)).toMatchObject({ status: "pending", referrerId: null });
    expect(byId(referralRequests, 504)).toMatchObject({ status: "intro_made", referrerId: null });
    // Another company's ask and a colleague's ask are untouched.
    expect(byId(referralRequests, 506)).toMatchObject({ referrerId: COLLEAGUE, status: "pending" });
    expect(byId(referralRequests, 507)).toMatchObject({ referrerId: LEAVER, status: "pending", revision: 0 });

    // Document grants revoked at once, including a retained referral's still-active grant.
    expect(byId(referralDocumentAccessGrants, 9)).toMatchObject({ revokeReason: "employment_change", revokedAt: NOW });
    expect(byId(referralDocumentAccessGrants, 10)).toMatchObject({ revokeReason: "employment_change", revokedAt: NOW });
    expect(byId(referralDocumentAccessGrants, 11)).toMatchObject({ referrerId: COLLEAGUE, revokedAt: null });

    // Old-company posts close, old-company capacity allocations release, other owners untouched.
    expect(byId(companyOpportunities, 300)?.isActive).toBe(false);
    expect(byId(companyOpportunities, 301)?.isActive).toBe(true);
    expect(byId(companyOpportunities, 302)?.isActive).toBe(true);
    for (const id of [91, 92, 94, 95]) expect(byId(referralAvailabilitySlots, id)).toMatchObject({ status: "released", releasedAt: NOW, activeRequestKey: null });
    expect(byId(referralAvailabilitySlots, 93)).toMatchObject({ status: "allocated", referrerId: COLLEAGUE });

    // Pending and leased dispatch to the leaver is revoked before send; sent rows are not recalled; colleagues stay.
    expect(byId(referralReviewDeliveries, 71)).toMatchObject({ status: "revoked", leaseOwner: null });
    expect(byId(referralReviewDeliveries, 72)).toMatchObject({ status: "revoked", leaseOwner: null, leaseExpiresAt: null });
    expect(byId(referralReviewDeliveries, 73)).toMatchObject({ status: "sent" });
    expect(byId(referralReviewDeliveries, 74)).toMatchObject({ status: "revoked" });
    expect(byId(referralReviewDeliveries, 75)).toMatchObject({ status: "pending", referrerId: COLLEAGUE });
    expect(byId(referrerReviewEmailLinks, 62)?.consumedAt).toEqual(NOW);
    expect(byId(referrerReviewEmailLinks, 66)?.consumedAt).toBeNull();
    expect(store.rows(referralRequestSaves).map(row => row.id)).toEqual([52]);

    // Every reopened/released request records action employment_change, an exclusion row and one seeker notice.
    for (const id of [501, 502, 503, 505, 508]) {
      expect(store.rows(referralTransitionEvents).some(row => row.referralRequestId === id && row.action === "employment_change")).toBe(true);
      expect(store.rows(referralRequestPasses).some(row => row.referralRequestId === id && row.referrerId === LEAVER && row.reasonCode === "employment_change")).toBe(true);
    }
    expect(store.rows(referralTransitionEvents).some(row => row.referralRequestId === 504 && row.action === "employment_change")).toBe(false);
    expect(isReferrerExclusionCode("employment_change")).toBe(true);
    expect(await drizzleFlowBaselineSource(store.db as never).loadPassedRequestIds()).toEqual([506]);

    const seekerNotices = store.rows(notifications).filter(row => row.userId === SEEKER || row.userId === SEEKER_2);
    expect(seekerNotices).toHaveLength(5);
    for (const notice of seekerNotices) {
      expect(String(notice.body)).toContain("back with other verified employees");
      expect(String(notice.body)).toContain("Nothing about what you were charged has changed.");
      expect(String(notice.body)).not.toContain("referral is guaranteed");
      expect(String(notice.body)).not.toContain("seeker@");
    }
    const leaverSummary = store.rows(notifications).filter(row => row.userId === LEAVER);
    expect(leaverSummary).toHaveLength(1);
    expect(leaverSummary[0]).toMatchObject({ kind: "employment_handback_summary", category: "referral", eventKey: `employment-handback-summary:${OPERATION_ID}` });
    expect(seekerNotices.every(notice => notice.category === "status")).toBe(true);
    expect(String(leaverSummary[0]?.body)).toContain("4 open requests went back to other verified employees at acme.test");
    expect(String(leaverSummary[0]?.body)).toContain("1 accepted request was reopened");
    expect(String(leaverSummary[0]?.body)).toContain("1 finished referral stayed in your private record");
    expect(String(leaverSummary[0]?.body)).not.toMatch(/seeker@|I led two launches/);

    // No ledger row moved: no new debit, no refund, credit stays with the reopened asks.
    expect(store.rows(tokenTransactions)).toEqual(beforeLedger);
    expect(byId(tokenBalances, 81)).toMatchObject({ balance: 0, monthlyCreditsRemaining: 2 });
  });

  it("redelivers reopened old-company work to colleagues through the keyed pool release notice", async () => {
    fullScenario();
    await store.db.insert(profiles).values({ id: 31, userId: COLLEAGUE, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT, paused: false, notifyNewAsk: true } as never);
    expect(await run()).toEqual(DISPOSITION);
    const colleagueNotices = store.rows(notifications).filter(row => row.userId === COLLEAGUE);
    expect(colleagueNotices.map(row => row.eventKey).sort()).toEqual([
      "pool-released:501:v2:4", "pool-released:502:v1:4", "pool-released:503:v3:4",
      "pool-released:505:v1:4", "pool-released:508:v1:4",
    ]);
    expect(colleagueNotices.every(row => row.kind === "ask_released")).toBe(true);
  });

  it("is idempotent on replay with the same operation and writes nothing twice", async () => {    fullScenario();
    expect(await run()).toEqual(DISPOSITION);
    const notificationsAfterFirst = store.rows(notifications).length;
    const eventsAfterFirst = store.rows(referralTransitionEvents).length;
    expect(await run()).toEqual({
      releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0, revokedGrants: 0,
      closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0,
    });
    expect(store.rows(notifications)).toHaveLength(notificationsAfterFirst);
    expect(store.rows(referralTransitionEvents)).toHaveLength(eventsAfterFirst);
  });

  it("refuses an unclassifiable pending assignment with active_referrals_require_policy and changes nothing", async () => {
    seed([ask(601, { referrerId: LEAVER, revision: 0 })], {
      slots: [], deliveries: [delivery(81, 601)], posts: [post(310)], grants: [],
    });
    const before = {
      asks: store.rows(referralRequests), events: store.rows(referralTransitionEvents),
      deliveries: store.rows(referralReviewDeliveries), posts: store.rows(companyOpportunities),
    };
    await expect(run()).rejects.toMatchObject({ name: "ContinuityRefusalError", code: "active_referrals_require_policy" });
    expect(store.rows(referralRequests)).toEqual(before.asks);
    expect(store.rows(referralTransitionEvents)).toEqual(before.events);
    expect(store.rows(referralReviewDeliveries)).toEqual(before.deliveries);
    expect(store.rows(companyOpportunities)).toEqual(before.posts);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("rolls the whole hand-back back when a later request cannot be classified", async () => {
    fullScenario();
    const bad = ask(601, { referrerId: LEAVER, revision: 0, jobSeekerId: SEEKER_2 });
    seed([...store.rows(referralRequests), bad], {
      transitions: store.rows(referralTransitionEvents), passes: store.rows(referralRequestPasses), saves: store.rows(referralRequestSaves),
      slots: store.rows(referralAvailabilitySlots), grants: store.rows(referralDocumentAccessGrants),
      posts: store.rows(companyOpportunities), deliveries: store.rows(referralReviewDeliveries), links: store.rows(referrerReviewEmailLinks),
    });
    await expect(run()).rejects.toMatchObject({ code: "active_referrals_require_policy" });
    expect(byId(referralRequests, 501)).toMatchObject({ referrerId: LEAVER, status: "pending", revision: 1 });
    expect(byId(referralDocumentAccessGrants, 9)?.revokedAt).toBeNull();
    expect(byId(referralAvailabilitySlots, 91)).toMatchObject({ status: "allocated", activeRequestKey: "request:501" });
    expect(store.rows(referralTransitionEvents).some(row => row.action === "employment_change")).toBe(false);
    expect(store.rows(notifications)).toEqual([]);
  });
});

describe("D-433 post-commit notice emails and D-060 daily cap", () => {
  it("sends one email per recipient per UTC day, keyed in operationalActivityLogs, and never duplicates", async () => {
    fullScenario();
    await run();
    const sent: Array<{ to: string; subject: string }> = [];
    const sendEmail = vi.fn(async (input: { to: string; subject: string }) => { sent.push(input); return { sent: true }; });
    const first = await deliverEmploymentHandBackEmails({
      leaverUserId: LEAVER, operationId: OPERATION_ID, companyDomain: "acme.test", disposition: DISPOSITION, now: NOW,
    }, { sendEmail });
    expect(first).toEqual({ sent: 3, skipped: 0, failed: 0 });
    expect(sent.map(item => item.to).sort()).toEqual(["person@example.test", "seeker2@example.test", "seeker@example.test"]);
    expect(sent.find(item => item.to === "person@example.test")?.subject).toContain("handed back");
    expect(store.rows(operationalActivityLogs).map(row => row.action).sort()).toEqual([
      employmentHandBackEmailKey(LEAVER, NOW), employmentHandBackEmailKey(SEEKER, NOW), employmentHandBackEmailKey(SEEKER_2, NOW),
    ].sort());
    expect(employmentHandBackEmailKey(LEAVER, NOW)).toBe("d433_handback_email:21:2026-12-17");

    const second = await deliverEmploymentHandBackEmails({
      leaverUserId: LEAVER, operationId: OPERATION_ID, companyDomain: "acme.test", disposition: DISPOSITION, now: NOW,
    }, { sendEmail });
    expect(second).toEqual({ sent: 0, skipped: 3, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });

  it("keeps the D-060 slot on provider failure and sends again on a later day", async () => {
    fullScenario();
    await run();
    const failing = vi.fn(async () => ({ sent: false }));
    expect(await deliverEmploymentHandBackEmails({
      leaverUserId: LEAVER, operationId: OPERATION_ID, companyDomain: "acme.test", disposition: DISPOSITION, now: NOW,
    }, { sendEmail: failing })).toEqual({ sent: 0, skipped: 0, failed: 3 });
    expect(store.rows(operationalActivityLogs).filter(row => row.action.startsWith("d433_handback_email:")).every(row => row.outcome === "failure")).toBe(true);
    const nextDay = new Date(NOW.getTime() + 86_400_000);
    const working = vi.fn(async () => ({ sent: true }));
    expect(await deliverEmploymentHandBackEmails({
      leaverUserId: LEAVER, operationId: OPERATION_ID, companyDomain: "acme.test", disposition: DISPOSITION, now: nextDay,
    }, { sendEmail: working })).toEqual({ sent: 3, skipped: 0, failed: 0 });
  });

  it("writes a plain count-only summary and sends nothing when nothing was handed back", async () => {
    const zero = employmentDispositionSchema.parse({ releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0,
      revokedGrants: 0, closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0 });
    expect(employmentHandBackSummary("acme.test", zero).body).toBe("Nothing about what anyone was charged has changed.");
    const sendEmail = vi.fn(async () => ({ sent: true }));
    fullScenario();
    expect(await deliverEmploymentHandBackEmails({ leaverUserId: LEAVER, operationId: OPERATION_ID,
      companyDomain: "acme.test", disposition: zero, now: NOW }, { sendEmail })).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
