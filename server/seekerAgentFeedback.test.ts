// AGENT-ACT-feedback (D-443 (2), D-981): an agent acting for a person sends the person's own
// product feedback through the same feedback store, strict submission schema, 20-per-day cap,
// verified-account vs anonymous choice and idempotent clientRequestId replay the person's own
// Give Feedback modal uses. Sending needs the existing `send` scope. Every call records one audit
// event whose detail names only the public reference (submit) and never the description, steps,
// diagnostics, contact email or screenshot.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
} from "../shared/seekerAgents";
import {
  feedbackScreenshotUploadResultSchema,
  feedbackSubmissionResultSchema,
  type FeedbackScreenshotUploadRequest,
  type FeedbackSubmission,
} from "../shared/feedback";
import { agentFeedbackActorDigest } from "./feedbackSession";
import { FeedbackStoreError, type FeedbackActor } from "./feedbackStoreTypes";
import type { FeedbackUploadResult } from "./feedbackRouteDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const SECRET = "agent-feedback-test-secret";
const REQUEST_ID = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137]);
const BODY: FeedbackSubmission = {
  clientRequestId: REQUEST_ID,
  feedbackType: "bug_report",
  description: "The Send button did nothing on /ask.",
  stepsToReproduce: "Open /ask, fill the form, press Send.",
  sendAsUser: true,
  diagnostics: { pathname: "/ask", viewport: { width: 390, height: 844 }, online: true, releaseSha: "abcdef1", errors: [] },
};
const ANON_BODY: FeedbackSubmission = { ...BODY, clientRequestId: "0f8f790f-e3cb-54e5-b9b8-a35a2f152949", sendAsUser: false, feedbackType: "general_feedback", stepsToReproduce: undefined };
const ACCOUNT = { userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" };
const UNAVAILABLE = "Feedback is unavailable right now. Please try again.";
const SCREENSHOT_UNAVAILABLE = "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later.";
const BAD_SCREENSHOT = "That screenshot could not be verified as a PNG, JPEG, or WebP image.";
const BAD_UPLOAD = "Upload a PNG, JPEG or WebP screenshot up to 5 MB.";
const NO_REQUEST = "Start a feedback submission before uploading a screenshot.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  submit: ReturnType<typeof vi.fn>;
  upload: ReturnType<typeof vi.fn>;
  account: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  feedbackEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  feedbackDep?: false;
  account?: typeof ACCOUNT | null;
  submitError?: unknown;
  uploadResult?: FeedbackUploadResult;
  screenshots?: false;
} = {}): Harness {
  const events: Harness["events"] = [];
  const records = new Map<string, { hash: string; publicRef: string }>();
  const submit = vi.fn(async (input: FeedbackSubmission, actor: FeedbackActor, _now: Date) => {
    if (options.submitError) throw options.submitError;
    if (input.sendAsUser && !actor.account?.verifiedEmail) throw new FeedbackStoreError("identity_required");
    const key = input.clientRequestId.toLowerCase();
    const hash = JSON.stringify({ ...input, clientRequestId: key });
    const existing = records.get(key);
    if (existing) {
      if (existing.hash !== hash) throw new FeedbackStoreError("conflict");
      return { ok: true as const, publicRef: existing.publicRef };
    }
    const publicRef = `FB-${records.size + 1}`;
    records.set(key, { hash, publicRef });
    return { ok: true as const, publicRef };
  });
  const upload = vi.fn(async (_input: FeedbackScreenshotUploadRequest, _bytes: Uint8Array, _mimeType: string, _actor: FeedbackActor, _now: Date): Promise<FeedbackUploadResult> => {
    return options.uploadResult ?? { ok: true, uploadId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" };
  });
  const account = vi.fn(async (_userId: number) => ("account" in options ? options.account : ACCOUNT));
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ canSend: true })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.feedbackDep === false ? {} : {
      feedback: {
        enabled: () => options.feedbackEnabled ?? true,
        account: account as unknown as NonNullable<SeekerAgentRouteDeps["feedback"]>["account"],
        submit: submit as unknown as NonNullable<SeekerAgentRouteDeps["feedback"]>["submit"],
        ...(options.screenshots === false ? {} : {
          screenshots: {
            upload: upload as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["feedback"]>["screenshots"]>["upload"],
            adminUrl: async () => null,
          },
        }),
      },
    }),
  });
  return { app, events, submit, upload, account, findGrantByKeyHash };
}

