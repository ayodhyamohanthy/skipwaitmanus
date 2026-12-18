// REFERRAL-proof-link API route boundary (D-556, D-558, D-569): closed contracts, session and
// trusted-origin guards, token headers on every outcome, the per-IP public rail and sanitized
// diagnostics. The store is injected so route behavior is pinned without a database.
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferralProofStoreError } from "./referralProofStore";
import {
  createReferralProofRateLimiter, redactReferralProofTokenPath, referralProofFailure,
  registerReferralProofRoutes, type ReferralProofRateLimiter,
} from "./referralProofRoutes";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

beforeEach(() => { vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me"); });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

const ORIGIN = "https://skipwait.me";
const TOKEN = "A".repeat(43);
const OPERATION = "123e4567-e89b-42d3-a456-426614174000";
const CREATED_AT = "2026-12-18T10:00:00.000Z";
const EXPIRES_AT = "2027-03-18T10:00:00.000Z";
const REFERRAL_AT = "2026-12-17T12:00:00.000Z";
const CANARY = "Zq9SECRETx7";

const LINK_VIEW = {
  id: 9, state: "awaiting_consent", createdAt: CREATED_AT, expiresAt: EXPIRES_AT,
  youConsented: true, otherConsented: false, url: null,
};
const ACTIVE_VIEW = { ...LINK_VIEW, state: "active", otherConsented: true, url: `https://skipwait.me/proof/${TOKEN}` };
const LIST = {
  items: [{
    requestId: 41, companyName: "Acme", roleTitle: "Platform Engineer", referralStage: "referred",
    referralAt: REFERRAL_AT, yourRole: "seeker", link: LINK_VIEW,
  }],
};
const PUBLIC = {
  state: "verified", companyName: "Acme", roleTitle: "Platform Engineer",
  verifiedEmployee: true, referralStage: "referred", referralAt: REFERRAL_AT,
};

function storeMocks(over: Partial<Record<"list" | "create" | "consent" | "revoke" | "publicRead", ReturnType<typeof vi.fn>>> = {}) {
  return {
    list: over.list ?? vi.fn(async () => LIST),
    create: over.create ?? vi.fn(async () => ({ state: "created", link: LINK_VIEW })),
    consent: over.consent ?? vi.fn(async () => ({ link: ACTIVE_VIEW })),
    revoke: over.revoke ?? vi.fn(async () => ({ revoked: true })),
    publicRead: over.publicRead ?? vi.fn(async () => PUBLIC),
  };
}

type SetupOptions = {
  store?: ReturnType<typeof storeMocks>;
  signedIn?: number;
  identityError?: boolean;
  limiter?: ReferralProofRateLimiter;
  storeError?: boolean;
};

function setup(over: SetupOptions = {}) {
  const app = express();
  app.use(express.json());
  const loggedUrls: string[] = [];
  app.use((req, res, next) => { res.on("finish", () => loggedUrls.push(req.url)); next(); });
  const store = over.store ?? storeMocks();
  const resolveIdentity = vi.fn(async (req: express.Request) => {
    if (over.identityError) throw new Error(`identity failed ${CANARY}`);
    const header = req.header("x-test-user");
    if (!header) return undefined;
    return { account: { id: Number(header) } };
  });
  registerReferralProofRoutes(app, {
    resolveIdentity,
    store: over.storeError ? async () => { throw new Error(`db unavailable ${CANARY}`); } : () => store,
    ...(over.limiter ? { rateLimiter: over.limiter } : {}),
  });
  return { app, store, resolveIdentity, loggedUrls };
}

describe("owner routes: session, trusted POSTs and closed validation", () => {
  it("answers 401 for a signed-out list, create, consent and revoke with private no-store", async () => {
    const { app, store } = setup();
    for (const [method, path, body] of [
      ["get", "/api/referral-proof", undefined],
      ["post", "/api/referral-proof", { requestId: 41, operationId: OPERATION }],
      ["post", "/api/referral-proof/9/consent", {}],
      ["post", "/api/referral-proof/9/revoke", {}],
    ] as const) {
      const response = await request(app)[method](path).set("Origin", ORIGIN).send(body);
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "sign_in_required" });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(store.list).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
  });

  it("requires a trusted same-origin JSON POST", async () => {
    const { app, store } = setup();
    for (const path of ["/api/referral-proof", "/api/referral-proof/9/consent", "/api/referral-proof/9/revoke"]) {
      const noOrigin = await request(app).post(path).set("x-test-user", "7").send({ requestId: 41, operationId: OPERATION });
      expect(noOrigin.status).toBe(403);
      expect(noOrigin.body).toEqual({ error: "invalid_input" });
      const wrongOrigin = await request(app).post(path).set("x-test-user", "7").set("Origin", "https://evil.example").send({ requestId: 41, operationId: OPERATION });
      expect(wrongOrigin.status).toBe(403);
      const form = await request(app).post(path).set("x-test-user", "7").set("Origin", ORIGIN).set("Content-Type", "application/x-www-form-urlencoded").send("a=1");
      expect(form.status).toBe(403);
    }
    expect(store.create).not.toHaveBeenCalled();
  });

  it("lists the signed-in person's proofs and rejects malformed create/consent/revoke bodies", async () => {
    const { app, store } = setup();
    const listed = await request(app).get("/api/referral-proof").set("x-test-user", "7");
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual(LIST);
    expect(listed.headers["cache-control"]).toBe("private, no-store");
    expect(store.list).toHaveBeenCalledWith({ userId: 7 });

    for (const body of [{}, { requestId: 41, operationId: "bad" }, { requestId: 41, operationId: OPERATION, extra: 1 }, { requestId: 0, operationId: OPERATION }]) {
      const response = await request(app).post("/api/referral-proof").set("x-test-user", "7").set("Origin", ORIGIN).send(body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "invalid_input" });
    }
    const extraConsent = await request(app).post("/api/referral-proof/9/consent").set("x-test-user", "7").set("Origin", ORIGIN).send({ extra: true });
    expect(extraConsent.status).toBe(400);
    for (const id of ["abc", "0", "-1"]) {
      const response = await request(app).post(`/api/referral-proof/${id}/revoke`).set("x-test-user", "7").set("Origin", ORIGIN).send({});
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
    }
    expect(store.create).not.toHaveBeenCalled();
  });

  it("returns 201 on create, 200 on replay and maps closed store errors", async () => {
    const mocks = storeMocks({
      create: vi.fn()
        .mockResolvedValueOnce({ state: "created", link: LINK_VIEW })
        .mockResolvedValueOnce({ state: "existing", link: LINK_VIEW })
        .mockRejectedValueOnce(new ReferralProofStoreError({ error: "link_active" }))
        .mockRejectedValueOnce(new ReferralProofStoreError({ error: "not_available" }))
        .mockRejectedValueOnce(new Error(`driver ${CANARY}`)),
    });
    const { app } = setup({ store: mocks });
    const send = () => request(app).post("/api/referral-proof").set("x-test-user", "7").set("Origin", ORIGIN).send({ requestId: 41, operationId: OPERATION });
    const created = await send();
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ state: "created", link: LINK_VIEW });
    expect(mocks.create).toHaveBeenCalledWith({ userId: 7, requestId: 41, operationId: OPERATION });
    expect((await send()).status).toBe(200);
    const active = await send();
    expect(active.status).toBe(409);
    expect(active.body).toEqual({ error: "link_active" });
    expect((await send()).status).toBe(404);
    const failed = await send();
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(failed.body)).not.toContain(CANARY);
    expect(captureServerError).toHaveBeenCalled();
  });

  it("consents and revokes through the store and returns its strict responses", async () => {
    const { app, store } = setup();
    const consent = await request(app).post("/api/referral-proof/9/consent").set("x-test-user", "3").set("Origin", ORIGIN).send({});
    expect(consent.status).toBe(200);
    expect(consent.body).toEqual({ link: ACTIVE_VIEW });
    expect(store.consent).toHaveBeenCalledWith({ userId: 3, linkId: 9 });
    const revoke = await request(app).post("/api/referral-proof/9/revoke").set("x-test-user", "3").set("Origin", ORIGIN).send({});
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ revoked: true });
    expect(store.revoke).toHaveBeenCalledWith({ userId: 3, linkId: 9 });
  });

  it("maps identity failures and store outages to a sanitized 503", async () => {
    const { app } = setup({ identityError: true });
    const failed = await request(app).get("/api/referral-proof").set("x-test-user", "7");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(failed.body)).not.toContain(CANARY);
    const { app: outage } = setup({ storeError: true });
    const outageResponse = await request(outage).get("/api/referral-proof").set("x-test-user", "7");
    expect(outageResponse.status).toBe(503);
    expect(outageResponse.body).toEqual({ error: "temporarily_unavailable" });
  });
});

