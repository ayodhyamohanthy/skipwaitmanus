// REFER-email-review-decision-deadline (D-2100000000): the private review-link answer
// carries the holder's 48-hour decision deadline when the viewer holds the pending ask.
import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companyDomains, companies, jobs, profiles, referralAvailabilitySlots, referralRequestPasses,
  referralRequests, referralTransitionEvents, referrerReviewEmailLinks, users,
} from "../drizzle/schema";
import { allocationLapseAtMs, claimLapseAtMs } from "../shared/referral";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { resolveReferrerReviewEmailLink } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const NOW = new Date("2026-12-16T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 3_600_000;
const VIEWER = 21;
const SEEKER = 7;
const JOB = 11;
const REQUEST = 501;
const TOKEN = "a".repeat(48);
const VISIBLE_AT = new Date(NOW.getTime() - 3 * HOUR);
const CLAIMED_AT = new Date(NOW.getTime() - 2 * HOUR);

const user = (id: number, email: string, over: Row = {}): Row => full(users, { id, openId: `user-${id}`, name: `User ${id}`, email, suspended: false, role: "user", sessionsValidAfter: new Date(NOW.getTime() - DAY), ...over });
const employee = (id: number, userId: number, domain: string): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: new Date(NOW.getTime() - DAY), paused: false, referralCapacity: 3, notifyNewAsk: true });
const job = (): Row => full(jobs, { id: JOB, company: "acme.test", title: "Product Designer", targetRoleUrl: "https://careers.acme.test/role", jobFunction: null });
const ask = (over: Row = {}): Row => full(referralRequests, { id: REQUEST, jobId: JOB, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: false, coverageVisibleAt: null, coverageHeldAt: null, debitTransactionId: 61, createdAt: new Date(NOW.getTime() - HOUR), updatedAt: new Date(NOW.getTime() - HOUR), ...over });
const reviewLink = (): Row => full(referrerReviewEmailLinks, { id: 51, referralRequestId: REQUEST, referrerId: VIEWER, linkToken: TOKEN, expiresAt: new Date(NOW.getTime() + 7 * DAY), consumedAt: null, grantVersion: 1, rotatedAt: null });
const pickupEvent = (id: number, action: "claim" | "step_back", createdAt: Date): Row => full(referralTransitionEvents, { id, referralRequestId: REQUEST, operationKey: `${action}-${id}`, actorUserId: VIEWER, action, fromStatus: "pending", resultingStatus: "pending", resultingRevision: 0, referenceId: null, vouchBasis: null, createdAt });
const allocation = (): Row => full(referralAvailabilitySlots, { id: 71, referralRequestId: REQUEST, referrerId: VIEWER, status: "allocated" });

function seedRows(options: { asks?: readonly Row[]; links?: readonly Row[]; transitions?: readonly Row[]; slots?: readonly Row[] } = {}): Seed {
  return [
    [canonicalPeople, []],
    [users, [user(VIEWER, "person@example.test"), user(SEEKER, "seeker@example.com")]],
    [profiles, [employee(31, VIEWER, "acme.test")]],
    [jobs, [job()]],
    [referralRequests, options.asks ?? [ask()]],
    [referrerReviewEmailLinks, options.links ?? [reviewLink()]],
    [referralRequestPasses, []],
    [referralTransitionEvents, options.transitions ?? []],
    [referralAvailabilitySlots, options.slots ?? []],
    [companies, []],
    [companyDomains, []],
  ];
}

function appFor() {
  const app = express(); app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => (String(req.header("x-test-user")) === "viewer" ? { account: { id: VIEWER, openId: "user-21" } } : undefined),
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveReferrerReviewEmailLink,
  } as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return app;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("FIRSTVISIT_EMAIL_STEPS_ENABLED", "false");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("REFER-email-review-decision-deadline (D-2100000000)", () => {
  it("carries the claim deadline through the resolver and the review-link route", async () => {
    store.reset(seedRows({
      asks: [ask({ referrerId: VIEWER, coverageVisibleAt: VISIBLE_AT })],
      transitions: [pickupEvent(40, "claim", CLAIMED_AT)],
    }));
    const expected = new Date(claimLapseAtMs(CLAIMED_AT.getTime())).toISOString();
    expect(await resolveReferrerReviewEmailLink(VIEWER, TOKEN)).toEqual({ requestId: REQUEST, decisionDueAt: expected });
    const response = await request(appFor()).get(`/api/referrer-review-links/${TOKEN}`).set("x-test-user", "viewer");
    expect(response.status).toBe(200);
    expect(response.body.review).toMatchObject({ ready: true, requestId: REQUEST, decisionDueAt: expected });
  });

  it("carries the allocation deadline for a pending allocated request", async () => {
    store.reset(seedRows({ asks: [ask({ coverageVisibleAt: VISIBLE_AT })], slots: [allocation()] }));
    const expected = new Date(allocationLapseAtMs(VISIBLE_AT.getTime())).toISOString();
    expect(await resolveReferrerReviewEmailLink(VIEWER, TOKEN)).toEqual({ requestId: REQUEST, decisionDueAt: expected });
    const response = await request(appFor()).get(`/api/referrer-review-links/${TOKEN}`).set("x-test-user", "viewer");
    expect(response.status).toBe(200);
    expect(response.body.review).toMatchObject({ ready: true, requestId: REQUEST, decisionDueAt: expected });
  });

  it("adds no deadline for an unclaimed and unallocated request and keeps the exact route body", async () => {
    store.reset(seedRows());
    expect(await resolveReferrerReviewEmailLink(VIEWER, TOKEN)).toEqual({ requestId: REQUEST });
    const response = await request(appFor()).get(`/api/referrer-review-links/${TOKEN}`).set("x-test-user", "viewer");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ review: { ready: true, requestId: REQUEST, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"] } });
  });

  it("adds no deadline after a release event", async () => {
    store.reset(seedRows({
      asks: [ask({ coverageVisibleAt: VISIBLE_AT })],
      transitions: [pickupEvent(40, "claim", CLAIMED_AT), pickupEvent(41, "step_back", new Date(NOW.getTime() - HOUR))],
    }));
    expect(await resolveReferrerReviewEmailLink(VIEWER, TOKEN)).toEqual({ requestId: REQUEST });
  });

  it("refuses an accepted request with no deadline", async () => {
    store.reset(seedRows({ asks: [ask({ status: "approved", referrerId: VIEWER, coverageVisibleAt: VISIBLE_AT })], transitions: [pickupEvent(40, "claim", CLAIMED_AT)] }));
    await expect(resolveReferrerReviewEmailLink(VIEWER, TOKEN)).rejects.toThrow(/review link is unavailable/i);
    const response = await request(appFor()).get(`/api/referrer-review-links/${TOKEN}`).set("x-test-user", "viewer");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "This private review link is unavailable" });
  });
});