beforeEach(() => { vi.stubEnv("JWT_SECRET", SECRET); });
afterEach(() => {
  resetAgentCallWindowsForTest();
  vi.unstubAllEnvs();
});

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const submitRequest = (app: express.Express, body: unknown = BODY) =>
  auth(request(app).post("/api/agent/v1/feedback")).send(body);
const screenshotRequest = (app: express.Express, bytes: Buffer = PNG, headers: Record<string, string> = {
  "Content-Type": "image/png",
  "X-Feedback-Request-Id": REQUEST_ID,
  "X-Feedback-Send-As-User": "true",
}) => {
  const req = auth(request(app).post("/api/agent/v1/feedback/screenshot"));
  for (const [name, value] of Object.entries(headers)) req.set(name, value);
  return req.send(bytes);
};

describe("agent feedback switches and unavailable store (D-443 (2), D-981)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await submitRequest(off.app)).status).toBe(404);
    expect((await screenshotRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.submit).not.toHaveBeenCalled();
    expect(off.upload).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while the feedback switch is off, before identity, parse or store work", async () => {
    const off = makeApp({ feedbackEnabled: false });
    const submit = await submitRequest(off.app, {});
    expect(submit.status).toBe(404);
    expect(submit.body).toEqual({ error: "Not found", code: "not_found"});
    const shot = await screenshotRequest(off.app, Buffer.from("not an image"));
    expect(shot.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.submit).not.toHaveBeenCalled();
    expect(off.upload).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the fallback when the dep is not wired", async () => {
    const app = makeApp({ feedbackDep: false });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "feedback_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "failure", userId: 7, grantId: 1,
    }));
  });

  it("answers 503 when the screenshot service is not wired", async () => {
    const app = makeApp({ screenshots: false });
    const res = await screenshotRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: SCREENSHOT_UNAVAILABLE, code: "feedback_screenshot_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_screenshot", outcome: "failure", userId: 7, grantId: 1,
    }));
  });
});

