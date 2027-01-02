// PENDING-recovery (28 Dec 2026): the route that lets a buyer whose tab is gone still get the pass they paid for. It
// takes nothing but the session, so these cases pin the three things that make that safe: no session means no work, a
// throttled caller never reaches the provider, and the outcome the caller sees is the outcome the reconcile produced.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerChargebeeRoutes } from "./chargebeeRoutes";

beforeEach(() => { vi.stubEnv("BILLING_ENV", "test"); vi.spyOn(console, "error").mockImplementation(() => {}); });

function appWith(over: Record<string, unknown> = {}) {
  const recoverPendingCheckout = vi.fn(async () => ({ status: "activated" as const, hostedPageId: "hp_1", site: "test" as const }));
  const getCreditSummary = vi.fn(async () => ({ balance: 3 }));
  const recordActivity = vi.fn(async () => undefined);
  const app = express(); app.use(express.json());
  registerChargebeeRoutes(app, {
    resolveIdentity: vi.fn(async () => ({ account: { id: 7, email: "buyer@example.com" } })),
    createPaymentIntent: vi.fn(), fulfillPayment: vi.fn(),
    recoverPendingCheckout, getCreditSummary, recordActivity,
    ...over,
  } as never);
  return { app, recoverPendingCheckout, getCreditSummary, recordActivity };
}

const post = (app: express.Express, body: unknown = { role: "job_seeker" }) => request(app).post("/api/chargebee/pending-recovery").send(body as object);

describe("POST /api/chargebee/pending-recovery", () => {
  it("answers 401 and does no work without a session", async () => {
    const { app, recoverPendingCheckout } = appWith({ resolveIdentity: vi.fn(async () => undefined) });
    const response = await post(app);
    expect(response.status).toBe(401);
    expect(recoverPendingCheckout).not.toHaveBeenCalled();
  });

  it("recovers the caller's own checkout and answers with the outcome and their summary", async () => {
    const { app, recoverPendingCheckout, getCreditSummary, recordActivity } = appWith();
    const response = await post(app);
    expect(response.status).toBe(200);
    expect(recoverPendingCheckout).toHaveBeenCalledWith({ userId: 7, role: "job_seeker" });
    expect(getCreditSummary).toHaveBeenCalledWith(7, "job_seeker");
    expect(response.body).toMatchObject({ status: "activated", hostedPageId: "hp_1", site: "test", summary: { balance: 3 } });
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.pending_recovery_activated", outcome: "success" }));
  });

  it("passes a requires_review outcome and its reason through instead of turning it into a pending spinner", async () => {
    const { app } = appWith({ recoverPendingCheckout: vi.fn(async () => ({ status: "requires_review", hostedPageId: "hp_1", site: "live", reason: "checkout_not_resolvable_here" })) });
    const response = await post(app);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "requires_review", reason: "checkout_not_resolvable_here" });
  });

  it("never reaches the provider once a caller is throttled", async () => {
    const { app, recoverPendingCheckout } = appWith();
    const bodies = await Promise.all(Array.from({ length: 12 }, () => post(app)));
    const throttled = bodies.filter(response => response.status === 429);
    expect(throttled.length).toBeGreaterThan(0);
    // Every call that was throttled must not have reached the reconcile: the count of recovery calls equals the count
    // of calls that were allowed through.
    expect(recoverPendingCheckout).toHaveBeenCalledTimes(bodies.length - throttled.length);
  });
});
