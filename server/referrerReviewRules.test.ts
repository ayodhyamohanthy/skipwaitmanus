// REFER-email-review-rules (D-893, D-517 (4)): the review-link payload carries the poster's rules
// and the seeker's answers for a rules request, and nothing for a plain one.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { referrerReviewRulesSchema } from "../shared/referrerAskView";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { buildReferrerReviewRulesView } from "./referrerAskView";

const identities = new Map([["employee", { account: { id: 2, openId: "employee" } }]]);
const rules = [
  { kind: "check" as const, text: "Meet every must-have in the job post" },
  { kind: "ask" as const, text: "Tell me in one line why this role" },
];
const answers = [
  { kind: "check" as const, met: true as const },
  { kind: "ask" as const, answer: "I have shipped two payments platforms." },
];

function appFor(overrides: Record<string, unknown> = {}) {
  const app = express(); app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
    getBlockedReferralRequestIds: async () => new Set<number>(),
    ...overrides,
  } as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return { app };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe("REFER-email-review-rules (D-893): rules facts on the review-link payload", () => {
  it("builds a strict rules view and returns null for a plain request", () => {
    const view = buildReferrerReviewRulesView({ rules, ruleAnswers: answers, rulesStillMatch: true });
    expect(view?.ok).toBe(true);
    if (!view?.ok) return;
    expect(view.view).toEqual({ rules, ruleAnswers: answers, rulesStillMatch: true });
    expect(referrerReviewRulesSchema.parse(view.view)).toEqual(view.view);
    expect(buildReferrerReviewRulesView(null)).toBeNull();
  });

  it("refuses extra fields at the shared contract", () => {
    expect(referrerReviewRulesSchema.safeParse({ rules, ruleAnswers: answers, rulesStillMatch: true, candidateName: "Ada" }).success).toBe(false);
  });

  it("serves the rules facts on GET /api/referrer-review-links/:token for a rules request", async () => {
    const resolve = async () => ({ requestId: 81, rules: { rules, ruleAnswers: answers, rulesStillMatch: true } });
    const { app } = appFor({ resolveReferrerReviewEmailLink: resolve });
    const response = await request(app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(response.status).toBe(200);
    expect(response.body.review).toEqual({ ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"], rules: { rules, ruleAnswers: answers, rulesStillMatch: true } });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(JSON.stringify(response.body)).not.toMatch(/candidateName|fileName|Ada/);
  });

  it("keeps the payload unchanged for a plain request", async () => {
    const resolve = async () => ({ requestId: 81 });
    const { app } = appFor({ resolveReferrerReviewEmailLink: resolve });
    const response = await request(app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(response.status).toBe(200);
    expect(response.body.review).toEqual({ ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"] });
  });

  it("drops a malformed rules payload instead of failing the review link", async () => {
    const resolve = async () => ({ requestId: 81, rules: { rules: "nope", ruleAnswers: answers, rulesStillMatch: true } });
    const { app } = appFor({ resolveReferrerReviewEmailLink: resolve });
    const response = await request(app).get(`/api/referrer-review-links/${"b".repeat(48)}`).set("x-test-user", "employee");
    expect(response.status).toBe(200);
    expect(response.body.review).toEqual({ ready: true, requestId: 81, decisions: ["approved", "role_not_a_fit", "cannot_support", "timing"] });
  });
});
