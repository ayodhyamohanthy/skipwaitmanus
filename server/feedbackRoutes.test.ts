import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { feedbackOffSwitchGate, registerFeedbackRoutes } from "./feedbackRoutes";
import { ensureFeedbackSession, type FeedbackSessionOptions } from "./feedbackSession";
import type { FeedbackRouteDeps } from "./feedbackRouteDeps";
import type { FeedbackScreenshotService } from "./feedbackRouteDeps";
import { FeedbackStoreError, type FeedbackActor, type FeedbackStore } from "./feedbackStoreTypes";

const secret = "feedback-routes-test-secret";
const now = Date.parse("2026-12-16T12:00:00.000Z");
const session: FeedbackSessionOptions = { secret, now: () => now };
const requestId = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";
const submission = { clientRequestId: requestId, feedbackType: "bug_report", description: "Search is broken", sendAsUser: false, diagnostics: null };
const admin = { account: { id: 1, role: "admin" as const }, primaryEmail: { emailAddress: "admin@skipwait.me", verification: { status: "verified" } } };
const member = { account: { id: 7, canonicalPersonId: 17, role: "user" as const }, primaryEmail: { emailAddress: "member@example.test", verification: { status: "verified" } } };

type HarnessOptions = { enabled?: boolean; identity?: typeof admin | typeof member | null; screenshotService?: FeedbackScreenshotService | null };
function harness({ enabled = true, identity = member, screenshotService = null }: HarnessOptions = {}) {
  const resolved = identity === null ? undefined : identity;
  const submit = vi.fn<FeedbackStore["submit"]>(async () => ({ ok: true, publicRef: "FB-7" }));
  const list = vi.fn<FeedbackStore["list"]>(async () => ({ items: [], nextCursor: null }));
  const statusWrite = vi.fn(async () => ({ ok: true as const, status: "triaged" as const, adminNote: null, reviewedAt: "2026-12-16T12:00:00.000Z" }));
  const recordActivity = vi.fn();
  const deps: FeedbackRouteDeps = {
    resolveIdentity: vi.fn(async () => resolved),
    enabled: () => enabled,
    getStore: async () => ({ submit, list }),
    getStatusWriter: async () => ({ write: statusWrite }),
    screenshots: screenshotService,
    recordActivity,
    session,
    now: () => new Date(now),
  };
  const app = express();
  registerFeedbackRoutes(app, deps);
  return { app, submit, list, statusWrite, recordActivity };
}

async function cookieFor(app: express.Express): Promise<string> {
  const res = await request(app).get("/api/feedback/session").expect(200);
  return String(res.headers["set-cookie"]).split(";")[0] ?? "";
}

function postMember(app: express.Express, path: string, body: object) {
  return request(app).post(path).set("Content-Type", "application/json").set("sec-fetch-site", "same-origin").send(body);
}