describe("POST /api/agent/v1/feedback (D-443 (2), D-981)", () => {
  it("submits as the grant owner with the validated input and answers 201 { ok: true, publicRef }", async () => {
    const app = makeApp();
    const res = await submitRequest(app.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(feedbackSubmissionResultSchema.parse(res.body)).toEqual({ ok: true, publicRef: "FB-1" });
    expect(app.submit).toHaveBeenCalledTimes(1);
    const [input, actor, now] = app.submit.mock.calls[0] as [FeedbackSubmission, FeedbackActor, Date];
    expect(input).toEqual(BODY);
    expect(actor.account).toEqual(ACCOUNT);
    expect(actor.actorDigest).toBe(agentFeedbackActorDigest(1, REQUEST_ID, { secret: process.env.JWT_SECRET }));
    expect(now).toEqual(NOW);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "success", userId: 7, grantId: 1, detail: "feedback FB-1",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Send button|Open \/ask|member@example\.test|abcdef1/);
  });

  it("submits anonymous feedback with the same grant actor digest", async () => {
    const app = makeApp();
    const res = await submitRequest(app.app, ANON_BODY);
    expect(res.status).toBe(201);
    const [input, actor] = app.submit.mock.calls[0] as [FeedbackSubmission, FeedbackActor];
    expect(input.sendAsUser).toBe(false);
    expect(actor.account).toEqual(ACCOUNT);
    expect(actor.actorDigest).toBe(agentFeedbackActorDigest(1, ANON_BODY.clientRequestId, { secret: process.env.JWT_SECRET }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.feedbackScope, code: "feedback_scope"});
    expect(app.submit).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "denied", detail: AGENT_ERROR.feedbackScope,
    }));
  });

  it("answers 401 for a missing, unknown, revoked or expired key and never calls the store", async () => {
    const unknown = makeApp({ grant: undefined });
    expect((await submitRequest(unknown.app)).status).toBe(401);
    expect(unknown.submit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const noAuth = makeApp();
    expect((await request(noAuth.app).post("/api/agent/v1/feedback").send(BODY)).status).toBe(401);
    expect(noAuth.submit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await submitRequest(revoked.app)).status).toBe(401);
    expect(revoked.submit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await submitRequest(expired.app)).status).toBe(401);
    expect(expired.submit).not.toHaveBeenCalled();
  });

  it("refuses a paused grant and an over-cap grant as the existing routes do", async () => {
    const paused = makeApp({ paused: true });
    expect((await submitRequest(paused.app)).status).toBe(403);
    expect(paused.submit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      const body = { ...BODY, clientRequestId: `f8f790fe-3cb5-4e53-9b8a-${String(i).padStart(12, "0")}` };
      expect((await submitRequest(capped.app, body)).status).toBe(201);
    }
    const over = await submitRequest(capped.app, { ...BODY, clientRequestId: "f8f790fe-3cb5-4e53-9b8a-999999999999" });
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 400 with the schema's first plain issue message for invalid bodies and never calls the store", async () => {
    const app = makeApp();
    const cases: Array<[unknown, string]> = [
      [{ ...BODY, feedbackType: "other" }, "Invalid option"],
      [{ ...BODY, description: "" }, "Use 1–4000 Unicode characters"],
      [{ ...BODY, description: "<script>alert(1)</script>" }, "Use plain text without HTML or control characters"],
      [{ ...BODY, feedbackType: "feature_request", stepsToReproduce: "steps" }, "Steps apply only to Bug Report"],
      [{ ...BODY, contactEmail: "visitor@example.test" }, "Account contact comes from the verified session"],
      [{ ...BODY, extra: true }, "Unrecognized key"],
      [{ ...BODY, clientRequestId: "not-a-uuid" }, "Invalid UUID"],
    ];
    for (const [body, message] of cases) {
      const res = await submitRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain(message);
    }
    expect(app.submit).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "denied", detail: "invalid input",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/script|visitor@example\.test|steps/);
  });

  it("answers 401 identity_required when sendAsUser is true and the grant owner has no verified email", async () => {
    const app = makeApp({ account: { userId: 7, canonicalPersonId: 17, verifiedEmail: null } });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in with a verified email to send feedback as your account, or untick that option.", code: "identity_required"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "denied", detail: "identity_required",
    }));
  });

  it("replays an exact retry to the same publicRef and answers 409 for changed content under the same id", async () => {
    const app = makeApp();
    const first = await submitRequest(app.app);
    const second = await submitRequest(app.app);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.publicRef).toBe(first.body.publicRef);
    const changed = await submitRequest(app.app, { ...BODY, description: "A different description." });
    expect(changed.status).toBe(409);
    expect(changed.body).toEqual({ error: "That feedback request was already used for different content. Start a new submission.", code: "conflict"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "denied", detail: "conflict",
    }));
  });

  it("answers 429 with Retry-After 60 when the store rate limit is reached", async () => {
    const app = makeApp({ submitError: new FeedbackStoreError("rate_limited") });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.body).toEqual({ error: "You have sent a lot of feedback today. Try again later.", code: "rate_limited"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "denied", detail: "rate_limited",
    }));
  });

  it("answers 503 with a plain fallback on a store failure and records a failure", async () => {
    const app = makeApp({ submitError: new Error("Database unavailable") });
    const res = await submitRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "feedback_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_submit", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Send button|member@example\.test/);
  });
});

