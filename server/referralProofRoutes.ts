// REFERRAL-proof-link API (D-556, D-558, D-569): participant list/create/consent/revoke and the
// public token read. Every path uses the shared closed contracts; the token is never proof and
// every public read re-checks the stored row and current eligibility inside the store. Owner
// paths require a signed-in account and trusted same-origin POSTs; token paths carry no-store,
// no-referrer and noindex headers from the first boundary and a bounded per-IP rail.
import type { Express, Request, Response } from "express";
import {
  REFERRAL_PROOF_LIST_PATH, REFERRAL_PROOF_PUBLIC_PER_MINUTE, referralProofConsentInputSchema,
  referralProofCreateInputSchema, referralProofErrorSchema, referralProofListResponseSchema,
  referralProofPublicSchema, referralProofRevokeInputSchema, referralProofTokenSchema,
  type ReferralProofError,
} from "../shared/referralProof";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { getDb } from "./db";
import { createReferralProofStore, ReferralProofStoreError, type ReferralProofStore } from "./referralProofStore";
import { captureServerError } from "./sentry";

const PUBLIC_PROOF_PATH = /^\/api\/referral-proofs\/[^/]+\/?$/;
const MAX_ID = 2_147_483_647;

export type ReferralProofRouteIdentity = { account: { id: number } };
export type ReferralProofRouteDeps = {
  resolveIdentity: (req: Request) => Promise<ReferralProofRouteIdentity | undefined | null>;
  store?: () => Promise<ReferralProofStore> | ReferralProofStore;
  rateLimiter?: ReferralProofRateLimiter;
};

export type ReferralProofHttpFailure = { readonly status: number; readonly body: ReferralProofError };

/** Store errors keep their closed code and status. Anything else is a sanitized retryable 503. */
export function referralProofFailure(error: unknown): ReferralProofHttpFailure {
  if (error instanceof ReferralProofStoreError) return { status: error.status, body: referralProofErrorSchema.parse(error.response) };
  return { status: 503, body: { error: "temporarily_unavailable" } };
}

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

function fail(res: Response, status: number, error: ReferralProofError): Response {
  return res.status(status).json(referralProofErrorSchema.parse(error));
}

function linkIdOf(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= MAX_ID ? parsed : undefined;
}

function ipOf(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unidentified";
}

/** Token-bearing URLs must not survive in ordinary request/access logs. */
export function redactReferralProofTokenPath(req: Request): void {
  const redact = (value: string) => value.replace(/(\/api\/referral-proofs\/)[^/?]+/, "$1[redacted]");
  req.url = redact(req.url);
  (req as Request & { originalUrl: string }).originalUrl = redact(req.originalUrl);
}

export type ReferralProofRateLimitResult = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };
export type ReferralProofRateLimiter = { check(ip: string): ReferralProofRateLimitResult };

