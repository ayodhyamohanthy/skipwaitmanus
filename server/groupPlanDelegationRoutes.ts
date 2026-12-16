/**
 * GROUP-delegation routes (§6.8 / §4.1): candidate-only consent and revocation of a buyer's
 * draft/propose permission. The routes are not mounted here; GROUP-api binds them once.
 *
 *   GET  /api/group-plans/delegations/:delegationId           candidate or buyer view
 *   POST /api/group-plans/delegations                         candidate consent
 *   POST /api/group-plans/delegations/:delegationId/revoke     candidate revocation
 *
 * Every response is `private, no-store`. When GROUP_PLAN_ENABLED is off, each route answers 404
 * before any identity or store read. Mutations require the existing session and same-origin POST.
 */
import express, { type Express, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { groupPlanIdSchema, groupPlanDelegationConsentInputSchema } from "../shared/groupPlan";
import { jsonBodyError } from "./bodyErrors";
import { readGroupPlanFlags } from "./groupPlanFlags";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { consumeDurableLimits, durableLimiterKey, type DurableLimitStore } from "./_core/durableRateLimit";
import {
  consentToDelegation, groupPlanBuyerDelegation, groupPlanDelegationStatus,
  revokeDelegation, type GroupPlanDelegationCaller, type GroupPlanDelegationRefusal, type GroupPlanDelegationStore,
} from "./groupPlanDelegation";

export const GROUP_PLAN_DELEGATION_PATH = "/api/group-plans/delegations";
export const GROUP_PLAN_DELEGATION_ITEM_PATH = "/api/group-plans/delegations/:delegationId";
export const GROUP_PLAN_DELEGATION_REVOKE_PATH = "/api/group-plans/delegations/:delegationId/revoke";
const BODY_LIMIT = 2048;
const HOUR_MS = 3_600_000;
/** Per-caller hourly budgets for candidate consent and revocation mutations. */
export const GROUP_PLAN_DELEGATION_LIMITS = { consentsPerHour: 30, revocationsPerHour: 60 } as const;

const REFUSAL_STATUS: Record<GroupPlanDelegationRefusal, number> = {
  invalid_input: 400,
  account_unavailable: 403,
  allocation_not_found: 404,
  candidate_proof_required: 403,
  payment_unverified: 409,
  requires_review: 409,
  expiry_invalid: 400,
  already_active: 409,
  consent_required: 409,
  delegation_inactive: 409,
  delegation_not_found: 404,
  group_mismatch: 409,
};

/** Plain refusals name no candidate, address, document or private history. */
const REFUSAL_MESSAGE: Record<GroupPlanDelegationRefusal, string> = {
  invalid_input: "Choose a valid permission and an expiry in the future.",
  account_unavailable: "This account cannot change permissions right now.",
  allocation_not_found: "That seat could not be found.",
  candidate_proof_required: "Only the candidate for this seat can allow a buyer to prepare proposals.",
  payment_unverified: "This seat is not paid and claimed yet.",
  requires_review: "This seat is being reviewed.",
  expiry_invalid: "Choose an expiry in the future.",
  already_active: "The buyer already has this permission.",
  consent_required: "The candidate has not allowed this.",
  delegation_inactive: "This permission is not active.",
  delegation_not_found: "That permission could not be found.",
  group_mismatch: "That permission belongs to another group.",
};

export type GroupPlanDelegationRouteDeps = {
  readonly store: GroupPlanDelegationStore;
  /** The signed-in caller; undefined when signed out. It never reads a caller from the body. */
  readonly resolveCaller: (req: Request) => Promise<GroupPlanDelegationCaller | undefined>;
  readonly enabled?: () => boolean;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly limitStore?: DurableLimitStore | null;
  readonly recordActivity?: (input: {
    actorUserId?: number; action: string; outcome: "success" | "failure" | "denied";
    resourceType?: string; resourceId?: string; metadata?: Record<string, string | number | boolean | null>;
  }) => Promise<unknown>;
};

export function registerGroupPlanDelegationRoutes(app: Express, deps: GroupPlanDelegationRouteDeps): void {
  const enabled = deps.enabled ?? (() => readGroupPlanFlags().groupPlanEnabled);
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const tooMany = (_req: Request, res: Response) => {
    noStore(res).status(429).json({ code: "rate_limited", error: "Too many permission requests. Wait a minute and try again." });
  };
  const consentRateLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const revokeRateLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });

  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");
  const notFound = (res: Response) => noStore(res).status(404).json({ code: "not_found", error: "Not found" });
  const refusal = (res: Response, code: GroupPlanDelegationRefusal) =>
    noStore(res).status(REFUSAL_STATUS[code] ?? 409).json({ code, error: REFUSAL_MESSAGE[code] ?? "This permission cannot be changed" });
  const delegationIdOf = (req: Request): string | null => {
    const value = typeof req.params.delegationId === "string" ? req.params.delegationId : "";
    return groupPlanIdSchema.safeParse(value).success ? value : null;
  };
  const rateLimitDelegationChange = async (
    res: Response, caller: GroupPlanDelegationCaller, namespace: string, limit: number,
  ): Promise<boolean> => {
    const admission = await consumeDurableLimits([{
      key: durableLimiterKey(namespace, String(caller.userId)), windowMs: HOUR_MS, limit,
    }], { store: deps.limitStore, now: now() });
    if (admission.allowed) return true;
    if (admission.reason === "rate_limited") {
      res.set("Retry-After", String(admission.retryAfterSeconds));
      res.status(429).json({ code: "rate_limited", error: "Too many permission changes. Try again later." });
    } else {
      res.status(503).json({ code: "unavailable", error: "We could not check your limit right now." });
    }
    return false;
  };

  app.get(GROUP_PLAN_DELEGATION_ITEM_PATH, async (req, res) => {
    noStore(res);
    if (!enabled()) return notFound(res);
    let caller: GroupPlanDelegationCaller | undefined;
    try { caller = await deps.resolveCaller(req); } catch { caller = undefined; }
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to see this permission." });
    const delegationId = delegationIdOf(req);
    if (!delegationId) return notFound(res);
    try {
      const delegation = await deps.store.getDelegation(delegationId);
      if (!delegation) return notFound(res);
      const instant = new Date(now());
      if (delegation.candidateId === caller.canonicalPersonId) {
        return res.json({ delegation, status: groupPlanDelegationStatus(delegation, instant) });
      }
      // A buyer sees only their own coarse permission DTO, never candidate identity or history.
      if (delegation.buyerId === caller.canonicalPersonId) {
        return res.json({ delegation: groupPlanBuyerDelegation(delegation, instant) });
      }
      return notFound(res);
    } catch {
      return res.status(500).json({ code: "unavailable", error: "We could not load that permission." });
    }
  });

  app.post(GROUP_PLAN_DELEGATION_PATH, consentRateLimit, (req, res, next) => {
    noStore(res);
    if (!enabled()) { notFound(res); return; }
    if (!req.is("application/json")) { res.status(400).json({ code: "invalid_input", error: "Send a JSON body." }); return; }
    express.json({ limit: BODY_LIMIT })(req, res, error => {
      if (error) {
        const failure = jsonBodyError(error);
        res.status(failure.status).json({ code: "invalid_input", ...failure.body }); return;
      }
      next();
    });
  }, async (req, res) => {
    if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to change a permission." });
    let caller: GroupPlanDelegationCaller | undefined;
    try { caller = await deps.resolveCaller(req); } catch { caller = undefined; }
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to consent to a permission." });
    const parsed = groupPlanDelegationConsentInputSchema.safeParse(req.body);
    if (!parsed.success) return refusal(res, "invalid_input");
    if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > BODY_LIMIT) {
      return res.status(413).json({ code: "invalid_input", error: "Request body is too large" });
    }
    try {
      if (!await rateLimitDelegationChange(res, caller, "group-delegation-consent", GROUP_PLAN_DELEGATION_LIMITS.consentsPerHour)) return;
      const result = await consentToDelegation({ caller, consent: parsed.data, now: new Date(now()), store: deps.store, newId });
      if (!result.ok) {
        void deps.recordActivity?.({ actorUserId: caller.userId, action: "group.delegation.denied", outcome: "denied", resourceType: "group_allocation", resourceId: parsed.data.allocationId, metadata: { reason: result.code } }).catch(() => undefined);
        return refusal(res, result.code);
      }
      void deps.recordActivity?.({ actorUserId: caller.userId, action: "group.delegation.consented", outcome: "success", resourceType: "group_delegation", resourceId: result.delegation.id, metadata: { allocationId: result.delegation.allocationId, revision: result.delegation.revision } }).catch(() => undefined);
      return noStore(res).json({ ok: true, delegation: result.delegation, status: result.status });
    } catch {
      return res.status(500).json({ code: "unavailable", error: "We could not grant that permission." });
    }
  });

  app.post(GROUP_PLAN_DELEGATION_REVOKE_PATH, revokeRateLimit, (req, res, next) => {
    noStore(res);
    if (!enabled()) { notFound(res); return; }
    if (!req.is("application/json")) { res.status(400).json({ code: "invalid_input", error: "Send a JSON body." }); return; }
    express.json({ limit: BODY_LIMIT })(req, res, error => {
      if (error) { const failure = jsonBodyError(error); res.status(failure.status).json({ code: "invalid_input", ...failure.body }); return; }
      next();
    });
  }, async (req, res) => {
    if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to change a permission." });
    let caller: GroupPlanDelegationCaller | undefined;
    try { caller = await deps.resolveCaller(req); } catch { caller = undefined; }
    if (!caller) return res.status(401).json({ code: "sign_in_required", error: "Sign in to revoke a permission." });
    if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > BODY_LIMIT) {
      return res.status(413).json({ code: "invalid_input", error: "Request body is too large" });
    }
    const delegationId = delegationIdOf(req);
    if (!delegationId) return refusal(res, "delegation_not_found");
    try {
      if (!await rateLimitDelegationChange(res, caller, "group-delegation-revoke", GROUP_PLAN_DELEGATION_LIMITS.revocationsPerHour)) return;
      const result = await revokeDelegation({ delegationId, caller, now: new Date(now()), store: deps.store });
      if (!result.ok) {
        void deps.recordActivity?.({ actorUserId: caller.userId, action: "group.delegation.denied", outcome: "denied", resourceType: "group_delegation", resourceId: delegationId, metadata: { reason: result.code } }).catch(() => undefined);
        return refusal(res, result.code);
      }
      void deps.recordActivity?.({ actorUserId: caller.userId, action: "group.delegation.revoked", outcome: "success", resourceType: "group_delegation", resourceId: result.delegation.id, metadata: { allocationId: result.delegation.allocationId, revision: result.delegation.revision } }).catch(() => undefined);
      return noStore(res).json({ ok: true, delegation: result.delegation, status: result.status });
    } catch {
      return res.status(500).json({ code: "unavailable", error: "We could not revoke that permission." });
    }
  });
}
