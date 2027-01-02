import type { RequestHandler } from "express";
import { sessionReadWasUnavailable } from "./devAuth";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";

/**
 * BUG-8040 (#8040; the raw-route half of AUTH-session-read-transient-503, #7693): a signed-in person whose session
 * could not be checked because a durable account or revocation read failed is not signed out, and must not be told
 * they are. tRPC already answers a retryable 503 (server/_core/context.ts, refuseUncheckedSession); the raw /api
 * routes all answer their own 401 "Sign in ..." when deps.resolveIdentity comes back undefined, and that is the same
 * undefined the resolver returns on a failed read (resolveDevIdentity marks the request in devAuth.ts).
 *
 * This boundary rewrites only that answer — a 401 JSON response on a request resolveDevIdentity marked as a failed
 * session read — into the same retryable 503 and closed code, and leaves every genuine 401 (no cookie, expired,
 * tampered, revoked, suspended) and every other status exactly as the route wrote it. The tRPC namespace
 * (/api/trpc/*) keeps its own answer: its error envelope is its own.
 */
export const UNCHECKED_SESSION_CODE = "auth_unavailable";

export const uncheckedSession503: RequestHandler = (req, res, next) => {
  if (req.path === "/trpc" || req.path.startsWith("/trpc/")) return next();
  const sendJson = res.json.bind(res);
  res.json = ((body?: unknown) => {
    if (res.statusCode === 401 && sessionReadWasUnavailable(req)) {
      res.statusCode = 503;
      res.set("Cache-Control", "no-store");
      res.set("Retry-After", "1");
      return sendJson({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: UNCHECKED_SESSION_CODE });
    }
    return sendJson(body);
  }) as typeof res.json;
  next();
};
