import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPEN_REFERRAL_CARDS_PATH, OPEN_REFERRAL_INTEREST_PATH, OPEN_REFERRAL_ROLES_PATH } from "../shared/openReferralReferrer";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { registerOpenToReferralsReferrerRoutes, type OpenReferralReferrerRouteDeps } from "./openToReferralsReferrerRoutes";
import type { OpenReferralReferrerService } from "./openToReferralsReferrerService";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const CARD_REF = "7205fd41-1026-4e3e-818d-d006bc468a73";
const KEY = "0a9c3e6a-6a5b-4e4b-a4b0-8f2c7d1e9b32";
const CARDS = {
  companySlug: "acme", companyName: "Acme", nextCursor: null,
  cards: [{
    cardRef: CARD_REF, jobFunction: "Engineering", levelBand: "mid", detail: "matched",
    preference: { kind: "remote" }, targetRole: { catalogJobId: 11, title: "Platform engineer" },
  }],
};
const ROLES = {
  companySlug: "acme", page: 0, hasMore: false, roles: [{ catalogJobId: 11, title: "Platform engineer" }],
};
const RECEIPT = {
  interestRef: "6a8c5e24-7d0e-4a64-a8a9-92b1d5a0e2f1",
  createdAt: "2026-12-16T10:00:00.000Z", expiresAt: "2026-12-30T10:00:00.000Z",
};
type CardsResult = Awaited<ReturnType<OpenReferralReferrerService["cards"]>>;
type RolesResult = Awaited<ReturnType<OpenReferralReferrerService["roles"]>>;
type InterestResult = Awaited<ReturnType<OpenReferralReferrerService["createInterest"]>>;

const VALID_BODY = { cardRef: CARD_REF, catalogJobId: 11, idempotencyKey: KEY };

function serviceOf(overrides: Partial<OpenReferralReferrerService> = {}): OpenReferralReferrerService {
  return {
    cards: async () => ({ state: "ok", response: CARDS }),
    roles: async () => ({ state: "ok", response: ROLES }),
    createInterest: async () => ({ state: "created", receipt: RECEIPT }),
    ...overrides,
  };
}

function appFor(overrides: Partial<OpenReferralReferrerRouteDeps> = {}) {
  const calls = {
    cards: vi.fn<OpenReferralReferrerService["cards"]>(async () => ({ state: "ok", response: CARDS }) satisfies CardsResult),
    roles: vi.fn<OpenReferralReferrerService["roles"]>(async () => ({ state: "ok", response: ROLES }) satisfies RolesResult),
    createInterest: vi.fn<OpenReferralReferrerService["createInterest"]>(async () => ({ state: "created", receipt: RECEIPT }) satisfies InterestResult),
  };
  const service: OpenReferralReferrerService = { cards: calls.cards, roles: calls.roles, createInterest: calls.createInterest };
  const resolveIdentity = vi.fn<OpenReferralReferrerRouteDeps["resolveIdentity"]>(
    async () => ({ account: { id: 101, openId: "employee-101" }, sessionAmr: "work_email_otp" }),
  );
  const getAccess = vi.fn(async () => ({ workEmailDomain: "acme.test" }));
  const gate = { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined };
  const app = express();
  registerOpenToReferralsReferrerRoutes(app, { enabled: () => true, resolveIdentity, getAccess, service, gate, ...overrides });
  return { app, calls, resolveIdentity, getAccess };
}
afterEach(() => vi.clearAllMocks());

