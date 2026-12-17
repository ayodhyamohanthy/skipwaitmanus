import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, landedJourney, referralRequests, users } from "../drizzle/schema";
import { PAY_FORWARD_INSIDER_PATH } from "../shared/payForwardInsider";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { loadPayForwardInsiderEligibility, payForwardInsiderQuery, registerPayForwardInsiderRoutes, type PayForwardInsiderRouteDeps } from "./payForwardInsider";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
afterEach(() => vi.clearAllMocks());

function fixture(overrides: { account?: Row; person?: Row; referral?: Row; journey?: Row; missing?: "account" | "person" | "referral" | "journey" } = {}) {
  return createInMemoryDrizzle([
    [users, overrides.missing === "account" ? [] : [{ id: 7, canonicalPersonId: 70, suspended: false, ...overrides.account }]],
    [canonicalPeople, overrides.missing === "person" ? [] : [{ id: 70, suspended: false, reviewReason: null, ...overrides.person }]],
    [referralRequests, overrides.missing === "referral" ? [] : [{ id: 501, jobSeekerId: 7, referrerId: 9, status: "closed", ...overrides.referral }]],
    [landedJourney, overrides.missing === "journey" ? [] : [{ referralRequestId: 501, seekerUserId: 7, referrerUserId: 9, payForwardChoice: "yes", ...overrides.journey }]],
  ]);
}

function harness(overrides: Partial<PayForwardInsiderRouteDeps> = {}, productionSwitch = false) {
  const data = fixture();
  const resolveIdentity = vi.fn<PayForwardInsiderRouteDeps["resolveIdentity"]>(async () => ({ account: { id: 7 } }));
  const loadEligibility = vi.fn(async (userId: number, requestId: number) => loadPayForwardInsiderEligibility(userId, requestId, data.db));
  const app = express();
  registerPayForwardInsiderRoutes(app, {
    resolveIdentity, loadEligibility, ...(productionSwitch ? {} : { enabled: () => true }), ...overrides,
  });
  return { app, data, resolveIdentity, loadEligibility };
}

const path = `${PAY_FORWARD_INSIDER_PATH}?requestId=501`;

describe("pay-forward durable eligibility read", () => {
  it("reads only the seeker's own closed referral with saved consent and changes no state on retries", async () => {
    const data = fixture();
    const tables = [users, canonicalPeople, referralRequests, landedJourney];
    const before = tables.map(table => structuredClone(data.rows(table)));
    expect(await loadPayForwardInsiderEligibility(7, 501, data.db)).toBe(true);
    expect(await loadPayForwardInsiderEligibility(7, 501, data.db)).toBe(true);
    expect(await loadPayForwardInsiderEligibility(8, 501, data.db)).toBe(false);
    expect(await loadPayForwardInsiderEligibility(9, 501, data.db)).toBe(false);
    expect(await loadPayForwardInsiderEligibility(7, 502, data.db)).toBe(false);
    expect(tables.map(table => data.rows(table))).toEqual(before);
  });

  it.each([
    { missing: "account" }, { missing: "person" }, { missing: "referral" }, { missing: "journey" },
    { account: { suspended: true } }, { person: { suspended: true } }, { person: { reviewReason: "ambiguous_identity" } },
    { referral: { jobSeekerId: 8 } }, { referral: { status: "pending" } }, { referral: { status: "offer" } },
    { referral: { status: "withdrawn" } }, { referral: { referrerId: null } },
    { journey: { payForwardChoice: "later" } }, { journey: { payForwardChoice: null } },
    { journey: { payForwardChoice: "invalid" } }, { journey: { seekerUserId: 8 } },
    { journey: { referrerUserId: 10 } }, { journey: { referralRequestId: 502 } },
  ] satisfies Parameters<typeof fixture>[0][])("refuses incomplete, stale, foreign or revoked evidence %j", async overrides => {
    expect(await loadPayForwardInsiderEligibility(7, 501, fixture(overrides).db)).toBe(false);
  });

  it("supports an account without a canonical-person allocation without inferring a link", async () => {
    expect(await loadPayForwardInsiderEligibility(7, 501, fixture({ account: { canonicalPersonId: null }, missing: "person" }).db)).toBe(true);
    expect(await loadPayForwardInsiderEligibility(8, 501, fixture().db)).toBe(false);
  });

  it("fails visibly for a missing database and failed private read", async () => {
    await expect(loadPayForwardInsiderEligibility(7, 501, null)).rejects.toThrow("Pay-forward database unavailable");
    const data = fixture();
    data.failReads(landedJourney);
    await expect(loadPayForwardInsiderEligibility(7, 501, data.db)).rejects.toThrow();
  });

  it("bounds the real query and applies ownership, consent and active-person predicates in SQL", () => {
    const query = payForwardInsiderQuery(drizzle.mock(), 7, 501).toSQL();
    expect(query.sql).toContain("`referralRequests`.`jobSeekerId` = ?");
    expect(query.sql).toContain("`landedJourney`.`seekerUserId` = ?");
    expect(query.sql).toContain("`landedJourney`.`referrerUserId` = `referralRequests`.`referrerId`");
    expect(query.sql).toContain("`canonicalPeople`.`reviewReason` is null");
    expect(query.sql).toContain("limit ?");
    expect(query.params).toEqual([501, 7, 7, "closed", "yes", false, false, 1]);
  });
});


