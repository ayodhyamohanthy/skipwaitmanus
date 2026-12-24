import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installReferrerSessionGate } from "./referrerSessionGate";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { createRequestShareRateLimiter } from "./requestSharing";
import { createRequestShareFeatureGate, requestShareFeatureGateMiddleware, registerRequestShareRoutes } from "./requestShareRoutes";
import { RequestShareStoreError } from "./requestShareStore";

const TOKEN = "A".repeat(43);
const EXPIRES_AT = "2026-12-24T12:00:00.000Z";
const NEXT_SLOT_AT = "2026-12-20T12:00:00.000Z";
const OPERATION_ID = "123e4567-e89b-42d3-a456-426614174000";
const DIGEST = "b".repeat(64);
const PREPARED = {
  companyName: "Acme",
  roleTitle: "Platform Engineer",
  text: "Anyone at Acme who can refer me for Platform Engineer? I'm on SkipWait.",
};
const PREVIEW = { ...PREPARED, publicationDigest: DIGEST };
const PUBLIC = { state: "open", companyName: "Acme", roleTitle: "Platform Engineer" };
const CREATED = {
  state: "created", ...PREPARED,
  url: `https://skipwait.me/request-share/${TOKEN}`, expiresAt: EXPIRES_AT,
};
const ACTIVE_METADATA = { state: "active", expiresAt: EXPIRES_AT, canCreate: false, publicationCurrent: true };
const CANARY = "Zq9SECRETx7";

const ORIGIN = "https://skipwait.me";
const OWNER_ROUTES = [
  ["get", "/api/company-referrals/12/share-link/preview"],
  ["post", "/api/company-referrals/12/share-link"],
  ["get", "/api/company-referrals/12/share-link"],
  ["post", "/api/company-referrals/12/share-link/revoke"],
  ["get", `/api/request-shares/${TOKEN}`],
  ["post", `/api/request-shares/${TOKEN}/resolve`],
] as const;

