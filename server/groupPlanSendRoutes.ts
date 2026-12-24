/**
 * GROUP-send routes (§6.8 / §4.1 / §4.5). Not mounted here; GROUP-api binds them once.
 *
 *   POST /api/group-plans/delegations/:delegationId/proposals   buyer proposes (Idempotency-Key required)
 *   GET  /api/group-plans/delegations/:delegationId/proposals   buyer's coarse progress on that permission
 *   GET  /api/group-plans/proposals                             candidate's own proposals
 *   GET  /api/group-plans/proposals/:approvalId                 candidate view with a fresh quote, or buyer progress
 *   POST /api/group-plans/proposals/:approvalId/decision        candidate approves or denies
 *
 * Every response is `private, no-store`. While GROUP_DELEGATED_SEND_ENABLED (which needs GROUP_PLAN_ENABLED)
 * is off, every route answers 404 before any identity or store read. Mutations need the existing session,
 * a same-origin JSON POST and the durable per-caller hourly limit; caller identity never comes from a body.
 */
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { groupPlanIdSchema } from "../shared/groupPlan";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import { jsonBodyError } from "./bodyErrors";
import { readGroupPlanFlags } from "./groupPlanFlags";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { consumeDurableLimits, durableLimiterKey, type DurableLimitStore } from "./_core/durableRateLimit";
import type { GroupPlanDelegationStore } from "./groupPlanDelegation";
import {
  decideGroupPlanSend, listGroupPlanProposals, proposeGroupPlanSend, readGroupPlanProposal,
  type GroupPlanSendCaller, type GroupPlanSendRefusal, type GroupPlanSendStore,
} from "./groupPlanSend";

export const GROUP_PLAN_PROPOSALS_PATH = "/api/group-plans/delegations/:delegationId/proposals";
export const GROUP_PLAN_CANDIDATE_PROPOSALS_PATH = "/api/group-plans/proposals";
export const GROUP_PLAN_PROPOSAL_ITEM_PATH = "/api/group-plans/proposals/:approvalId";
export const GROUP_PLAN_PROPOSAL_DECISION_PATH = "/api/group-plans/proposals/:approvalId/decision";
const BODY_LIMIT = 16 * 1024;
const HOUR_MS = 3_600_000;
/** Per-caller hourly budgets for buyer proposals and candidate decisions. */
export const GROUP_PLAN_SEND_LIMITS = { proposalsPerHour: 60, decisionsPerHour: 60 } as const;

const REFUSAL_STATUS: Record<GroupPlanSendRefusal, number> = {
  invalid_input: 400,
  not_found: 404,
  consent_required: 409,
  delegation_inactive: 409,
  group_mismatch: 409,
  account_unavailable: 403,
  requires_review: 409,
  company_unavailable: 400,
  proposal_limit: 429,
  idempotency_conflict: 409,
  approval_expired: 409,
  already_decided: 409,
  quote_changed: 409,
  insufficient_credits: 402,
  request_refused: 409,
  invalid_attachment: 400,
  request_conflict: 409,
};

/** Plain refusals; none names a candidate, document, referrer, block or decline reason. */
const REFUSAL_MESSAGE: Record<GroupPlanSendRefusal, string> = {
  invalid_input: "Check the job link, company and note, then try again.",
  not_found: "That proposal could not be found.",
  consent_required: "The candidate has not allowed this.",
  delegation_inactive: "This permission is not active.",
  group_mismatch: "That permission belongs to another group.",
  account_unavailable: "This account cannot send requests right now.",
  requires_review: "This seat is being reviewed. Nothing was sent or charged.",
  company_unavailable: "Choose a company from the list.",
  proposal_limit: "The candidate already has the most proposals waiting. Wait for a decision first.",
  idempotency_conflict: "This retry key was already used for a different proposal.",
  approval_expired: "This proposal expired. Nothing was sent or charged.",
  already_decided: "This proposal was already decided.",
  quote_changed: "The cost changed. Review the new cost before sending. Nothing was sent or charged.",
  insufficient_credits: "Your balance has no referral requests available at this level. Nothing was sent or charged.",
  request_refused: "This request cannot be sent right now. Nothing was sent or charged.",
  invalid_attachment: "One of your chosen documents is no longer available. Pick another and try again.",
  request_conflict: "Something changed at the same time. Nothing was sent or charged. Try again.",
};