describe("OPEN referrer routes: dark switch, authentication and session proof", () => {
  it("answers 404 with private cache headers on every route while the production switch is off", async () => {
    const { app, calls, resolveIdentity, getAccess } = appFor({ enabled: undefined });
    for (const response of [
      await request(app).get(OPEN_REFERRAL_CARDS_PATH),
      await request(app).get(OPEN_REFERRAL_ROLES_PATH),
      await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY),
    ]) {
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "Not found" });
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(getAccess).not.toHaveBeenCalled();
    expect(calls.cards).not.toHaveBeenCalled();
    expect(calls.roles).not.toHaveBeenCalled();
    expect(calls.createInterest).not.toHaveBeenCalled();
    // The POST gate runs before body parsing, so even malformed JSON is a plain 404 while off.
    const malformed = await request(app).post(OPEN_REFERRAL_INTEREST_PATH)
      .set("Content-Type", "application/json").send('{"cardRef":');
    expect(malformed.status).toBe(404);
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("refuses signed-out callers with 401 on every route before any data work", async () => {
    const { app, calls } = appFor({ resolveIdentity: async () => undefined });
    const cards = await request(app).get(OPEN_REFERRAL_CARDS_PATH);
    const roles = await request(app).get(OPEN_REFERRAL_ROLES_PATH);
    const interest = await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY);
    for (const response of [cards, roles, interest]) {
      expect(response.status).toBe(401);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(calls.cards).not.toHaveBeenCalled();
    expect(calls.roles).not.toHaveBeenCalled();
    expect(calls.createInterest).not.toHaveBeenCalled();
  });

  it("refuses an unverified work email with 403 before the service is reached", async () => {
    const { app, calls } = appFor({ getAccess: async () => undefined });
    for (const response of [
      await request(app).get(OPEN_REFERRAL_CARDS_PATH),
      await request(app).get(OPEN_REFERRAL_ROLES_PATH),
      await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY),
    ]) expect(response.status).toBe(403);
    expect(calls.cards).not.toHaveBeenCalled();
    expect(calls.roles).not.toHaveBeenCalled();
    expect(calls.createInterest).not.toHaveBeenCalled();
  });

  it("requires the referrer session proof (D-057/D-408) before any card, role or interest work", async () => {
    const { app, calls } = appFor({ resolveIdentity: async () => ({ account: { id: 101, openId: "employee-101" } }) });
    for (const response of [
      await request(app).get(OPEN_REFERRAL_CARDS_PATH),
      await request(app).get(OPEN_REFERRAL_ROLES_PATH),
      await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual(workEmailCodeRequiredBody());
    }
    expect(calls.cards).not.toHaveBeenCalled();
    expect(calls.roles).not.toHaveBeenCalled();
    expect(calls.createInterest).not.toHaveBeenCalled();
  });

  it("rejects caller-selected companies, ids, extra fields and malformed inputs before the service", async () => {
    const { app, calls } = appFor();
    await request(app).get(`${OPEN_REFERRAL_CARDS_PATH}?companySlug=other`).expect(400);
    await request(app).get(`${OPEN_REFERRAL_CARDS_PATH}?userId=2`).expect(400);
    await request(app).get(`${OPEN_REFERRAL_CARDS_PATH}?cursor=bad`).expect(400);
    await request(app).get(`${OPEN_REFERRAL_ROLES_PATH}?page=1.5`).expect(400);
    await request(app).get(`${OPEN_REFERRAL_ROLES_PATH}?q=${"a".repeat(101)}`).expect(400);
    await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send({ ...VALID_BODY, seekerId: 9 }).expect(400);
    await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send({ ...VALID_BODY, cardRef: "not-a-uuid" }).expect(400);
    await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send({ cardRef: CARD_REF, catalogJobId: 11 }).expect(400);
    expect(calls.cards).not.toHaveBeenCalled();
    expect(calls.roles).not.toHaveBeenCalled();
    expect(calls.createInterest).not.toHaveBeenCalled();
  });
});

