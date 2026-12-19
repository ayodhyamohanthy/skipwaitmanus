import { describe, expect, it } from "vitest";
import { projectCompanyOutcomes, referralOutcomeRecordSchema, type ReferralOutcomeRecord } from "../shared/referralOutcomes";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import type { OutcomeAccountFact, OutcomeDatabase, OutcomePersonFact, OutcomeRequestRow, OutcomeTransitionFact } from "./referralOutcomeEligibility";
import {
  buildCompanyOutcomeCandidates, CompanyOutcomeUnavailableError, isOutcomeCountsExcludedAccount,
  loadCompanyOutcomes, outcomeOperatorDomains,
} from "./companyOutcomeCounts";

const asOf = "2026-12-01";
const operationId = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const record = (id: number, patch: Partial<ReferralOutcomeRecord> = {}): ReferralOutcomeRecord => referralOutcomeRecordSchema.parse({
  id, requestId: 1000 + id, acceptEventId: 3000 + id, reporterPersonId: 7 + id * 2, actorUserId: 100 + id,
  reporterRole: "seeker", operationId: operationId(id), bodyHash: "a".repeat(64), revision: 1,
  value: "interview", shareWithPartner: false, includeInCompanyCounts: true, createdAt: "2026-11-30T12:00:00.000Z",
  ...patch,
});

function world() {
  const accounts = new Map<number, OutcomeAccountFact>();
  const people = new Map<number, OutcomePersonFact>();
  const accountsByPerson = new Map<number, number[]>();
  const requests = new Map<number, OutcomeRequestRow>();
  const eventsByRequest = new Map<number, OutcomeTransitionFact[]>();
  const reports: ReferralOutcomeRecord[] = [];
  for (let index = 0; index < 3; index += 1) {
    const seekerPersonId = 7 + index * 2, referrerPersonId = 8 + index * 2;
    const seekerAccountId = 101 + index, referrerAccountId = 201 + index;
    people.set(seekerPersonId, { id: seekerPersonId, suspended: false });
    people.set(referrerPersonId, { id: referrerPersonId, suspended: false });
    accounts.set(seekerAccountId, { id: seekerAccountId, canonicalPersonId: seekerPersonId, suspended: false, email: `seeker${index}@example.test`, role: "user" });
    accounts.set(referrerAccountId, { id: referrerAccountId, canonicalPersonId: referrerPersonId, suspended: false, email: `referrer${index}@acme.test`, role: "user" });
    accountsByPerson.set(seekerPersonId, [seekerAccountId]);
    accountsByPerson.set(referrerPersonId, [referrerAccountId]);
    const requestId = 100 + index, acceptId = 300 + index;
    requests.set(requestId, { id: requestId, jobId: 5, jobSeekerId: seekerAccountId, referrerId: referrerAccountId, status: "approved" });
    eventsByRequest.set(requestId, [
      { id: acceptId, action: "approve", resultingStatus: "approved", actorUserId: referrerAccountId },
      { id: 400 + index, action: "progress", resultingStatus: "intro_made", actorUserId: referrerAccountId },
    ]);
    reports.push(record(index + 1, {
      id: index + 1, requestId, acceptEventId: acceptId, reporterPersonId: seekerPersonId,
      actorUserId: seekerAccountId, operationId: operationId(index + 1),
    }));
  }
  const build = (patch: Partial<Parameters<typeof buildCompanyOutcomeCandidates>[0]> = {}) => buildCompanyOutcomeCandidates({
    companyId: 1, reports, requests, eventsByRequest, accounts, people, accountsByPerson, blocks: new Set<string>(), ...patch,
  });
  return { accounts, people, accountsByPerson, requests, eventsByRequest, reports, build };
}
const project = (candidates: Parameters<typeof projectCompanyOutcomes>[0]) => projectCompanyOutcomes(candidates, { companyId: 1, asOf });
const visible = { counts: [{ value: "interview", count: 3 }], asOf };
const suppressed = { counts: [], asOf };