export type GroupPlanSendRouteDeps<Prepared> = {
  readonly store: GroupPlanSendStore<Prepared>;
  readonly delegationStore: GroupPlanDelegationStore;
  /** The signed-in caller; undefined when signed out. Never read from the body. */
  readonly resolveCaller: (req: Request) => Promise<GroupPlanSendCaller | undefined>;
  /** The candidate's own quote for the proposal's job (the existing banded preview). */
  readonly quote?: (userId: number, jobUrl: string) => Promise<{ acceptedCost: AcceptedAskCost; coverageStatus: "covered" | "waiting_for_company_coverage" }>;
  /** Runs after a new request commits (review email/Slack dispatch); never on a replay. */
  readonly afterSend?: (input: { requestId: number; companyDomain: string; actorUserId: number; req: Request }) => void;
  readonly enabled?: () => boolean;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly limitStore?: DurableLimitStore | null;
  readonly recordActivity?: (input: {
    actorUserId?: number; action: string; outcome: "success" | "failure" | "denied";
    resourceType?: string; resourceId?: string; metadata?: Record<string, string | number | boolean | null>;
  }) => Promise<unknown>;
};

export function registerGroupPlanSendRoutes<Prepared>(app: Express, deps: GroupPlanSendRouteDeps<Prepared>): void {
  const enabled = deps.enabled ?? (() => readGroupPlanFlags().delegatedSendEnabled);
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");
  const notFound = (res: Response) => noStore(res).status(404).json({ code: "not_found", error: "Not found" });
  const refusal = (res: Response, code: GroupPlanSendRefusal, currentCost?: AcceptedAskCost) =>
    noStore(res).status(REFUSAL_STATUS[code]).json({ code, error: REFUSAL_MESSAGE[code], ...(currentCost ? { currentCost } : {}) });
  const tooMany = (_req: Request, res: Response) => {
    noStore(res).status(429).json({ code: "rate_limited", error: "Too many requests. Wait a minute and try again." });
  };
  const proposeRateLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const decideRateLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const readRateLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });

  const callerOf = async (req: Request): Promise<GroupPlanSendCaller | undefined> => {
    try { return await deps.resolveCaller(req); } catch { return undefined; }
  };
  const idParam = (req: Request, name: "delegationId" | "approvalId"): string | null => {
    const value = typeof req.params[name] === "string" ? req.params[name] : "";
    return groupPlanIdSchema.safeParse(value).success ? value : null;
  };
  /** Off first (404 before anything else), then JSON only with a small body limit. */
  const gateJsonPost = (req: Request, res: Response, next: NextFunction) => {
    noStore(res);
    if (!enabled()) { notFound(res); return; }
    if (!req.is("application/json")) { res.status(400).json({ code: "invalid_input", error: "Send a JSON body." }); return; }
    express.json({ limit: BODY_LIMIT })(req, res, error => {
      if (error) { const failure = jsonBodyError(error); res.status(failure.status).json({ code: "invalid_input", ...failure.body }); return; }
      next();
    });
  };
  const gateRead = (_req: Request, res: Response, next: NextFunction) => {
    noStore(res);
    if (!enabled()) { notFound(res); return; }
    next();
  };
  const admit = async (res: Response, caller: GroupPlanSendCaller, namespace: string, limit: number): Promise<boolean> => {
    const admission = await consumeDurableLimits([{ key: durableLimiterKey(namespace, String(caller.userId)), windowMs: HOUR_MS, limit }],
      { store: deps.limitStore, now: now() });
    if (admission.allowed) return true;
    if (admission.reason === "rate_limited") {
      res.set("Retry-After", String(admission.retryAfterSeconds));
      res.status(429).json({ code: "rate_limited", error: "Too many requests. Try again later." });
    } else {
      res.status(503).json({ code: "unavailable", error: "We could not check your limit right now." });
    }
    return false;
  };
  const activity = (input: Parameters<NonNullable<GroupPlanSendRouteDeps<Prepared>["recordActivity"]>>[0]) => {
    void deps.recordActivity?.(input).catch(() => undefined);
  };

  app.post(GROUP_PLAN_PROPOSALS_PATH, gateJsonPost, proposeRateLimit, async (req, res) => {
    if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to propose a request." });
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to propose a request." });
    const delegationId = idParam(req, "delegationId");
    if (!delegationId) return refusal(res, "consent_required");
    const clientKey = (req.get("Idempotency-Key") ?? "").trim();
    if (!/^[\x21-\x7E]{16,64}$/.test(clientKey)) return res.status(428).json({ code: "invalid_input", error: "A valid Idempotency-Key header is required" });
    try {
      if (!await admit(res, caller, "group-send-propose", GROUP_PLAN_SEND_LIMITS.proposalsPerHour)) return;
      const result = await proposeGroupPlanSend({
        caller, delegationId, proposal: req.body, clientKey, now: new Date(now()), store: deps.store,
        delegationStore: deps.delegationStore, newId,
      });
      if (!result.ok) {
        activity({ actorUserId: caller.userId, action: "group.send.proposal_refused", outcome: "denied", resourceType: "group_delegation", resourceId: delegationId, metadata: { reason: result.code } });
        return refusal(res, result.code);
      }
      activity({ actorUserId: caller.userId, action: "group.send.proposed", outcome: "success", resourceType: "group_send_approval", resourceId: result.proposal.id, metadata: { actorRole: "buyer", replayed: result.replayed } });
      return res.status(result.replayed ? 200 : 201).json({ ok: true, proposal: result.proposal, replayed: result.replayed });
    } catch {
      return res.status(503).json({ code: "unavailable", error: "We could not save that proposal. Nothing was sent." });
    }
  });

  app.get(GROUP_PLAN_PROPOSALS_PATH, gateRead, readRateLimit, async (req, res) => {
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to see proposals." });
    const delegationId = idParam(req, "delegationId");
    if (!delegationId) return notFound(res);
    try {
      const listed = await listGroupPlanProposals({ caller, delegationId, now: new Date(now()), store: deps.store, delegationStore: deps.delegationStore });
      if (!listed || listed.role !== "buyer") return notFound(res);
      return res.json({ proposals: listed.proposals });
    } catch {
      return res.status(503).json({ code: "unavailable", error: "We could not load proposals." });
    }
  });

  app.get(GROUP_PLAN_CANDIDATE_PROPOSALS_PATH, gateRead, readRateLimit, async (req, res) => {
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to see proposals." });
    try {
      const listed = await listGroupPlanProposals({ caller, now: new Date(now()), store: deps.store, delegationStore: deps.delegationStore });
      return res.json({ proposals: listed?.role === "candidate" ? listed.proposals : [] });
    } catch {
      return res.status(503).json({ code: "unavailable", error: "We could not load proposals." });
    }
  });

  app.get(GROUP_PLAN_PROPOSAL_ITEM_PATH, gateRead, readRateLimit, async (req, res) => {
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to see this proposal." });
    const approvalId = idParam(req, "approvalId");
    if (!approvalId) return notFound(res);
    try {
      const view = await readGroupPlanProposal({
        caller, approvalId, now: new Date(now()), store: deps.store, delegationStore: deps.delegationStore,
        ...(deps.quote ? { quote: deps.quote } : {}),
      });
      if (!view) return notFound(res);
      return res.json(view);
    } catch {
      return res.status(503).json({ code: "unavailable", error: "We could not load this proposal." });
    }
  });

  app.post(GROUP_PLAN_PROPOSAL_DECISION_PATH, gateJsonPost, decideRateLimit, async (req, res) => {
    if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to decide on a proposal." });
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to decide on this proposal." });
    const approvalId = idParam(req, "approvalId");
    if (!approvalId) return refusal(res, "not_found");
    try {
      if (!await admit(res, caller, "group-send-decide", GROUP_PLAN_SEND_LIMITS.decisionsPerHour)) return;
      const result = await decideGroupPlanSend({ caller, approvalId, decision: req.body, now: new Date(now()), store: deps.store });
      if (!result.ok) {
        activity({ actorUserId: caller.userId, action: "group.send.decision_refused", outcome: "denied", resourceType: "group_send_approval", resourceId: approvalId, metadata: { reason: result.code } });
        return refusal(res, result.code, result.currentCost);
      }
      if (result.state !== "sent") {
        activity({ actorUserId: caller.userId, action: `group.send.${result.state}`, outcome: "success", resourceType: "group_send_approval", resourceId: approvalId, metadata: { actorRole: "candidate" } });
        return res.json({ ok: true, state: result.state });
      }
      activity({ actorUserId: caller.userId, action: "group.send.sent", outcome: "success", resourceType: "referral_request", resourceId: String(result.requestId), metadata: { actorRole: "candidate", replayed: result.replayed, approvalId } });
      if (!result.replayed && result.companyDomain !== null && deps.afterSend) {
        try { deps.afterSend({ requestId: result.requestId, companyDomain: result.companyDomain, actorUserId: caller.userId, req }); } catch { /* delivery keeps its own durable retry */ }
      }
      return res.status(result.replayed ? 200 : 201).json({
        ok: true, state: "sent", requestId: result.requestId, replayed: result.replayed,
        ...(result.coverageStatus ? { coverageStatus: result.coverageStatus } : {}),
      });
    } catch {
      // A failure here may follow a commit whose answer was lost, so claim nothing; a retry replays, never sends twice.
      return res.status(503).json({ code: "unavailable", error: "We could not confirm this request. Try again: a retry never sends or charges twice." });
    }
  });
}
