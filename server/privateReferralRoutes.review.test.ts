import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { VOUCH_REQUIRED_ERROR } from "../shared/referralVouch";

/*
 * D-970 (D-480, D-511, D-019(e)): the claimed review route `/api/company-referrals/:requestId/review`
 * accepts only after the same official-process confirmation every other accept path requires. An approve
 * without `ethicsConfirmed: true` is refused with the one-click route's 400 before any block check or
 * write; a valid approve succeeds and a decline stays unchanged without the confirmation.
 */

const SEEKER = 11;
const REFERRER = 22;
const REQUEST_ID = 501;
const ETHICS_ERROR = "Confirm you will refer only through the company's official process before accepting";

function appWith(overrides: Record<string, unknown> = {}) {
  const app = express();
  app.use(express.json());
  const deps = {
    resolveIdentity: async (req: express.Request) => (req.header("x-test-user") === "referrer" ? { account: { id: REFERRER, openId: "workos-referrer" } } : req.header("x-test-user") === "seeker" ? { account: { id: SEEKER, openId: "workos-seeker" } } : undefined),
    getBlockedReferralRequestIds: vi.fn(async (_userId: number, ids: number[]) => new Set<number>()),
    reviewReferralRequest: vi.fn(async () => ({ status: "approved" })),
    recordActivity: vi.fn(async () => undefined),
    ...overrides,
  };
  registerPrivateReferralRoutes(app, deps as unknown as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return { app, deps };
}

const review = (app: express.Express, body: object, user = "referrer") => request(app).post(`/api/company-referrals/${REQUEST_ID}/review`).set("x-test-user", user).send(body);

describe("claimed review requires the official-process confirmation", () => {
  for (const [name, body] of [
    ["no confirmation", { decision: "approved", vouchBasis: "known_work" }],
    ["a false confirmation", { decision: "approved", vouchBasis: "known_work", ethicsConfirmed: false }],
    ["a string confirmation", { decision: "approved", vouchBasis: "known_work", ethicsConfirmed: "true" }],
    ["a numeric confirmation", { decision: "approved", vouchBasis: "known_work", ethicsConfirmed: 1 }],
  ] as const) {
    it(`refuses an approve with ${name} and makes no write`, async () => {
      const { app, deps } = appWith();
      const response = await review(app, body);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe(ETHICS_ERROR);
      expect(deps.reviewReferralRequest).not.toHaveBeenCalled();
      expect(deps.getBlockedReferralRequestIds).not.toHaveBeenCalled();
      // The workflow middleware records every /api reply; the refusal must record no referral decision.
      expect(deps.recordActivity.mock.calls.some(([entry]: [{ action?: string }]) => String(entry?.action ?? "").startsWith("company_referral."))).toBe(false);
    });
  }

  it("refuses the confirmation check before the vouch answer, with the same message as one-click", async () => {
    const { app, deps } = appWith();
    const response = await review(app, { decision: "approved" });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe(ETHICS_ERROR);
    expect(response.body.error).not.toBe(VOUCH_REQUIRED_ERROR);
    expect(deps.reviewReferralRequest).not.toHaveBeenCalled();
  });

  it("approves with the confirmation and the vouch answer, and never forwards the flag to the store", async () => {
    const { app, deps } = appWith();
    const response = await review(app, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "approved" });
    expect(deps.reviewReferralRequest).toHaveBeenCalledTimes(1);
    expect(deps.reviewReferralRequest).toHaveBeenCalledWith(REFERRER, { requestId: REQUEST_ID, decision: "approved", message: undefined, vouchBasis: "profile_match" });
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "company_referral.approved", resourceId: REQUEST_ID }));
  });

  it("keeps a decline one step without the confirmation", async () => {
    const { app, deps } = appWith({ reviewReferralRequest: vi.fn(async () => ({ status: "passed" })) });
    const response = await review(app, { decision: "declined", message: "Not a fit right now." });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "passed" });
    expect(deps.reviewReferralRequest).toHaveBeenCalledWith(REFERRER, { requestId: REQUEST_ID, decision: "declined", message: "Not a fit right now." });
  });

  it("still refuses a signed-out caller with 401 and an unknown decision with 400 before the confirmation check", async () => {
    const { app, deps } = appWith();
    expect((await request(app).post(`/api/company-referrals/${REQUEST_ID}/review`).send({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" })).status).toBe(401);
    expect((await review(app, { decision: "maybe" })).status).toBe(400);
    expect(deps.reviewReferralRequest).not.toHaveBeenCalled();
  });
});
