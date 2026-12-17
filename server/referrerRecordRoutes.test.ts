// RECORD-referrer-home (D-552, packet docs/plans/STICKY-homes.md): the private referrer record route and loader.
// Pure builder tests plus route tests with injected identity/loader; no database and no network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { REFERRER_RECORD_PATH, referrerRecordResponseSchema, type ReferrerRecordResponse } from "../shared/referrerRecord";
import {
  ReferrerRecordUnverifiedError, buildReferrerRecord, getReferrerRecord, registerReferrerRecordRoutes,
  type ReferrerRecordLoaderDeps, type ReferrerRecordRequestRow, type ReferrerRecordSource,
} from "./referrerRecordRoutes";

const NOW = new Date("2026-12-17T12:00:00.000Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

const event = (id: number, action: string, resultingStatus: string, actorUserId: number, createdAt: Date) => ({ id, action, resultingStatus, actorUserId, createdAt });

const requestRow = (over: Partial<ReferrerRecordRequestRow> = {}): ReferrerRecordRequestRow => ({
  id: 9, status: "intro_made", jobSeekerId: 21, referrerId: 7, roleTitle: "Senior Backend Engineer", companyDomain: "acme.com",
  events: [
    event(10, "approve", "approved", 7, at(10)),
    event(11, "progress", "intro_made", 7, at(8)),
  ],
  ...over,
});

const source = (over: Partial<ReferrerRecordSource> = {}): ReferrerRecordSource => ({
  userId: 7, now: NOW, workEmailDomain: "acme.com",
  company: { id: 1, slug: "acme", name: "Acme", domains: ["acme.com", "acme.io"] },
  requests: [requestRow()],
  outcomes: new Map(),
  bonuses: new Map(),
  companyNames: new Map([["acme.com", "Acme"]]),
  waitingPeople: 4,
  outcomesEnabled: false,
  bonusEnabled: true,
  ...over,
});

const bonus = {
  companyName: "Acme", companySlug: "acme", amountMinor: 5_000_000, currency: "INR", upTo: false,
  scopeNote: null, sourceUrl: "https://www.acme.com/careers/referrals", sourceHost: "www.acme.com",
  checkedAt: at(2).toISOString(), payoutPeriodDays: null, payableBy: null,
};

describe("buildReferrerRecord", () => {
  it("lists only requests whose current acceptance epoch is this referrer and that were marked Referred, newest first", () => {
    const older = requestRow({ id: 3, companyDomain: "beta.com", events: [event(1, "approve", "approved", 7, at(30)), event(2, "seeker_confirmed_referred", "intro_made", 21, at(25))] });
    const otherReferrer = requestRow({ id: 4, events: [event(3, "approve", "approved", 8, at(20)), event(4, "progress", "intro_made", 8, at(19))] });
    const steppedBack = requestRow({ id: 5, events: [event(5, "approve", "approved", 7, at(15)), event(6, "progress", "intro_made", 7, at(14)), event(7, "step_back", "approved", 7, at(13))] });
    const notReferred = requestRow({ id: 6, status: "approved", events: [event(8, "approve", "approved", 7, at(12))] });
    const record = buildReferrerRecord(source({ requests: [requestRow(), older, otherReferrer, steppedBack, notReferred] }));
    expect(record.people.map(person => person.requestId)).toEqual([9, 3]);
    expect(record.people[0]).toMatchObject({ requestId: 9, roleTitle: "Senior Backend Engineer", companyDomain: "acme.com", companyName: "Acme", state: "referred", referredAt: at(8).toISOString() });
    expect(record.people[1]).toMatchObject({ requestId: 3, companyDomain: "beta.com", companyName: null, state: "referred", referredAt: at(25).toISOString() });
  });

  it("maps the current status to its record state and keeps the outcome only when the switch is on", () => {
    const closed = requestRow({ id: 10, status: "closed", events: [event(20, "approve", "approved", 7, at(9)), event(21, "progress", "intro_made", 7, at(8))] });
    const outcome = { value: "hired" as const, updatedAt: at(1).toISOString() };
    const off = buildReferrerRecord(source({ requests: [closed], outcomes: new Map([[10, outcome]]), outcomesEnabled: false }));
    expect(off.people[0]).toMatchObject({ state: "hired", outcome: null });
    expect(off.outcomesEnabled).toBe(false);
    const on = buildReferrerRecord(source({ requests: [closed], outcomes: new Map([[10, outcome]]), outcomesEnabled: true }));
    expect(on.people[0]).toMatchObject({ state: "hired", outcome });
    expect(on.outcomesEnabled).toBe(true);
  });

  it("attaches a sourced bonus fact only when the switch is on, with no payable day unless a period is stated", () => {
    const withPeriod = { ...bonus, payoutPeriodDays: 30, payableBy: "2027-01-07" };
    const off = buildReferrerRecord(source({ bonuses: new Map([["acme.com", bonus]]), bonusEnabled: false }));
    expect(off.people[0]?.bonus).toBeNull();
    expect(off.bonusEnabled).toBe(false);
    const on = buildReferrerRecord(source({ bonuses: new Map([["acme.com", bonus]]), bonusEnabled: true }));
    expect(on.people[0]?.bonus).toEqual(bonus);
    const period = buildReferrerRecord(source({ bonuses: new Map([["acme.com", withPeriod]]), bonusEnabled: true }));
    expect(period.people[0]?.bonus?.payableBy).toBe("2027-01-07");
  });

  it("bands waiting demand at the D-086 floor and names the verified company", () => {
    expect(buildReferrerRecord(source({ waitingPeople: 4 }))).toMatchObject({ company: { domain: "acme.com", name: "Acme", slug: "acme" }, waiting: { state: "count", people: 4 } });
    expect(buildReferrerRecord(source({ waitingPeople: 2 })).waiting).toEqual({ state: "few" });
    expect(buildReferrerRecord(source({ waitingPeople: 0 })).waiting).toEqual({ state: "none" });
    expect(buildReferrerRecord(source({ company: null, waitingPeople: 0 }))).toMatchObject({ company: { domain: "acme.com", name: null, slug: null }, waiting: { state: "none" } });
  });

  it("never includes a seeker name, email or request text", () => {
    const record = buildReferrerRecord(source());
    const text = JSON.stringify(record);
    expect(text).not.toMatch(/@|personalPitch|seeker|email/i);
    expect(referrerRecordResponseSchema.parse(record)).toEqual(record);
  });
});

describe("getReferrerRecord", () => {
  const deps = (over: Partial<ReferrerRecordLoaderDeps> = {}): ReferrerRecordLoaderDeps => ({
    getVerifiedWorkEmailAccess: async () => ({ workEmailDomain: "acme.com" }),
    loadRequests: async () => [requestRow()],
    readOutcome: vi.fn(async () => ({ ok: true as const, state: { partner: { value: "offer" as const, updatedAt: at(1).toISOString() } } })),
    resolveCompany: async () => ({ id: 1, slug: "acme", name: "Acme", domains: ["acme.com", "acme.io"] }),
    loadBonus: vi.fn(async () => ({ companyId: 1, amountMinor: 5_000_000, currency: "INR", upTo: false, scopeNote: null, sourceUrl: "https://www.acme.com/careers/referrals", checkedAt: at(2), status: "published" as const })),
    loadDemand: vi.fn(async () => 4),
    outcomesEnabled: () => false,
    bonusEnabled: () => true,
    ...over,
  });

  it("refuses an account without a verified work email", async () => {
    await expect(getReferrerRecord(7, NOW, deps({ getVerifiedWorkEmailAccess: async () => undefined }))).rejects.toBeInstanceOf(ReferrerRecordUnverifiedError);
  });

  it("reads outcomes only when the outcome switch is on, and treats a failed read as no outcome", async () => {
    const off = deps();
    const recordOff = await getReferrerRecord(7, NOW, off);
    expect(off.readOutcome).not.toHaveBeenCalled();
    expect(recordOff.people[0]?.outcome).toBeNull();
    const on = deps({ outcomesEnabled: () => true });
    const recordOn = await getReferrerRecord(7, NOW, on);
    expect(on.readOutcome).toHaveBeenCalledWith({ requestId: 9, actorUserId: 7 });
    expect(recordOn.people[0]?.outcome).toEqual({ value: "offer", updatedAt: at(1).toISOString() });
    const failed = deps({ outcomesEnabled: () => true, readOutcome: async () => ({ ok: false as const }) });
    expect((await getReferrerRecord(7, NOW, failed)).people[0]?.outcome).toBeNull();
  });

  it("attaches a fresh published bonus only when the source is on the company's own site", async () => {
    const record = await getReferrerRecord(7, NOW, deps());
    expect(record.people[0]?.bonus).toMatchObject({ companyName: "Acme", companySlug: "acme", amountMinor: 5_000_000, currency: "INR", sourceHost: "www.acme.com", payoutPeriodDays: null, payableBy: null });
    const offSite = await getReferrerRecord(7, NOW, deps({ loadBonus: async () => ({ companyId: 1, amountMinor: 5_000_000, currency: "INR", upTo: false, scopeNote: null, sourceUrl: "https://other.example/referrals", checkedAt: at(2), status: "published" }) }));
    expect(offSite.people[0]?.bonus).toBeNull();
    const stale = await getReferrerRecord(7, NOW, deps({ loadBonus: async () => ({ companyId: 1, amountMinor: 5_000_000, currency: "INR", upTo: false, scopeNote: null, sourceUrl: "https://www.acme.com/careers/referrals", checkedAt: at(400), status: "published" }) }));
    expect(stale.people[0]?.bonus).toBeNull();
    const off = await getReferrerRecord(7, NOW, deps({ bonusEnabled: () => false }));
    expect(off.people[0]?.bonus).toBeNull();
  });

  it("reads waiting demand for the verified company and returns none when it is not listed", async () => {
    const listed = deps();
    expect((await getReferrerRecord(7, NOW, listed)).waiting).toEqual({ state: "count", people: 4 });
    expect(listed.loadDemand).toHaveBeenCalledWith({ slug: "acme", name: "Acme", domains: ["acme.com", "acme.io"] }, NOW.getTime());
    const unlisted = deps({ resolveCompany: async () => undefined });
    const record = await getReferrerRecord(7, NOW, unlisted);
    expect(record.company).toEqual({ domain: "acme.com", name: null, slug: null });
    expect(record.waiting).toEqual({ state: "none" });
    expect(unlisted.loadDemand).not.toHaveBeenCalled();
  });
});

describe("GET /api/referrer/record", () => {
  const record: ReferrerRecordResponse = buildReferrerRecord(source());
  const appWith = (over: Partial<Parameters<typeof registerReferrerRecordRoutes>[1]> = {}) => {
    const app = express();
    const activity: Array<Record<string, unknown>> = [];
    registerReferrerRecordRoutes(app, {
      resolveIdentity: async req => (req.header("x-test-user") === "member" ? { account: { id: 7 } } : undefined),
      loadRecord: async () => record,
      recordActivity: input => { activity.push(input); },
      now: () => NOW,
      ...over,
    });
    return { app, activity };
  };

  it("answers 401 signed out with private, no-store and reads nothing", async () => {
    const loadRecord = vi.fn(async () => record);
    const { app } = appWith({ loadRecord });
    const response = await request(app).get(REFERRER_RECORD_PATH);
    expect(response.status).toBe(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Sign in with your work email to see your referral record" });
    expect(loadRecord).not.toHaveBeenCalled();
  });

  it("answers 403 for an account without a verified work email", async () => {
    const { app } = appWith({ loadRecord: async () => { throw new ReferrerRecordUnverifiedError(); } });
    const response = await request(app).get(REFERRER_RECORD_PATH).set("x-test-user", "member");
    expect(response.status).toBe(403);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Verify your company email to view your referral record" });
  });

  it("returns the strict record for a verified referrer and records counts only", async () => {
    const { app, activity } = appWith();
    const response = await request(app).get(REFERRER_RECORD_PATH).set("x-test-user", "member");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(record);
    expect(activity).toEqual([{ actorUserId: 7, action: "referrer_record.viewed", outcome: "success", resourceType: "referrer_record", metadata: { people: 1, waiting: "count" } }]);
  });

  it("answers 500 without leaking the error when the record cannot be loaded", async () => {
    const { app } = appWith({ loadRecord: async () => { throw new Error("database password leaked"); } });
    const response = await request(app).get(REFERRER_RECORD_PATH).set("x-test-user", "member");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "We could not load your referral record" });
    expect(JSON.stringify(response.body)).not.toContain("password");
  });
});
