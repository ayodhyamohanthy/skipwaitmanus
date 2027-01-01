import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordBandedQuoteFailure, registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { AskPriceChangedError } from "./planGates";
import type { BandedAskQuote } from "../shared/acceptedAskCost";

function setup(totalAvailable: number, overrides: Partial<PrivateReferralRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const getCreditSummary = vi.fn(async () => ({ totalAvailable }));
  const deps = {
    resolveIdentity: async (req: express.Request) => (req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-test" } } : undefined),
    getCreditSummary,
    ...overrides,
  };
  registerPrivateReferralRoutes(app, deps as unknown as PrivateReferralRouteDeps);
  return { app, getCreditSummary };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe("GET /api/company-referrals/quote", () => {
  it("needs a signed-in caller", async () => {
    const { app, getCreditSummary } = setup(3);
    expect((await request(app).get("/api/company-referrals/quote?url=https://acme.com/jobs/1")).status).toBe(401);
    expect(getCreditSummary).not.toHaveBeenCalled();
  });

  it("rejects a missing or invalid Target Role URL", async () => {
    const { app } = setup(3);
    expect((await request(app).get("/api/company-referrals/quote").set("x-test-user", "7")).status).toBe(400);
    expect((await request(app).get("/api/company-referrals/quote?url=not-a-url").set("x-test-user", "7")).status).toBe(400);
  });

  it("flag off quotes the flat one-credit cost", async () => {
    vi.stubEnv("ASK_LEVEL_COST", "false");
    const { app } = setup(3);
    const response = await request(app).get("/api/company-referrals/quote?url=https://acme.com/careers/senior-frontend-engineer").set("x-test-user", "7");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ level: 5, cost: 1, totalAvailable: 3, shortfall: 0 });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("flag on prices the level and states the shortfall plainly", async () => {
    vi.stubEnv("ASK_LEVEL_COST", "true");
    const { app } = setup(3);
    const senior = await request(app).get("/api/company-referrals/quote?url=https://acme.com/careers/senior-frontend-engineer").set("x-test-user", "7");
    expect(senior.body).toMatchObject({ level: 5, cost: 5, totalAvailable: 3, shortfall: 2 });
    const plain = await request(app).get("/api/company-referrals/quote?url=https://acme.com/jobs/12345").set("x-test-user", "7");
    expect(plain.body).toMatchObject({ level: 2, cost: 2, shortfall: 0 });
  });

  it("quotes a catalog job or opening by its own level when banded sales is off (OPEN accept)", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "false");
    vi.stubEnv("ASK_LEVEL_COST", "false");
    const seen: Array<{ catalogJobId?: number; opportunityId?: number }> = [];
    const { app } = setup(2, {
      quoteCatalogJobLevel: async input => { seen.push(input); return input.catalogJobId === 42 ? 4 : 5; },
    });
    const catalog = await request(app).get("/api/company-referrals/quote?catalogJobId=42").set("x-test-user", "7");
    expect(catalog.status).toBe(200);
    expect(catalog.body).toMatchObject({ level: 4, cost: 1, totalAvailable: 2, shortfall: 0 });
    const opening = await request(app).get("/api/company-referrals/quote?opportunityId=9").set("x-test-user", "7");
    expect(opening.status).toBe(200);
    expect(opening.body).toMatchObject({ level: 5, cost: 1, totalAvailable: 2, shortfall: 0 });
    expect(seen).toEqual([{ catalogJobId: 42 }, { opportunityId: 9 }]);
  });

  it("still prices the ask when the credit summary cannot load, with an unknown balance and no invented zero", async () => {
    // BUG-quote-500: this used to assert 500, which made a user-facing failure into a contract. The price comes from
    // the target role, so a balance we could not read costs the balance line, never the price.
    vi.stubEnv("ASK_LEVEL_COST", "true");
    const app = express();
    app.use(express.json());
    const getCreditSummary = vi.fn(async () => undefined);
    const deps = {
      resolveIdentity: async (req: express.Request) => (req.header("x-test-user") ? { account: { id: 7, openId: "workos-test" } } : undefined),
      getCreditSummary,
    };
    registerPrivateReferralRoutes(app, deps as unknown as PrivateReferralRouteDeps);
    const response = await request(app).get("/api/company-referrals/quote?url=https://acme.com/jobs/12345").set("x-test-user", "7");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ cost: 2, totalAvailable: null, shortfall: null });
    expect(typeof response.body.cost).toBe("number");
    expect(getCreditSummary).toHaveBeenCalledTimes(2);
  });

  it("answers a failed banded preview as a retryable 503, never a 500, and never retries inside the request", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const preview = vi.fn(async () => { throw new Error("deadlock found when trying to get lock"); });
    const { app } = setup(3, { previewBandedAskCost: preview as never });
    const response = await request(app).get("/api/company-referrals/quote?url=https://acme.com/careers/senior-frontend-engineer").set("x-test-user", "7");
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("30");
    // QUOTE-failure-visible: the body says which branch failed, so a network capture alone diagnoses it. Sentry held
    // no banded_preview_failed events for a failure QA reproduced three times, which is why the body carries it now.
    expect(response.body).toMatchObject({ reason: "banded_preview_failed" });
    // The preview can create and reconcile the wallet inside a for-update transaction, so it is called exactly once.
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it("counts banded quote failures per rolling hour and alerts on the fifth, not on every retry", () => {
    const start = 1_800_000_000_000;
    expect(recordBandedQuoteFailure(start)).toEqual({ count: 1, alert: false });
    expect(recordBandedQuoteFailure(start + 1_000).alert).toBe(false);
    expect(recordBandedQuoteFailure(start + 2_000).alert).toBe(false);
    expect(recordBandedQuoteFailure(start + 3_000).alert).toBe(false);
    expect(recordBandedQuoteFailure(start + 4_000)).toEqual({ count: 5, alert: true });
    expect(recordBandedQuoteFailure(start + 5_000).alert).toBe(false);
    // Two hours later every earlier failure has rolled out of the window.
    expect(recordBandedQuoteFailure(start + 2 * 60 * 60_000)).toEqual({ count: 1, alert: false });
  });
});