describe("OPEN referrer routes: service results map to truthful fixed answers", () => {
  it("returns the strict card page and never caches it", async () => {
    const { app, calls } = appFor();
    const response = await request(app).get(OPEN_REFERRAL_CARDS_PATH).expect(200);
    expect(response.body).toEqual(CARDS);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls.cards).toHaveBeenCalledWith({ userId: 101, sessionPassed: true }, {});
    const denied = appFor({ service: serviceOf({ cards: async () => ({ state: "denied" }) }) });
    expect((await request(denied.app).get(OPEN_REFERRAL_CARDS_PATH)).status).toBe(403);
    const stale = appFor({ service: serviceOf({ cards: async () => ({ state: "invalid_cursor" }) }) });
    const staleResponse = await request(stale.app).get(OPEN_REFERRAL_CARDS_PATH);
    expect(staleResponse.status).toBe(400);
    expect(staleResponse.body).toEqual({ error: "This list changed. Refresh it to see candidates." });
  });

  it("returns roles for the viewer's company and refuses denied viewers", async () => {
    const { app, calls } = appFor();
    const response = await request(app).get(`${OPEN_REFERRAL_ROLES_PATH}?q=platform&page=1`).expect(200);
    expect(response.body).toEqual(ROLES);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls.roles).toHaveBeenCalledWith({ userId: 101, sessionPassed: true }, { q: "platform", page: 1 });
    const denied = appFor({ service: serviceOf({ roles: async () => ({ state: "denied" }) }) });
    expect((await request(denied.app).get(OPEN_REFERRAL_ROLES_PATH)).status).toBe(403);
  });

  it("maps every interest outcome to its fixed status and body", async () => {
    const cases: Array<[InterestResult, number, string]> = [
      [{ state: "created", receipt: RECEIPT }, 201, "created"],
      [{ state: "replayed", receipt: RECEIPT }, 200, "replayed"],
      [{ state: "denied" }, 409, "This card is no longer available. Refresh the list."],
      [{ state: "idempotency_conflict" }, 409, "This action conflicts with an earlier one. Refresh and try again."],
      [{ state: "quota_exhausted" }, 429, "You reached this week's limit of 5 interests. Try again next week."],
      [{ state: "pair_exists" }, 409, "You already have an open interest with this candidate."],
      [{ state: "role_unavailable" }, 409, "This role is no longer open at your company. Pick another role."],
    ];
    for (const [result, status, expected] of cases) {
      const createInterest = vi.fn<OpenReferralReferrerService["createInterest"]>(async () => result);
      const { app } = appFor({ service: serviceOf({ createInterest }) });
      const response = await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY);
      expect(response.status, result.state).toBe(status);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      if (result.state === "created" || result.state === "replayed") expect(response.body).toEqual(RECEIPT);
      else expect(response.body).toEqual({ error: expected });
      expect(createInterest).toHaveBeenCalledWith({ userId: 101, sessionPassed: true }, VALID_BODY);
    }
  });

  it("returns a fixed 503 without SQL or private text and reports a scrubbed error", async () => {
    const privateMessage = "SELECT private_resume WHERE email='private@example.invalid' token=secret";
    const { app } = appFor({
      service: serviceOf({
        cards: async () => { throw new Error(privateMessage); },
        roles: async () => { throw new Error(privateMessage); },
        createInterest: async () => { throw new Error(privateMessage); },
      }),
    });
    const response = await request(app).get(OPEN_REFERRAL_CARDS_PATH).expect(503);
    expect(response.body).toEqual({ error: "We could not load open referrals. Try again." });
    expect(response.text).not.toContain(privateMessage);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const [error, context] = vi.mocked(captureServerError).mock.calls[0] ?? [];
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error && error.message).toBe("Open referrals referrer service unavailable");
    expect(context).toEqual({ area: "open_referrals_referrer", reason: "request_failed" });
    expect((await request(app).get(OPEN_REFERRAL_ROLES_PATH)).status).toBe(503);
    expect((await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY)).status).toBe(503);
  });

  it("reports an access-lookup failure as the same scrubbed 503", async () => {
    const { app } = appFor({ getAccess: async () => { throw new Error("database password leaked in driver error"); } });
    const response = await request(app).get(OPEN_REFERRAL_CARDS_PATH).expect(503);
    expect(response.text).not.toContain("driver error");
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });
});

describe("OPEN referrer routes: request rate limits", () => {
  it("rate-limits each route before identity or storage work and recovers after the minute", async () => {
    let nowMs = Date.parse("2026-12-17T01:00:00.000Z");
    const { app, calls, resolveIdentity } = appFor({ now: () => new Date(nowMs) });
    for (let i = 0; i < 60; i += 1) await request(app).get(OPEN_REFERRAL_CARDS_PATH).expect(200);
    expect(calls.cards).toHaveBeenCalledTimes(60);
    const limited = await request(app).get(OPEN_REFERRAL_CARDS_PATH);
    expect(limited.status).toBe(429);
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(limited.body).toEqual({ error: "Too many requests. Wait a minute and try again." });
    expect(calls.cards).toHaveBeenCalledTimes(60);
    expect(resolveIdentity).toHaveBeenCalledTimes(60);
    // Each route keeps its own budget while the cards route cools down.
    await request(app).get(OPEN_REFERRAL_ROLES_PATH).expect(200);
    for (let i = 0; i < 60; i += 1) await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY).expect(201);
    expect(calls.createInterest).toHaveBeenCalledTimes(60);
    const interestLimited = await request(app).post(OPEN_REFERRAL_INTEREST_PATH).send(VALID_BODY);
    expect(interestLimited.status).toBe(429);
    expect(interestLimited.body).toEqual({ error: "Too many requests. Wait a minute and try again." });
    expect(calls.createInterest).toHaveBeenCalledTimes(60);
    nowMs += 60_000;
    await request(app).get(OPEN_REFERRAL_CARDS_PATH).expect(200);
    expect(calls.cards).toHaveBeenCalledTimes(61);
  });
});
