import { createHmac } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  agentFeedbackActorDigest, ensureFeedbackSession, feedbackActorDigest, FeedbackSessionError,
  type FeedbackSessionOptions,
} from "./feedbackSession";

const secret = "feedback-test-secret";
const now = Date.parse("2026-12-07T12:00:00.000Z");
const lifetime = 7 * 24 * 60 * 60 * 1000;
const name = "skipwait_feedback_session";
const nonce = "b645129c-b51f-455b-8dcc-1cf35968a28f";
const clientRequestId = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";
const options = { secret, now: () => now };
function signed(payload = `v1.${nonce}.${now}.${now + lifetime}`, signingSecret = secret, domain = "skipwait.feedback.session.v1") {
  const key = createHmac("sha256", signingSecret).update(domain).digest();
  return `${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}
function harness(settings: FeedbackSessionOptions = options) {
  const app = express();
  const feedbackWrite = vi.fn();
  const storageWrite = vi.fn();
  app.get("/api/feedback/session", (req, res) => res.json(ensureFeedbackSession(req, res, settings)));
  for (const path of ["/api/feedback", "/api/feedback/screenshot", "/api/admin/feedback/1/status"]) app.post(path, (req, res) => {
    const digest = feedbackActorDigest(req, req.get("X-Feedback-Request-Id") ?? "", settings);
    if (path.endsWith("/screenshot")) storageWrite(); else feedbackWrite();
    res.json({ digest });
  });
  const errors: ErrorRequestHandler = (error: Error, _req, res, next) => {
    if (error instanceof FeedbackSessionError) res.status(error.status).json({ error: error.code });
    else next(error);
  };
  app.use(errors);
  return { app, feedbackWrite, storageWrite };
}
function setCookie(response: request.Response): string {
  const cookies = z.array(z.string()).parse(response.headers["set-cookie"]);
  expect(cookies).toHaveLength(1);
  const cookie = cookies[0];
  if (!cookie) throw new Error("Missing test cookie");
  return cookie;
}
function cookiePair(response: request.Response): string {
  return setCookie(response).split(";")[0] ?? "";
}
afterEach(() => vi.unstubAllEnvs());

describe("acknowledged feedback browser session", () => {
  it("bootstraps only an opaque signed v1 random UUID, with a seven-day essential cookie", async () => {
    const { app } = harness();
    const response = await request(app).get("/api/feedback/session").expect(200);
    expect(response.body).toEqual({ ok: true });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const cookie = setCookie(response);
    expect(cookie).toContain(`${name}=v1.`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api;");
    // Absolute Expires pins the injected clock; no relative Max-Age may override it.
    expect(cookie).not.toContain("Max-Age=");
    expect(cookie).toContain(`Expires=${new Date(now + lifetime).toUTCString()}`);
    expect(cookie).not.toContain("Domain=");
    expect(cookie).not.toContain("Secure");
    const token = cookiePair(response).slice(name.length + 1);
    expect(token).toMatch(/^v1\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.\d{13}\.\d{13}\.[0-9a-f]{64}$/);
    const other = await request(app).get("/api/feedback/session").expect(200);
    expect(cookiePair(other)).not.toBe(cookiePair(response));
    await request(app).post("/api/feedback").set("Cookie", cookiePair(response))
      .set("X-Feedback-Request-Id", clientRequestId).expect(200);
  });
  it("reuses the acknowledged cookie without rotating or extending it, including retries", async () => {
    let clock = now;
    const { app } = harness({ secret, now: () => clock });
    const first = await request(app).get("/api/feedback/session").expect(200);
    const cookie = cookiePair(first);
    const before = await request(app).post("/api/feedback").set("Cookie", cookie)
      .set("X-Feedback-Request-Id", clientRequestId).expect(200);
    clock += 60_000;
    for (let retry = 0; retry < 3; retry++) {
      const bootstrap = await request(app).get("/api/feedback/session").set("Cookie", cookie).expect(200);
      expect(bootstrap.body).toEqual({ ok: true });
      expect(bootstrap.headers["set-cookie"]).toBeUndefined();
      const replay = await request(app).post("/api/feedback").set("Cookie", cookie)
        .set("X-Feedback-Request-Id", clientRequestId).expect(200);
      expect(replay.body).toEqual(before.body);
    }
  });
  it("delivers the same acknowledged /api cookie to administrator status writes", async () => {
    const agent = request.agent(harness({ secret }).app);
    await agent.get("/api/feedback/session").expect(200);
    const response = await agent.post("/api/admin/feedback/1/status").set("X-Feedback-Request-Id", clientRequestId).expect(200);
    expect(z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(response.body).success).toBe(true);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
  it.each(["https", "http, https"])("sets Secure for secure forwarded requests (%s)", async protocol => {
    const response = await request(harness().app).get("/api/feedback/session").set("X-Forwarded-Proto", protocol).expect(200);
    expect(setCookie(response)).toContain("; Secure");
  });
  it("sets Secure in production even for a request reported as HTTP", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(setCookie(await request(harness().app).get("/api/feedback/session").expect(200))).toContain("; Secure");
  });
  it.each(["expired", "invalid"])("replaces a %s cookie only through bootstrap", async state => {
    const token = state === "expired" ? signed(`v1.${nonce}.${now - lifetime}.${now}`) : "tampered";
    const response = await request(harness().app).get("/api/feedback/session").set("Cookie", `${name}=${token}`).expect(200);
    expect(cookiePair(response)).not.toBe(`${name}=${token}`);
    expect(response.body).toEqual({ ok: true });
  });
});

describe("feedback mutation precondition", () => {
  it.each(["/api/feedback", "/api/feedback/screenshot"])("refuses the first POST to %s without creating a binding or side effect", async path => {
    const { app, feedbackWrite, storageWrite } = harness();
    const response = await request(app).post(path).set("X-Feedback-Request-Id", clientRequestId).expect(428);
    expect(response.body).toEqual({ error: "feedback_session_required" });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(feedbackWrite).not.toHaveBeenCalled();
    expect(storageWrite).not.toHaveBeenCalled();
  });
  it.each([
    "tampered", signed().slice(0, -1) + "z", signed().slice(0, -1),
    signed().replace(nonce, "c645129c-b51f-455b-8dcc-1cf35968a28f"),
    signed(undefined, "wrong-secret"), signed(undefined, secret, "skipwait.feedback.actor.v1"),
    signed(`v2.${nonce}.${now}.${now + lifetime}`), signed(`v1.not-a-uuid.${now}.${now + lifetime}`),
    signed(`v1.${nonce.toUpperCase()}.${now}.${now + lifetime}`),
    signed(`v1.${nonce}.${now - lifetime}.${now}`),
    signed(`v1.${nonce}.${now + 1}.${now + lifetime + 1}`),
    signed(`v1.${nonce}.${now}.${now + lifetime + 1}`),
    signed(`v1.${nonce}.${now}.9007199254740992`),
    signed(`v1.${nonce}.-1.${now + lifetime}`), signed(`v1.${nonce}.0${now}.${now + lifetime}`),
    signed(`v1.${nonce}.${now}.${now + lifetime}.extra`),
  ])("refuses malformed, tampered or out-of-time tokens before side effects (%#)", async token => {
    const { app, feedbackWrite, storageWrite } = harness();
    const response = await request(app).post("/api/feedback").set("Cookie", `${name}=${token}`)
      .set("X-Feedback-Request-Id", clientRequestId).expect(428);
    expect(response.body).toEqual({ error: "feedback_session_required" });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(feedbackWrite).not.toHaveBeenCalled();
    expect(storageWrite).not.toHaveBeenCalled();
  });
  it.each([`${name}=${signed()}; ${name}=${signed()}`, `${name}=bad; ${name}=${signed()}`, `${name}=${signed()}; ${name}=bad`])("rejects ambiguous duplicate names on bootstrap and mutation (%#)", async cookie => {
    const { app, feedbackWrite, storageWrite } = harness();
    for (const method of ["get", "post"] as const) {
      const response = await request(app)[method](method === "get" ? "/api/feedback/session" : "/api/feedback")
        .set("Cookie", cookie).set("X-Feedback-Request-Id", clientRequestId).expect(428);
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.body).toEqual({ error: "feedback_session_required" });
    }
    expect(feedbackWrite).not.toHaveBeenCalled();
    expect(storageWrite).not.toHaveBeenCalled();
  });
  it("accepts the final millisecond and refuses the exact seven-day boundary", async () => {
    const cookie = `${name}=${signed()}`;
    await request(harness({ secret, now: () => now + lifetime - 1 }).app).post("/api/feedback")
      .set("Cookie", cookie).set("X-Feedback-Request-Id", clientRequestId).expect(200);
    await request(harness({ secret, now: () => now + lifetime }).app).post("/api/feedback")
      .set("Cookie", cookie).set("X-Feedback-Request-Id", clientRequestId).expect(428);
  });
  it.each([NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER])("refuses invalid application clocks (%s)", async clock => {
    const { app } = harness({ secret, now: () => clock });
    for (const method of ["get", "post"] as const) {
      const response = await request(app)[method](method === "get" ? "/api/feedback/session" : "/api/feedback").expect(503);
      expect(response.body).toEqual({ error: "feedback_session_unavailable" });
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
  });
  it.each(["", "   "])("fails closed without a configured JWT secret (%#)", async value => {
    vi.stubEnv("JWT_SECRET", value);
    const { app, feedbackWrite, storageWrite } = harness({ now: () => now });
    const bootstrap = await request(app).get("/api/feedback/session").expect(503);
    const mutation = await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}`)
      .set("X-Feedback-Request-Id", clientRequestId).expect(503);
    for (const response of [bootstrap, mutation]) {
      expect(response.body).toEqual({ error: "feedback_session_unavailable" });
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.text).not.toContain(secret);
    }
    expect(feedbackWrite).not.toHaveBeenCalled();
    expect(storageWrite).not.toHaveBeenCalled();
  });
  it("uses only the current JWT_SECRET by default and rejects a previous secret", async () => {
    vi.stubEnv("JWT_SECRET", secret);
    const { app } = harness({ now: () => now });
    await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}`)
      .set("X-Feedback-Request-Id", clientRequestId).expect(200);
    vi.stubEnv("JWT_SECRET", "replacement-secret");
    await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}`)
      .set("X-Feedback-Request-Id", clientRequestId).expect(428);
  });
});