/** Bounded transient per-IP rail: 60/minute, at most 5,000 tracked clients, no persisted IP. */
export function createReferralProofRateLimiter(options: {
  limit?: number; windowMs?: number; maxEntries?: number; now?: () => number;
} = {}): ReferralProofRateLimiter {
  const limit = options.limit ?? REFERRAL_PROOF_PUBLIC_PER_MINUTE;
  const windowMs = options.windowMs ?? 60_000;
  const maxEntries = options.maxEntries ?? 5000;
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

async function defaultStore(): Promise<ReferralProofStore> {
  const db = await getDb();
  if (!db) throw new ReferralProofStoreError({ error: "temporarily_unavailable" });
  return createReferralProofStore(db);
}

export function registerReferralProofRoutes(app: Express, deps: ReferralProofRouteDeps): void {
  const store = async () => (deps.store ? deps.store() : defaultStore());
  const limiter = deps.rateLimiter ?? createReferralProofRateLimiter();

  function reportUnavailable(res: Response, route: string): void {
    // Sanitized closed-code diagnostics only: never the caught error, SQL, token, body or identity.
    try {
      captureServerError(new Error("Referral proof request failed"), { area: "referral_proof", route });
      res.locals.errorReported = true;
    } catch {
      // Reporting must never change the response.
    }
    try { console.error("[ReferralProof] request failed", { route }); } catch { /* same */ }
  }

  function handleFailure(res: Response, error: unknown, route: string): Response {
    const failure = referralProofFailure(error);
    if (failure.status === 503) reportUnavailable(res, route);
    return res.status(failure.status).json(failure.body);
  }

  /** Signed-in caller or a response already sent (401 sign_in_required / sanitized 503). */
  async function signedInUserId(req: Request, res: Response, route: string): Promise<number | undefined> {
    let identity: ReferralProofRouteIdentity | undefined | null;
    try {
      identity = await deps.resolveIdentity(req);
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, { error: "temporarily_unavailable" });
      return undefined;
    }
    const id = identity?.account?.id;
    if (!identity || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      fail(res, 401, { error: "sign_in_required" });
      return undefined;
    }
    return id;
  }

  // Token responses carry the no-referrer/no-robots/no-store headers from the first boundary,
  // before any handler or error path.
  app.use((req, res, next) => {
    if (PUBLIC_PROOF_PATH.test(req.path)) tokenHeaders(res);
    next();
  });

  app.get(REFERRAL_PROOF_LIST_PATH, async (req, res) => {
    privateNoStore(res);
    const userId = await signedInUserId(req, res, "list");
    if (userId === undefined) return;
    try {
      const listing = await (await store()).list({ userId });
      return res.status(200).json(referralProofListResponseSchema.parse(listing));
    } catch (error) {
      return handleFailure(res, error, "list");
    }
  });

  app.post(REFERRAL_PROOF_LIST_PATH, async (req, res) => {
    privateNoStore(res);
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const userId = await signedInUserId(req, res, "create");
    if (userId === undefined) return;
    const body = referralProofCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    try {
      const response = await (await store()).create({ userId, requestId: body.data.requestId, operationId: body.data.operationId });
      return res.status(response.state === "created" ? 201 : 200).json(response);
    } catch (error) {
      return handleFailure(res, error, "create");
    }
  });

  app.post("/api/referral-proof/:id/consent", async (req, res) => {
    privateNoStore(res);
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const linkId = linkIdOf(req.params.id);
    if (linkId === undefined) return fail(res, 404, { error: "not_available" });
    const userId = await signedInUserId(req, res, "consent");
    if (userId === undefined) return;
    const body = referralProofConsentInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    try {
      const response = await (await store()).consent({ userId, linkId });
      return res.status(200).json(response);
    } catch (error) {
      return handleFailure(res, error, "consent");
    }
  });

  app.post("/api/referral-proof/:id/revoke", async (req, res) => {
    privateNoStore(res);
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const linkId = linkIdOf(req.params.id);
    if (linkId === undefined) return fail(res, 404, { error: "not_available" });
    const userId = await signedInUserId(req, res, "revoke");
    if (userId === undefined) return;
    const body = referralProofRevokeInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    try {
      const response = await (await store()).revoke({ userId, linkId });
      return res.status(200).json(response);
    } catch (error) {
      return handleFailure(res, error, "revoke");
    }
  });

  app.get("/api/referral-proofs/:token", async (req, res) => {
    tokenHeaders(res);
    const token = req.params.token;
    redactReferralProofTokenPath(req);
    const limit = limiter.check(ipOf(req));
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds));
      return fail(res, 429, { error: "rate_limited" });
    }
    const parsed = referralProofTokenSchema.safeParse(token);
    if (!parsed.success) return fail(res, 404, { error: "not_available" });
    try {
      const proof = await (await store()).publicRead({ token: parsed.data });
      if (!proof) return fail(res, 404, { error: "not_available" });
      const body = referralProofPublicSchema.parse(proof);
      if (body.companyName.length > 200 || body.roleTitle.length > 200) return fail(res, 404, { error: "not_available" });
      return res.status(200).json(body);
    } catch (error) {
      return handleFailure(res, error, "public_read");
    }
  });
}
