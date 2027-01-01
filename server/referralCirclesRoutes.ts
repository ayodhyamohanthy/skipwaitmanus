// CIRCLE-backend (D-476, migration 0165): Trusted Referral Circles API (on: shared/clientRouteFlags.ts:7).
// While REFERRAL_CIRCLES_ENABLED is false every path answers 404 before identity,
// body parsing or storage work. A signed-in person creates, joins, rotates an invite,
// leaves and lists aggregate-only coverage. Bodies and responses use the shared
// contracts; failures are closed human messages with scrub-safe diagnostics.
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  REFERRAL_CIRCLES_ENABLED, REFERRAL_CIRCLE_CAPACITY_ERROR,
  referralCircleCreateInputSchema, referralCircleCreateResponseSchema,
  referralCircleIdSchema, referralCircleJoinInputSchema, referralCircleJoinResponseSchema,
  referralCircleLeaveInputSchema, referralCircleLeaveResponseSchema,
  referralCircleRevokeInviteInputSchema, referralCircleRevokeInviteResponseSchema,
  referralCircleSummariesResponseSchema,
} from "../shared/referralCircles";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { getDb } from "./db";
import {
  createReferralCircleStore, type ReferralCircleStore, type ReferralCircleStoreError,
} from "./referralCirclesStore";
import { captureServerError } from "./sentry";

const RATE_LIMIT_PER_MINUTE = 60;
const CIRCLE_PATH = /^\/api\/circles(?:\/join|\/[^/]+\/(?:invite\/revoke|leave))?\/?$/;
type CircleRoute = "list" | "create" | "join" | "revoke" | "leave";

export const REFERRAL_CIRCLE_ERROR_MESSAGES = {
  not_found: "Not found",
  not_available: "That circle is not available.",
  invalid_input: "Check the circle details and try again.",
  sign_in_required: "Sign in to use circles.",
  forbidden_origin: "This request could not be verified.",
  operation_conflict: "That request changed. Refresh and try again.",
  circle_full: REFERRAL_CIRCLE_CAPACITY_ERROR,
  owner_required: "Only the circle's owner can change its invite link.",
  owner_cannot_leave: "Circle owners cannot leave their own circle.",
  rate_limited: "Too many requests. Try again in a minute.",
  temporarily_unavailable: "We could not complete that right now. Try again.",
} as const;
export type ReferralCircleErrorCode = keyof typeof REFERRAL_CIRCLE_ERROR_MESSAGES;

export type ReferralCircleRouteIdentity = { account: { id: number } };
export type ReferralCircleRouteDeps = {
  resolveIdentity: (req: Request) => Promise<ReferralCircleRouteIdentity | undefined | null>;
  store?: ReferralCircleStore;
  enabled?: () => boolean;
  now?: () => Date;
  /** Test overrides only; production uses 60 requests a minute per route. */
  rateLimitMax?: number;
  rateWindowMs?: number;
};

const STORE_ERROR_STATUS: Readonly<Record<ReferralCircleStoreError, number>> = {
  invalid_input: 400,
  not_available: 404,
  operation_conflict: 409,
  circle_full: 409,
  owner_required: 403,
  owner_cannot_leave: 409,
  temporarily_unavailable: 503,
};

function fail(res: Response, status: number, code: ReferralCircleErrorCode): Response {
  return res.status(status).json({ error: REFERRAL_CIRCLE_ERROR_MESSAGES[code], code });
}

/** Fixed metadata only: never the caught error, SQL, identity, name or invite code. */
function reportUnavailable(res: Response, route: CircleRoute): void {
  try {
    captureServerError(new Error("Referral circle request failed"), { feature: "referral_circles", route });
    res.locals.errorReported = true;
  } catch {
    // Reporting must never change the response.
  }
  try {
    console.error("[ReferralCircles] request failed", { route });
  } catch {
    // Same.
  }
}

/**
 * Early switch gate: off answers 404 before body parsers, session renewal,
 * identity or store work, and every circle response carries private no-store.
 */
export function createReferralCirclesFeatureGate(enabled: () => boolean = () => REFERRAL_CIRCLES_ENABLED): RequestHandler {
  return (req, res, next) => {
    if (!CIRCLE_PATH.test(req.path)) return next();
    res.set("Cache-Control", "private, no-store");
    if (enabled()) return next();
    return fail(res, 404, "not_found");
  };
}

/** Production gate for the shared switch (REFERRAL_CIRCLES_ENABLED=true in shared/clientRouteFlags.ts; false is the one-line rollback). */
export const referralCirclesFeatureGateMiddleware: RequestHandler = createReferralCirclesFeatureGate();

function circleIdParam(raw: unknown): number | undefined {
  if (typeof raw !== "string" || !/^[1-9]\d{0,9}$/.test(raw)) return undefined;
  const parsed = referralCircleIdSchema.safeParse(Number(raw));
  return parsed.success ? parsed.data : undefined;
}

