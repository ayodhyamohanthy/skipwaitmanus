// BUG-8039 (live QA seeker /plans: "request answered 401 GET /api/notifications"): when a request presents a session
// cookie whose account or revocation read failed (for example the request pool queue is full), resolveDevIdentity
// marks the request and returns no identity. Every private REST route then answers its ordinary 401 "Sign in ...",
// which reads as signed out to a person who is signed in. The tRPC context already answers a retryable 503 for the
// same request (AUTH-session-read-transient-503, #7693); this middleware gives the REST routes that same answer and
// leaves every genuine 401, 403 and readable session untouched. No internal detail reaches the browser.
import type { NextFunction, Request, Response } from "express";
import { sessionReadWasUnavailable } from "./devAuth";
import { AUTH_TEMPORARILY_UNAVAILABLE_MSG } from "./trpc";

/** Machine-readable code beside AUTH_TEMPORARILY_UNAVAILABLE_MSG; says nothing about the account or the cause. */
export const SESSION_CHECK_UNAVAILABLE_CODE = "SESSION_CHECK_UNAVAILABLE";

function isSessionCheckUnavailable(req: Request, res: Response): boolean {
  return res.statusCode === 401 && sessionReadWasUnavailable(req);
}

/**
 * Rewrites a private route's 401 to a retryable 503 only when this request's session could not be checked. A route
 * that answers 401 for a missing, invalid, expired, suspended or revoked session did not mark the request, so its
 * answer is unchanged. Installed once on /api before the routes; it adds no work to a request that does not 401.
 */
export function sessionReadUnavailableResponse() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const send = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (!isSessionCheckUnavailable(req, res)) return send(body);
      res.statusCode = 503;
      res.setHeader("Retry-After", "1");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.removeHeader("Content-Length");
      return send(JSON.stringify({ error: AUTH_TEMPORARILY_UNAVAILABLE_MSG, code: SESSION_CHECK_UNAVAILABLE_CODE }));
    }) as Response["send"];
    next();
  };
}