describe("company outcome counts from complete history and current facts", () => {
  it("shows three distinct seekers and three distinct accepted referrers, in fixed bucket order", () => {
    expect(project(world().build())).toEqual(visible);
    expect(project([])).toEqual(suppressed);
  });

  it("requires the referrer floor as well as the seeker floor within one bucket", () => {
    const fixture = world();
    for (const request of Array.from(fixture.requests.values())) {
      fixture.requests.set(request.id, { ...request, referrerId: 201 });
      const events = fixture.eventsByRequest.get(request.id) ?? [];
      fixture.eventsByRequest.set(request.id, events.map(event => ({ ...event, actorUserId: 201 })));
    }
    expect(project(fixture.build())).toEqual(suppressed);
  });

  it("deduplicates aliases, repeated requests and both participants without inflating totals", () => {
    const fixture = world();
    fixture.accounts.set(104, { id: 104, canonicalPersonId: 7, suspended: false, email: "alias@example.test", role: "user" });
    fixture.accountsByPerson.set(7, [101, 104]);
    const extra = { ...fixture.reports[0], id: 20, requestId: 120, acceptEventId: 320, revision: 1 };
    const referrerReport = record(21, {
      requestId: 100, acceptEventId: 300, reporterPersonId: 8, actorUserId: 201,
      reporterRole: "referrer", includeInCompanyCounts: false, shareWithPartner: true,
    });
    const events = fixture.eventsByRequest.get(120) ?? [];
    fixture.requests.set(120, { id: 120, jobId: 5, jobSeekerId: 101, referrerId: 201, status: "approved" });
    fixture.eventsByRequest.set(120, [
      { id: 320, action: "approve", resultingStatus: "approved", actorUserId: 201 },
      { id: 321, action: "seeker_confirmed_referred", resultingStatus: "intro_made", actorUserId: 101 },
    ]);
    expect(events).toEqual([]);
    expect(project(fixture.build({ reports: [...fixture.reports, extra, referrerReport] }))).toEqual(visible);
  });

  it("applies a later removal or nonconsent before consent filtering and never revives old consent", () => {
    const fixture = world();
    const revoked = record(10, {
      requestId: 100, acceptEventId: 300, reporterPersonId: 7, actorUserId: 101, revision: 2,
      includeInCompanyCounts: false, value: "interview",
    });
    expect(project(fixture.build({ reports: [...fixture.reports, revoked] }))).toEqual(suppressed);
    const otherRequestRemoval = record(11, {
      requestId: 120, acceptEventId: 320, reporterPersonId: 7, actorUserId: 101, revision: 1,
      value: null, shareWithPartner: false, includeInCompanyCounts: false,
    });
    fixture.requests.set(120, { id: 120, jobId: 5, jobSeekerId: 101, referrerId: 201, status: "pending" });
    fixture.eventsByRequest.set(120, [{ id: 320, action: "step_back", resultingStatus: "pending", actorUserId: 201 }]);
    expect(project(fixture.build({ reports: [...fixture.reports, otherRequestRemoval] }))).toEqual(suppressed);
    const restored = record(12, {
      requestId: 120, acceptEventId: 321, reporterPersonId: 7, actorUserId: 101, revision: 2,
      includeInCompanyCounts: true, value: "interview",
    });
    fixture.requests.set(120, { id: 120, jobId: 5, jobSeekerId: 101, referrerId: 201, status: "approved" });
    fixture.eventsByRequest.set(120, [
      { id: 321, action: "approve", resultingStatus: "approved", actorUserId: 201 },
      { id: 322, action: "progress", resultingStatus: "intro_made", actorUserId: 201 },
    ]);
    expect(project(fixture.build({ reports: [...fixture.reports, revoked, restored] }))).toEqual(visible);
  });

  it("excludes old epochs, blocks, suspended facts, self-referrals and expanded aliases from counts", () => {
    const fixture = world();
    const blocked = world();
    blocked.accounts.set(210, { id: 210, canonicalPersonId: 8, suspended: false, email: "alias@acme.test", role: "user" });
    blocked.accountsByPerson.set(8, [201, 210]);
    expect(project(blocked.build({ blocks: new Set(["210:101"]) }))).toEqual(suppressed);
    expect(project(world().build({ blocks: new Set(["101:201"]) }))).toEqual(suppressed);
    const oldEpoch = world();
    oldEpoch.eventsByRequest.set(100, [
      { id: 300, action: "approve", resultingStatus: "approved", actorUserId: 201 },
      { id: 301, action: "progress", resultingStatus: "intro_made", actorUserId: 201 },
      { id: 302, action: "step_back", resultingStatus: "pending", actorUserId: 201 },
      { id: 303, action: "approve", resultingStatus: "approved", actorUserId: 201 },
      { id: 304, action: "progress", resultingStatus: "intro_made", actorUserId: 201 },
    ]);
    expect(project(oldEpoch.build())).toEqual(suppressed);
    expect(project(world().build({ people: new Map(Array.from(world().people).map(([id, person]) => [id, id === 7 ? { ...person, suspended: true } : person])) }))).toEqual(suppressed);
    const selfReferral = world();
    selfReferral.accounts.set(201, { id: 201, canonicalPersonId: 7, suspended: false, email: "r@acme.test", role: "user" });
    selfReferral.accountsByPerson.set(7, [101, 201]);
    expect(project(selfReferral.build())).toEqual(suppressed);
  });

  it("excludes sandbox, demo, operator and admin fixtures from public counts", () => {
    const sandbox = world();
    sandbox.accounts.set(101, { ...sandbox.accounts.get(101)!, email: SANDBOX_SEEKER_EMAIL });
    sandbox.accounts.set(201, { ...sandbox.accounts.get(201)!, email: SANDBOX_REFERRER_EMAIL });
    expect(project(sandbox.build())).toEqual(suppressed);
    const operatorEmail = world();
    operatorEmail.accounts.set(101, { ...operatorEmail.accounts.get(101)!, email: "someone@skipwait.me" });
    expect(project(operatorEmail.build())).toEqual(suppressed);
    const admin = world();
    admin.accounts.set(101, { ...admin.accounts.get(101)!, role: "admin" });
    expect(project(admin.build())).toEqual(suppressed);
    const excluded = { id: 1, canonicalPersonId: 2, suspended: false, email: "x@example.test", role: "user" };
    expect(isOutcomeCountsExcludedAccount(excluded)).toBe(false);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, email: SANDBOX_SEEKER_EMAIL })).toBe(true);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, email: "a@reviewer.skipwait.me" })).toBe(true);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, role: "admin" })).toBe(true);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, suspended: true })).toBe(true);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, email: null })).toBe(true);
    expect(isOutcomeCountsExcludedAccount({ ...excluded, email: "a@custom.test" }, ["custom.test"])).toBe(true);
    expect(outcomeOperatorDomains({ SKIPWAIT_ADMIN_EMAIL: "admin@custom.test" })).toContain("custom.test");
  });
});

describe("company outcome failure boundary", () => {
  it("returns not-found only for missing or hidden companies and never fabricates zero on store failure", async () => {
    for (const rows of [[], [{ id: 5, status: "hidden" }]]) {
      const db = {
        select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }),
      } as unknown as OutcomeDatabase;
      await expect(loadCompanyOutcomes({ slug: "acme", nowMs: Date.UTC(2026, 11, 1), db })).resolves.toBeNull();
    }
    await expect(loadCompanyOutcomes({ slug: "acme", db: null })).rejects.toBeInstanceOf(CompanyOutcomeUnavailableError);
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: Number.NaN, db: null })).rejects.toBeInstanceOf(CompanyOutcomeUnavailableError);
  });
});
