// SEEKER-wait-backend (D-438, packet docs/plans/SEEKER-wait-expectation.md §4.2/§7):
//   GET /api/company-response-time?companySlug=... | ?requestId=...
//   GET /api/admin/company-response-time
// Every answer is `private, no-store`; the shared switch off answers 404 before body
// parsing, identity or storage work. The public route returns only the coarse company
// state (never counts, ids, people or activity); the admin route returns the two
// labelled counts-only cohorts. Ownership and admin checks happen before any aggregate
// read, and every failure is a closed sanitized status.
import type { Express, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import {
  COMPANY_RESPONSE_TIME_ENABLED, companyResponseTimeAdminQuerySchema, companyResponseTimeAdminResponseSchema,
  companyResponseTimeQuerySchema, companyResponseTimeResponseSchema,
} from "../shared/companyResponseTime";
import { buildCompanyResponseTime, CompanyResponseTimeSnapshotError } from "./companyResponseTime";
import {
  COMPANY_RESPONSE_TIME_INSUFFICIENT, defaultCompanyResponseTimeSource, type CompanyResponseTimeSource,
} from "./companyResponseTimeSource";
import { captureServerError } from "./sentry";

const PUBLIC_PATH = "/api/company-response-time";
const ADMIN_PATH = "/api/admin/company-response-time";
// Prefix families so an unknown sub-path still gets the same no-store and off-404 boundary.
const PUBLIC_FAMILY = /^\/api\/company-response-time(?:\/.*)?$/;
const ADMIN_FAMILY = /^\/api\/admin\/company-response-time(?:\/.*)?$/;
const PRIVATE_NO_STORE = "private, no-store";

const OFF_MESSAGE = "Company response time is not available.";
const INVALID_QUERY_MESSAGE = "Choose one company or one request.";
const SIGN_IN_MESSAGE = "Sign in to continue.";
const COMPANY_NOT_FOUND_MESSAGE = "Company not found.";
const REQUEST_NOT_FOUND_MESSAGE = "Request not found.";
const ADMIN_REQUIRED_MESSAGE = "Administrator access is required.";
const UNAVAILABLE_MESSAGE = "Answer-time information is unavailable.";

export type CompanyResponseTimeFailureCode =
  | "identity_failed" | "source_unavailable" | "snapshot_invalid" | "response_invalid";

export type CompanyResponseTimeRouteIdentity = {
  account?: { id?: number; role?: string | null };
};

export type CompanyResponseTimeRouteDeps = {
  resolveIdentity: (req: Request) => Promise<CompanyResponseTimeRouteIdentity | null | undefined>;
  source?: () => Promise<CompanyResponseTimeSource | undefined> | CompanyResponseTimeSource | undefined;
  enabled?: () => boolean;
  now?: () => number;
  capture?: (code: CompanyResponseTimeFailureCode, route: "company" | "admin") => void;
};

function privateNoStore(res: Response): void {
  res.set("Cache-Control", PRIVATE_NO_STORE);
}

/** Early switch gate: off answers 404 before body parsers, session renewal, identity or store work. */
export function createCompanyResponseTimeFeatureGate(enabled: () => boolean = () => COMPANY_RESPONSE_TIME_ENABLED): RequestHandler {
  return (req, res, next) => {
    if (!PUBLIC_FAMILY.test(req.path) && !ADMIN_FAMILY.test(req.path)) return next();
    privateNoStore(res);
    if (enabled()) return next();
    return res.status(404).json({ error: OFF_MESSAGE });
  };
}

export const companyResponseTimeFeatureGateMiddleware: RequestHandler = createCompanyResponseTimeFeatureGate();

function accountIdOf(identity: CompanyResponseTimeRouteIdentity): number | undefined {
  const id = identity.account?.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function reportFailure(deps: CompanyResponseTimeRouteDeps, res: Response, route: "company" | "admin", code: CompanyResponseTimeFailureCode): void {
  res.locals.errorReported = true;
  try {
    if (deps.capture) deps.capture(code, route);
    else captureServerError(new Error("Company response time request failed"), { area: "company_response_time", route, code });
  } catch { /* reporting never changes the response */ }
  try { console.error("[CompanyResponseTime] request failed", { route, code }); } catch { /* same */ }
}

export function registerCompanyResponseTimeRoutes(app: Express, deps: CompanyResponseTimeRouteDeps): void {
  const enabled = deps.enabled ?? (() => COMPANY_RESPONSE_TIME_ENABLED);
  const now = deps.now ?? (() => Date.now());
  const loadSource = async (): Promise<CompanyResponseTimeSource | undefined> => (
    deps.source ? deps.source() : defaultCompanyResponseTimeSource()
  );
  const unavailable = (res: Response, route: "company" | "admin", code: CompanyResponseTimeFailureCode): Response => {
    reportFailure(deps, res, route, code);
    return res.status(503).json({ error: UNAVAILABLE_MESSAGE });
  };
  const codeFor = (error: unknown): CompanyResponseTimeFailureCode =>
    error instanceof CompanyResponseTimeSnapshotError ? "snapshot_invalid"
      : error instanceof ZodError ? "response_invalid" : "source_unavailable";
  const readNow = (): number | null => {
    try {
      const at = now();
      return Number.isSafeInteger(at) && at >= 0 && new Date(at).getUTCFullYear() <= 9999 ? at : null;
    } catch { return null; }
  };

  app.get(PUBLIC_PATH, async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return res.status(404).json({ error: OFF_MESSAGE });
    let identity: CompanyResponseTimeRouteIdentity | null | undefined;
    try { identity = await deps.resolveIdentity(req); }
    catch { return unavailable(res, "company", "identity_failed"); }
    if (!identity) return res.status(401).json({ error: SIGN_IN_MESSAGE });
    const actorUserId = accountIdOf(identity);
    if (actorUserId === undefined) return res.status(401).json({ error: SIGN_IN_MESSAGE });
    const parsed = companyResponseTimeQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: INVALID_QUERY_MESSAGE });

    let source: CompanyResponseTimeSource | undefined;
    try { source = await loadSource(); }
    catch { return unavailable(res, "company", "source_unavailable"); }
    if (!source) return unavailable(res, "company", "source_unavailable");

    let companyId: number;
    try {
      if ("companySlug" in parsed.data) {
        const resolved = await source.resolveListedCompanyId({ slug: parsed.data.companySlug });
        if (resolved === null) return res.status(404).json({ error: COMPANY_NOT_FOUND_MESSAGE });
        companyId = resolved;
      } else {
        const ownership = await source.resolveOwnedRequestCompany({ requestId: parsed.data.requestId, actorUserId });
        if (!ownership.owned) return res.status(404).json({ error: REQUEST_NOT_FOUND_MESSAGE });
        if (ownership.companyId === null) {
          return res.status(200).json(companyResponseTimeResponseSchema.parse(COMPANY_RESPONSE_TIME_INSUFFICIENT));
        }
        companyId = ownership.companyId;
      }
    } catch (error) {
      return unavailable(res, "company", codeFor(error));
    }

    const at = readNow();
    if (at === null) return unavailable(res, "company", "snapshot_invalid");
    try {
      const snapshot = await source.loadSnapshot({ nowMs: at });
      const report = buildCompanyResponseTime(snapshot, at, companyId);
      return res.status(200).json(companyResponseTimeResponseSchema.parse(report.company));
    } catch (error) {
      return unavailable(res, "company", codeFor(error));
    }
  });

  app.get(ADMIN_PATH, async (req, res) => {
    privateNoStore(res);
    if (!enabled()) return res.status(404).json({ error: OFF_MESSAGE });
    let identity: CompanyResponseTimeRouteIdentity | null | undefined;
    try { identity = await deps.resolveIdentity(req); }
    catch { return unavailable(res, "admin", "identity_failed"); }
    if (!identity) return res.status(401).json({ error: SIGN_IN_MESSAGE });
    if (identity.account?.role !== "admin") return res.status(403).json({ error: ADMIN_REQUIRED_MESSAGE });
    const parsed = companyResponseTimeAdminQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: INVALID_QUERY_MESSAGE });

    const at = readNow();
    if (at === null) return unavailable(res, "admin", "snapshot_invalid");
    try {
      const source = await loadSource();
      if (!source) return unavailable(res, "admin", "source_unavailable");
      const snapshot = await source.loadSnapshot({ nowMs: at });
      const report = buildCompanyResponseTime(snapshot, at);
      return res.status(200).json(companyResponseTimeAdminResponseSchema.parse(report.admin));
    } catch (error) {
      return unavailable(res, "admin", codeFor(error));
    }
  });
}
