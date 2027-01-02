// REACH-invite-backend (D-450 (5), D-532): pure invitation-arrival contracts used by the store/report, plus the
// wiring that records one authoritative arrival at each invitation-completion event.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companyCoverageInvitations, companyDomains, personalReferralInvites, users, workEmailOtpReceipts } from "../drizzle/schema";
import { buildReachInviteWeeklyReport, reachInviteArrivalEventFor } from "./reachInvites";
import { reachInviteWeeklyReportSchema } from "../shared/reachInvites";

const WEEK = { weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z" };
const COVERED_BOTH = [
  { channel: "company_coverage_invite", coveredFrom: "2026-12-01T00:00:00.000Z" },
  { channel: "personal_referral_invite", coveredFrom: "2026-12-01T00:00:00.000Z" },
];
const COVERED_FROM = "2026-12-01T00:00:00.000Z";

describe("invitation arrival event builder", () => {
  it("uses the application clock and pairs each channel with its only role and evidence", () => {
    const now = new Date("2026-12-15T09:30:00.123Z");
    expect(reachInviteArrivalEventFor({ canonicalPersonId: 42, channel: "company_coverage_invite", now })).toEqual({
      canonicalPersonId: 42, channel: "company_coverage_invite", role: "referrer", roleEvidence: "verified_work_email", arrivedAt: "2026-12-15T09:30:00.123Z",
    });
    expect(reachInviteArrivalEventFor({ canonicalPersonId: 43, channel: "personal_referral_invite", now })).toEqual({
      canonicalPersonId: 43, channel: "personal_referral_invite", role: "seeker", roleEvidence: "verified_primary_email", arrivedAt: "2026-12-15T09:30:00.123Z",
    });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])("refuses an impossible canonical person %s", canonicalPersonId => {
    expect(() => reachInviteArrivalEventFor({ canonicalPersonId, channel: "company_coverage_invite", now: new Date() })).toThrow();
  });

  it("refuses an invalid clock or channel", () => {
    expect(() => reachInviteArrivalEventFor({ canonicalPersonId: 1, channel: "company_coverage_invite", now: new Date(Number.NaN) })).toThrow();
    expect(() => reachInviteArrivalEventFor({ canonicalPersonId: 1, channel: "colleague_invite" as never, now: new Date() })).toThrow();
  });
});

describe("weekly invitation arrival report", () => {
  it("reports both counts and ok when both channels are covered by the reported week", () => {
    const report = buildReachInviteWeeklyReport({ ...WEEK, coverage: COVERED_BOTH, counts: [
      { channel: "company_coverage_invite", count: 2 }, { channel: "personal_referral_invite", count: 0 },
    ] });
    expect(report).toEqual({
      weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z", state: "ok",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: COVERED_FROM },
        { channel: "personal_referral_invite", covered: true, coveredFrom: COVERED_FROM },
      ],
      verifiedReferrersArrivedThroughInvite: 2, seekersArrivedThroughInvite: 0,
    });
    expect(reachInviteWeeklyReportSchema.parse(report)).toEqual(report);
  });

  it("treats a fully covered week with no arrivals as an authoritative zero, not unavailable", () => {
    const report = buildReachInviteWeeklyReport({ ...WEEK, coverage: COVERED_BOTH, counts: [] });
    expect([report.state, report.verifiedReferrersArrivedThroughInvite, report.seekersArrivedThroughInvite]).toEqual(["ok", 0, 0]);
    expect(reachInviteWeeklyReportSchema.parse(report)).toEqual(report);
  });

  it("reports partial coverage with only the covered channel's count known", () => {
    const report = buildReachInviteWeeklyReport({
      ...WEEK, coverage: [{ channel: "company_coverage_invite", coveredFrom: COVERED_FROM }],
      counts: [{ channel: "company_coverage_invite", count: 3 }, { channel: "personal_referral_invite", count: 0 }],
    });
    expect(report.state).toBe("partial");
    expect(report.channels).toEqual([
      { channel: "company_coverage_invite", covered: true, coveredFrom: COVERED_FROM },
      { channel: "personal_referral_invite", covered: false, coveredFrom: null },
    ]);
    expect([report.verifiedReferrersArrivedThroughInvite, report.seekersArrivedThroughInvite]).toEqual([3, null]);
    expect(reachInviteWeeklyReportSchema.parse(report)).toEqual(report);
  });

  it("reports unavailable with stated coverage when no channel is covered for the week", () => {
    const report = buildReachInviteWeeklyReport({ ...WEEK, coverage: [], counts: [] });
    expect(report).toEqual({
      weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z", state: "unavailable",
      channels: [
        { channel: "company_coverage_invite", covered: false, coveredFrom: null },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    });
  });

  it("treats a channel whose coverage starts after the reported week as uncovered, never zero", () => {
    const report = buildReachInviteWeeklyReport({
      ...WEEK,
      coverage: [
        { channel: "company_coverage_invite", coveredFrom: "2026-12-18T00:00:00.000Z" },
        { channel: "personal_referral_invite", coveredFrom: null },
      ],
      counts: [],
    });
    expect(report.state).toBe("unavailable");
    expect(report.channels.every(entry => !entry.covered && entry.coveredFrom === null)).toBe(true);
    expect(report.verifiedReferrersArrivedThroughInvite).toBeNull();
  });

  it("treats a coverage start exactly at the half-open week end as uncovered for that week", () => {
    const report = buildReachInviteWeeklyReport({
      ...WEEK,
      coverage: [
        { channel: "company_coverage_invite", coveredFrom: WEEK.weekEndExclusive },
        { channel: "personal_referral_invite", coveredFrom: null },
      ],
      counts: [],
    });
    expect(report.state).toBe("unavailable");
    expect(report.channels.every(entry => !entry.covered && entry.coveredFrom === null)).toBe(true);
  });

  it("keeps coverage that started inside the reported week with its exact start stated", () => {
    const report = buildReachInviteWeeklyReport({
      ...WEEK,
      coverage: [
        { channel: "company_coverage_invite", coveredFrom: "2026-12-16T08:00:00.000Z" },
        { channel: "personal_referral_invite", coveredFrom: null },
      ],
      counts: [{ channel: "company_coverage_invite", count: 1 }],
    });
    expect(report.state).toBe("partial");
    expect(report.channels[0]).toEqual({ channel: "company_coverage_invite", covered: true, coveredFrom: "2026-12-16T08:00:00.000Z" });
    expect([report.verifiedReferrersArrivedThroughInvite, report.seekersArrivedThroughInvite]).toEqual([1, null]);
  });

  it("never reports a count for an uncovered channel even if an orphan count row exists", () => {
    expect(() => buildReachInviteWeeklyReport({ ...WEEK, coverage: [], counts: [{ channel: "company_coverage_invite", count: 1 }] })).toThrow();
  });

  it("rejects duplicate, unknown, malformed or unsafe inputs instead of clamping them", () => {
    const bad = [
      { coverage: [...COVERED_BOTH, COVERED_BOTH[0]], counts: [] },
      { coverage: [{ channel: "colleague_invite", coveredFrom: COVERED_FROM }], counts: [] },
      { coverage: [{ channel: "company_coverage_invite", coveredFrom: "2026-12-01T00:00:00Z" }], counts: [] },
      { coverage: [{ channel: "company_coverage_invite", coveredFrom: null }], counts: [{ channel: "company_coverage_invite", count: 1 }, { channel: "company_coverage_invite", count: 1 }] },
      { coverage: COVERED_BOTH, counts: [{ channel: "company_coverage_invite", count: -1 }] },
      { coverage: COVERED_BOTH, counts: [{ channel: "company_coverage_invite", count: 0.5 }] },
      { coverage: COVERED_BOTH, counts: [{ channel: "company_coverage_invite", count: Number.MAX_SAFE_INTEGER + 1 }] },
      { coverage: COVERED_BOTH, counts: [{ channel: "colleague_invite", count: 1 }] },
    ];
    for (const input of bad) expect(() => buildReachInviteWeeklyReport({ ...WEEK, ...input })).toThrow();
  });

  it("rejects a non-Monday week start, an invalid end and an oversized week", () => {
    expect(() => buildReachInviteWeeklyReport({ ...WEEK, weekStart: "2026-12-15", coverage: COVERED_BOTH, counts: [] })).toThrow();
    expect(() => buildReachInviteWeeklyReport({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-14T00:00:00.000Z", coverage: COVERED_BOTH, counts: [{ channel: "company_coverage_invite", count: 1 }] })).toThrow();
    expect(() => buildReachInviteWeeklyReport({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-21T00:00:00.001Z", coverage: COVERED_BOTH, counts: [] })).toThrow();
    expect(() => buildReachInviteWeeklyReport({ ...WEEK, weekEndExclusive: "2026-12-17T12:00:00Z", coverage: COVERED_BOTH, counts: [] })).toThrow();
  });
});

// --- Wiring: each completing invitation records one arrival at its canonical person, off switch respected ---
const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const recorder = vi.hoisted(() => ({ calls: [] as Array<{ joinerUserId: number; channel: string; now: Date }> }));
vi.mock("./reachInviteStore", async importOriginal => {
  const actual = await importOriginal<typeof import("./reachInviteStore")>();
  return {
    ...actual,
    recordReachInviteArrivalSafely: vi.fn(async (_tx: unknown, input: { joinerUserId: number; channel: string; now: Date }) => {
      recorder.calls.push(input);
      return "recorded" as const;
    }),
  };
});

const switches = vi.hoisted(() => ({
  supplyRewardV2: false,
  pendingOutcome: { outcome: "pending" } as { outcome: "pending" } | { outcome: "ineligible"; reason: "ineligible" } | { outcome: "unavailable" },
}));
vi.mock("../shared/supplyReward", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/supplyReward")>();
  return { ...actual, get SUPPLY_REWARD_V2_ENABLED() { return switches.supplyRewardV2; } };
});
vi.mock("./supplyReward", async importOriginal => {
  const actual = await importOriginal<typeof import("./supplyReward")>();
  return { ...actual, createPendingSupplyRewardTx: vi.fn(async () => switches.pendingOutcome) };
});

import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { claimPersonalReferralInvite, completeWorkEmailOtpEnrollment, fulfillCompanyCoverageInvitation, listActiveCoverageInviteCodesForRequests } from "./db";

const INVITER = 7;
const JOINER = 12;
const store = createInMemoryDrizzle();
const person = (id: number, email: string, createdAt: string, canonicalPersonId: number) => ({ id, email, createdAt: new Date(createdAt), canonicalPersonId });

beforeEach(() => {
  switches.supplyRewardV2 = false;
  switches.pendingOutcome = { outcome: "pending" };
  recorder.calls = [];
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset([[users, [
    person(INVITER, "seeker@example.com", "2026-11-01T00:00:00.000Z", 51),
    person(JOINER, "friend@example.com", "2026-12-02T00:00:00.000Z", 52),
  ]]]);
});
afterEach(() => { vi.unstubAllEnvs(); });

const activeCoverageInvite = () => store.db.insert(companyCoverageInvitations).values({
  id: 5, inviteCode: "cov-acme-1", inviterUserId: INVITER, companyDomain: "acme.com", status: "active",
});

describe("invitation completion records one authoritative arrival", () => {
  it("records a company-coverage referrer arrival when the legacy invited enrollment completes", async () => {
    await activeCoverageInvite();
    await store.db.insert(workEmailOtpReceipts).values({
      id: 3, receiptHash: createHash("sha256").update("receipt-12").digest("hex"), email: "joiner@acme.com",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const result = await completeWorkEmailOtpEnrollment({ receipt: "receipt-12", email: "joiner@acme.com", userId: JOINER, inviteCode: "cov-acme-1" });
    expect(result).toEqual({ workEmailDomain: "acme.com", reward: { rewarded: true, tokenCount: 1 }, replayed: false });
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]).toEqual({ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) });
    expect(Math.abs(recorder.calls[0]!.now.getTime() - Date.now())).toBeLessThan(5_000);
  });

  it("records a company-coverage referrer arrival when the already-verified legacy invite completes", async () => {
    await activeCoverageInvite();
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.com" });
    expect(result).toEqual({ rewarded: true, tokenCount: 1 });
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("records only for the v2 pending outcome, not for an ineligible or unavailable outcome", async () => {
    switches.supplyRewardV2 = true;
    await activeCoverageInvite();
    const pending = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.com" });
    expect(pending).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(recorder.calls).toHaveLength(1);
    recorder.calls = [];
    switches.pendingOutcome = { outcome: "ineligible", reason: "reward_limit" };
    const refused = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.com" });
    expect(refused).toEqual({ rewarded: false, reason: "reward_limit" });
    expect(recorder.calls).toEqual([]);
  });

  it("records from the v2 pending outcome of the work-email OTP enrollment too", async () => {
    switches.supplyRewardV2 = true;
    await activeCoverageInvite();
    await store.db.insert(workEmailOtpReceipts).values({
      id: 5, receiptHash: createHash("sha256").update("receipt-14").digest("hex"), email: "joiner@acme.com",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const result = await completeWorkEmailOtpEnrollment({ receipt: "receipt-14", email: "joiner@acme.com", userId: JOINER, inviteCode: "cov-acme-1" });
    expect(result).toEqual({ workEmailDomain: "acme.com", reward: { rewarded: false, reason: "pending_first_decision" }, replayed: false });
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
    recorder.calls = [];
    switches.pendingOutcome = { outcome: "unavailable" };
    await store.db.insert(companyCoverageInvitations).values({ id: 7, inviteCode: "cov-acme-2", inviterUserId: INVITER, companyDomain: "acme.com", status: "active" });
    await store.db.insert(workEmailOtpReceipts).values({
      id: 6, receiptHash: createHash("sha256").update("receipt-15").digest("hex"), email: "joiner@acme.com",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const unavailable = await completeWorkEmailOtpEnrollment({ receipt: "receipt-15", email: "joiner@acme.com", userId: JOINER, inviteCode: "cov-acme-2" });
    expect(unavailable).toEqual({ workEmailDomain: "acme.com", reward: { rewarded: false, reason: "unavailable" }, replayed: false });
    expect(recorder.calls).toEqual([]);
  });

  it("records no arrival for an unmatched work-email domain or a missing invite code", async () => {
    await store.db.insert(companyCoverageInvitations).values({ id: 6, inviteCode: "cov-other-1", inviterUserId: INVITER, companyDomain: "other.com", status: "active" });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-other-1", workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    await store.db.insert(workEmailOtpReceipts).values({
      id: 4, receiptHash: createHash("sha256").update("receipt-13").digest("hex"), email: "joiner@acme.com",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    await completeWorkEmailOtpEnrollment({ receipt: "receipt-13", email: "joiner@acme.com", userId: JOINER });
    expect(recorder.calls).toEqual([]);
  });

  it("records a personal-invite seeker arrival when a verified primary email claims the invite", async () => {
    await store.db.insert(personalReferralInvites).values({ id: 9, inviterUserId: INVITER, inviteCode: "inv-1", createdAt: new Date("2026-12-01T00:00:00.000Z") });
    const result = await claimPersonalReferralInvite(JOINER, { inviteCode: "inv-1", verifiedEmail: "friend@example.com" });
    expect(result).toEqual({ rewarded: true, tokenCount: 1 });
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]).toEqual({ joinerUserId: JOINER, channel: "personal_referral_invite", now: expect.any(Date) });
    expect(Math.abs(recorder.calls[0]!.now.getTime() - Date.now())).toBeLessThan(5_000);
  });

  it("records no personal-invite arrival for an ineligible email, self-invite or unknown code", async () => {
    await store.db.insert(personalReferralInvites).values([
      { id: 9, inviterUserId: INVITER, inviteCode: "inv-1", createdAt: new Date("2026-12-01T00:00:00.000Z") },
      { id: 10, inviterUserId: JOINER, inviteCode: "inv-self", createdAt: new Date("2026-12-01T00:00:00.000Z") },
    ]);
    expect(await claimPersonalReferralInvite(JOINER, { inviteCode: "inv-1", verifiedEmail: "other@example.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(await claimPersonalReferralInvite(JOINER, { inviteCode: "inv-self", verifiedEmail: "friend@example.com" })).toEqual({ rewarded: false, reason: "self_invite" });
    expect(await claimPersonalReferralInvite(JOINER, { inviteCode: "missing", verifiedEmail: "friend@example.com" })).toEqual({ rewarded: false, reason: "unavailable" });
    expect(recorder.calls).toEqual([]);
  });
});

describe("coverage invitation matches a listed company's domain family (D-956)", () => {
  const listedAcme = () => store.reset([
    [users, [
      person(INVITER, "seeker@example.com", "2026-11-01T00:00:00.000Z", 51),
      person(JOINER, "friend@example.com", "2026-12-02T00:00:00.000Z", 52),
    ]],
    [companies, [{ id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Software", location: "Remote", functions: "[]", blurb: "Acme", status: "listed", sortOrder: 0 }]],
    [companyDomains, [
      { id: 1, companyId: 1, domain: "acme.com", isPrimary: true },
      { id: 2, companyId: 1, domain: "acme.io", isPrimary: false },
    ]],
  ]);

  it("completes an active acme.com invitation for a colleague verifying the listed sibling acme.io through the legacy already-verified path", async () => {
    listedAcme();
    await activeCoverageInvite();
    const result = await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.io" });
    expect(result).toEqual({ rewarded: true, tokenCount: 1 });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("completed");
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("completes an active acme.com invitation for a colleague verifying the listed sibling acme.io through work-email code enrollment", async () => {
    listedAcme();
    await activeCoverageInvite();
    await store.db.insert(workEmailOtpReceipts).values({
      id: 3, receiptHash: createHash("sha256").update("receipt-sibling").digest("hex"), email: "joiner@acme.io",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const result = await completeWorkEmailOtpEnrollment({ receipt: "receipt-sibling", email: "joiner@acme.io", userId: JOINER, inviteCode: "cov-acme-1" });
    expect(result).toEqual({ workEmailDomain: "acme.io", reward: { rewarded: true, tokenCount: 1 }, replayed: false });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("completed");
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("records the v2 pending outcome and arrival for the listed sibling domain through work-email code enrollment", async () => {
    switches.supplyRewardV2 = true;
    listedAcme();
    await activeCoverageInvite();
    await store.db.insert(workEmailOtpReceipts).values({
      id: 4, receiptHash: createHash("sha256").update("receipt-sibling-v2").digest("hex"), email: "joiner@acme.io",
      userId: JOINER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const result = await completeWorkEmailOtpEnrollment({ receipt: "receipt-sibling-v2", email: "joiner@acme.io", userId: JOINER, inviteCode: "cov-acme-1" });
    expect(result).toEqual({ workEmailDomain: "acme.io", reward: { rewarded: false, reason: "pending_first_decision" }, replayed: false });
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("still refuses another company's domain and records no arrival", async () => {
    listedAcme();
    await activeCoverageInvite();
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "other.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(recorder.calls).toEqual([]);
  });

  it("still refuses an unlisted subdomain of the invited company and records no arrival", async () => {
    listedAcme();
    await activeCoverageInvite();
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "sub.acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(recorder.calls).toEqual([]);
  });
});

describe("REFER-coverage-invite-burn: a wrong-domain or self attempt never burns the coverage invitation", () => {
  const listedAcme = () => store.reset([
    [users, [
      person(INVITER, "seeker@example.com", "2026-11-01T00:00:00.000Z", 51),
      person(JOINER, "friend@example.com", "2026-12-02T00:00:00.000Z", 52),
    ]],
    [companies, [{ id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Software", location: "Remote", functions: "[]", blurb: "Acme", status: "listed", sortOrder: 0 }]],
    [companyDomains, [
      { id: 1, companyId: 1, domain: "acme.com", isPrimary: true },
      { id: 2, companyId: 1, domain: "acme.io", isPrimary: false },
    ]],
  ]);

  it("keeps the invitation active after a wrong-domain attempt and the matching colleague then completes the v2 invite", async () => {
    switches.supplyRewardV2 = true;
    listedAcme();
    await activeCoverageInvite();
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "other.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(recorder.calls).toEqual([]);
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "pending_first_decision" });
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("keeps the invitation active after a wrong-domain attempt and the matching colleague then completes the legacy invite", async () => {
    listedAcme();
    await activeCoverageInvite();
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "other.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-acme-1", workEmailDomain: "acme.com" })).toEqual({ rewarded: true, tokenCount: 1 });
    expect(store.rows(companyCoverageInvitations)[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
    expect(recorder.calls).toEqual([{ joinerUserId: JOINER, channel: "company_coverage_invite", now: expect.any(Date) }]);
  });

  it("keeps the invitation active after the inviter opens and signs in on their own invite", async () => {
    listedAcme();
    await store.db.insert(companyCoverageInvitations).values({
      id: 8, inviteCode: "cov-self-1", inviterUserId: JOINER, companyDomain: "acme.com", status: "active",
    });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-self-1", workEmailDomain: "acme.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(store.rows(companyCoverageInvitations)[0]?.status).toBe("active");
    expect(recorder.calls).toEqual([]);
  });

  it("keeps projecting the invite code from listActiveCoverageInviteCodesForRequests after a wrong-domain attempt", async () => {
    listedAcme();
    await store.db.insert(companyCoverageInvitations).values({
      id: 9, inviteCode: "cov-req-1", inviterUserId: INVITER, companyDomain: "acme.com", referralRequestId: 42, status: "active",
    });
    expect(await fulfillCompanyCoverageInvitation(JOINER, { inviteCode: "cov-req-1", workEmailDomain: "other.com" })).toEqual({ rewarded: false, reason: "ineligible" });
    expect(await listActiveCoverageInviteCodesForRequests(INVITER, [42])).toEqual(new Map([[42, "cov-req-1"]]));
  });
});
