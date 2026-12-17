// D-057-referrer-continuity.routes (packet steps 2 and 8): transport guards for the private account route
// group. Nothing here resolves a person or a session: that is server-selected in referrerContinuitySource.
import type { Request, Response } from "express";
import { ZodError } from "zod";
import {
  continuityRefusalHttpStatus, continuityRefusalResponseSchema, type ContinuityRefusal, type ContinuityRefusalResponse,
} from "../shared/referrerContinuity";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import type { DevIdentity } from "./_core/devAuth";
import { consumeDurableLimits, durableLimiterKey, type DurableLimit, type DurableLimitStore } from "./_core/durableRateLimit";
import { STEP_UP_MAX_AGE_SECONDS, assertFreshInteractiveSession } from "./_core/sessionStepUp";
import { LinkProofError } from "./_core/workosLinkProof";
import { ContinuityOwnershipError } from "./identityEmailOwnership";
import { OtpLockedError } from "./otpPolicy";
import { ContinuityStorageError } from "./referrerContinuityRows";
import { ContinuityRefusalError } from "./referrerContinuityState";
import { captureServerError } from "./sentry";

/** Refusals with a missing retry hint use the longest per-person window (one hour). */
export const CONTINUITY_RATE_LIMIT_DEFAULT_SECONDS = 60 * 60;
const HOUR_MS = 3_600_000;
const LIMIT_PREFIX = { personal: "cl-p", employment: "cl-e", gap: "cl-g" } as const;

export type ContinuityStartScope = keyof typeof LIMIT_PREFIX;
export type ContinuityStartLimitInput = {
  scope: ContinuityStartScope;
  personId: number;
  ip: string;
  email?: string;
  now?: number;
};
export type ContinuityStartLimitOutcome = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

/** Every new route answers private no-store: state, results and refusals must never be cached. */
export function continuityNoStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

/** The same login-CSRF posture as the public password POSTs: JSON and the request's own origin. */
export function isTrustedContinuityPost(req: Request): boolean {
  return isTrustedAuthPost(req);
}

function retrySecondsOf(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function withRetryAfter(error: ContinuityRefusalError): error is ContinuityRefusalError & { retryAfterSeconds: number | null } {
  return "retryAfterSeconds" in error;
}

export function continuityRefusalBody(code: ContinuityRefusal, retryAfterSeconds: number | null = null): ContinuityRefusalResponse {
  const retry = code === "rate_limited" ? (retrySecondsOf(retryAfterSeconds) ?? CONTINUITY_RATE_LIMIT_DEFAULT_SECONDS) : null;
  return continuityRefusalResponseSchema.parse({ version: 1, code, retryAfterSeconds: retry });
}

/** One closed refusal shape and status for every route (shared continuityRefusalHttpStatus). */
export function sendContinuityRefusal(res: Response, code: ContinuityRefusal, retryAfterSeconds: number | null = null): void {
  const body = continuityRefusalBody(code, retryAfterSeconds);
  if (body.retryAfterSeconds !== null) res.set("Retry-After", String(body.retryAfterSeconds));
  res.status(continuityRefusalHttpStatus[code]).json(body);
}

export function sendContinuitySignedOut(res: Response): void {
  res.status(401).json({ error: "Sign in to continue" });
}

/** Signed-in interactive freshness: the same 15-minute rule and helper the money-card step-up uses. */
export function assertFreshContinuitySession(identity: DevIdentity, now: Date): void {
  const check = assertFreshInteractiveSession(identity, STEP_UP_MAX_AGE_SECONDS, Math.floor(now.getTime() / 1000));
  if (!check.fresh) throw new ContinuityRefusalError("reauth_required");
}

function refusalOf(error: unknown): { code: ContinuityRefusal; retryAfterSeconds: number | null } | null {
  if (error instanceof ContinuityRefusalError) {
    const retry = withRetryAfter(error) ? retrySecondsOf(error.retryAfterSeconds) : null;
    return { code: error.code, retryAfterSeconds: retry };
  }
  if (error instanceof LinkProofError) return { code: error.code, retryAfterSeconds: retrySecondsOf(error.retryAfterSeconds) };
  if (error instanceof ContinuityOwnershipError) return { code: error.code, retryAfterSeconds: null };
  if (error instanceof OtpLockedError) return { code: "rate_limited", retryAfterSeconds: retrySecondsOf(error.retryAfterSeconds) };
  if (error instanceof ZodError) return { code: "proof_invalid", retryAfterSeconds: null };
  return null;
}

/**
 * Closed refusal or a sanitized provider/storage failure. Diagnostics carry the fixed error code, route,
 * stage and error type only: never a token, address, raw body, query or provider payload.
 */
export function reportContinuityFailure(
  res: Response,
  error: unknown,
  context: { route: string; stage?: string },
  capture: (error: unknown, context?: Record<string, unknown>) => void = captureServerError,
): void {
  const refusal = refusalOf(error);
  if (refusal) return sendContinuityRefusal(res, refusal.code, refusal.retryAfterSeconds);
  const storage = error instanceof ContinuityStorageError;
  try {
    capture(new Error(storage ? "REFERRER_CONTINUITY_STORAGE_FAILURE" : "REFERRER_CONTINUITY_FAILURE"), {
      area: "referrer_continuity", route: context.route, stage: context.stage ?? "request",
      errorType: error instanceof Error ? error.name : "unknown",
    });
  } catch { /* a diagnostic failure never changes the answer */ }
  sendContinuityRefusal(res, "provider_unavailable");
}

/** Durable per-person, per-address and per-IP admission, consumed before any mail or provider work. */
export function continuityStartLimits(input: ContinuityStartLimitInput): DurableLimit[] {
  const prefix = LIMIT_PREFIX[input.scope];
  const limits: DurableLimit[] = [{ key: durableLimiterKey(`${prefix}-person`, String(input.personId)), windowMs: HOUR_MS, limit: 10 }];
  const ip = input.ip.trim();
  if (ip && ip !== "unknown") limits.unshift({ key: durableLimiterKey(`${prefix}-ip`, ip), windowMs: HOUR_MS, limit: 20 });
  if (input.email) limits.push({ key: durableLimiterKey(`${prefix}-email`, input.email), windowMs: HOUR_MS, limit: 5 });
  return limits;
}

export async function consumeContinuityStartLimits(
  input: ContinuityStartLimitInput,
  options: { store?: DurableLimitStore | null; now?: number } = {},
): Promise<ContinuityStartLimitOutcome> {
  const result = await consumeDurableLimits(continuityStartLimits(input), { store: options.store, now: input.now ?? options.now ?? Date.now() });
  if (result.allowed) return { allowed: true };
  if (result.reason === "rate_limited") return { allowed: false, retryAfterSeconds: result.retryAfterSeconds };
  throw new ContinuityRefusalError("provider_unavailable");
}
