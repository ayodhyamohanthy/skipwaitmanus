// OUTCOME-api (packet §3.3, D-426): participant outcome reports and anonymous company outcome
// counts. Released by OUTCOME-tracking; when the switch is off (the one-line rollback) every
// path answers 404 before body parsing, identity, schema or store work. Private routes apply the existing
// referrer session proof only after the store establishes the actor is the accepted referrer,
// so seekers keep their own path. Bodies, responses and failures come only from the shared
// closed contracts; diagnostics carry closed codes and never identities, bodies or canaries.
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { companySlugSchema } from "../shared/companies";
import {
  REFERRAL_OUTCOMES_ENABLED, companyOutcomesSchema, referralOutcomeErrorSchema, referralOutcomeParamsSchema,
  referralOutcomeQuerySchema, referralOutcomeStateSchema, referralOutcomeWriteResultSchema,
  referralOutcomeWriteSchema, type CompanyOutcomes, type ReferralOutcomeError,
} from "../shared/referralOutcomes";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { CompanyOutcomeUnavailableError, loadCompanyOutcomes } from "./companyOutcomeCounts";
import {
  defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps,
} from "./referrerSessionGate";
import {
  readReferralOutcomes, writeReferralOutcome, type ReferralOutcomeReadStoreResult, type ReferralOutcomeStore,
  type ReferralOutcomeWriteStoreResult,
} from "./referralOutcomeStore";
import { captureServerError } from "./sentry";

const PRIVATE_OUTCOMES_PATH = /^\/api\/company-referrals\/[^/]+\/outcomes\/?$/;
const COMPANY_OUTCOMES_PATH = /^\/api\/companies\/[^/]+\/outcomes\/?$/;
const RATE_LIMIT_PER_MINUTE = 60;
type ReportRoute = "read" | "write" | "company_counts";
type ReadFailure = Extract<ReferralOutcomeReadStoreResult, { ok: false }>["error"];
type WriteFailure = Exclude<Extract<ReferralOutcomeWriteStoreResult, { ok: false }>["error"], "revision_conflict">;

const READ_ERROR_STATUS: Record<ReadFailure, number> = {
  not_available: 404, work_email_code_required: 403, invalid_input: 400, temporarily_unavailable: 503,
};
const WRITE_ERROR_STATUS: Record<WriteFailure, number> = {
  not_available: 404, not_referred: 409, work_email_code_required: 403, operation_conflict: 409,
  invalid_input: 400, temporarily_unavailable: 503,
};

export type ReferralOutcomeRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined | null>;
  store?: ReferralOutcomeStore;
  readCompanyOutcomes?: (slug: string) => Promise<CompanyOutcomes | null>;
  enabled?: () => boolean;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  /** Test overrides only; production uses 60 requests a minute per route. */
  rateLimitMax?: number;
  rateWindowMs?: number;
};

function fail(res: Response, status: number, body: ReferralOutcomeError): Response {
  return res.status(status).json(referralOutcomeErrorSchema.parse(body));
}

/** Fixed closed-code diagnostics only: never the caught error, SQL, body, identity or canary. */
function reportUnavailable(res: Response, route: ReportRoute): void {
  try {
    captureServerError(new Error("Referral outcome request failed"), { feature: "referral_outcomes", route });
    res.locals.errorReported = true;
  } catch {
    // Reporting must never change the response.
  }
  try {
    console.error("[ReferralOutcomes] request failed", { route });
  } catch {
    // Same.
  }
}

/**
 * Early switch gate (mounted before body parsers, session renewal and identity work):
 * off answers 404 and every outcome response carries its cache directive from this boundary.
 */
export function createReferralOutcomeFeatureGate(enabled: () => boolean = () => REFERRAL_OUTCOMES_ENABLED): RequestHandler {
  return (req, res, next) => {
    const privateRoute = PRIVATE_OUTCOMES_PATH.test(req.path);
    const companyRoute = COMPANY_OUTCOMES_PATH.test(req.path);
    if (!privateRoute && !companyRoute) return next();
    res.set("Cache-Control", privateRoute ? "private, no-store" : "no-store");
    if (enabled()) return next();
    fail(res, 404, { error: "not_available" });
  };
}

/** Production gate for the shared switch (released true by OUTCOME-tracking; false is the rollback). */
export const referralOutcomeFeatureGateMiddleware: RequestHandler = createReferralOutcomeFeatureGate();

