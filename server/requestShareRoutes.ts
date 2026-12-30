// SHARE-api (packet §3.3, D-507): owner preview/create/metadata/revoke, the minimal public landing
// and the work-email-code-gated continuation. Every path re-enters the SHARE-storage chain and the
// shared switch; a token is never proof and grants no review, delivery, claim, charge, notification
// or document access.
import type { Express, Request, RequestHandler, Response } from "express";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import {
  REQUEST_SHARING_ENABLED, requestShareCreateInputSchema, requestSharePublicSchema,
  requestShareResolveInputSchema, requestShareResolveResponseSchema, requestShareRevokeInputSchema,
  requestShareTokenSchema, type RequestShareActivity, type RequestShareError,
} from "../shared/requestSharing";
import { getDb } from "./db";
import {
  createRequestShareRateLimiter, redactRequestShareTokenPath, requestShareActivityRow,
  requestShareFailure, requestShareTokenFromUrl, type RequestShareRateLimiter,
} from "./requestSharing";
import { captureServerError } from "./sentry";
import { createRequestShareStore, RequestShareStoreError, type RequestShareStore } from "./requestShareStore";

const OWNER_SHARE_PATH = /^\/api\/company-referrals\/[^/]+\/share-link(?:\/(?:preview|revoke))?\/?$/;
const PUBLIC_SHARE_PATH = /^\/api\/request-shares\/[^/]+(?:\/resolve)?\/?$/;
const MAX_REQUEST_ID = 2_147_483_647;

export type RequestShareRouteIdentity = { account: { id: number } };
export type RequestShareRouteDeps = {
  resolveIdentity: (req: Request) => Promise<RequestShareRouteIdentity | undefined | null>;
  store?: () => Promise<RequestShareStore> | RequestShareStore;
  enabled?: () => boolean;
  recordActivity?: (activity: RequestShareActivity) => Promise<void> | void;
  rateLimiter?: RequestShareRateLimiter;
  now?: () => number;
};

function privateNoStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

/** Token-bearing routes never leak the token through Referer, caches or crawlers, including on errors. */
function tokenHeaders(res: Response): void {
  res.set({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  });
}

function fail(res: Response, status: number, error: RequestShareError): Response {
  return res.status(status).json(error);
}

function requestIdOf(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= MAX_REQUEST_ID ? id : undefined;
}

function ipOf(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unidentified";
}

async function defaultStore(): Promise<RequestShareStore> {
  const db = await getDb();
  if (!db) throw new RequestShareStoreError({ error: "temporarily_unavailable" });
  return createRequestShareStore(db);
}

/**
 * Early switch gate: off answers 404 before body parsers, session renewal, identity or store work.
 * It also stamps the token-route security headers before any downstream handler (including the
 * referrer session gate's 403) so every token response carries them, success or error.
 */
export function createRequestShareFeatureGate(enabled: () => boolean = () => REQUEST_SHARING_ENABLED): RequestHandler {
  return (req, res, next) => {
    const tokenRoute = PUBLIC_SHARE_PATH.test(req.path);
    const ownerRoute = OWNER_SHARE_PATH.test(req.path);
    if (!tokenRoute && !ownerRoute) return next();
    if (tokenRoute) tokenHeaders(res);
    else privateNoStore(res);
    if (enabled()) return next();
    return fail(res, 404, { error: "not_available" });
  };
}

/** Production gate for the shared switch (REQUEST_SHARING_ENABLED=true in shared/requestSharing.ts; false is the one-line rollback). */
export const requestShareFeatureGateMiddleware: RequestHandler = createRequestShareFeatureGate();