describe("GET private pay-forward eligibility", () => {
  it("uses the real default-off switch before identity, query or private reads", async () => {
    const h = harness({}, true);
    const result = await request(h.app).get(`${path}&userId=8`).expect(404);
    expect(result.body).toEqual({ error: "Not found" });
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.loadEligibility).not.toHaveBeenCalled();
  });

  it("requires sign-in and rejects extra, duplicate or malformed query fields before data reads", async () => {
    const signedOut = harness({ resolveIdentity: async () => undefined });
    await request(signedOut.app).get(path).expect(401);
    expect(signedOut.loadEligibility).not.toHaveBeenCalled();
    const h = harness();
    for (const query of ["", "?requestId=0", "?requestId=1.5", "?requestId=501&userId=8", "?requestId=501&company=x", "?requestId=501&requestId=502"]) {
      const result = await request(h.app).get(PAY_FORWARD_INSIDER_PATH + query).expect(400);
      expect(result.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.loadEligibility).not.toHaveBeenCalled();
  });

  it("returns only the authenticated account's boolean, never referral or work-email fields", async () => {
    const h = harness();
    const result = await request(h.app).get(path).expect(200);
    expect(result.body).toEqual({ eligible: true });
    expect(h.loadEligibility).toHaveBeenCalledExactlyOnceWith(7, 501);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    const foreign = harness({ resolveIdentity: async () => ({ account: { id: 8 } }) });
    expect((await request(foreign.app).get(path).expect(200)).body).toEqual({ eligible: false });
  });

  it("neutralizes unexpected loader output and scrubs database and identity failures", async () => {
    const secret = "SELECT private_resume WHERE email=private@example.test token=secret";
    for (const overrides of [
      { resolveIdentity: async () => { throw new Error(secret); } },
      { loadEligibility: async () => { throw new Error(secret); } },
      { loadEligibility: vi.fn().mockResolvedValue("yes") },
    ]) {
      const h = harness(overrides);
      const result = await request(h.app).get(path).expect(503);
      expect(result.body).toEqual({ error: "We could not load this option. Try again." });
      expect(result.text).not.toContain(secret);
      expect(result.headers["cache-control"]).toBe("private, no-store");
    }
    expect(captureServerError).toHaveBeenCalledTimes(3);
    for (const [error, context] of vi.mocked(captureServerError).mock.calls) {
      expect(error instanceof Error && error.message).toBe("Pay-forward eligibility unavailable");
      expect(context).toEqual({ area: "pay_forward_insider", reason: "load_failed" });
    }
  });
});