describe("per-request actor binding", () => {
  it("pins the literal secret/domain test vector, normalizes UUIDs and preserves retry identity", async () => {
    const { app } = harness();
    for (const id of [clientRequestId, clientRequestId.toUpperCase(), clientRequestId]) {
      const response = await request(app).post("/api/feedback").set("Cookie", `unrelated=x; ${name}=${signed()}; other=y`)
        .set("X-Feedback-Request-Id", id).expect(200);
      expect(response.body).toEqual({ digest: "57645ad1c0efee1482dc4f562db83c2e912307bc0ad46d8fd149f0b5e0777dcc" });
    }
  });
  it("does not link new request UUIDs or different browser nonces", async () => {
    const { app } = harness();
    const results: string[] = [];
    for (const [token, id] of [[signed(), clientRequestId], [signed(), "f8f790fe-3cb5-4e53-9b8a-35a2f1529491"], [signed(`v1.c645129c-b51f-455b-8dcc-1cf35968a28f.${now}.${now + lifetime}`), clientRequestId]]) {
      const response = await request(app).post("/api/feedback").set("Cookie", `${name}=${token}`)
        .set("X-Feedback-Request-Id", id ?? "").expect(200);
      results.push(z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).parse(response.body).digest);
    }
    expect(new Set(results).size).toBe(3);
  });
  it("has no identity, email, IP, consent or account-session input", async () => {
    const { app } = harness();
    const first = await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}; app_session_id=account-a`)
      .set("X-Feedback-Request-Id", clientRequestId).set("X-Feedback-Identity", "include").send({ userId: 1 }).expect(200);
    const second = await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}; app_session_id=account-b`)
      .set("X-Feedback-Request-Id", clientRequestId).set("X-Feedback-Identity", "anonymous")
      .set("X-Forwarded-For", "192.0.2.4").send({ canonicalPersonId: 2, contactEmail: "visitor@example.test" }).expect(200);
    expect(second.body).toEqual(first.body);
  });
  it.each(["", "not-a-uuid", "12", ` ${clientRequestId}`, `${clientRequestId}\n`, "f8f790fe-3cb5-4e53-0b8a-35a2f1529490"])("refuses invalid request UUIDs (%#)", async id => {
    const app = express();
    const sideEffect = vi.fn();
    app.get("/test", (req, res) => {
      expect(() => feedbackActorDigest(req, id, options)).toThrowError(FeedbackSessionError);
      try { feedbackActorDigest(req, id, options); }
      catch (error) {
        if (!(error instanceof FeedbackSessionError)) throw error;
        return res.status(error.status).json({ error: error.code });
      }
      sideEffect();
      res.sendStatus(500);
    });
    const response = await request(app).get("/test").set("Cookie", `${name}=${signed()}`).expect(400);
    expect(response.body).toEqual({ error: "invalid_feedback_request_id" });
    expect(sideEffect).not.toHaveBeenCalled();
  });
});

