// SHARE-api service helpers (packet §3.2–§3.5, D-507): closed error-to-HTTP mapping, the bounded
// per-IP abuse rail, token-path redaction and the minimal activity DTO → operational row mapping.
// No route, delivery, money, notification or token-recovery logic lives here.
import type { Request } from "express";
import {
  REQUEST_SHARE_PUBLIC_MAX_ENTRIES, REQUEST_SHARE_PUBLIC_PER_MINUTE,
  requestShareActivitySchema, requestShareErrorSchema, requestShareTokenSchema, requestShareUrlSchema,
  type RequestShareActivity, type RequestShareError,
} from "../shared/requestSharing";
import { RequestShareStoreError } from "./requestShareStore";

export type RequestShareHttpFailure = { readonly status: number; readonly body: RequestShareError };

/** Store errors keep their closed code and status. Anything else is a sanitized retryable 503. */
export function requestShareFailure(error: unknown): RequestShareHttpFailure {
  if (error instanceof RequestShareStoreError) {
    return { status: error.status, body: requestShareErrorSchema.parse(error.response) };
  }
  return { status: 503, body: { error: "temporarily_unavailable" } };
}

/** Extract the canonical token from a server-created share URL only; never accepts another host or query. */
export function requestShareTokenFromUrl(url: string): string | undefined {
  if (!requestShareUrlSchema.safeParse(url).success) return undefined;
  const token = url.slice("https://skipwait.me/request-share/".length);
  return requestShareTokenSchema.safeParse(token).success ? token : undefined;
}

export type RequestShareRateLimitResult = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };
export type RequestShareRateLimiter = { check(ip: string): RequestShareRateLimitResult };

/** Bounded transient per-IP rail: 60/minute, at most 5,000 tracked clients, no persisted IP. */
export function createRequestShareRateLimiter(options: {
  limit?: number; windowMs?: number; maxEntries?: number; now?: () => number;
} = {}): RequestShareRateLimiter {
  const limit = options.limit ?? REQUEST_SHARE_PUBLIC_PER_MINUTE;
  const windowMs = options.windowMs ?? 60_000;
  const maxEntries = options.maxEntries ?? REQUEST_SHARE_PUBLIC_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;
  return {
    check(ip) {
      const at = now();
      if (++calls % 100 === 0 || hits.size >= maxEntries) {
        hits.forEach((hit, key) => { if (at - hit.start >= windowMs) hits.delete(key); });
        while (hits.size > maxEntries) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      const key = ip.trim() || "unidentified";
      const hit = hits.get(key);
      if (hit && at - hit.start < windowMs && hit.count >= limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((hit.start + windowMs - at) / 1_000)) };
      }
      if (!hit && hits.size >= maxEntries) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1_000)) };
      }
      hits.set(key, !hit || at - hit.start >= windowMs ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });
      return { allowed: true };
    },
  };
}

/** Token-bearing URLs must not survive in ordinary request/access logs. */
export function redactRequestShareTokenPath(req: Request): void {
  const redact = (value: string) => value.replace(/(\/api\/request-shares\/)[^/?]+/, "$1[redacted]");
  req.url = redact(req.url);
  (req as Request & { originalUrl: string }).originalUrl = redact(req.originalUrl);
}

export type RequestShareActivityRow = {
  readonly action: RequestShareActivity["action"];
  readonly outcome: "success" | "denied";
  readonly resourceType: "request_share";
  readonly resourceId: number;
};

/** Validated minimal occurrence row: no actor, request, token, URL, text or metadata. */
export function requestShareActivityRow(activity: RequestShareActivity): RequestShareActivityRow {
  const parsed = requestShareActivitySchema.parse(activity);
  return {
    action: parsed.action,
    outcome: parsed.outcome === "not_available" ? "denied" : "success",
    resourceType: "request_share",
    resourceId: parsed.resourceId,
  };
}