export function registerRequestShareRoutes(app: Express, deps: RequestShareRouteDeps): void {
  const enabled = deps.enabled ?? (() => REQUEST_SHARING_ENABLED);
  const store = async () => (deps.store ? deps.store() : defaultStore());
  const limiter = deps.rateLimiter ?? createRequestShareRateLimiter();
  const now = deps.now ?? Date.now;

  function reportUnavailable(res: Response, route: string): void {
    // Sanitized closed-code diagnostics only: never the caught error, SQL, token or body.
    try {
      captureServerError(new Error("Request share request failed"), { area: "request_share", route });
      res.locals.errorReported = true;
    } catch {
      // Reporting must never change the response.
    }
    try { console.error("[RequestShare] request failed", { route }); } catch { /* same */ }
  }

  function handleFailure(res: Response, error: unknown, route: string): Response {
    const failure = requestShareFailure(error);
    if (failure.status === 503) reportUnavailable(res, route);
    if (failure.body.error === "weekly_link_cap") {
      const seconds = Math.ceil((Date.parse(failure.body.nextSlotAt) - now()) / 1_000);
      if (Number.isFinite(seconds) && seconds > 0) res.set("Retry-After", String(seconds));
    }
    return res.status(failure.status).json(failure.body);
  }

  async function record(activity: RequestShareActivity): Promise<void> {
    if (!deps.recordActivity) return;
    try {
      requestShareActivityRow(activity);
      await deps.recordActivity(activity);
    } catch {
      // Best-effort occurrence telemetry: never fail the referral action; diagnostics stay closed-code.
      try { console.error("[RequestShare] activity failed", { action: activity.action }); } catch { /* same */ }
      try { captureServerError(new Error("Request share activity failed"), { area: "request_share_activity", action: activity.action }); } catch { /* same */ }
    }
  }

  /** Signed-in caller or a response already sent (401 signed_in_required / sanitized 503). */
  async function signedInUserId(req: Request, res: Response, route: string): Promise<number | undefined> {
    let identity: RequestShareRouteIdentity | undefined | null;
    try {
      identity = await deps.resolveIdentity(req);
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, { error: "temporarily_unavailable" });
      return undefined;
    }
    if (!identity) {
      fail(res, 401, { error: "sign_in_required" });
      return undefined;
    }
    return identity.account.id;
  }

  app.get("/api/company-referrals/:id/share-link/preview", async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, { error: "not_available" });
    const userId = await signedInUserId(req, res, "preview");
    if (userId === undefined) return;
    try {
      const preview = await (await store()).preview({ userId, requestId });
      return res.status(200).json(preview);
    } catch (error) {
      return handleFailure(res, error, "preview");
    }
  });

  app.get("/api/company-referrals/:id/share-link", async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, { error: "not_available" });
    const userId = await signedInUserId(req, res, "metadata");
    if (userId === undefined) return;
    try {
      const metadata = await (await store()).metadata({ userId, requestId });
      return res.status(200).json(metadata);
    } catch (error) {
      return handleFailure(res, error, "metadata");
    }
  });

  app.post("/api/company-referrals/:id/share-link", async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const userId = await signedInUserId(req, res, "create");
    if (userId === undefined) return;
    const body = requestShareCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    try {
      const requestShareStore = await store();
      const response = await requestShareStore.create({ userId, requestId, ...body.data });
      if (response.state === "created") {
        const token = requestShareTokenFromUrl(response.url);
        if (token) {
          try {
            // A fresh owner read of the created link supplies its numeric share-row id; telemetry never fails creation.
            const read = await requestShareStore.publicRead({ token, viewerUserId: userId });
            if (read) await record({ action: "request_share.prepared", resourceId: read.shareId, outcome: "created" });
          } catch {
            // The link exists; a telemetry-side read failure is not a creation failure.
          }
        }
        return res.status(201).json(response);
      }
      return res.status(200).json(response);
    } catch (error) {
      return handleFailure(res, error, "create");
    }
  });

  app.post("/api/company-referrals/:id/share-link/revoke", async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const userId = await signedInUserId(req, res, "revoke");
    if (userId === undefined) return;
    const body = requestShareRevokeInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    try {
      const result = await (await store()).revoke({ userId, requestId });
      return res.status(200).json(result);
    } catch (error) {
      return handleFailure(res, error, "revoke");
    }
  });

  app.get("/api/request-shares/:token", async (req, res) => {
    redactRequestShareTokenPath(req);
    tokenHeaders(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const limit = limiter.check(ipOf(req));
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds));
      return fail(res, 429, { error: "rate_limited" });
    }
    const token = requestShareTokenSchema.safeParse(req.params.token);
    if (!token.success) return fail(res, 404, { error: "not_available" });
    let viewerUserId: number | undefined;
    try {
      const identity = await deps.resolveIdentity(req);
      viewerUserId = identity?.account.id;
    } catch {
      // A supplied session whose identity read fails never falls back to an anonymous view.
      reportUnavailable(res, "public_read");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    try {
      const read = await (await store()).publicRead({
        token: token.data,
        ...(viewerUserId === undefined ? {} : { viewerUserId }),
      });
      if (!read) return fail(res, 404, { error: "not_available" });
      await record({ action: "request_share.opened", resourceId: read.shareId, outcome: "opened" });
      return res.status(200).json(requestSharePublicSchema.parse(read.publication));
    } catch (error) {
      return handleFailure(res, error, "public_read");
    }
  });

  app.post("/api/request-shares/:token/resolve", async (req, res) => {
    redactRequestShareTokenPath(req);
    tokenHeaders(res);
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const limit = limiter.check(ipOf(req));
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds));
      return fail(res, 429, { error: "rate_limited" });
    }
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    // The referrer session gate (server/referrerSessionGate.ts) answers 403 work_email_code_required
    // before this handler for signed-in personal sessions; signed-out callers reach the 401 below.
    const userId = await signedInUserId(req, res, "resolve");
    if (userId === undefined) return;
    const body = requestShareResolveInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    const token = requestShareTokenSchema.safeParse(req.params.token);
    if (!token.success) return res.status(200).json({ state: "not_available" });
    try {
      const result = await (await store()).resolve({ token: token.data, viewerUserId: userId });
      const response = requestShareResolveResponseSchema.parse(result.response);
      if (result.shareId !== null) {
        if (response.state !== "not_available") {
          await record({ action: "request_share.verified", resourceId: result.shareId, outcome: "verified" });
        }
        await record({ action: "request_share.continued", resourceId: result.shareId, outcome: response.state });
      }
      return res.status(200).json(response);
    } catch (error) {
      return handleFailure(res, error, "resolve");
    }
  });
}
