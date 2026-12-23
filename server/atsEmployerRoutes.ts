// ATS-EMPLOYER-submit (D-179, D-553 (3b); packet docs/plans/ATS-employer-submit.md §11):
// session-gated routes over the orchestration service. While ATS_EMPLOYER_SUBMIT_ENABLED is false
// every route answers 404 before body parsing, session renewal or identity work, and every answer
// carries `private, no-store`. Company and request scope always come from the server identity and
// the stored rows, never from the body. Closed errors are the only failure shape the caller sees.
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { ATS_EMPLOYER_SUBMIT_ENABLED } from "../shared/atsEmployerSubmit";
import { AtsSubmitError, createAtsEmployerSubmitService, type AtsActor, type AtsEmployerSubmitService } from "./atsEmployerSubmit";
import { captureServerError } from "./sentry";

const PRIVATE_NO_STORE = "private, no-store";
const EMPLOYER_FAMILY = /^\/api\/employer\/ats(?:\/.*)?$/;
const REQUEST_FAMILY = /^\/api\/company-referrals\/[^/]+\/ats-(?:consent|submit)(?:\/.*)?$/;

export type AtsRouteIdentity = {
  account?: { id?: number; role?: string | null };
};

export type AtsEmployerRouteDeps = {
  resolveIdentity: (req: Request) => Promise<AtsRouteIdentity | null | undefined>;
  service?: AtsEmployerSubmitService;
  enabled?: () => boolean;
  capture?: (code: string, route: string) => void;
};

/** Early switch gate: off answers 404 before body parsers, session renewal, identity or store work. */
export function createAtsEmployerSubmitFeatureGate(enabled: () => boolean = () => ATS_EMPLOYER_SUBMIT_ENABLED): RequestHandler {
  return (req, res, next) => {
    if (!EMPLOYER_FAMILY.test(req.path) && !REQUEST_FAMILY.test(req.path)) return next();
    res.set("Cache-Control", PRIVATE_NO_STORE);
    if (enabled()) return next();
    return res.status(404).json({ error: "Not found" });
  };
}

export const atsEmployerSubmitFeatureGateMiddleware: RequestHandler = createAtsEmployerSubmitFeatureGate();

function privateNoStore(res: Response): void {
  res.set("Cache-Control", PRIVATE_NO_STORE);
}

function positiveId(raw: unknown): number | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!/^[1-9][0-9]{0,9}$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647 ? value : null;
}

function actorOf(identity: AtsRouteIdentity | null | undefined): AtsActor | null {
  const id = identity?.account?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return null;
  const role = identity?.account?.role === "admin" ? "admin" : "user";
  return { userId: id, role };
}

export function registerAtsEmployerRoutes(app: Express, deps: AtsEmployerRouteDeps): void {
  const enabled = deps.enabled ?? (() => ATS_EMPLOYER_SUBMIT_ENABLED);
  let cache: AtsEmployerSubmitService | null = deps.service ?? null;
  const service = (): AtsEmployerSubmitService => {
    if (!cache) cache = createAtsEmployerSubmitService();
    return cache;
  };
  const report = (route: string, code: string): void => {
    try {
      if (deps.capture) deps.capture(code, route);
      else captureServerError(new Error("ATS employer submit request failed"), { area: "ats_employer_submit", route, code });
    } catch { /* reporting never changes the response */ }
  };

  type Handler = (req: Request, res: Response, actor: AtsActor) => Promise<Response | void>;
  const guarded = (route: string, handler: Handler) => async (req: Request, res: Response, _next: NextFunction) => {
    privateNoStore(res);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    let identity: AtsRouteIdentity | null | undefined;
    try { identity = await deps.resolveIdentity(req); }
    catch { report(route, "identity_failed"); return res.status(503).json({ error: "This is unavailable right now. Try again shortly." }); }
    if (!identity) return res.status(401).json({ error: "Sign in to continue." });
    const actor = actorOf(identity);
    if (!actor) return res.status(401).json({ error: "Sign in to continue." });
    try {
      return await handler(req, res, actor);
    } catch (error) {
      if (error instanceof AtsSubmitError) return res.status(error.status).json({ error: error.message, code: error.code });
      // Fixed metadata only: no raw payloads, tokens or driver text reach logs or responses.
      report(route, "unexpected_failure");
      return res.status(503).json({ error: "This is unavailable right now. Try again shortly." });
    }
  };

  app.get("/api/employer/ats/connections", guarded("employer_connections_list", async (_req, res, actor) => {
    const connections = await service().listConnections(actor);
    return res.json({ connections });
  }));

  app.post("/api/employer/ats/connections", guarded("employer_connections_connect", async (req, res, actor) => {
    const connection = await service().connect(actor, req.body);
    return res.status(201).json({ connection });
  }));

  app.post("/api/employer/ats/connections/:connectionId/disconnect", guarded("employer_connections_disconnect", async (req, res, actor) => {
    const connectionId = positiveId(req.params.connectionId);
    if (connectionId === null) return res.status(400).json({ error: "Check the connection and try again.", code: "invalid_input" });
    const connection = await service().disconnect(actor, connectionId);
    return res.json({ connection });
  }));

  app.get("/api/company-referrals/:requestId/ats-consent", guarded("seeker_consent_get", async (req, res, actor) => {
    const requestId = positiveId(req.params.requestId);
    if (requestId === null) return res.status(404).json({ error: "This referral request is not available.", code: "not_found" });
    const consent = await service().getSeekerConsent(actor, requestId);
    return res.json({ consent });
  }));

  app.post("/api/company-referrals/:requestId/ats-consent", guarded("seeker_consent_approve", async (req, res, actor) => {
    const requestId = positiveId(req.params.requestId);
    if (requestId === null) return res.status(404).json({ error: "This referral request is not available.", code: "not_found" });
    const consent = await service().approveSeekerConsent(actor, requestId, req.body);
    return res.json({ consent });
  }));

  app.post("/api/company-referrals/:requestId/ats-consent/withdraw", guarded("seeker_consent_withdraw", async (req, res, actor) => {
    const requestId = positiveId(req.params.requestId);
    if (requestId === null) return res.status(404).json({ error: "This referral request is not available.", code: "not_found" });
    const consent = await service().withdrawSeekerConsent(actor, requestId);
    return res.json({ consent });
  }));

  app.get("/api/company-referrals/:requestId/ats-submit", guarded("referrer_submit_get", async (req, res, actor) => {
    const requestId = positiveId(req.params.requestId);
    if (requestId === null) return res.status(404).json({ error: "This referral request is not available.", code: "not_found" });
    const submit = await service().getReferrerSubmitState(actor, requestId);
    return res.json({ submit });
  }));

  app.post("/api/company-referrals/:requestId/ats-submit", guarded("referrer_submit_send", async (req, res, actor) => {
    const requestId = positiveId(req.params.requestId);
    if (requestId === null) return res.status(404).json({ error: "This referral request is not available.", code: "not_found" });
    const receipt = await service().sendReferral(actor, requestId);
    return res.json({ receipt });
  }));
}
