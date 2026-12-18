// CLARIFY-backend (D-475): anonymous pre-accept one-question/one-reply routes.
//   GET  /api/company-referrals/:requestId/pre-accept-question
//   POST /api/company-referrals/:requestId/pre-accept-question
//   POST /api/company-referrals/:requestId/pre-accept-question/reply
// The switch PRE_ACCEPT_QUESTION_ENABLED answers 404 before body parsing, identity or store work.
// The request id is route-bound; the store owns all authority, ownership, blocks and current-claim checks.
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  PRE_ACCEPT_QUESTION_ENABLED, PRE_ACCEPT_QUESTION_ERRORS, preAcceptQuestionAskSchema,
  preAcceptQuestionErrorSchema, preAcceptQuestionMutationSchema, preAcceptQuestionReadSchema,
  preAcceptQuestionReplySchema, type PreAcceptQuestionErrorCode,
} from "../shared/preAcceptQuestion";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import {
  defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps,
} from "./referrerSessionGate";
import {
  askPreAcceptQuestion, readPreAcceptQuestion, replyPreAcceptQuestion, sweepPreAcceptQuestionOutbox,
  type PreAcceptQuestionStore, type PreAcceptQuestionSweepResult,
} from "./preAcceptQuestionStore";
import { captureServerError } from "./sentry";

const PRIVATE_PATH = /^\/api\/company-referrals\/[^/]+\/pre-accept-question(?:\/reply)?\/?$/;
const MAX_REQUEST_ID = 2_147_483_647;

export type PreAcceptQuestionRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined | null>;
  store?: PreAcceptQuestionStore;
  enabled?: () => boolean;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  sweep?: (input: { questionId?: string; limit?: number }) => Promise<PreAcceptQuestionSweepResult>;
};

const ERROR_STATUS: Record<PreAcceptQuestionErrorCode, number> = {
  not_available_yet: 404, invalid_input: 400, not_found: 404, claim_changed: 409, claim_ended: 409,
  question_already_sent: 409, reply_already_sent: 409, idempotency_conflict: 409, temporarily_unavailable: 503,
};

function fail(res: Response, status: number, error: PreAcceptQuestionErrorCode): Response {
  return res.status(status).set("Cache-Control", "private, no-store").json(preAcceptQuestionErrorSchema.parse({
    error, message: PRE_ACCEPT_QUESTION_ERRORS[error],
  }));
}

function reportUnavailable(res: Response, route: "read" | "ask" | "reply"): void {
  try {
    captureServerError(new Error("Pre-accept question request failed"), { area: "pre_accept_question", route });
    res.locals.errorReported = true;
  } catch { /* reporting never changes the response */ }
  try { console.error("[PreAcceptQuestion] request failed", { route }); } catch { /* same */ }
}

function requestIdOf(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return undefined;
  const requestId = Number(value);
  return Number.isSafeInteger(requestId) && requestId <= MAX_REQUEST_ID ? requestId : undefined;
}

/** Early switch gate: off answers 404 before body parsers, session renewal, identity or store work. */
export function createPreAcceptQuestionFeatureGate(enabled: () => boolean = () => PRE_ACCEPT_QUESTION_ENABLED): RequestHandler {
  return (req, res, next) => {
    if (!PRIVATE_PATH.test(req.path)) return next();
    res.set("Cache-Control", "private, no-store");
    if (enabled()) return next();
    return fail(res, 404, "not_available_yet");
  };
}

export const preAcceptQuestionFeatureGateMiddleware: RequestHandler = createPreAcceptQuestionFeatureGate();