describe("public proof read: token headers, validation, rate limit and redaction", () => {
  it("serves the minimal public facts with token headers and never calls identity", async () => {
    const { app, store, resolveIdentity, loggedUrls } = setup();
    const response = await request(app).get(`/api/referral-proofs/${TOKEN}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(PUBLIC);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(store.publicRead).toHaveBeenCalledWith({ token: TOKEN });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(loggedUrls.some(url => url.includes(TOKEN))).toBe(false);
    expect(loggedUrls.some(url => url.includes("/api/referral-proofs/[redacted]"))).toBe(true);
  });

  it("answers 404 with token headers for malformed or unavailable tokens", async () => {
    const mocks = storeMocks({ publicRead: vi.fn(async () => null) });
    const { app } = setup({ store: mocks });
    for (const token of ["short", `${"A".repeat(42)}B`]) {
      const response = await request(app).get(`/api/referral-proofs/${token}`);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    }
    expect(mocks.publicRead).not.toHaveBeenCalled();
    const missing = await request(app).get(`/api/referral-proofs/${TOKEN}`);
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("private, no-store");
  });

  it("rate-limits the public read with Retry-After and token headers and never leaks errors", async () => {
    let allowed = true;
    const limiter: ReferralProofRateLimiter = { check: vi.fn(() => allowed ? { allowed: true } : { allowed: false, retryAfterSeconds: 42 }) };
    const mocks = storeMocks({ publicRead: vi.fn().mockRejectedValueOnce(new ReferralProofStoreError({ error: "temporarily_unavailable" })) });
    const { app } = setup({ store: mocks, limiter });
    const failed = await request(app).get(`/api/referral-proofs/${TOKEN}`);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "temporarily_unavailable" });
    expect(failed.headers["referrer-policy"]).toBe("no-referrer");
    allowed = false;
    const limited = await request(app).get(`/api/referral-proofs/${TOKEN}`);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: "rate_limited" });
    expect(limited.headers["retry-after"]).toBe("42");
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(limited.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  });
});

describe("route helpers and wiring", () => {
  it("redacts the token segment in request URLs and bounds the in-memory rail", () => {
    const req = { url: `/api/referral-proofs/${TOKEN}?x=1`, originalUrl: `https://skipwait.me/api/referral-proofs/${TOKEN}` } as unknown as express.Request;
    redactReferralProofTokenPath(req);
    expect(req.url).toBe("/api/referral-proofs/[redacted]?x=1");
    expect((req as express.Request & { originalUrl: string }).originalUrl).toBe("https://skipwait.me/api/referral-proofs/[redacted]");
    const limiter = createReferralProofRateLimiter({ limit: 2, windowMs: 1_000, maxEntries: 2, now: () => 100 });
    expect(limiter.check("127.0.0.1").allowed).toBe(true);
    expect(limiter.check("127.0.0.1").allowed).toBe(true);
    const blocked = limiter.check("127.0.0.1");
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.check("127.0.0.2").allowed).toBe(true);
    expect(limiter.check("127.0.0.3").allowed).toBe(false);
  });

  it("maps store errors to closed HTTP failures", () => {
    expect(referralProofFailure(new ReferralProofStoreError({ error: "link_active" }))).toEqual({ status: 409, body: { error: "link_active" } });
    expect(referralProofFailure(new Error(`boom ${CANARY}`))).toEqual({ status: 503, body: { error: "temporarily_unavailable" } });
  });

  it("is registered for production in server/_core/index.ts", () => {
    const source = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
    expect(source).toContain("registerReferralProofRoutes(app, { resolveIdentity })");
  });
});
