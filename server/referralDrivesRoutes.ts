// DRIVE-backend (D-177 / D-476): the shareable-drive API. When the switch is off
// (REFERRAL_DRIVES_ENABLED=false, the rollback) every path answers 404 before identity,
// schema or storage work. Publication, colleague co-host enrollment and the
// takedown come only from server proof; bodies and responses use the shared
// contracts, and failures are fixed codes with scrubbed diagnostics.
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  REFERRAL_DRIVES_ENABLED, publicReferralDriveSchema, publicReferralDrivesResponseSchema,
  referralDriveCoHostJoinSchema, referralDriveCreateSchema, referralDriveSlugSchema,
} from "../shared/referralDrives";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import {
  createReferralDriveStore, type ReferralDriveCloseResult, type ReferralDriveJoinResult,
  type ReferralDrivePublishResult, type ReferralDriveStore,
} from "./referralDrivesStore";
import {
  defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps,
} from "./referrerSessionGate";
import { captureServerError } from "./sentry";

const RATE_LIMIT_PER_MINUTE = 60;
const DRIVE_READ_PATH = /^\/api\/drives(?:\/[^/]+)?\/?$/;
const DRIVE_WRITE_PATH = /^\/api\/drives(?:\/co-host|\/[^/]+\/close)?\/?$/;
type DriveRoute = "publish" | "read" | "list" | "co_host" | "close";
type DriveErrorCode =
  | "not_available" | "invalid_input" | "sign_in_required" | "verify_work_email" | "forbidden_origin"
  | "operation_conflict" | "company_employee_required" | "rate_limited" | "temporarily_unavailable";

const driveErrorSchema = z.strictObject({
  error: z.enum([
    "not_available", "invalid_input", "sign_in_required", "verify_work_email", "forbidden_origin",
    "operation_conflict", "company_employee_required", "rate_limited", "temporarily_unavailable",
  ]),
});
const coHostReceiptSchema = z.strictObject({ slug: referralDriveSlugSchema, coHost: z.literal(true) });
const closeReceiptSchema = z.strictObject({ slug: referralDriveSlugSchema, state: z.literal("closed") });

export type ReferralDriveRouteIdentity = {
  account: { id: number; openId: string; role?: string | null };
  sessionAmr?: GateIdentity["sessionAmr"];
  sessionOpenId?: string;
  sessionKey?: string;
  authTime?: number;
};

export type ReferralDriveRouteDeps = {
  resolveIdentity: (req: Request) => Promise<ReferralDriveRouteIdentity | undefined | null>;
  store?: ReferralDriveStore;
  enabled?: () => boolean;
  access?: (userId: number) => Promise<{ workEmailDomain?: string | null } | undefined>;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  now?: () => Date;
  /** Test overrides only; production uses 60 requests a minute per route. */
  rateLimitMax?: number;
  rateWindowMs?: number;
};

function fail(res: Response, status: number, body: { error: DriveErrorCode }): Response {
  return res.status(status).json(driveErrorSchema.parse(body));
}

/** Fixed metadata only: never the caught error, SQL, identity, note text or link. */
function reportUnavailable(res: Response, route: DriveRoute): void {
  try {
    captureServerError(new Error("Referral drive request failed"), { feature: "referral_drives", route });
    res.locals.errorReported = true;
  } catch {
    // Reporting must never change the response.
  }
  try {
    console.error("[ReferralDrives] request failed", { route });
  } catch {
    // Same.
  }
}

/**
 * Early switch gate: off answers 404 before body parsers, session renewal,
 * identity or store work, and every drive response carries no-store.
 */
export function createReferralDrivesFeatureGate(enabled: () => boolean = () => REFERRAL_DRIVES_ENABLED): RequestHandler {
  return (req, res, next) => {
    if (!DRIVE_READ_PATH.test(req.path) && !DRIVE_WRITE_PATH.test(req.path)) return next();
    res.set("Cache-Control", "no-store");
    if (enabled()) return next();
    return fail(res, 404, { error: "not_available" });
  };
}

/** Production gate for the shared switch (REFERRAL_DRIVES_ENABLED=true; rollback: false). */
export const referralDrivesFeatureGateMiddleware: RequestHandler = createReferralDrivesFeatureGate();