beforeEach(() => {
  vi.stubEnv("PUBLIC_BASE_URL", "https://skipwait.me");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function storeMocks(over: Partial<Record<"preview" | "create" | "metadata" | "revoke" | "publicRead" | "resolve", ReturnType<typeof vi.fn>>> = {}) {
  return {
    preview: over.preview ?? vi.fn(async () => PREVIEW),
    create: over.create ?? vi.fn(async () => CREATED),
    metadata: over.metadata ?? vi.fn(async () => ACTIVE_METADATA),
    revoke: over.revoke ?? vi.fn(async () => ({ revoked: true })),
    publicRead: over.publicRead ?? vi.fn(async () => ({ shareId: 41, publication: PUBLIC })),
    resolve: over.resolve ?? vi.fn(async () => ({ shareId: 41, response: { state: "review", nextHref: "/queue?request=41" } })),
  };
}

type SetupOptions = {
  enabled?: boolean;
  store?: ReturnType<typeof storeMocks>;
  recordActivity?: ReturnType<typeof vi.fn>;
  rateLimiter?: ReturnType<typeof createRequestShareRateLimiter>;
  identityError?: boolean;
  signedIn?: number;
  codeSession?: boolean;
  installGate?: boolean;
};

function setup(over: SetupOptions = {}) {
  const app = express();
  app.use(createRequestShareFeatureGate(() => over.enabled ?? true));
  app.use(express.json());
  const loggedUrls: string[] = [];
  app.use((req, res, next) => { res.on("finish", () => loggedUrls.push(req.url)); next(); });
  const store = over.store ?? storeMocks();
  const recordActivity = over.recordActivity ?? vi.fn(async () => undefined);
  const resolveIdentity = vi.fn(async (req: express.Request) => {
    if (over.identityError || req.header("x-test-identity-error")) throw new Error(`identity failed ${CANARY}`);
    if (req.header("x-test-user-error")) throw new Error(`identity failed ${CANARY}`);
    const header = req.header("x-test-user");
    if (!header) return undefined;
    const id = Number(header);
    return {
      account: { id, openId: `user_${id}` },
      primaryEmail: null,
      emailAddresses: [],
      ...(req.header("x-test-code-session") || over.codeSession ? { sessionAmr: "work_email_otp" as const } : {}),
    };
  });
  if (over.installGate) {
    installReferrerSessionGate(app, {
      resolveIdentity,
      gate: {
        store: createMemoryStepUpStore(),
        now: () => Date.now(),
        verifySessionCookie: async () => null,
        getAccountByOpenId: async () => undefined,
        getProfile: async () => undefined,
      },
    });
  }
  registerRequestShareRoutes(app, {
    resolveIdentity,
    store: async () => store as never,
    enabled: () => over.enabled ?? true,
    recordActivity,
    ...(over.rateLimiter ? { rateLimiter: over.rateLimiter } : {}),
    now: () => Date.parse("2026-12-17T12:00:00.000Z"),
  });
  return { app, store, recordActivity, resolveIdentity, loggedUrls };
}

describe("request sharing early feature gate", () => {
  it.each(OWNER_ROUTES)("answers 404 before downstream work for %s %s while off", async (method, path) => {
    const app = express();
    const downstream = vi.fn();
    const identityReads = vi.fn(async () => undefined);
    app.use(createRequestShareFeatureGate(() => false));
    app.use((_req, _res, next) => { downstream(); next(); });
    app.use(express.json());
    registerRequestShareRoutes(app, { resolveIdentity: identityReads, enabled: () => false } as never);
    const response = method === "get" ? await request(app).get(path) : await request(app).post(path);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
    expect(response.headers["cache-control"]).toContain("no-store");
    if (path.startsWith("/api/request-shares/")) {
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    }
    expect(downstream).not.toHaveBeenCalled();
    expect(identityReads).not.toHaveBeenCalled();
  });

  it("leaves unrelated routes alone while off", async () => {
    const app = express();
    app.use(createRequestShareFeatureGate(() => false));
    app.get("/api/company-referrals/12", (_req, res) => res.json({ ok: true }));
    const response = await request(app).get("/api/company-referrals/12");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });
});

describe("owner routes", () => {
  it("returns the exact server preview to the owner without side effects", async () => {
    const { app, store, recordActivity } = setup();
    const response = await request(app).get("/api/company-referrals/12/share-link/preview").set("x-test-user", "7");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(PREVIEW);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(store.preview).toHaveBeenCalledWith({ userId: 7, requestId: 12 });
    expect(store.create).not.toHaveBeenCalled();
    expect(store.metadata).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("creates the link with the echoed digest and records one minimal prepared occurrence", async () => {
    const { app, store, recordActivity } = setup();
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send({ operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(response.status).toBe(201);
    expect(response.body).toEqual(CREATED);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(store.create).toHaveBeenCalledWith({ userId: 7, requestId: 12, operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(store.publicRead).toHaveBeenCalledWith({ token: TOKEN, viewerUserId: 7 });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith({ action: "request_share.prepared", resourceId: 41, outcome: "created" });
    expect(JSON.stringify(recordActivity.mock.calls)).not.toContain(TOKEN);
  });

  it("does not fail creation when activity recording rejects", async () => {
    const recordActivity = vi.fn(async () => { throw new Error(`sink down ${CANARY}`); });
    const { app } = setup({ recordActivity });
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send({ operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(response.status).toBe(201);
    expect(response.body).toEqual(CREATED);
    expect(recordActivity).toHaveBeenCalledTimes(1);
  });

  it("returns the replay metadata without a fresh token or another prepared event", async () => {
    const store = storeMocks({
      create: vi.fn(async () => ({ state: "already_created", expiresAt: EXPIRES_AT })),
    });
    const { app, recordActivity } = setup({ store });
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send({ operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ state: "already_created", expiresAt: EXPIRES_AT });
    expect(JSON.stringify(response.body)).not.toContain(TOKEN);
    expect(recordActivity).not.toHaveBeenCalled();
    expect(store.publicRead).not.toHaveBeenCalled();
  });

  it.each([
    [{ operationId: OPERATION_ID }],
    [{ publicationDigest: DIGEST }],
    [{ operationId: OPERATION_ID, publicationDigest: DIGEST, url: "https://evil.example" }],
    [{ operationId: "not-a-uuid", publicationDigest: DIGEST }],
    [{ operationId: OPERATION_ID, publicationDigest: "B".repeat(64) }],
  ])("rejects an invalid create body %j without store work", async body => {
    const { app, store } = setup();
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send(body);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_input" });
    expect(store.create).not.toHaveBeenCalled();
  });

  it.each([
    ["/api/company-referrals/12/share-link", { operationId: OPERATION_ID, publicationDigest: DIGEST }],
    ["/api/company-referrals/12/share-link/revoke", {}],
  ])("refuses an untrusted origin or non-JSON content on POST %s before identity or store work", async (path, body) => {
    const { app, store, resolveIdentity } = setup();
    const noOrigin = await request(app).post(path).set("x-test-user", "7").send(body);
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body).toEqual({ error: "invalid_input" });
    const wrongOrigin = await request(app).post(path).set("x-test-user", "7").set("Origin", "https://evil.example").send(body);
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.body).toEqual({ error: "invalid_input" });
    const form = await request(app).post(path).set("x-test-user", "7").set("Origin", ORIGIN).set("Content-Type", "application/x-www-form-urlencoded").send("a=1");
    expect(form.status).toBe(403);
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.revoke).not.toHaveBeenCalled();
  });

  it("requires a signed-in owner for every owner route", async () => {
    const { app, store } = setup();
    expect((await request(app).get("/api/company-referrals/12/share-link/preview")).status).toBe(401);
    expect((await request(app).get("/api/company-referrals/12/share-link")).status).toBe(401);
    const body = { operationId: OPERATION_ID, publicationDigest: DIGEST };
    expect((await request(app).post("/api/company-referrals/12/share-link").set("Origin", ORIGIN).send(body)).status).toBe(401);
    expect((await request(app).post("/api/company-referrals/12/share-link/revoke").set("Origin", ORIGIN).send({})).status).toBe(401);
    expect(store.preview).not.toHaveBeenCalled();
    expect(store.metadata).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.revoke).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "abc", "1.5", "99999999999"])("treats an unreadable request id %j as neutral 404", async id => {
    const { app, store, resolveIdentity } = setup();
    const response = await request(app).get(`/api/company-referrals/${id}/share-link/preview`).set("x-test-user", "7");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.preview).not.toHaveBeenCalled();
  });

  it("returns owner metadata and revokes idempotently", async () => {
    const store = storeMocks({ revoke: vi.fn(async () => ({ revoked: false })) });
    const { app } = setup({ store });
    const metadata = await request(app).get("/api/company-referrals/12/share-link").set("x-test-user", "7");
    expect(metadata.status).toBe(200);
    expect(metadata.body).toEqual(ACTIVE_METADATA);
    expect(store.metadata).toHaveBeenCalledWith({ userId: 7, requestId: 12 });
    const revoke = await request(app).post("/api/company-referrals/12/share-link/revoke").set("x-test-user", "7").set("Origin", ORIGIN).send({});
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ revoked: false });
    expect(store.revoke).toHaveBeenCalledWith({ userId: 7, requestId: 12 });
  });

  it("rejects an extra key on the strict empty revoke body", async () => {
    const { app, store } = setup();
    const response = await request(app).post("/api/company-referrals/12/share-link/revoke").set("x-test-user", "7").set("Origin", ORIGIN).send({ force: true });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_input" });
    expect(store.revoke).not.toHaveBeenCalled();
  });

  it.each([
    [{ error: "not_shareable" } as const, 409],
    [{ error: "link_active" } as const, 409],
    [{ error: "preview_changed" } as const, 409],
    [{ error: "not_available" } as const, 404],
    [{ error: "invalid_input" } as const, 400],
  ])("maps store failure %j on create to status %i", async (error, status) => {
    const store = storeMocks({ create: vi.fn(async () => { throw new RequestShareStoreError(error); }) });
    const { app } = setup({ store });
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send({ operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(response.status).toBe(status);
    expect(response.body).toEqual(error);
  });

  it("maps the weekly cap to 429 with the next slot timestamp and Retry-After", async () => {
    const store = storeMocks({ create: vi.fn(async () => { throw new RequestShareStoreError({ error: "weekly_link_cap", nextSlotAt: NEXT_SLOT_AT }); }) });
    const { app } = setup({ store });
    const response = await request(app)
      .post("/api/company-referrals/12/share-link")
      .set("x-test-user", "7").set("Origin", ORIGIN)
      .send({ operationId: OPERATION_ID, publicationDigest: DIGEST });
    expect(response.status).toBe(429);
    expect(response.body).toEqual({ error: "weekly_link_cap", nextSlotAt: NEXT_SLOT_AT });
    expect(response.headers["retry-after"]).toBe(String(Math.ceil((Date.parse(NEXT_SLOT_AT) - Date.parse("2026-12-17T12:00:00.000Z")) / 1000)));
  });

  it("sanitizes identity and unknown store failures to 503 without leaking the cause", async () => {
    const { app: identityApp, store: identityStore } = setup({ identityError: true });
    const identityResponse = await request(identityApp).get("/api/company-referrals/12/share-link/preview").set("x-test-user", "7");
    expect(identityResponse.status).toBe(503);
    expect(identityResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(identityResponse.body)).not.toContain(CANARY);
    expect(identityStore.preview).not.toHaveBeenCalled();

    const store = storeMocks({ preview: vi.fn(async () => { throw new Error(`sql failed ${CANARY}`); }) });
    const { app } = setup({ store });
    const response = await request(app).get("/api/company-referrals/12/share-link/preview").set("x-test-user", "7");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(response.body)).not.toContain(CANARY);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("public landing route", () => {
  it("returns only the open company and role facts with token-safe headers", async () => {
    const { app, store, recordActivity, loggedUrls } = setup();
    const response = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(PUBLIC);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(store.publicRead).toHaveBeenCalledWith({ token: TOKEN });
    expect(recordActivity).toHaveBeenCalledWith({ action: "request_share.opened", resourceId: 41, outcome: "opened" });
    expect(store.preview).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.metadata).not.toHaveBeenCalled();
    expect(store.revoke).not.toHaveBeenCalled();
    expect(store.resolve).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain(TOKEN);
    expect(JSON.stringify(response.body)).not.toContain(CANARY);
    expect(loggedUrls.some(url => url.includes(TOKEN))).toBe(false);
  });

  it("passes the signed-in viewer for block and sandbox rechecks", async () => {
    const { app, store } = setup();
    const response = await request(app).get(`/api/request-shares/${TOKEN}`).set("x-test-user", "7");
    expect(response.status).toBe(200);
    expect(store.publicRead).toHaveBeenCalledWith({ token: TOKEN, viewerUserId: 7 });
  });

  it("rejects a malformed token without reading identity or the store", async () => {
    const { app, store, resolveIdentity } = setup();
    const response = await request(app).get("/api/request-shares/not-a-token");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.publicRead).not.toHaveBeenCalled();
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("answers neutral 404 for revoked, expired or mismatched links", async () => {
    const store = storeMocks({ publicRead: vi.fn(async () => null) });
    const { app, recordActivity } = setup({ store });
    const response = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("cannot fall back to an anonymous view when a supplied session fails to resolve", async () => {
    const { app, store } = setup({ identityError: true });
    const response = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(store.publicRead).not.toHaveBeenCalled();
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("rate limits per IP with Retry-After before touching the store", async () => {
    let at = Date.parse("2026-12-17T12:00:00.000Z");
    const limiter = createRequestShareRateLimiter({ limit: 2, windowMs: 60_000, maxEntries: 10, now: () => at });
    const { app, store } = setup({ rateLimiter: limiter });
    expect((await request(app).get(`/api/request-shares/${TOKEN}`)).status).toBe(200);
    expect((await request(app).get(`/api/request-shares/${TOKEN}`)).status).toBe(200);
    const blocked = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate_limited" });
    expect(blocked.headers["retry-after"]).toBe("60");
    expect(blocked.headers["referrer-policy"]).toBe("no-referrer");
    expect(store.publicRead).toHaveBeenCalledTimes(2);
    at += 60_000;
    expect((await request(app).get(`/api/request-shares/${TOKEN}`)).status).toBe(200);
  });

  it("answers sanitized 503 for store failures and keeps token headers on errors", async () => {
    const store = storeMocks({ publicRead: vi.fn(async () => { throw new Error(`db read failed ${CANARY}`); }) });
    const { app } = setup({ store });
    const response = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(response.body)).not.toContain(CANARY);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  });

  it("never serves unexpected extra fields from a public projection", async () => {
    const store = storeMocks({ publicRead: vi.fn(async () => ({ shareId: 41, publication: { ...PUBLIC, note: CANARY } })) });
    const { app } = setup({ store });
    const response = await request(app).get(`/api/request-shares/${TOKEN}`);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(response.body)).not.toContain(CANARY);
  });
});

describe("work-email-code-gated resolve route", () => {
  it("refuses a signed-out caller with 401 sign_in_required", async () => {
    const { app, store } = setup({ installGate: true });
    const response = await request(app).post(`/api/request-shares/${TOKEN}/resolve`).set("Origin", ORIGIN).send({});
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "sign_in_required" });
    expect(store.resolve).not.toHaveBeenCalled();
  });

  it("refuses a signed-in personal session with the existing work_email_code_required gate body", async () => {
    const { app, store } = setup({ installGate: true });
    const response = await request(app).post(`/api/request-shares/${TOKEN}/resolve`).set("x-test-user", "7").set("Origin", ORIGIN).send({});
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(store.resolve).not.toHaveBeenCalled();
  });

  it.each([
    [{ state: "review", nextHref: "/queue?request=41" }, ["verified", "review"]],
    [{ state: "waiting" }, ["verified", "waiting"]],
    [{ state: "awaiting_reconfirm" }, ["verified", "awaiting_reconfirm"]],
    [{ state: "held" }, ["verified", "held"]],
    [{ state: "not_available" }, ["not_available"]],
  ] as const)("returns the authorized resolve state %j for a work-code session", async (resolveResponse, expectedOutcomes) => {
    const store = storeMocks({ resolve: vi.fn(async () => ({ shareId: 41, response: resolveResponse })) });
    const { app, recordActivity } = setup({ store, installGate: true });
    const response = await request(app)
      .post(`/api/request-shares/${TOKEN}/resolve`)
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN)
      .send({});
    expect(response.status).toBe(200);
    expect(response.body).toEqual(resolveResponse);
    expect(store.resolve).toHaveBeenCalledWith({ token: TOKEN, viewerUserId: 7 });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    const activities = recordActivity.mock.calls.map(call => call[0]);
    expect(activities.map(entry => entry.action)).toEqual(expectedOutcomes.map(outcome => outcome === "verified" ? "request_share.verified" : "request_share.continued"));
    expect(activities.at(-1)).toMatchObject({ action: "request_share.continued", resourceId: 41, outcome: resolveResponse.state });
    expect(JSON.stringify(response.body)).not.toContain(TOKEN);
  });

  it("answers not_available for a malformed token without calling the store", async () => {
    const { app, store, recordActivity } = setup({ installGate: true });
    const response = await request(app)
      .post("/api/request-shares/bad-token/resolve")
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN)
      .send({});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ state: "not_available" });
    expect(store.resolve).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("refuses untrusted origins, non-JSON content and extra body fields", async () => {
    const { app, store } = setup({ installGate: true });
    const base = () => request(app).post(`/api/request-shares/${TOKEN}/resolve`).set("x-test-user", "7").set("x-test-code-session", "1");
    const wrongOrigin = await base().set("Origin", "https://evil.example").send({});
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.body).toEqual({ error: "invalid_input" });
    expect(wrongOrigin.headers["cache-control"]).toBe("private, no-store");
    expect(wrongOrigin.headers["referrer-policy"]).toBe("no-referrer");
    expect(wrongOrigin.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    const form = await base().set("Origin", ORIGIN).set("Content-Type", "application/x-www-form-urlencoded").send("a=1");
    expect(form.status).toBe(403);
    const extra = await base().set("Origin", ORIGIN).send({ requestId: 41 });
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({ error: "invalid_input" });
    expect(store.resolve).not.toHaveBeenCalled();
  });

  it("denies resolution after an owner revoke commits and never echoes unexpected fields", async () => {
    let active = true;
    const store = storeMocks({
      revoke: vi.fn(async () => { const revoked = active; active = false; return { revoked }; }),
      resolve: vi.fn(async () => ({ shareId: 41, response: active ? { state: "review", nextHref: "/queue?request=41" } : { state: "not_available" } })),
    });
    const { app, recordActivity } = setup({ store, installGate: true });
    const revoke = await request(app).post("/api/company-referrals/12/share-link/revoke")
      .set("x-test-user", "41").set("Origin", ORIGIN).send({});
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ revoked: true });
    const resolve = await request(app).post(`/api/request-shares/${TOKEN}/resolve`)
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN).send({});
    expect(resolve.status).toBe(200);
    expect(resolve.body).toEqual({ state: "not_available" });
    expect(recordActivity.mock.calls.map(call => call[0])).toEqual([
      { action: "request_share.continued", resourceId: 41, outcome: "not_available" },
    ]);

    const leaky = storeMocks({ resolve: vi.fn(async () => ({ shareId: 41, response: { state: "waiting", note: CANARY } })) });
    const leaked = setup({ store: leaky, installGate: true });
    const leakedResponse = await request(leaked.app).post(`/api/request-shares/${TOKEN}/resolve`)
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN).send({});
    expect(leakedResponse.status).toBe(503);
    expect(JSON.stringify(leakedResponse.body)).not.toContain(CANARY);
  });

  it("rate limits per IP and returns sanitized 503 on store failure", async () => {
    let at = Date.parse("2026-12-17T12:00:00.000Z");
    const limiter = createRequestShareRateLimiter({ limit: 1, windowMs: 60_000, maxEntries: 10, now: () => at });
    const store = storeMocks({ resolve: vi.fn(async () => { throw new Error(`db failed ${CANARY}`); }) });
    const { app } = setup({ store, installGate: true, rateLimiter: limiter });
    const call = () => request(app).post(`/api/request-shares/${TOKEN}/resolve`)
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN).send({});
    const first = await call();
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(first.body)).not.toContain(CANARY);
    expect(first.headers["referrer-policy"]).toBe("no-referrer");
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate_limited" });
    expect(blocked.headers["retry-after"]).toBe("60");
    expect(store.resolve).toHaveBeenCalledTimes(1);
  });

  it("redacts the raw token from logged request URLs", async () => {
    const { app, loggedUrls } = setup({ installGate: true });
    const response = await request(app)
      .post(`/api/request-shares/${TOKEN}/resolve`)
      .set("x-test-user", "7").set("x-test-code-session", "1").set("Origin", ORIGIN)
      .send({});
    expect(response.status).toBe(200);
    expect(loggedUrls.length).toBeGreaterThan(0);
    expect(loggedUrls.every(url => !url.includes(TOKEN))).toBe(true);
  });
});

describe("switch-off owner, public and resolve paths", () => {
  it.each(OWNER_ROUTES)("answers 404 before identity or store work for %s %s", async (method, path) => {
    const { app, store, resolveIdentity } = setup({ enabled: false });
    const requestBuilder = method === "get" ? request(app).get(path) : request(app).post(path).set("Origin", ORIGIN).send({});
    const response = await requestBuilder.set("x-test-user", "7").set("x-test-code-session", "1");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.preview).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(store.metadata).not.toHaveBeenCalled();
    expect(store.revoke).not.toHaveBeenCalled();
    expect(store.publicRead).not.toHaveBeenCalled();
    expect(store.resolve).not.toHaveBeenCalled();
  });
});
