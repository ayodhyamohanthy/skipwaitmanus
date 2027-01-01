import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  feedbackSessionResultSchema, feedbackScreenshotUploadRequestSchema,
  type FeedbackSessionResult,
} from "@shared/feedback";
import { getSessionCookieOptions } from "./_core/cookies";

const COOKIE_NAME = "skipwait_feedback_session";
// Essential retry transport only: seven days, fixed at issuance and never renewed.
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DATE_MS = 8_640_000_000_000_000;
const COOKIE_DOMAIN = "skipwait.feedback.session.v1";
const ACTOR_DOMAIN = "skipwait.feedback.actor.v1";
const AGENT_ACTOR_DOMAIN = "skipwait.feedback.agent.v1";
const errorStatuses = {
  feedback_session_required: 428,
  feedback_session_unavailable: 503,
  invalid_feedback_request_id: 400,
} as const;
export type FeedbackSessionErrorCode = keyof typeof errorStatuses;
export class FeedbackSessionError extends Error {
  readonly status: (typeof errorStatuses)[FeedbackSessionErrorCode];
  constructor(readonly code: FeedbackSessionErrorCode) {
    super(code);
    this.name = "FeedbackSessionError";
    this.status = errorStatuses[code];
  }
}
export interface FeedbackSessionOptions {
  readonly secret?: string;
  /** UTC application clock in integer milliseconds; defaults to Date.now. */
  readonly now?: () => number;
}
interface SessionContext { readonly secret: string; readonly now: number }
const secretSchema = z.string().refine(value => value.trim().length > 0);
const clockSchema = z.number().int().min(0).max(MAX_DATE_MS - LIFETIME_MS);
const timestampSchema = z.string().regex(/^(0|[1-9]\d{0,15})$/).transform(Number)
  .pipe(z.number().int().min(0).max(MAX_DATE_MS));
const tokenSchema = z.tuple([
  z.literal("v1"),
  z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  timestampSchema, timestampSchema, z.string().regex(/^[a-f0-9]{64}$/),
]);
function context(options: FeedbackSessionOptions): SessionContext {
  const secret = secretSchema.safeParse(options.secret ?? process.env.JWT_SECRET);
  const now = clockSchema.safeParse((options.now ?? Date.now)());
  if (!secret.success || !now.success) throw new FeedbackSessionError("feedback_session_unavailable");
  return { secret: secret.data, now: now.data };
}
function mac(secret: string, domain: string, payload: string): Buffer {
  const key = createHmac("sha256", secret).update(domain).digest();
  return createHmac("sha256", key).update(payload).digest();
}
function acknowledgedNonce(req: Request, session: SessionContext): string | null {
  const header = z.string().max(16_384).safeParse(req.headers.cookie ?? "");
  if (!header.success) throw new FeedbackSessionError("feedback_session_required");
  // cookie.parse picks the first duplicate. Refuse ambiguity before using it.
  const matches = header.data.split(";").filter(part => part.split("=", 1)[0]?.trim() === COOKIE_NAME);
  if (matches.length > 1) throw new FeedbackSessionError("feedback_session_required");
  if (matches.length === 0) return null;
  const cookie = z.string().max(200).safeParse(parseCookieHeader(header.data)[COOKIE_NAME]);
  if (!cookie.success) return null;
  const token = tokenSchema.safeParse(cookie.data.split("."));
  if (!token.success) return null;
  const [version, nonce, issuedAt, expiresAt, signature] = token.data;
  const payload = `${version}.${nonce}.${issuedAt}.${expiresAt}`;
  if (!timingSafeEqual(mac(session.secret, COOKIE_DOMAIN, payload), Buffer.from(signature, "hex"))) return null;
  if (issuedAt > session.now || expiresAt <= session.now || expiresAt - issuedAt !== LIFETIME_MS ||
      expiresAt > session.now + LIFETIME_MS) return null;
  return nonce;
}
/** Call only from the enabled bootstrap/admin-list route, after any required authorization. */
export function ensureFeedbackSession(
  req: Request, res: Response, options: FeedbackSessionOptions = {},
): FeedbackSessionResult {
  const session = context(options);
  const existing = acknowledgedNonce(req, session);
  if (existing === null) {
    const expiresAt = session.now + LIFETIME_MS;
    const payload = `v1.${randomUUID()}.${session.now}.${expiresAt}`;
    const cookieOptions = getSessionCookieOptions(req);
    res.cookie(COOKIE_NAME, `${payload}.${mac(session.secret, COOKIE_DOMAIN, payload).toString("hex")}`, {
      ...cookieOptions, path: "/api", secure: cookieOptions.secure || process.env.NODE_ENV === "production",
      // Absolute expiry also preserves the injected clock; Express recalculates maxAge from its own clock.
      expires: new Date(expiresAt),
    });
  }
  res.set("Cache-Control", "private, no-store");
  return feedbackSessionResultSchema.parse({ ok: true });
}
/** Require the browser's already-acknowledged nonce before any mutation/DB/R2 work. */
export function feedbackActorDigest(
  req: Request, clientRequestId: string, options: FeedbackSessionOptions = {},
): string {
  const session = context(options);
  const nonce = acknowledgedNonce(req, session);
  if (nonce === null) throw new FeedbackSessionError("feedback_session_required");
  const requestId = feedbackScreenshotUploadRequestSchema.shape.clientRequestId.safeParse(clientRequestId);
  if (!requestId.success) throw new FeedbackSessionError("invalid_feedback_request_id");
  // A request-specific pseudonym: no account/person/email/IP/session-auth input or common stored browser digest.
  return mac(session.secret, ACTOR_DOMAIN, `${nonce}:${requestId.data}`).toString("hex");
}

const grantIdSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/**
 * D-443 (2), D-981 (AGENT-ACT-feedback): the agent feedback actor digest is bound to the grant
 * and the request id, domain-separated from the browser nonce digest. Deterministic per grant and
 * request id, so an exact retry replays the same feedback and different content under the same
 * request id conflicts exactly as the person's own route does. Never reads a browser nonce.
 */
export function agentFeedbackActorDigest(
  grantId: number, clientRequestId: string, options: FeedbackSessionOptions = {},
): string {
  const session = context(options);
  const grant = grantIdSchema.safeParse(grantId);
  if (!grant.success) throw new FeedbackSessionError("invalid_feedback_request_id");
  const requestId = feedbackScreenshotUploadRequestSchema.shape.clientRequestId.safeParse(clientRequestId);
  if (!requestId.success) throw new FeedbackSessionError("invalid_feedback_request_id");
  return mac(session.secret, AGENT_ACTOR_DOMAIN, `${grant.data}:${requestId.data}`).toString("hex");
}