export function registerReferralDrivesRoutes(app: Express, deps: ReferralDriveRouteDeps): void {
  const enabled = deps.enabled ?? (() => REFERRAL_DRIVES_ENABLED);
  const access = deps.access ?? getVerifiedWorkEmailAccess;
  const now = deps.now ?? (() => new Date());
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());
  let created: Promise<ReferralDriveStore> | undefined;
  const loadStore = (): Promise<ReferralDriveStore> => {
    if (deps.store) return Promise.resolve(deps.store);
    return created ??= getDb().then(db => {
      if (!db) throw new Error("Referral drives database unavailable");
      return createReferralDriveStore(db);
    });
  };

  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response): void => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1_000))));
    fail(res, 429, { error: "rate_limited" });
  };
  const limitOptions = {
    windowMs, limit: deps.rateLimitMax ?? RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany,
  };
  const publishLimit = rateLimit(limitOptions);
  const readLimit = rateLimit(limitOptions);
  const coHostLimit = rateLimit(limitOptions);
  const closeLimit = rateLimit(limitOptions);

  /** Signed-in caller or a response already sent (401 sign_in_required / scrubbed 503). */
  async function signedIn(req: Request, res: Response, route: DriveRoute): Promise<ReferralDriveRouteIdentity | undefined> {
    let identity: ReferralDriveRouteIdentity | undefined | null;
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
    return identity;
  }

  /** Verified work-email proof or a response already sent (403 verify_work_email / scrubbed 503). */
  async function verified(res: Response, identity: ReferralDriveRouteIdentity, route: DriveRoute): Promise<boolean> {
    let proof: { workEmailDomain?: string | null } | undefined;
    try {
      proof = await access(identity.account.id);
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, { error: "temporarily_unavailable" });
      return false;
    }
    if (!proof?.workEmailDomain) {
      fail(res, 403, { error: "verify_work_email" });
      return false;
    }
    return true;
  }

  /** Work-email-code session proof: true passes, false answers 403, null means a response was sent. */
  async function sessionPasses(req: Request, res: Response, identity: ReferralDriveRouteIdentity, route: DriveRoute): Promise<boolean | null> {
    let passes: boolean;
    try {
      passes = await referrerSessionPasses(req, identity, await loadGate());
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, { error: "temporarily_unavailable" });
      return null;
    }
    if (!passes) {
      res.status(403).json(workEmailCodeRequiredBody());
      return false;
    }
    return true;
  }

  function publishFailure(res: Response, error: Extract<ReferralDrivePublishResult, { ok: false }>["error"]): Response {
    if (error === "operation_conflict") return fail(res, 409, { error: "operation_conflict" });
    if (error === "not_verified_employee") return fail(res, 403, { error: "verify_work_email" });
    if (error === "invalid_input") return fail(res, 400, { error: "invalid_input" });
    if (error === "not_available") return fail(res, 404, { error: "not_available" });
    return fail(res, 503, { error: "temporarily_unavailable" });
  }

  function joinFailure(res: Response, error: Extract<ReferralDriveJoinResult, { ok: false }>["error"]): Response {
    if (error === "invalid_input") return fail(res, 400, { error: "invalid_input" });
    if (error === "not_verified_employee") return fail(res, 403, { error: "company_employee_required" });
    if (error === "not_available") return fail(res, 404, { error: "not_available" });
    return fail(res, 503, { error: "temporarily_unavailable" });
  }

  function closeFailure(res: Response, error: Extract<ReferralDriveCloseResult, { ok: false }>["error"]): Response {
    if (error === "invalid_input") return fail(res, 400, { error: "invalid_input" });
    if (error === "not_available") return fail(res, 404, { error: "not_available" });
    return fail(res, 503, { error: "temporarily_unavailable" });
  }

  app.post("/api/drives", publishLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "forbidden_origin" });
    const identity = await signedIn(req, res, "publish");
    if (!identity) return;
    if (!await verified(res, identity, "publish")) return;
    const passes = await sessionPasses(req, res, identity, "publish");
    if (passes === null) return;
    if (!passes) return;
    const body = referralDriveCreateSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    let result: ReferralDrivePublishResult;
    try {
      result = await (await loadStore()).publish({ userId: identity.account.id, input: body.data, now: now() });
    } catch {
      reportUnavailable(res, "publish");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    if (!result.ok) return publishFailure(res, result.error);
    const drive = publicReferralDriveSchema.safeParse(result.drive);
    if (!drive.success) {
      reportUnavailable(res, "publish");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    return res.status(result.replayed ? 200 : 201).json(drive.data);
  });

  app.get("/api/drives", readLimit, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    let drives: unknown;
    try {
      drives = await (await loadStore()).listPublic({ now: now() });
    } catch {
      reportUnavailable(res, "list");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    const parsed = publicReferralDrivesResponseSchema.safeParse({ drives });
    if (!parsed.success) {
      reportUnavailable(res, "list");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    return res.status(200).json(parsed.data);
  });

  app.get("/api/drives/:slug", readLimit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const params = referralDriveSlugSchema.safeParse(req.params.slug);
    if (!params.success) return fail(res, 404, { error: "not_available" });
    let drive: unknown;
    try {
      drive = await (await loadStore()).readPublic({ slug: params.data, now: now() });
    } catch {
      reportUnavailable(res, "read");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    if (drive === null) return fail(res, 404, { error: "not_available" });
    const parsed = publicReferralDriveSchema.safeParse(drive);
    if (!parsed.success) {
      reportUnavailable(res, "read");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    return res.status(200).json(parsed.data);
  });

  app.post("/api/drives/co-host", coHostLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "forbidden_origin" });
    const identity = await signedIn(req, res, "co_host");
    if (!identity) return;
    if (!await verified(res, identity, "co_host")) return;
    const passes = await sessionPasses(req, res, identity, "co_host");
    if (passes === null) return;
    if (!passes) return;
    const body = referralDriveCoHostJoinSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    let result: ReferralDriveJoinResult;
    try {
      result = await (await loadStore()).joinCoHost({ userId: identity.account.id, slug: body.data.slug, now: now() });
    } catch {
      reportUnavailable(res, "co_host");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    if (!result.ok) return joinFailure(res, result.error);
    return res.status(result.already ? 200 : 201).json(coHostReceiptSchema.parse({ slug: body.data.slug, coHost: true }));
  });

  app.post("/api/drives/:slug/close", closeLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "forbidden_origin" });
    const identity = await signedIn(req, res, "close");
    if (!identity) return;
    const params = referralDriveSlugSchema.safeParse(req.params.slug);
    if (!params.success) return fail(res, 404, { error: "not_available" });
    let result: ReferralDriveCloseResult;
    try {
      result = await (await loadStore()).close({
        userId: identity.account.id, role: identity.account.role ?? null, slug: params.data, now: now(),
      });
    } catch {
      reportUnavailable(res, "close");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    if (!result.ok) return closeFailure(res, result.error);
    return res.status(200).json(closeReceiptSchema.parse({ slug: params.data, state: "closed" }));
  });
}