describe("POST /api/agent/v1/feedback/screenshot (D-443 (2), D-981)", () => {
  it("uploads a validated PNG bound to the same grant actor digest and answers 201 { uploadId }", async () => {
    const app = makeApp();
    const res = await screenshotRequest(app.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(feedbackScreenshotUploadResultSchema.parse(res.body)).toEqual({ uploadId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" });
    expect(app.upload).toHaveBeenCalledTimes(1);
    const [input, bytes, mimeType, actor, now] = app.upload.mock.calls[0] as [FeedbackScreenshotUploadRequest, Uint8Array, string, FeedbackActor, Date];
    expect(input).toEqual({ clientRequestId: REQUEST_ID, sendAsUser: true });
    expect(Buffer.from(bytes)).toEqual(PNG);
    expect(mimeType).toBe("image/png");
    expect(actor.account).toEqual(ACCOUNT);
    expect(actor.actorDigest).toBe(agentFeedbackActorDigest(1, REQUEST_ID, { secret: process.env.JWT_SECRET }));
    expect(now).toEqual(NOW);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_screenshot", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/image\/png|a1b2c3d4|member@example\.test/);
  });

  it("refuses a grant without the send scope with 403 and never calls the upload service", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await screenshotRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.feedbackScope, code: "feedback_scope"});
    expect(app.upload).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_screenshot", outcome: "denied", detail: AGENT_ERROR.feedbackScope,
    }));
  });

  it("answers 400 when the request id header is missing or invalid", async () => {
    const app = makeApp();
    const missing = await screenshotRequest(app.app, PNG, { "Content-Type": "image/png", "X-Feedback-Send-As-User": "true" });
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ error: NO_REQUEST, code: "feedback_screenshot_request_required"});
    const invalid = await screenshotRequest(app.app, PNG, { "Content-Type": "image/png", "X-Feedback-Request-Id": "not-a-uuid" });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: NO_REQUEST, code: "feedback_screenshot_request_required" });
    expect(app.upload).not.toHaveBeenCalled();
  });

  it("answers 413 for a non-image content type or empty body and 400 for a bad magic byte", async () => {
    const app = makeApp();
    const text = await screenshotRequest(app.app, Buffer.from("hello"), { "Content-Type": "text/plain", "X-Feedback-Request-Id": REQUEST_ID });
    expect(text.status).toBe(413);
    expect(text.body).toEqual({ error: BAD_UPLOAD, code: "feedback_screenshot_size"});
    const empty = await screenshotRequest(app.app, Buffer.alloc(0), { "Content-Type": "image/png", "X-Feedback-Request-Id": REQUEST_ID });
    expect(empty.status).toBe(413);
    expect(empty.body).toEqual({ error: BAD_UPLOAD, code: "feedback_screenshot_size" });
    const bad = await screenshotRequest(app.app, Buffer.from("not a png at all"), { "Content-Type": "image/png", "X-Feedback-Request-Id": REQUEST_ID });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: BAD_SCREENSHOT, code: "feedback_screenshot_invalid" });
    expect(app.upload).not.toHaveBeenCalled();
  });

  it("answers 400 for a MIME mismatch between the header and the image bytes", async () => {
    const app = makeApp();
    const res = await screenshotRequest(app.app, PNG, { "Content-Type": "image/jpeg", "X-Feedback-Request-Id": REQUEST_ID });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: BAD_SCREENSHOT, code: "feedback_screenshot_invalid"});
    expect(app.upload).not.toHaveBeenCalled();
  });

  it("passes the upload service's own refusal status and message through", async () => {
    const app = makeApp({ uploadResult: { ok: false, status: 503, error: SCREENSHOT_UNAVAILABLE } });
    const res = await screenshotRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: SCREENSHOT_UNAVAILABLE, code: "feedback_screenshot_upload_failed"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.feedback_screenshot", outcome: "failure", userId: 7, grantId: 1,
    }));
  });

  it("answers 401 for a missing key and never calls the upload service", async () => {
    const app = makeApp();
    const res = await request(app.app).post("/api/agent/v1/feedback/screenshot")
      .set("Content-Type", "image/png").set("X-Feedback-Request-Id", REQUEST_ID).send(PNG);
    expect(res.status).toBe(401);
    expect(app.upload).not.toHaveBeenCalled();
  });
});
