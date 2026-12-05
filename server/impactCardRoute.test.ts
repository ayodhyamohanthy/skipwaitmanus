import { inspect } from "node:util";
import { captureMessage } from "@sentry/node";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { httpErrorCaptureMiddleware } from "./httpErrorCapture";
import { IMPACT_CARD_FLAG, type ImpactCardPayload } from "./impactCard";
import { registerImpactCardRoutes } from "./impactCardRoutes";
import { captureServerError, isServerSentryActive } from "./sentry";

vi.mock("@sentry/node", async importOriginal => ({
  ...await importOriginal<typeof import("@sentry/node")>(),
  captureMessage: vi.fn(),
}));
vi.mock("./sentry", async importOriginal => ({
  ...await importOriginal<typeof import("./sentry")>(),
  captureServerError: vi.fn(),
  isServerSentryActive: vi.fn(),
}));

const ready: ImpactCardPayload = {
  state: "ready",
  screenName: "QuietFalcon",
  companyName: "Kestrel Pay",
  companySlug: "kestrel-pay",
  linkPath: "/refer/kestrel-pay/quietfalcon",
  stats: { referredThisMonth: 3, medianFirstReplyHours: 3, acceptRatePct: 64 },
};

function buildApp(card: ImpactCardPayload = ready, signedIn = true) {
  type Deps = Parameters<typeof registerImpactCardRoutes>[1];
  const resolveIdentity = vi.fn<Deps["resolveIdentity"]>().mockResolvedValue(signedIn ? { account: { id: 42 } } : null);
  const loadImpactCard = vi.fn<NonNullable<Deps["loadImpactCard"]>>().mockResolvedValue(card);
  const recordActivity = vi.fn<NonNullable<Deps["recordActivity"]>>().mockResolvedValue(undefined);
  const app = express();
  app.use(httpErrorCaptureMiddleware);
  registerImpactCardRoutes(app, { resolveIdentity, loadImpactCard, recordActivity });
  return { app, resolveIdentity, loadImpactCard, recordActivity };
}