describe("feedback routes off switch (D-472 §3.1)", () => {
  it("answers 404 on every route before parsing, auth or storage", async () => {
    const h = harness({ enabled: false });
    for (const [method, path] of [["get", "/api/feedback/session"], ["post", "/api/feedback"], ["post", "/api/feedback/screenshot"], ["get", "/api/admin/feedback"], ["post", "/api/admin/feedback/1/status"], ["get", "/api/admin/feedback/1/screenshot"]] as const) {
      const res = method === "get" ? await request(h.app).get(path) : await request(h.app).post(path).send("{invalid");
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect(h.submit).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });
});


describe("feedback off-switch gate before body parsers (D-472 §3.1)", () => {
  it("ships the switch on and lets feedback paths reach the router", async () => {
    const app = express();
    app.use(feedbackOffSwitchGate);
    app.use(express.json({ limit: "64kb" }));
    app.post("/api/feedback", (_req, res) => { res.json({ reached: true }); });
    const reached = await request(app).post("/api/feedback").set("Content-Type", "application/json").send("{}");
    expect(reached.status).toBe(200);
    expect(reached.body).toEqual({ reached: true });
  });

  it("answers 404 on feedback paths while off and passes other paths through", async () => {
    vi.resetModules();
    vi.doMock("../shared/feedback", async importOriginal => ({ ...await importOriginal<typeof import("../shared/feedback")>(), GIVE_FEEDBACK_ENABLED: false }));
    try {
      const { feedbackOffSwitchGate: offGate } = await import("./feedbackRoutes");
      const app = express();
      app.use(offGate);
      app.use(express.json({ limit: "64kb" }));
      app.post("/api/feedback", (_req, res) => { res.json({ reached: true }); });
      app.get("/api/other", (_req, res) => { res.json({ reached: true }); });
      const blocked = await request(app).post("/api/feedback").set("Content-Type", "application/json").send("{invalid");
      expect(blocked.status).toBe(404);
      expect(blocked.headers["cache-control"]).toBe("private, no-store");
      const other = await request(app).get("/api/other");
      expect(other.status).toBe(200);
    } finally {
      vi.doUnmock("../shared/feedback");
      vi.resetModules();
    }
  });
});

describe("feedback session and submission", () => {
  it("acknowledges a feedback session with a private no-store HttpOnly cookie", async () => {
    const h = harness();
    const res = await request(h.app).get("/api/feedback/session").expect(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(String(res.headers["set-cookie"])).toContain("skipwait_feedback_session=");
  });

  it("rejects a cross-origin post and a missing acknowledged nonce before any store write", async () => {
    const h = harness();
    const cross = await request(h.app).post("/api/feedback").send(submission);
    expect(cross.status).toBe(403);
    const noNonce = await postMember(h.app, "/api/feedback", submission);
    expect(noNonce.status).toBe(428);
    expect(h.submit).not.toHaveBeenCalled();
  });

  it("submits a valid body with the verified server actor and returns the public reference", async () => {
    const h = harness();
    const cookie = await cookieFor(h.app);
    const res = await request(h.app).post("/api/feedback").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("Content-Type", "application/json").send(submission);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true, publicRef: "FB-7" });
    expect(h.submit).toHaveBeenCalledTimes(1);
    const actor = h.submit.mock.calls[0]?.[1] as FeedbackActor;
    expect(actor.account).toEqual({ userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" });
  });

  it("rejects unknown keys and invalid feedback bodies with 400", async () => {
    const h = harness();
    const cookie = await cookieFor(h.app);
    for (const bad of [{ ...submission, extra: "x" }, { ...submission, feedbackType: "nope" }, { ...submission, description: "" }, { ...submission, sendAsUser: true, contactEmail: "a@b.co" }]) {
      const res = await request(h.app).post("/api/feedback").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("Content-Type", "application/json").send(bad);
      expect(res.status).toBe(400);
    }
    expect(h.submit).not.toHaveBeenCalled();
  });

  it("maps store conflicts and rate limits to honest statuses with Retry-After", async () => {
    const h = harness();
    const cookie = await cookieFor(h.app);
    h.submit.mockRejectedValueOnce(new FeedbackStoreError("conflict"));
    const conflict = await request(h.app).post("/api/feedback").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("Content-Type", "application/json").send(submission);
    expect(conflict.status).toBe(409);
    h.submit.mockRejectedValueOnce(new FeedbackStoreError("rate_limited"));
    const limited = await request(h.app).post("/api/feedback").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("Content-Type", "application/json").send(submission);
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeTruthy();
  });
});

describe("feedback admin routes", () => {
  it("answers 401 signed out and 403 for a non-admin with a denied audit event", async () => {
    const guest = harness({ identity: null });
    expect((await request(guest.app).get("/api/admin/feedback")).status).toBe(401);
    const memberH = harness({ identity: member });
    const forbidden = await request(memberH.app).get("/api/admin/feedback").set("X-Feedback-Request-Id", requestId);
    expect(forbidden.status).toBe(403);
    expect(memberH.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "admin.feedback_denied", outcome: "denied" }));
    expect(memberH.list).not.toHaveBeenCalled();
  });

  it("lists feedback for an admin and parses the query strictly", async () => {
    const h = harness({ identity: admin });
    const cookie = await cookieFor(h.app);
    const ok = await request(h.app).get("/api/admin/feedback?limit=10").set("Cookie", cookie).set("X-Feedback-Request-Id", requestId);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ items: [], nextCursor: null });
    const bad = await request(h.app).get("/api/admin/feedback?limit=0").set("Cookie", cookie).set("X-Feedback-Request-Id", requestId);
    expect(bad.status).toBe(400);
  });

  it("writes an admin triage status and records the audit event", async () => {
    const h = harness({ identity: admin });
    const cookie = await cookieFor(h.app);
    const res = await request(h.app)
      .post("/api/admin/feedback/9/status")
      .set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("Content-Type", "application/json")
      .send({ clientRequestId: requestId, status: "triaged", adminNote: "Looking into it" });
    expect(res.status).toBe(200);
    expect(h.statusWrite).toHaveBeenCalledTimes(1);
    const actor = h.statusWrite.mock.calls[0]?.[2] as FeedbackActor;
    expect(actor.account?.userId).toBe(1);
    expect(h.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "admin.feedback_status", outcome: "success", resourceId: 9 }));
  });

  it("returns 404 when the feedback does not exist and 400 for a malformed id", async () => {
    const h = harness({ identity: admin });
    const cookie = await cookieFor(h.app);
    h.statusWrite.mockResolvedValueOnce(null);
    const missing = await request(h.app).post("/api/admin/feedback/9/status").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("Content-Type", "application/json").send({ clientRequestId: requestId, status: "triaged" });
    expect(missing.status).toBe(404);
    const malformed = await request(h.app).post("/api/admin/feedback/abc/status").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("Content-Type", "application/json").send({ clientRequestId: requestId, status: "triaged" });
    expect(malformed.status).toBe(400);
  });
});