export function registerReferralCirclesRoutes(app: Express, deps: ReferralCircleRouteDeps): void {
  const enabled = deps.enabled ?? (() => REFERRAL_CIRCLES_ENABLED);
  const now = deps.now ?? (() => new Date());
  let created: Promise<ReferralCircleStore> | undefined;
  const loadStore = (): Promise<ReferralCircleStore> => {
    if (deps.store) return Promise.resolve(deps.store);
    return created ??= getDb().then(db => {
      if (!db) throw new Error("Referral circles database unavailable");
      return createReferralCircleStore(db);
    });
  };

  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response): void => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1_000))));
    fail(res, 429, "rate_limited");
  };
  const limitOptions = {
    windowMs, limit: deps.rateLimitMax ?? RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany,
  };
  const listLimit = rateLimit(limitOptions);
  const createLimit = rateLimit(limitOptions);
  const joinLimit = rateLimit(limitOptions);
  const revokeLimit = rateLimit(limitOptions);
  const leaveLimit = rateLimit(limitOptions);

  /** Signed-in caller's account id or a response already sent (401 / scrubbed 503). */
  async function signedInUserId(req: Request, res: Response, route: CircleRoute): Promise<number | undefined> {
    let identity: ReferralCircleRouteIdentity | undefined | null;
    try {
      identity = await deps.resolveIdentity(req);
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, "temporarily_unavailable");
      return undefined;
    }
    const accountId = identity?.account?.id;
    if (!identity || typeof accountId !== "number" || !Number.isSafeInteger(accountId) || accountId <= 0) {
      fail(res, 401, "sign_in_required");
      return undefined;
    }
    return accountId;
  }

  function storeFailure(res: Response, error: ReferralCircleStoreError, route: CircleRoute): Response {
    if (error === "temporarily_unavailable") reportUnavailable(res, route);
    return fail(res, STORE_ERROR_STATUS[error] ?? 503, error);
  }

  app.get("/api/circles", listLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_found");
    const userId = await signedInUserId(req, res, "list");
    if (userId === undefined) return;
    let result: Awaited<ReturnType<ReferralCircleStore["summaries"]>>;
    try {
      result = await (await loadStore()).summaries({ userId });
    } catch {
      reportUnavailable(res, "list");
      return fail(res, 503, "temporarily_unavailable");
    }
    if (!result.ok) return storeFailure(res, result.error, "list");
    const response = referralCircleSummariesResponseSchema.safeParse({ circles: result.circles });
    if (!response.success) {
      reportUnavailable(res, "list");
      return fail(res, 503, "temporarily_unavailable");
    }
    return res.status(200).json(response.data);
  });

  app.post("/api/circles", createLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "forbidden_origin");
    const userId = await signedInUserId(req, res, "create");
    if (userId === undefined) return;
    const body = referralCircleCreateInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, "invalid_input");
    let result: Awaited<ReturnType<ReferralCircleStore["create"]>>;
    try {
      result = await (await loadStore()).create({ userId, input: body.data, now: now() });
    } catch {
      reportUnavailable(res, "create");
      return fail(res, 503, "temporarily_unavailable");
    }
    if (!result.ok) return storeFailure(res, result.error, "create");
    const response = referralCircleCreateResponseSchema.safeParse({ circle: result.circle, invitePath: result.invitePath });
    if (!response.success) {
      reportUnavailable(res, "create");
      return fail(res, 503, "temporarily_unavailable");
    }
    return res.status(result.replayed ? 200 : 201).json(response.data);
  });

  app.post("/api/circles/join", joinLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "forbidden_origin");
    const userId = await signedInUserId(req, res, "join");
    if (userId === undefined) return;
    const body = referralCircleJoinInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, "invalid_input");
    let result: Awaited<ReturnType<ReferralCircleStore["join"]>>;
    try {
      result = await (await loadStore()).join({ userId, input: body.data, now: now() });
    } catch {
      reportUnavailable(res, "join");
      return fail(res, 503, "temporarily_unavailable");
    }
    if (!result.ok) return storeFailure(res, result.error, "join");
    const response = referralCircleJoinResponseSchema.safeParse({ circle: result.circle });
    if (!response.success) {
      reportUnavailable(res, "join");
      return fail(res, 503, "temporarily_unavailable");
    }
    return res.status(result.already ? 200 : 201).json(response.data);
  });

  app.post("/api/circles/:circleId/invite/revoke", revokeLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "forbidden_origin");
    const userId = await signedInUserId(req, res, "revoke");
    if (userId === undefined) return;
    const circleId = circleIdParam(req.params.circleId);
    const body = referralCircleRevokeInviteInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (circleId === undefined || !body.success || body.data.circleId !== circleId) return fail(res, 400, "invalid_input");
    let result: Awaited<ReturnType<ReferralCircleStore["revokeInvite"]>>;
    try {
      result = await (await loadStore()).revokeInvite({ userId, input: body.data, now: now() });
    } catch {
      reportUnavailable(res, "revoke");
      return fail(res, 503, "temporarily_unavailable");
    }
    if (!result.ok) return storeFailure(res, result.error, "revoke");
    const response = referralCircleRevokeInviteResponseSchema.safeParse({ circleId: result.circleId, invitePath: result.invitePath });
    if (!response.success) {
      reportUnavailable(res, "revoke");
      return fail(res, 503, "temporarily_unavailable");
    }
    return res.status(200).json(response.data);
  });

  app.post("/api/circles/:circleId/leave", leaveLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "forbidden_origin");
    const userId = await signedInUserId(req, res, "leave");
    if (userId === undefined) return;
    const circleId = circleIdParam(req.params.circleId);
    const body = referralCircleLeaveInputSchema.safeParse(req.body === undefined ? {} : req.body);
    if (circleId === undefined || !body.success || body.data.circleId !== circleId) return fail(res, 400, "invalid_input");
    let result: Awaited<ReturnType<ReferralCircleStore["leave"]>>;
    try {
      result = await (await loadStore()).leave({ userId, input: body.data, now: now() });
    } catch {
      reportUnavailable(res, "leave");
      return fail(res, 503, "temporarily_unavailable");
    }
    if (!result.ok) return storeFailure(res, result.error, "leave");
    const response = referralCircleLeaveResponseSchema.safeParse({ circleId: result.circleId, left: true });
    if (!response.success) {
      reportUnavailable(res, "leave");
      return fail(res, 503, "temporarily_unavailable");
    }
    return res.status(200).json(response.data);
  });
}