export function registerReferralOutcomeRoutes(app: Express, deps: ReferralOutcomeRouteDeps): void {
  const enabled = deps.enabled ?? (() => REFERRAL_OUTCOMES_ENABLED);
  const store = (): ReferralOutcomeStore => deps.store ?? {
    read: readReferralOutcomes, write: writeReferralOutcome,
  };
  const readCompanyOutcomes = deps.readCompanyOutcomes ?? ((slug: string) => loadCompanyOutcomes({ slug }));
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());

  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response): void => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1_000))));
    fail(res, 429, { error: "rate_limited" });
  };
  const limitOptions = {
    windowMs, limit: deps.rateLimitMax ?? RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany,
  };
  const readLimit = rateLimit(limitOptions);
  const writeLimit = rateLimit(limitOptions);
  const companyLimit = rateLimit(limitOptions);

  /** Signed-in caller or a response already sent (401 sign_in_required / scrubbed 503). */
  async function signedInIdentity(req: Request, res: Response, route: "read" | "write"): Promise<GateIdentity | undefined> {
    let identity: GateIdentity | undefined | null;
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

  /**
   * Actor-specific work-email proof: evaluated only when the store already established the actor
   * is the accepted referrer. A failure to read the proof is an outage (503), never a 403 claim.
   */
  async function freshReferrerProof(
    req: Request, res: Response, identity: GateIdentity, route: "read" | "write",
  ): Promise<boolean | undefined> {
    try {
      return await referrerSessionPasses(req, identity, await loadGate());
    } catch {
      reportUnavailable(res, route);
      fail(res, 503, { error: "temporarily_unavailable" });
      return undefined;
    }
  }

  async function readOutcome(req: Request, res: Response, identity: GateIdentity, requestId: number): Promise<void> {
    const read = (referrerSessionFresh: boolean) => store().read({
      requestId, actorUserId: identity.account.id, referrerSessionFresh,
    });
    let result: ReferralOutcomeReadStoreResult;
    try {
      result = await read(false);
    } catch {
      reportUnavailable(res, "read");
      fail(res, 503, { error: "temporarily_unavailable" });
      return;
    }
    if (!result.ok && result.error === "work_email_code_required") {
      const proof = await freshReferrerProof(req, res, identity, "read");
      if (proof === undefined) return;
      if (!proof) {
        fail(res, 403, { error: "work_email_code_required" });
        return;
      }
      try {
        result = await read(true);
      } catch {
        reportUnavailable(res, "read");
        fail(res, 503, { error: "temporarily_unavailable" });
        return;
      }
    }
    if (!result.ok) {
      fail(res, READ_ERROR_STATUS[result.error], { error: result.error });
      return;
    }
    const state = referralOutcomeStateSchema.safeParse(result.state);
    if (!state.success) {
      reportUnavailable(res, "read");
      fail(res, 503, { error: "temporarily_unavailable" });
      return;
    }
    res.status(200).json(state.data);
  }

  async function writeOutcome(
    req: Request, res: Response, identity: GateIdentity, requestId: number,
    input: Parameters<ReferralOutcomeStore["write"]>[0]["input"],
  ): Promise<void> {
    const write = (referrerSessionFresh: boolean) => store().write({
      requestId, actorUserId: identity.account.id, input, referrerSessionFresh,
    });
    let result: ReferralOutcomeWriteStoreResult;
    try {
      result = await write(false);
    } catch {
      reportUnavailable(res, "write");
      fail(res, 503, { error: "temporarily_unavailable" });
      return;
    }
    if (!result.ok && result.error === "work_email_code_required") {
      const proof = await freshReferrerProof(req, res, identity, "write");
      if (proof === undefined) return;
      if (!proof) {
        fail(res, 403, { error: "work_email_code_required" });
        return;
      }
      try {
        result = await write(true);
      } catch {
        reportUnavailable(res, "write");
        fail(res, 503, { error: "temporarily_unavailable" });
        return;
      }
    }
    if (!result.ok) {
      if (result.error === "revision_conflict") {
        fail(res, 409, { error: "revision_conflict", revision: result.revision });
        return;
      }
      fail(res, WRITE_ERROR_STATUS[result.error], { error: result.error });
      return;
    }
    const receipt = referralOutcomeWriteResultSchema.safeParse(result.result);
    if (!receipt.success) {
      reportUnavailable(res, "write");
      fail(res, 503, { error: "temporarily_unavailable" });
      return;
    }
    res.status(200).json(receipt.data);
  }

  app.get("/api/company-referrals/:id/outcomes", readLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const params = referralOutcomeParamsSchema.safeParse(req.params);
    if (!params.success) return fail(res, 404, { error: "not_available" });
    const identity = await signedInIdentity(req, res, "read");
    if (!identity) return;
    if (!referralOutcomeQuerySchema.safeParse(req.query).success) return fail(res, 400, { error: "invalid_input" });
    return readOutcome(req, res, identity, params.data.id);
  });

  app.put("/api/company-referrals/:id/outcomes", writeLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const params = referralOutcomeParamsSchema.safeParse(req.params);
    if (!params.success) return fail(res, 404, { error: "not_available" });
    if (!isTrustedAuthPost(req)) return fail(res, 403, { error: "invalid_input" });
    const identity = await signedInIdentity(req, res, "write");
    if (!identity) return;
    if (!referralOutcomeQuerySchema.safeParse(req.query).success) return fail(res, 400, { error: "invalid_input" });
    const body = referralOutcomeWriteSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, { error: "invalid_input" });
    return writeOutcome(req, res, identity, params.data.id, body.data);
  });

  app.get("/api/companies/:slug/outcomes", companyLimit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled()) return fail(res, 404, { error: "not_available" });
    const slug = companySlugSchema.safeParse(req.params.slug);
    if (!slug.success) return fail(res, 404, { error: "not_available" });
    if (!referralOutcomeQuerySchema.safeParse(req.query).success) return fail(res, 400, { error: "invalid_input" });
    let outcomes: CompanyOutcomes | null;
    try {
      outcomes = await readCompanyOutcomes(slug.data);
    } catch (error) {
      if (!(error instanceof CompanyOutcomeUnavailableError)) reportUnavailable(res, "company_counts");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    if (outcomes === null) return fail(res, 404, { error: "not_available" });
    const parsed = companyOutcomesSchema.safeParse(outcomes);
    if (!parsed.success) {
      reportUnavailable(res, "company_counts");
      return fail(res, 503, { error: "temporarily_unavailable" });
    }
    return res.status(200).json(parsed.data);
  });
}
