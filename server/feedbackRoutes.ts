// FEEDBACK-api (D-472): Give Feedback submission, private screenshot upload and admin triage.
// Every route answers 404 before any auth, parse or storage work while GIVE_FEEDBACK_ENABLED is false.
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import {
  GIVE_FEEDBACK_ENABLED, feedbackAdminListQuerySchema, feedbackAdminStatusSchema,
  feedbackAdminScreenshotResultSchema, feedbackScreenshotUploadRequestSchema,
  feedbackScreenshotUploadResultSchema, feedbackSubmissionSchema, validateFeedbackScreenshot,
  type FeedbackAdminListQuery, type FeedbackAdminStatus, type FeedbackScreenshotUploadRequest, type FeedbackSubmission,
} from "../shared/feedback";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { requestIp } from "./_core/passwordLimits";
import { jsonBodyError } from "./bodyErrors";
import { setRetryAfter } from "./retryAfter";
import { ensureFeedbackSession, FeedbackSessionError } from "./feedbackSession";
import { feedbackActorFor, isFeedbackAdmin } from "./feedbackIdentity";
import { createFeedbackRateLimiter, type FeedbackRateLimiter } from "./feedbackRateLimit";
import { FeedbackStoreError, type FeedbackActor } from "./feedbackStoreTypes";
import type { FeedbackRouteDeps } from "./feedbackRouteDeps";

const JSON_BODY_LIMIT = 64 * 1024;
const MAX_SCREENSHOT_BYTES = 5_242_880;
const NOT_FOUND = { error: "Not found" };
const STORE_STATUS: Readonly<Record<string, number>> = {
  invalid_submission: 400, identity_required: 401, account_unavailable: 403,
  conflict: 409, rate_limited: 429, invalid_screenshot: 400, storage_unavailable: 503,
};
const STORE_ERROR: Readonly<Record<string, string>> = {
  invalid_submission: "Check your feedback and try again.",
  identity_required: "Sign in with a verified email to send feedback as your account, or untick that option.",
  account_unavailable: "Your account is not available for feedback right now.",
  conflict: "That feedback request was already used for different content. Start a new submission.",
  rate_limited: "You have sent a lot of feedback today. Try again later.",
  invalid_screenshot: "That screenshot could not be used. Remove it and submit again.",
  storage_unavailable: "Feedback is unavailable right now. Please try again.",
};
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const parsedQuerySchema = z.strictObject({
  limit: feedbackAdminListQuerySchema.shape.limit,
  cursor: feedbackAdminListQuerySchema.shape.cursor,
  status: feedbackAdminListQuerySchema.shape.status,
  feedbackType: feedbackAdminListQuerySchema.shape.feedbackType,
});

function storeError(res: Response, error: FeedbackStoreError): void {
  if (error.code === "rate_limited") setRetryAfter(res, 60);
  res.status(STORE_STATUS[error.code] ?? 503).json({ error: STORE_ERROR[error.code] ?? STORE_ERROR.storage_unavailable });
}

function parseQuery(raw: Request["query"]): FeedbackAdminListQuery | null {
  const canonical = (value: unknown) => value === undefined ? undefined : typeof value === "string" ? value : "";
  const candidate = { limit: canonical(raw.limit), cursor: canonical(raw.cursor), status: canonical(raw.status), feedbackType: canonical(raw.feedbackType) };
  const parsed = parsedQuerySchema.safeParse(Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined)));
  return parsed.success ? parsed.data : null;
}

/** Copy the uploaded image bytes from a bounded binary or multipart request. */
async function readScreenshotBytes(req: Request): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const contentType = String(req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (IMAGE_TYPES.has(contentType)) {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > MAX_SCREENSHOT_BYTES) return null;
    return { bytes: new Uint8Array(req.body), mimeType: contentType };
  }
  return null;
}

/**
 * Off-switch gate for the global parser stack: while disabled, every feedback path answers
 * 404 before any JSON parse, auth, session or storage work (D-472 §3.1).
 */
export const feedbackOffSwitchGate: import("express").RequestHandler = (req, res, next) => {
  if (GIVE_FEEDBACK_ENABLED) { next(); return; }
  const isFeedback = /^\/api\/feedback(?:\/|$)/.test(req.path) || /^\/api\/admin\/feedback(?:\/|$)/.test(req.path);
  if (!isFeedback) { next(); return; }
  res.set("Cache-Control", "private, no-store");
  res.status(404).json(NOT_FOUND);
};