describe("GET /api/referrer/impact-card", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv(IMPACT_CARD_FLAG, "true");
    vi.mocked(isServerSentryActive).mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("404 when the flag is off", async () => {
    delete process.env[IMPACT_CARD_FLAG];
    const { app, resolveIdentity, loadImpactCard, recordActivity } = buildApp();
    const res = await request(app).get("/api/referrer/impact-card").expect(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(loadImpactCard).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });
  it("401 when signed out", async () => {
    const { app, resolveIdentity, loadImpactCard, recordActivity } = buildApp(ready, false);
    await request(app).get("/api/referrer/impact-card").expect(401);
    expect(resolveIdentity).toHaveBeenCalledTimes(1);
    expect(loadImpactCard).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });
  it("returns aggregates and screen name only", async () => {
    const { app, loadImpactCard } = buildApp();
    const res = await request(app).get("/api/referrer/impact-card").expect(200);
    expect(res.body).toEqual(ready);
    expect(JSON.stringify(res.body)).not.toMatch(/seeker|pitch|request/i);
    expect(loadImpactCard).toHaveBeenCalledExactlyOnceWith(42);
    expect(console.error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });
  it("insufficient state passes through", async () => {
    const { app, recordActivity } = buildApp({ state: "insufficient" });
    const res = await request(app).get("/api/referrer/impact-card").expect(200);
    expect(res.body).toEqual({ state: "insufficient" });
    expect(recordActivity).toHaveBeenCalledExactlyOnceWith({
      actorUserId: 42, action: "referrer_impact_card.viewed", outcome: "success",
      resourceType: "referrer_impact_card", metadata: { state: "insufficient" },
    });
    expect(console.error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });
  it("F4: every per-user answer is private, no-store", async () => {
    const ok = await request(buildApp().app).get("/api/referrer/impact-card").expect(200);
    expect(ok.headers["cache-control"]).toBe("private, no-store");
    const denied = await request(buildApp(ready, false).app).get("/api/referrer/impact-card").expect(401);
    expect(denied.headers["cache-control"]).toBe("private, no-store");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = express();
    registerImpactCardRoutes(failing, { resolveIdentity: async () => ({ account: { id: 42 } }), loadImpactCard: async () => { throw new Error("down"); } });
    const failed = await request(failing).get("/api/referrer/impact-card").expect(503);
    expect(failed.headers["cache-control"]).toBe("private, no-store");
  });
  it("F6: records one viewed activity row on a successful load, and none when signed out", async () => {
    const recordActivity = vi.fn(async () => undefined);
    const app = express();
    registerImpactCardRoutes(app, { resolveIdentity: async () => ({ account: { id: 42 } }), loadImpactCard: async () => ready, recordActivity });
    await request(app).get("/api/referrer/impact-card").expect(200);
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 42,
      action: "referrer_impact_card.viewed",
      outcome: "success",
      resourceType: "referrer_impact_card",
      metadata: { state: "ready" },
    }));
    const denied = express();
    registerImpactCardRoutes(denied, { resolveIdentity: async () => null, loadImpactCard: async () => ready, recordActivity });
    await request(denied).get("/api/referrer/impact-card").expect(401);
    expect(recordActivity).toHaveBeenCalledTimes(1);
  });
  it("503 when the load throws, and the failure is logged", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express();
    registerImpactCardRoutes(app, { resolveIdentity: async () => ({ account: { id: 42 } }), loadImpactCard: async () => { throw new Error("down"); } });
    await request(app).get("/api/referrer/impact-card").expect(503);
    expect(logged).toHaveBeenCalled();
    const [message] = logged.mock.calls[0] ?? [];
    expect(String(message)).toContain("[ImpactCard]");
  });

  const canaries = {
    sql: "SELECT resume FROM private_requests WHERE request_id = 987654",
    email: "impact-seeker-canary@example.invalid",
    seeker: "SeekerIdentityCanary",
    token: "Bearer impact-secret-token-canary",
    name: "PrivateExceptionNameCanary",
    stack: "private-original-stack-canary",
    cause: "private-original-cause-canary",
    code: "PRIVATE_DRIVER_CODE_CANARY",
  };
  const privateFailure = () => Object.assign(new Error(
    `${canaries.sql} ${canaries.email} ${canaries.seeker} ${canaries.token}`,
    { cause: new Error(canaries.cause) },
  ), { name: canaries.name, stack: canaries.stack, code: canaries.code });

  describe.each(["identity", "load"] as const)("%s failure", stage => {
    it("scrubs exception metadata and reports once without a duplicate finish capture", async () => {
      const original = privateFailure();
      const { app, resolveIdentity, loadImpactCard, recordActivity } = buildApp();
      if (stage === "identity") resolveIdentity.mockRejectedValue(original);
      else loadImpactCard.mockRejectedValue(original);

      const res = await request(app).get("/api/referrer/impact-card").expect(503);
      expect(res.body).toEqual({ error: "Impact card unavailable" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(resolveIdentity).toHaveBeenCalledTimes(1);
      expect(loadImpactCard).toHaveBeenCalledTimes(stage === "load" ? 1 : 0);
      expect(recordActivity).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledExactlyOnceWith("[ImpactCard] load failed", { reason: "load_failed" });
      expect(captureServerError).toHaveBeenCalledTimes(1);
      const [reported, context] = vi.mocked(captureServerError).mock.calls[0] ?? [];
      expect(reported).toBeInstanceOf(Error);
      if (!(reported instanceof Error)) throw new Error("Expected a fixed Error report");
      expect(reported).not.toBe(original);
      expect(reported.message).toBe("Impact card unavailable");
      expect(reported.name).toBe("Error");
      expect(reported).not.toHaveProperty("cause");
      expect(reported).not.toHaveProperty("code");
      expect(context).toEqual({ area: "impact_card", reason: "load_failed" });
      expect(captureMessage).not.toHaveBeenCalled();
      // Error message/stack/cause are non-enumerable: JSON.stringify alone misses leaks.
      const observable = inspect([
        vi.mocked(console.error).mock.calls, vi.mocked(captureServerError).mock.calls,
        vi.mocked(captureMessage).mock.calls, res.text, res.headers,
      ], { showHidden: true, depth: null, customInspect: false });
      for (const canary of Object.values(canaries)) expect(observable).not.toContain(canary);
    });

    it.each([
      { consoleThrows: true, captureThrows: false },
      { consoleThrows: false, captureThrows: true },
      { consoleThrows: true, captureThrows: true },
    ])("keeps 503 and independent attempts when console=$consoleThrows and capture=$captureThrows throw", async ({ consoleThrows, captureThrows }) => {
      const original = privateFailure();
      const { app, resolveIdentity, loadImpactCard, recordActivity } = buildApp();
      if (stage === "identity") resolveIdentity.mockRejectedValue(original);
      else loadImpactCard.mockRejectedValue(original);
      if (consoleThrows) vi.mocked(console.error).mockImplementation(() => { throw original; });
      if (captureThrows) vi.mocked(captureServerError).mockImplementation(() => { throw original; });

      const res = await request(app).get("/api/referrer/impact-card").expect(503);
      expect(res.body).toEqual({ error: "Impact card unavailable" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(recordActivity).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledExactlyOnceWith("[ImpactCard] load failed", { reason: "load_failed" });
      expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { area: "impact_card", reason: "load_failed" });
      // Only a returned capture suppresses the real 5xx finish-hook fallback.
      expect(captureMessage).toHaveBeenCalledTimes(captureThrows ? 1 : 0);
      if (captureThrows) expect(captureMessage).toHaveBeenCalledWith("skipwait.me GET /api/referrer/impact-card 503", {
        level: "error", fingerprint: ["GET", "/api/referrer/impact-card", "503"],
        tags: { method: "GET", route: "/api/referrer/impact-card", status_code: "503" },
      });
      const observable = inspect([
        vi.mocked(console.error).mock.calls, vi.mocked(captureServerError).mock.calls,
        vi.mocked(captureMessage).mock.calls, res.text, res.headers,
      ], { showHidden: true, depth: null, customInspect: false });
      for (const canary of Object.values(canaries)) expect(observable).not.toContain(canary);
    });
  });
});