export function registerPreAcceptQuestionRoutes(app: Express, deps: PreAcceptQuestionRouteDeps): void {
  const enabled = deps.enabled ?? (() => PRE_ACCEPT_QUESTION_ENABLED);
  const store = (): PreAcceptQuestionStore => deps.store ?? {
    read: readPreAcceptQuestion, ask: askPreAcceptQuestion, reply: replyPreAcceptQuestion,
    sweepOutbox: async input => sweepPreAcceptQuestionOutbox(input),
  };
  const sweep = deps.sweep ?? ((input: { questionId?: string; limit?: number }) => sweepPreAcceptQuestionOutbox(input));
  const limitOptions = {
    windowMs: 60_000, limit: 60, standardHeaders: "draft-7" as const, legacyHeaders: false,
    handler: (_req: Request, res: Response): void => { res.set("Retry-After", "60"); fail(res, 429, "temporarily_unavailable"); },
  };
  const readLimit = rateLimit(limitOptions);
  const askLimit = rateLimit(limitOptions);
  const replyLimit = rateLimit(limitOptions);
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());

  async function signedIn(req: Request, res: Response, route: "read" | "ask" | "reply"): Promise<GateIdentity | undefined> {
    let identity: GateIdentity | undefined | null;
    try { identity = await deps.resolveIdentity(req); }
    catch { reportUnavailable(res, route); fail(res, 503, "temporarily_unavailable"); return undefined; }
    if (!identity) { fail(res, 401, "not_found"); return undefined; }
    return identity;
  }

  async function freshProof(req: Request, res: Response, identity: GateIdentity, route: "ask" | "reply"): Promise<boolean | undefined> {
    try { return await referrerSessionPasses(req, identity, await loadGate()); }
    catch { reportUnavailable(res, route); fail(res, 503, "temporarily_unavailable"); return undefined; }
  }

  function triggerSweep(questionId: string): void {
    void Promise.resolve().then(() => sweep({ questionId, limit: 1 })).catch(() => undefined);
  }

  app.get("/api/company-referrals/:id/pre-accept-question", readLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_available_yet");
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, "not_found");
    const identity = await signedIn(req, res, "read");
    if (!identity) return;
    if (Object.keys(req.query).length > 0) return fail(res, 400, "invalid_input");
    let result;
    try { result = await store().read({ requestId, actorUserId: identity.account.id, referrerSessionFresh: false }); }
    catch { reportUnavailable(res, "read"); return fail(res, 503, "temporarily_unavailable"); }
    if (!result.ok && result.error === "work_email_code_required") {
      let proof: boolean | undefined;
      try { proof = await referrerSessionPasses(req, identity, await loadGate()); }
      catch { reportUnavailable(res, "read"); return fail(res, 503, "temporarily_unavailable"); }
      if (!proof) return res.status(200).json({ state: "unavailable" });
      try { result = await store().read({ requestId, actorUserId: identity.account.id, referrerSessionFresh: true }); }
      catch { reportUnavailable(res, "read"); return fail(res, 503, "temporarily_unavailable"); }
    }
    if (!result.ok) {
      if (result.error === "work_email_code_required") return res.status(200).json({ state: "unavailable" });
      if (result.error === "temporarily_unavailable") reportUnavailable(res, "read");
      return fail(res, ERROR_STATUS[result.error], result.error);
    }
    const parsed = preAcceptQuestionReadSchema.safeParse(result.state);
    if (!parsed.success) { reportUnavailable(res, "read"); return fail(res, 503, "temporarily_unavailable"); }
    return res.status(200).json(parsed.data);
  });

  app.post("/api/company-referrals/:id/pre-accept-question", askLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_available_yet");
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "invalid_input");
    const identity = await signedIn(req, res, "ask");
    if (!identity) return;
    if (Object.keys(req.query).length > 0) return fail(res, 400, "invalid_input");
    const body = preAcceptQuestionAskSchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, "invalid_input");
    let result;
    try { result = await store().ask({ requestId, actorUserId: identity.account.id, input: body.data, referrerSessionFresh: false }); }
    catch { reportUnavailable(res, "ask"); return fail(res, 503, "temporarily_unavailable"); }
    if (!result.ok && result.error === "work_email_code_required") {
      const proof = await freshProof(req, res, identity, "ask");
      if (proof === undefined) return;
      if (!proof) return fail(res, 403, "not_found");
      try { result = await store().ask({ requestId, actorUserId: identity.account.id, input: body.data, referrerSessionFresh: true }); }
      catch { reportUnavailable(res, "ask"); return fail(res, 503, "temporarily_unavailable"); }
    }
    if (!result.ok) {
      if (result.error === "work_email_code_required") return fail(res, 403, "not_found");
      if (result.error === "temporarily_unavailable") reportUnavailable(res, "ask");
      return fail(res, ERROR_STATUS[result.error], result.error);
    }
    const parsed = preAcceptQuestionMutationSchema.safeParse(result.result);
    if (!parsed.success) { reportUnavailable(res, "ask"); return fail(res, 503, "temporarily_unavailable"); }
    res.status(200).json(parsed.data);
    triggerSweep(parsed.data.clarification.questionId);
  });

  app.post("/api/company-referrals/:id/pre-accept-question/reply", replyLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return fail(res, 404, "not_available_yet");
    const requestId = requestIdOf(req.params.id);
    if (requestId === undefined) return fail(res, 404, "not_found");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "invalid_input");
    const identity = await signedIn(req, res, "reply");
    if (!identity) return;
    if (Object.keys(req.query).length > 0) return fail(res, 400, "invalid_input");
    const body = preAcceptQuestionReplySchema.safeParse(req.body === undefined ? {} : req.body);
    if (!body.success) return fail(res, 400, "invalid_input");
    let result;
    try { result = await store().reply({ requestId, actorUserId: identity.account.id, input: body.data, referrerSessionFresh: false }); }
    catch { reportUnavailable(res, "reply"); return fail(res, 503, "temporarily_unavailable"); }
    if (!result.ok) {
      if (result.error === "work_email_code_required") return fail(res, 403, "not_found");
      if (result.error === "temporarily_unavailable") reportUnavailable(res, "reply");
      return fail(res, ERROR_STATUS[result.error], result.error);
    }
    const parsed = preAcceptQuestionMutationSchema.safeParse(result.result);
    if (!parsed.success) { reportUnavailable(res, "reply"); return fail(res, 503, "temporarily_unavailable"); }
    res.status(200).json(parsed.data);
    triggerSweep(parsed.data.clarification.questionId);
  });
}
