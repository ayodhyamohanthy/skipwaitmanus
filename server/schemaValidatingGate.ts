// DEPLOY-validating-503 (28 Dec 2026).
//
// Boot never blocks on the database: the process starts answering and `startSchemaReconcileRecovery` retries the
// read-only validation with backoff until it passes. During a container roll that is exactly the wrong moment to
// answer product routes, because a handler that touches a table the validation has not confirmed yet throws, and
// its catch-all turns the throw into a 500. On 27 Dec that produced 500s on two signed-in routes inside a forty
// second window (19:15:33 to 19:16:16) while `/api/health/ready` was already answering 503 "validating": the
// process knew it was not ready, and the product routes said something else.
//
// A retryable 503 is the honest answer for that window. It is also the one the edge already knows how to handle:
// the Worker retries a 503 on a safe method once, and the pages already have fallbacks for the routes that can
// serve stale content. Nothing here changes what a ready process answers.
import type { NextFunction, Request, Response } from "express";
import { isSchemaReconcileValidating } from "./schemaReconcile";

/** Doors that must stay reachable from inside the window: the state machine that reports it, and the one that ends it. */
const EXEMPT = [/^\/health(\/|$)/, /^\/admin\/schema(\/|$)/];

/**
 * DEPLOY-validating-503-identifiable (1 Jan 2027): the gate answers before routing, so the alert that carries this
 * body carried no URL at all and nothing could say whether the lost request was a person's form or our own
 * automation. The path is the one field that answers that. It is the path only: no query, so a token or an email in
 * a query string never lands in an alert, and no method, because the status already says the request was refused.
 */
export function validatingGatePath(req: Request): string {
  const raw = typeof req.originalUrl === "string" && req.originalUrl ? req.originalUrl : req.url ?? req.path ?? "";
  return raw.split("?")[0] || "/";
}

export function schemaValidatingGate(isValidating: () => boolean = isSchemaReconcileValidating) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!isValidating()) return next();
    if (EXEMPT.some(pattern => pattern.test(req.path))) return next();
    res.set("Retry-After", "1");
    res.set("Cache-Control", "no-store");
    res.status(503).json({ ok: false, state: "validating", service: "skipwait-api", path: validatingGatePath(req) });
  };
}
