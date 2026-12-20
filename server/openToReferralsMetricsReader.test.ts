import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPEN_REFERRAL_POLICY_VERSION } from "../shared/openToReferrals";
import { openReferralMetricsReportSchema, type OpenReferralMetricsQuery } from "../shared/openToReferralsMetrics";
import {
  canonicalPeople, companyDomains, jobs, openReferralConsents, openReferralInterests,
  openReferralTargets, referralRequests, referralTransitionEvents, users,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

/*
 * OPEN-metrics (D-425, D-531): the Drizzle reader behind the pure aggregate calculator.
 * One consistent transaction; canonical-person mapping across every alias; sandbox and
 * operator exclusion; scoped companies and windows; missing sources stay null.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { buildOpenReferralMetrics, getOpenReferralMetrics } from "./openToReferralsMetrics";
import { createDrizzleOpenReferralMetricsSource, OpenReferralMetricsUnavailableError } from "./openToReferralsMetricsReader";

const query: OpenReferralMetricsQuery = {
  startAt: "2026-11-16T00:00:00.000Z",
  endExclusive: "2026-11-30T00:00:00.000Z",
  companyIds: [1, 2],
};
const at = (day: number, hour = 0, minute = 0) => new Date(Date.UTC(2026, 10, day, hour, minute)).toISOString();

const store = createInMemoryDrizzle();

const seededCompanies: Row[] = [
  { id: 1, slug: "acme", name: "Acme" },
  { id: 2, slug: "beta", name: "Beta" },
  { id: 3, slug: "other", name: "Other" },
];
const seededDomains: Row[] = [
  { id: 1, companyId: 1, domain: "acme.test", isPrimary: true },
  { id: 2, companyId: 2, domain: "beta.test", isPrimary: true },
  { id: 3, companyId: 3, domain: "other.test", isPrimary: true },
];
const seededPeople: Row[] = [101, 102, 103, 104].map(id => ({ id, suspended: false }));
const seededUsers: Row[] = [
  { id: 10, canonicalPersonId: 101, email: "seeker@example.test", role: "user" },
  { id: 11, canonicalPersonId: 102, email: "alpha@acme.test", role: "user" },
  { id: 12, canonicalPersonId: 102, email: "seeker@reviewer.skipwait.me", role: "user" },
  { id: 13, canonicalPersonId: 103, email: "founder@skipwait.me", role: "admin" },
  { id: 14, canonicalPersonId: 104, email: "ref@acme.test", role: "user" },
];
const seededJobs: Row[] = [
  { id: 201, title: "Role A", company: "acme.test" },
  { id: 202, title: "Role B", company: "beta.test" },
  { id: 203, title: "Role C", company: "other.test" },
];
const seededRequests: Row[] = [
  { id: 301, jobId: 201, jobSeekerId: 10, createdAt: new Date(at(17)), coverageVisibleAt: new Date(at(18)) },
  { id: 302, jobId: 202, jobSeekerId: 11, createdAt: new Date(at(10)), coverageVisibleAt: null },
  { id: 303, jobId: 203, jobSeekerId: 13, createdAt: new Date(at(17)), coverageVisibleAt: new Date(at(18)) },
  { id: 304, jobId: 201, jobSeekerId: 13, createdAt: new Date(at(20)), coverageVisibleAt: null },
  { id: 305, jobId: 202, jobSeekerId: 11, createdAt: new Date(at(29, 23)), coverageVisibleAt: null },
  { id: 306, jobId: 201, jobSeekerId: 13, createdAt: new Date(at(30)), coverageVisibleAt: null },
  { id: 307, jobId: 203, jobSeekerId: 13, createdAt: new Date(at(17)), coverageVisibleAt: null },
];
const seededTransitions: Row[] = [
  { id: 401, referralRequestId: 301, actorUserId: 14, operationKey: "op-1", action: "review", resultingStatus: "approved", createdAt: new Date(at(18, 2)) },
  { id: 402, referralRequestId: 301, actorUserId: 14, operationKey: "op-2", action: "pass", resultingStatus: "declined", createdAt: new Date(at(18, 3)) },
  { id: 403, referralRequestId: 301, actorUserId: 14, operationKey: "op-3", action: "approve", resultingStatus: "approved", createdAt: new Date(at(10)) },
  { id: 404, referralRequestId: 301, actorUserId: 14, operationKey: "op-4", action: "expire", resultingStatus: "closed", createdAt: new Date(at(1)) },
  { id: 405, referralRequestId: 301, actorUserId: 14, operationKey: "op-5", action: "claim", resultingStatus: "pending", createdAt: new Date(at(30)) },
  { id: 406, referralRequestId: 303, actorUserId: 14, operationKey: "op-6", action: "approve", resultingStatus: "approved", createdAt: new Date(at(18)) },
  { id: 407, referralRequestId: 301, actorUserId: 14, operationKey: "op-7", action: "decline", resultingStatus: "declined", createdAt: new Date(at(18, 4)) },
];
const seededConsents: Row[] = [
  { id: 1, canonicalPersonId: 101, consent: true, source: "after_request", policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: new Date(at(17)) },
  { id: 2, canonicalPersonId: 102, consent: true, source: "settings", policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: new Date(at(5)) },
  { id: 3, canonicalPersonId: 103, consent: true, source: "after_request", policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: new Date(at(17)) },
  { id: 4, canonicalPersonId: 104, consent: false, source: "settings", policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: new Date(at(20)) },
  { id: 5, canonicalPersonId: 101, consent: false, source: "settings", policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: new Date(at(30)) },
];
const seededTargets: Row[] = [
  { consentId: 1, companyId: 1, catalogJobId: 501 },
  { consentId: 1, companyId: 2, catalogJobId: 502 },
  { consentId: 2, companyId: 2, catalogJobId: 502 },
  { consentId: 3, companyId: 1, catalogJobId: 501 },
  { consentId: 4, companyId: 1, catalogJobId: 501 },
  { consentId: 5, companyId: 1, catalogJobId: 501 },
];
const seededInterests: Row[] = [
  { id: 601, consentId: 1, seekerPersonId: 101, referrerPersonId: 104, companyId: 1, catalogJobId: 501, referralRequestId: 301, createdAt: new Date(at(18)) },
  { id: 602, consentId: 2, seekerPersonId: 102, referrerPersonId: 104, companyId: 2, catalogJobId: 502, referralRequestId: null, createdAt: new Date(at(19)) },
  { id: 603, consentId: 3, seekerPersonId: 103, referrerPersonId: 104, companyId: 1, catalogJobId: 501, referralRequestId: 304, createdAt: new Date(at(19)) },
  { id: 604, consentId: 1, seekerPersonId: 101, referrerPersonId: 104, companyId: 3, catalogJobId: 1, referralRequestId: null, createdAt: new Date(at(19)) },
  { id: 605, consentId: 2, seekerPersonId: 102, referrerPersonId: 104, companyId: 2, catalogJobId: 502, referralRequestId: 302, createdAt: new Date(at(30)) },
  { id: 606, consentId: 1, seekerPersonId: 101, referrerPersonId: 104, companyId: 1, catalogJobId: 501, referralRequestId: 307, createdAt: new Date(at(19)) },
];

function seedAll() {
  store.reset([
    [companyDomains, seededDomains],
    [canonicalPeople, seededPeople],
    [users, seededUsers],
    [jobs, seededJobs],
    [referralRequests, seededRequests],
    [referralTransitionEvents, seededTransitions],
    [openReferralConsents, seededConsents],
    [openReferralTargets, seededTargets],
    [openReferralInterests, seededInterests],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seedAll();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("drizzle OPEN metrics reader", () => {
  it("loads one scoped snapshot: consents/targets/interests/requests/transitions, canonical aliases and exclusions", async () => {
    const source = createDrizzleOpenReferralMetricsSource({ operatorDomains: () => ["skipwait.me"] });
    const snapshot = await source.loadSnapshot(query);

    expect(snapshot.consents?.map(row => row.id)).toEqual([1, 2, 3, 4]);
    expect(snapshot.consents?.[0]).toEqual({
      id: 1, personId: 101, granted: true, source: "after_request",
      policyVersion: OPEN_REFERRAL_POLICY_VERSION, createdAt: at(17),
    });
    expect(snapshot.targets).toHaveLength(5);
    expect(snapshot.targets?.every(row => row.consentId !== 5)).toBe(true);

    expect(snapshot.interests?.map(row => row.id)).toEqual([601, 602, 603, 606]);
    expect(snapshot.interests?.find(row => row.id === 601)?.requestId).toBe(301);
    expect(snapshot.interests?.find(row => row.id === 602)?.requestId).toBeNull();

    expect(snapshot.requests?.map(row => row.id).sort((a, b) => a - b)).toEqual([301, 302, 304, 305]);
    expect(snapshot.requests?.find(row => row.id === 301)).toEqual({
      id: 301, seekerPersonId: 101, companyId: 1, createdAt: at(17), firstVisibleAt: at(18),
    });
    expect(snapshot.requests?.find(row => row.id === 302)).toMatchObject({ companyId: 2, firstVisibleAt: null });
    expect(snapshot.requests?.find(row => row.id === 304)).toMatchObject({ seekerPersonId: 103, companyId: 1 });

    expect(snapshot.transitions?.map(row => row.id)).toEqual([401, 402, 403, 407]);
    expect(snapshot.transitions?.find(row => row.id === 401)).toEqual({
      id: 401, requestId: 301, actorPersonId: 104, operationKey: "op-1",
      action: "review", resultingStatus: "approved", createdAt: at(18, 2),
    });
    expect(snapshot.transitions?.find(row => row.id === 402)).toMatchObject({ action: "pass", resultingStatus: "other" });
    expect(snapshot.transitions?.find(row => row.id === 407)).toMatchObject({ action: "decline", resultingStatus: "other" });

    expect(snapshot.people).toEqual([
      { personId: 101, exclusion: "none" },
      { personId: 102, exclusion: "sandbox" },
      { personId: 103, exclusion: "operator" },
      { personId: 104, exclusion: "none" },
    ]);
    expect(snapshot).toMatchObject({ prompts: null, privacyComplaints: null, pilot: null });

    // The pure calculator reports excluded people out of every side, and the missing
    // linked request stays an explicit gap rather than a silent zero.
    const report = buildOpenReferralMetrics(query, snapshot);
    expect(openReferralMetricsReportSchema.safeParse(report).success).toBe(true);
    expect(report.optIn.optedInSeekers).toBe(1);
    expect(report.reasons).toEqual(expect.arrayContaining(["cohort_link_missing", "prompt_exposure_unavailable"]));
    expect(report.verdict).toBe("unavailable");
  });

  it("fails honestly with identity_unavailable when a referenced account has no canonical person", async () => {
    store.reset([
      [companyDomains, seededDomains],
      [canonicalPeople, seededPeople],
      [users, [{ id: 10, canonicalPersonId: null, email: "lost@example.test", role: "user" }]],
      [jobs, seededJobs],
      [referralRequests, [{ id: 301, jobId: 201, jobSeekerId: 10, createdAt: new Date(at(17)), coverageVisibleAt: new Date(at(18)) }]],
      [referralTransitionEvents, []],
      [openReferralConsents, []],
      [openReferralTargets, []],
      [openReferralInterests, []],
    ]);
    const source = createDrizzleOpenReferralMetricsSource({ operatorDomains: () => ["skipwait.me"] });
    const snapshot = await source.loadSnapshot(query);
    expect(snapshot.people).toBeNull();
    expect(snapshot.requests).toEqual([]);
    const report = await getOpenReferralMetrics(query, source);
    expect(report.reasons).toContain("identity_unavailable");
    expect(report.optIn).toMatchObject({ state: "unavailable", numerator: null });
  });

  it("rejects with a typed unavailable error when the database is not configured", async () => {
    const source = createDrizzleOpenReferralMetricsSource({ getDb: async () => null });
    await expect(source.loadSnapshot(query)).rejects.toBeInstanceOf(OpenReferralMetricsUnavailableError);
  });

  it("rejects an invalid query before reading any data", async () => {
    const source = createDrizzleOpenReferralMetricsSource();
    await expect(source.loadSnapshot({ ...query, companyIds: [] })).rejects.toThrow();
  });
});