/** Same-origin guard for binary uploads: Origin or Sec-Fetch-Site, without requiring JSON. */
function isSameOriginUpload(req: Request): boolean {
  const origin = req.header("origin");
  if (origin) {
    let presented: string;
    try { presented = new URL(origin).origin; } catch { return false; }
    const allowed = new Set<string>([`${req.protocol}://${req.get("host") ?? ""}`]);
    for (const raw of [process.env.PUBLIC_BASE_URL, process.env.WORKOS_REDIRECT_URI]) {
      if (!raw) continue;
      try { allowed.add(new URL(raw).origin); } catch { /* ignore malformed config */ }
    }
    return allowed.has(presented);
  }
  return req.header("sec-fetch-site") === "same-origin";
}

export function registerFeedbackRoutes(app: Express, deps: FeedbackRouteDeps): void {
  const enabled = deps.enabled ?? (() => GIVE_FEEDBACK_ENABLED);
  const now = () => (deps.now ?? (() => new Date()))();
  const session = deps.session;
  const submissionLimiter: FeedbackRateLimiter = deps.rateLimiter ?? createFeedbackRateLimiter();
  const adminLimiter: FeedbackRateLimiter = deps.rateLimiter ?? createFeedbackRateLimiter({ limit: 120 });
  const uploadLimiter: FeedbackRateLimiter = deps.rateLimiter ?? createFeedbackRateLimiter({ limit: 20 });

  const gate = (_req: Request, res: Response, next: () => void) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) { res.status(404).json(NOT_FOUND); return; }
    next();
  };
  /** Explicit route-level rate-limit middleware (CodeQL sees the limiter on the handler chain). */
  const limited = (limiter: FeedbackRateLimiter, message: string) => (req: Request, res: Response, next: () => void) => {
    const wait = limiter.check(requestIp(req));
    if (wait !== null) { setRetryAfter(res, Math.ceil(wait / 1000)); res.status(429).json({ error: message }); return; }
    next();
  };
  const record = (entry: Parameters<NonNullable<FeedbackRouteDeps["recordActivity"]>>[0]) => {
    try { void Promise.resolve(deps.recordActivity?.(entry)).catch(() => undefined); } catch { /* auditing never breaks the response */ }
  };

  // The browser acknowledges the HttpOnly retry nonce before any mutation. Gated with the rest.
  app.get("/api/feedback/session", gate, (req, res) => {
    try { res.json(ensureFeedbackSession(req, res, session)); }
    catch (error) { sessionError(res, error); }
  });

  app.post("/api/feedback", gate, limited(submissionLimiter, "Too many feedback submissions from this connection. Try again later."), (req, res, next) => {
    if (!isTrustedAuthPost(req)) { res.status(403).json({ error: "Use SkipWait to send feedback." }); return; }
    next();
  }, (req, res, next) => {
    express.json({ limit: JSON_BODY_LIMIT })(req, res, error => {
      if (error) { const failure = jsonBodyError(error); res.status(failure.status).json(failure.body); return; }
      next();
    });
  }, (req, res) => {
    void (async () => {
      try {
        const parsed = feedbackSubmissionSchema.safeParse(req.body);
        if (!parsed.success) { res.status(400).json({ error: STORE_ERROR.invalid_submission }); return; }
        const input: FeedbackSubmission = parsed.data;
        const actor = feedbackActorFor(req, input.clientRequestId, await deps.resolveIdentity(req), session);
        const store = await (deps.getStore ? deps.getStore() : Promise.resolve(null));
        if (!store) { res.status(503).json({ error: STORE_ERROR.storage_unavailable }); return; }
        const result = await store.submit(input, actor, now());
        res.status(201).json(result);
      } catch (error) { failure(res, error); }
    })();
  });

  // Private R2 screenshot upload: one validated image, bound to the acknowledged request/session.
  app.post("/api/feedback/screenshot", gate, limited(uploadLimiter, "Too many screenshot uploads from this connection. Try again later."), (req, res, next) => {
    if (!isSameOriginUpload(req)) { res.status(403).json({ error: "Use SkipWait to upload a screenshot." }); return; }
    next();
  }, express.raw({ type: () => true, limit: MAX_SCREENSHOT_BYTES }), (req, res) => {
    void (async () => {
      try {
        const requestId = feedbackScreenshotUploadRequestSchema.shape.clientRequestId.safeParse(req.header("x-feedback-request-id"));
        const sendAsUser = req.header("x-feedback-send-as-user") === "true";
        if (!requestId.success) { res.status(400).json({ error: "Start a feedback submission before uploading a screenshot." }); return; }
        const metaParsed = feedbackScreenshotUploadRequestSchema.safeParse({ clientRequestId: requestId.data, sendAsUser });
        if (!metaParsed.success) { res.status(400).json({ error: "Check the screenshot upload details and try again." }); return; }
        const images = await readScreenshotBytes(req);
        if (!images) { res.status(413).json({ error: "Upload a PNG, JPEG or WebP screenshot up to 5 MB." }); return; }
        const validation = validateFeedbackScreenshot(images.bytes, images.mimeType);
        if (!validation.ok) { res.status(400).json({ error: "That screenshot could not be verified as a PNG, JPEG, or WebP image." }); return; }
        const actor = feedbackActorFor(req, metaParsed.data.clientRequestId, await deps.resolveIdentity(req), session);
        if (!deps.screenshots) { res.status(503).json({ error: "Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later." }); return; }
        const result = await deps.screenshots.upload(metaParsed.data as FeedbackScreenshotUploadRequest, images.bytes, images.mimeType, actor, now());
        if (!result.ok) { res.status(result.status).json({ error: result.error }); return; }
        res.status(201).json(feedbackScreenshotUploadResultSchema.parse({ uploadId: result.uploadId }));
      } catch (error) { failure(res, error); }
    })();
  });

  const requireAdmin = async (req: Request, res: Response): Promise<FeedbackActor | null> => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) { res.status(401).json({ error: "Sign in to continue." }); return null; }
      if (!isFeedbackAdmin(identity)) {
        record({ actorUserId: identity.account.id, action: "admin.feedback_denied", outcome: "denied", resourceType: "feedback" });
        res.status(403).json({ error: "Administrator access is required." }); return null;
      }
      const requestId = feedbackAdminStatusSchema.shape.clientRequestId.safeParse(req.header("x-feedback-request-id"));
      if (!requestId.success) { res.status(428).json({ error: "Open feedback again before changing it." }); return null; }
      return feedbackActorFor(req, requestId.data, identity, session);
    } catch (error) { failure(res, error); return null; }
  };

  app.get("/api/admin/feedback", gate, limited(adminLimiter, "Too many admin feedback requests. Try again later."), async (req, res) => {
    const actor = await requireAdmin(req, res); if (!actor) return;
    const query = parseQuery(req.query);
    if (!query) { res.status(400).json({ error: "Invalid feedback list query." }); return; }
    try {
      const store = await (deps.getStore ? deps.getStore() : Promise.resolve(null));
      if (!store) { res.status(503).json({ error: STORE_ERROR.storage_unavailable }); return; }
      res.json(await store.list(query));
    } catch (error) { failure(res, error); }
  });

  app.post("/api/admin/feedback/:id/status", gate, limited(adminLimiter, "Too many admin feedback requests. Try again later."), express.json({ limit: JSON_BODY_LIMIT }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) { res.status(400).json({ error: "Invalid feedback reference." }); return; }
    if (!isTrustedAuthPost(req)) { res.status(403).json({ error: "Use SkipWait to update feedback." }); return; }
    const actor = await requireAdmin(req, res); if (!actor) return;
    const parsed = feedbackAdminStatusSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Choose a status and optional note up to 1,000 characters." }); return; }
    try {
      const writer = await (deps.getStatusWriter ? deps.getStatusWriter() : Promise.resolve(null));
      if (!writer) { res.status(503).json({ error: STORE_ERROR.storage_unavailable }); return; }
      const result = await writer.write(id, parsed.data as FeedbackAdminStatus, actor, now());
      if (!result) { res.status(404).json({ error: "That feedback was not found." }); return; }
      record({ actorUserId: actor.account?.userId, action: "admin.feedback_status", outcome: "success", resourceType: "feedback", resourceId: id });
      res.json(result);
    } catch (error) { failure(res, error); }
  });

  app.get("/api/admin/feedback/:id/screenshot", gate, limited(adminLimiter, "Too many admin feedback requests. Try again later."), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) { res.status(400).json({ error: "Invalid feedback reference." }); return; }
    const actor = await requireAdmin(req, res); if (!actor) return;
    try {
      const url = deps.screenshots ? await deps.screenshots.adminUrl(id) : null;
      if (!url) { res.status(404).json({ error: "No screenshot is available for that feedback." }); return; }
      res.json(feedbackAdminScreenshotResultSchema.parse({ url }));
    } catch (error) { failure(res, error); }
  });
}

function sessionError(res: Response, error: unknown): void {
  if (error instanceof FeedbackSessionError) {
    res.status(error.status).json({ error: error.code });
    return;
  }
  res.status(503).json({ error: "Feedback is unavailable right now." });
}

function failure(res: Response, error: unknown): void {
  if (error instanceof FeedbackSessionError) return sessionError(res, error);
  if (error instanceof FeedbackStoreError) return storeError(res, error);
  if (error instanceof z.ZodError) { res.status(400).json({ error: STORE_ERROR.invalid_submission }); return; }
  res.status(503).json({ error: STORE_ERROR.storage_unavailable });
}