describe("banded quote and confirmation HTTP boundary", () => {
  const quote: BandedAskQuote = { level: 5, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle" }] } };
  const payload = { targetRoleUrl: "https://acme.com/careers/senior-frontend-engineer", personalPitch: "I shipped the platform described in this role.", attachmentIds: [41], expectedCost: quote.acceptedCost };
  const key = "banded-route-test-0001";
  it("uses the authenticated preview and ignores the retired level-cost flag", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    vi.stubEnv("ASK_LEVEL_COST", "true");
    const preview = vi.fn(async () => quote);
    const { app, getCreditSummary } = setup(999, { previewBandedAskCost: preview });
    const response = await request(app).get(`/api/company-referrals/quote?url=${encodeURIComponent(payload.targetRoleUrl)}`).set("x-test-user", "7");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(quote);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(preview).toHaveBeenCalledWith(7, payload.targetRoleUrl);
    expect(getCreditSummary).not.toHaveBeenCalled();
  });
  it("does not read a preview for signed-out requests", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const preview = vi.fn(async () => quote);
    const { app } = setup(3, { previewBandedAskCost: preview });
    expect((await request(app).get(`/api/company-referrals/quote?url=${encodeURIComponent(payload.targetRoleUrl)}`)).status).toBe(401);
    expect(preview).not.toHaveBeenCalled();
  });
  it("rejects malformed expected allocation before calling create", async () => {
    const create = vi.fn<PrivateReferralRouteDeps["createCompanyReferralRequest"]>();
    const { app } = setup(3, { createCompanyReferralRequest: create });
    const response = await request(app).post("/api/company-referrals").set("x-test-user", "7").set("Idempotency-Key", key).send({ ...payload, expectedCost: { ...quote.acceptedCost, units: 3 } });
    expect(response.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });
  it("passes confirmation to create and returns the typed 409 for a second confirmation", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const create = vi.fn<PrivateReferralRouteDeps["createCompanyReferralRequest"]>(async () => { throw new AskPriceChangedError(quote.acceptedCost); });
    const { app } = setup(3, { createCompanyReferralRequest: create });
    const response = await request(app).post("/api/company-referrals").set("x-test-user", "7").set("Idempotency-Key", key).send(payload);
    expect(create).toHaveBeenCalledWith(7, expect.objectContaining({ expectedCost: quote.acceptedCost }));
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "ask_price_changed", currentCost: quote.acceptedCost });
  });
});
