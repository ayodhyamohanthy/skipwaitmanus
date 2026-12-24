// REFER-email-review-evidence (D-908, D-572): the review-link payload carries the numeric
// requestId so the review page can mount the shared VouchEvidence section; an invalid or
// unauthorized link keeps its existing 409 with no id, and the decision response carries no id.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const token = "b".repeat(48);
const identities = new Map([["employee", { account: { id: 2, openId: "employee" } }]]);

function appFor(overrides: Record<string, unknown> = {}) {
  const app = express(); app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
    getBlockedReferralRequestIds: async () => new Set<number>(),
    ...overrides,
  } as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return { app };
}

describe("REFER-email-review-evidence (D-908): requestId on the review-link payload", () => {
  it("carries requestId equal to the resolved link's request id", async () => {
    const { app } = appFor({ resolveReferrerReviewEmailLink: async () => ({ requestId: 81 }) });
    const response = await request(app).get(`/api/referrer-review-links/${token}`).set("x-test-user", "employee");
    expect(response.status).toBe(200);
    expect(response.body.review.requestId).toBe(81);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("keeps the existing 409 with no requestId for an invalid or unauthorized link", async () => {
    const { app } = appFor({ resolveReferrerReviewEmailLink: async () => { throw new Error("This private review link is unavailable"); } });
    const response = await request(app).get(`/api/referrer-review-links/${token}`).set("x-test-user", "employee");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "This private review link is unavailable" });
    expect(JSON.stringify(response.body)).not.toContain("requestId");
  });

  it("does not add requestId to the decision response", async () => {
    const { app } = appFor({
      resolveReferrerReviewEmailLink: async () => ({ requestId: 81 }),
      consumeReferrerReviewEmailLink: async () => {},
      oneClickReviewReferralRequest: async () => ({ status: "passed", companyDomain: "acme.com", declineReason: "timing", jobSeekerId: 1, replayed: false }),
    });
    const response = await request(app).post(`/api/referrer-review-links/${token}/decision`).set("x-test-user", "employee").send({ decision: "declined", declineReason: "timing" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "passed", declineReason: "timing" });
    expect(JSON.stringify(response.body)).not.toContain("requestId");
  });
});