describe("agent feedback actor digest (D-443 (2), D-981)", () => {
  it("is deterministic for one grant and request id, 64 lowercase hex", () => {
    const first = agentFeedbackActorDigest(7, clientRequestId, options);
    const second = agentFeedbackActorDigest(7, clientRequestId, options);
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is lowercased for the request id and differs for another grant or request id", () => {
    const upper = agentFeedbackActorDigest(7, clientRequestId.toUpperCase(), options);
    expect(upper).toBe(agentFeedbackActorDigest(7, clientRequestId, options));
    expect(agentFeedbackActorDigest(8, clientRequestId, options)).not.toBe(agentFeedbackActorDigest(7, clientRequestId, options));
    expect(agentFeedbackActorDigest(7, "0f8f790f-e3cb-54e5-b9b8-a35a2f152949", options)).not.toBe(agentFeedbackActorDigest(7, clientRequestId, options));
  });

  it("is domain-separated from the browser nonce digest for the same request id", async () => {
    const { app } = harness();
    const response = await request(app).post("/api/feedback").set("Cookie", `${name}=${signed()}`)
      .set("X-Feedback-Request-Id", clientRequestId).expect(200);
    expect(response.body.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(agentFeedbackActorDigest(7, clientRequestId, options)).not.toBe(response.body.digest);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])("refuses an invalid grant id (%#)", grantId => {
    expect(() => agentFeedbackActorDigest(grantId, clientRequestId, options)).toThrow();
  });

  it.each(["", "not-a-uuid", "12", ` ${clientRequestId}`, `${clientRequestId}\n`, "f8f790fe-3cb5-4e53-0b8a-35a2f1529490"])("refuses an invalid request id (%#)", id => {
    expect(() => agentFeedbackActorDigest(7, id, options)).toThrow(FeedbackSessionError);
  });

  it("refuses an unavailable secret or clock", () => {
    expect(() => agentFeedbackActorDigest(7, clientRequestId, { secret: "", now: () => now })).toThrow(FeedbackSessionError);
    expect(() => agentFeedbackActorDigest(7, clientRequestId, { secret, now: () => -1 })).toThrow(FeedbackSessionError);
  });
});
