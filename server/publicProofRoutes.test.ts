import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { summarizePublicProof } from "../shared/publicProof";
import {
  decisionsToFacts,
  registerPublicProofRoutes,
  type ProofAccountFact,
  type ReferralDecisionRow,
} from "./publicProofRoutes";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const report = summarizePublicProof({ decisions: [], completedReferralRequestIds: [], sharedOutcomes: [] }, NOW);
const appFor = (deps: Parameters<typeof registerPublicProofRoutes>[1] = {}) => {
  const app = express();
  registerPublicProofRoutes(app, deps);
  return app;
};

describe("GET /api/public-proof", () => {
  it("answers the strict public report with a shared cache and no identity fields", async () => {
    const load = vi.fn(async () => report);
    const res = await request(appFor({ load })).get("/api/public-proof");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=300");
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual(report);
    expect(load).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.body)).not.toMatch(/email|userId|jobSeeker|referrerId|requestId/i);
  });

  it("answers 404 not_available with no-store when the switch is off", async () => {
    const load = vi.fn(async () => report);
    const res = await request(appFor({ enabled: () => false, load })).get("/api/public-proof");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ error: "not_available" });
    expect(load).not.toHaveBeenCalled();
  });

  it("answers 503 temporarily_unavailable, never fabricated zeros, when the read fails", async () => {
    const load = vi.fn(async () => { throw new Error("database down at secret-host"); });
    const res = await request(appFor({ load })).get("/api/public-proof");
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(res.body)).not.toMatch(/secret-host|database/);
  });

  it("answers 404 for a disabled switch even when the loader would fail", async () => {
    const load = vi.fn(async () => { throw new Error("must not run"); });
    const res = await request(appFor({ enabled: () => false, load })).get("/api/public-proof");
    expect(res.status).toBe(404);
    expect(load).not.toHaveBeenCalled();
  });
});

const account = (id: number, overrides: Partial<ProofAccountFact> = {}): ProofAccountFact => ({
  id, email: `person${id}@example.com`, role: "user", suspended: false, canonicalPersonId: 100 + id, ...overrides,
});
const row = (overrides: Partial<ReferralDecisionRow> = {}): ReferralDecisionRow => ({
  id: 1,
  requestId: 1,
  action: "approve",
  resultingStatus: "approved",
  createdAt: new Date(NOW - 2 * DAY),
  actorUserId: 10,
  seekerId: 20,
  visibleAt: new Date(NOW - 2 * DAY - 2 * HOUR),
  ...overrides,
});

describe("decisionsToFacts", () => {
  const accounts = new Map<number, ProofAccountFact>([
    [10, account(10)], [11, account(11)], [12, account(12)], [20, account(20)], [21, account(21)],
  ]);

  it("keeps the earliest decision per request, breaking ties by event id", () => {
    const facts = decisionsToFacts([
      row({ id: 9, requestId: 1, action: "pass", resultingStatus: "pending", createdAt: new Date(NOW - 1 * DAY), actorUserId: 11 }),
      row({ id: 4, requestId: 1, action: "approve", resultingStatus: "approved", createdAt: new Date(NOW - 3 * DAY), actorUserId: 10 }),
      row({ id: 3, requestId: 2, action: "pass", resultingStatus: "pending", createdAt: new Date(NOW - 2 * DAY), actorUserId: 12 }),
      row({ id: 5, requestId: 2, action: "approve", resultingStatus: "approved", createdAt: new Date(NOW - 2 * DAY), actorUserId: 11 }),
    ], accounts, []);
    expect(facts).toHaveLength(2);
    expect(facts.find(fact => fact.requestId === 1)).toEqual({
      requestId: 1, decidedAtMs: NOW - 3 * DAY, visibleAtMs: NOW - 2 * DAY - 2 * HOUR, approved: true, decidingPersonId: 110,
    });
    expect(facts.find(fact => fact.requestId === 2)).toMatchObject({ decidedAtMs: NOW - 2 * DAY, approved: false, decidingPersonId: 112 });
  });

  it("excludes sandbox, operator, admin and suspended accounts on either side", () => {
    const mixed = new Map(accounts);
    mixed.set(30, account(30, { email: "seeker@reviewer.skipwait.me" }));
    mixed.set(31, account(31, { role: "admin" }));
    mixed.set(32, account(32, { suspended: true }));
    mixed.set(33, account(33, { email: "someone@skipwait.me" }));
    mixed.set(34, account(34, { email: "x@reviewer.skipwait.me" }));
    const rows = [
      row({ id: 1, requestId: 1, seekerId: 30 }), // sandbox seeker
      row({ id: 2, requestId: 2, actorUserId: 31 }), // admin actor
      row({ id: 3, requestId: 3, actorUserId: 32 }), // suspended actor
      row({ id: 4, requestId: 4, seekerId: 33 }), // operator-seeker domain
      row({ id: 5, requestId: 5, actorUserId: 34 }), // operator actor domain
      row({ id: 6, requestId: 6, seekerId: 21 }), // real
    ];
    const facts = decisionsToFacts(rows, mixed, ["skipwait.me", "reviewer.skipwait.me"]);
    expect(facts.map(fact => fact.requestId)).toEqual([6]);
  });

  it("excludes unresolved canonical actors and requests whose accounts cannot be read", () => {
    const mixed = new Map(accounts);
    mixed.set(40, account(40, { canonicalPersonId: null }));
    const facts = decisionsToFacts([
      row({ id: 1, requestId: 1, actorUserId: 40 }),
      row({ id: 2, requestId: 2, seekerId: 99 }),
      row({ id: 3, requestId: 3, actorUserId: 98 }),
    ], mixed, []);
    expect(facts).toEqual([]);
  });

  it("keeps null visibility when the request never became visible or the date is unreadable", () => {
    const facts = decisionsToFacts([
      row({ id: 1, requestId: 1, visibleAt: null }),
      row({ id: 2, requestId: 2, visibleAt: new Date("not-a-date") }),
    ], accounts, []);
    expect(facts.map(fact => fact.visibleAtMs)).toEqual([null, null]);
  });
});