describe("feedback screenshot upload", () => {
  it("answers 503 when the settlement service is not wired, and 400 for a bad request id", async () => {
    const h = harness();
    const cookie = await cookieFor(h.app);
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const noService = await request(h.app).post("/api/feedback/screenshot").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("X-Feedback-Send-As-User", "false").set("Content-Type", "image/png").send(png);
    expect(noService.status).toBe(503);
    const badId = await request(h.app).post("/api/feedback/screenshot").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", "not-a-uuid").set("Content-Type", "image/png").send(png);
    expect(badId.status).toBe(400);
  });

  it("rejects non-image content types and invalid magic bytes", async () => {
    const upload = vi.fn<FeedbackScreenshotService["upload"]>();
    const adminUrl = vi.fn<FeedbackScreenshotService["adminUrl"]>();
    const h = harness({ screenshotService: { upload, adminUrl } });
    const cookie = await cookieFor(h.app);
    const html = await request(h.app).post("/api/feedback/screenshot").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("Content-Type", "text/html").send("<p>x</p>");
    expect(html.status).toBe(413);
    const invalid = await request(h.app).post("/api/feedback/screenshot").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("Content-Type", "image/png").send(Buffer.from([1, 2, 3, 4]));
    expect(invalid.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("passes a verified image to the settlement service and returns its uploadId", async () => {
    const upload = vi.fn<FeedbackScreenshotService["upload"]>(async () => ({ ok: true as const, uploadId: requestId }));
    const h = harness({ screenshotService: { upload, adminUrl: async () => null } });
    const cookie = await cookieFor(h.app);
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const res = await request(h.app).post("/api/feedback/screenshot").set("Cookie", cookie).set("sec-fetch-site", "same-origin").set("X-Feedback-Request-Id", requestId).set("X-Feedback-Send-As-User", "false").set("Content-Type", "image/png").send(png);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ uploadId: requestId });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("returns 404 for a feedback screenshot that does not exist", async () => {
    const h = harness({ identity: admin, screenshotService: { upload: vi.fn(), adminUrl: async () => null } });
    const cookie = await cookieFor(h.app);
    const res = await request(h.app).get("/api/admin/feedback/3/screenshot").set("Cookie", cookie).set("X-Feedback-Request-Id", requestId);
    expect(res.status).toBe(404);
  });
});
