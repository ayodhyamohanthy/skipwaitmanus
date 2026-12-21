/**
 * GROUP-recovery routes (§6.7, D-413, D-042). The routes are not mounted here;
 * GROUP-api registers them once. They are recovery-only, so new-creation switches
 * off never disable them (D-042): nothing here reads GROUP_PLAN_ENABLED.
 *
 *   GET  /api/admin/group-plans/review                  admin-only durable review queue
 *   POST /api/admin/group-plans/review/:allocationId    admin-only retry or acknowledgement (audit)
 *   GET  /api/group-plans/orders/:orderId/recovery      signed-in buyer's own recovery view
 *   POST /api/group-plans/orders/:orderId/recovery      signed-in buyer re-reads their provider truth
 *
 * Every response is `private, no-store`; mutations require a same-origin JSON POST;
 * the buyer routes return 404 for another buyer's order before any provider work;
 * no route moves money directly and none edits a balance.
 */
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import { groupPlanIdSchema } from "../shared/groupPlan";
import { jsonBodyError } from "./bodyErrors";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import {
  GROUP_RECOVERY_RETRY_ACTION, groupPlanRefundRecoveryRequestSchema,
  type GroupBuyerRecoveryView, type GroupPlanRecoveryService, type GroupPlanRecoveryStore,
  type GroupPlanReviewItem, type GroupRecoveryActivityInput,
} from "./groupPlanRecovery";
import {
  groupInstitutionApprovalInputSchema, type GroupInstitutionApprovalStore,
} from "./groupPlanInstitutionApprovals";

export const GROUP_PLAN_REVIEW_PATH = "/api/admin/group-plans/review";
export const GROUP_PLAN_REFUND_RECOVERY_PATH = "/api/admin/group-plans/refunds";
export const GROUP_PLAN_INSTITUTION_APPROVAL_PATH = "/api/admin/group-plans/institutions";
export const GROUP_PLAN_BUYER_RECOVERY_PATH = "/api/group-plans/orders/:orderId/recovery";
export const GROUP_PLAN_REVIEW_BODY_LIMIT = "4kb";
export const GROUP_PLAN_REVIEW_MAX_LIMIT = 200;
export const GROUP_PLAN_REVIEW_ADMIN_VIEW_ACTION = "admin.group_plan_reviews_viewed";
export const GROUP_PLAN_BUYER_RECOVERY_ACTION = "group.recovery.buyer";
export const GROUP_PLAN_REFUND_RECOVERY_ACTION = "group.refund.recovery";
export const GROUP_PLAN_INSTITUTION_APPROVAL_ACTION = "group.institution.approval";

export type GroupPlanReviewCaller = { readonly userId: number };

export type GroupPlanReviewRouteDeps = {
  readonly store: Pick<GroupPlanRecoveryStore, "listReviewItems" | "readBuyerRecoveryView" | "recordActivity">;
  readonly recovery: Pick<GroupPlanRecoveryService, "retryAllocation" | "recoverComponentPayment" | "acknowledgeReview" | "recoverRefund">;
  /** Signed-in canonical caller, or undefined. */
  readonly resolveCaller: (req: Request) => Promise<GroupPlanReviewCaller | undefined>;
  /** Returns the caller only when they hold the administrator role. */
  readonly resolveAdmin: (req: Request) => Promise<GroupPlanReviewCaller | undefined>;
  /** The configured billing site/environment; a refund recovery request must match it. */
  readonly site?: () => { readonly site: string; readonly environment: "test" | "live" };
  /** Admin institution-approval store behind the production quote witness (GROUP-qa gap 3). */
  readonly institutions?: GroupInstitutionApprovalStore;
  readonly now?: () => Date;
};

export const groupPlanReviewDecisionSchema = z.strictObject({
  decision: z.enum(["retry", "acknowledge"]),
  note: z.string().trim().max(500).nullable().optional(),
}).readonly();
export type GroupPlanReviewDecision = z.infer<typeof groupPlanReviewDecisionSchema>;

export type GroupPlanBuyerRecoveryResult = {
  readonly componentId: string;
  readonly status: string;
  readonly reason?: string;
};

export function registerGroupPlanReviewRoutes(app: Express, deps: GroupPlanReviewRouteDeps): void {
  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");
  const record = (input: GroupRecoveryActivityInput) => {
    void deps.store.recordActivity(input).catch(() => undefined);
  };
  const parseJson = (req: Request, res: Response, next: express.NextFunction) => {
    if (!req.is("application/json")) {
      noStore(res).status(400).json({ error: "Send a JSON body." });
      return;
    }
    express.json({ limit: GROUP_PLAN_REVIEW_BODY_LIMIT })(req, res, error => {
      if (error) {
        const failure = jsonBodyError(error);
        noStore(res).status(failure.status).json({ code: "invalid_input", ...failure.body });
        return;
      }
      next();
    });
  };
  const idOf = (value: unknown): string | null => {
    const parsed = groupPlanIdSchema.safeParse(typeof value === "string" ? value : "");
    return parsed.success ? parsed.data : null;
  };

  app.get(GROUP_PLAN_REVIEW_PATH, async (req, res) => {
    try {
      noStore(res);
      const admin = await deps.resolveAdmin(req).catch(() => undefined);
      if (!admin) {
        res.status(403).json({ error: "Administrator access is required" });
        return;
      }
      const parsedLimit = z.coerce.number().int().min(1).max(GROUP_PLAN_REVIEW_MAX_LIMIT).safeParse(req.query.limit ?? 100);
      const limit = parsedLimit.success ? parsedLimit.data : 100;
      const items: readonly GroupPlanReviewItem[] = await deps.store.listReviewItems(limit);
      record({
        actorUserId: admin.userId, action: GROUP_PLAN_REVIEW_ADMIN_VIEW_ACTION, outcome: "success",
        resourceType: "group_plan_review", metadata: { limit, queueCount: items.length },
      });
      res.json({ items });
    } catch {
      noStore(res).status(500).json({ error: "We could not load the Group Plan review queue" });
    }
  });

  app.post(`${GROUP_PLAN_REVIEW_PATH}/:allocationId`, parseJson, async (req, res) => {
    try {
      noStore(res);
      if (!isTrustedAuthPost(req)) {
        res.status(403).json({ error: "Use SkipWait to record this Group Plan decision." });
        return;
      }
      const admin = await deps.resolveAdmin(req).catch(() => undefined);
      if (!admin) {
        res.status(403).json({ error: "Administrator access is required" });
        return;
      }
      const allocationId = idOf(req.params.allocationId);
      if (!allocationId) {
        res.status(400).json({ error: "Invalid allocation reference" });
        return;
      }
      const body = groupPlanReviewDecisionSchema.safeParse(req.body ?? {});
      if (!body.success) {
        res.status(400).json({ error: "Choose retry recovery or acknowledge for this Group Plan item" });
        return;
      }
      const note = body.data.note ?? null;
      if (body.data.decision === "acknowledge") {
        await deps.recovery.acknowledgeReview({ allocationId, actorUserId: admin.userId, note });
        res.json({ ok: true, decision: "acknowledge", allocationId });
        return;
      }
      const result = await deps.recovery.retryAllocation(allocationId);
      record({
        actorUserId: admin.userId, action: GROUP_RECOVERY_RETRY_ACTION, outcome: "success",
        resourceType: "group_plan_allocation", resourceId: allocationId,
        metadata: { grant: result.grant, notification: result.notification, note },
      });
      res.json({ ok: true, decision: "retry", allocationId, result });
    } catch {
      noStore(res).status(500).json({ error: "We could not record this Group Plan decision. Reload the queue and try again." });
    }
  });

  // GROUP-qa gap 5: the mounted caller for `recoverRefund`. An administrator records a provider
  // credit note for one allocation's component; the recovery service re-reads the note from the
  // provider and applies the existing refund assessment (revoke unspent units, prevent activation
  // or park in review). No balance is edited here and no money moves.
  app.post(GROUP_PLAN_REFUND_RECOVERY_PATH, parseJson, async (req, res) => {
    try {
      noStore(res);
      if (!isTrustedAuthPost(req)) {
        res.status(403).json({ error: "Use SkipWait to record this Group Plan refund." });
        return;
      }
      const admin = await deps.resolveAdmin(req).catch(() => undefined);
      if (!admin) {
        res.status(403).json({ error: "Administrator access is required" });
        return;
      }
      const body = groupPlanRefundRecoveryRequestSchema.safeParse(req.body ?? {});
      if (!body.success) {
        res.status(400).json({ error: "Choose a valid Group Plan refund recovery request" });
        return;
      }
      const configured = deps.site?.();
      if (configured && (body.data.site !== configured.site || body.data.environment !== configured.environment)) {
        res.status(400).json({ error: "That refund belongs to a different billing site" });
        return;
      }
      const result = await deps.recovery.recoverRefund(body.data);
      record({
        actorUserId: admin.userId, action: GROUP_PLAN_REFUND_RECOVERY_ACTION, outcome: "success",
        resourceType: "group_plan_allocation", resourceId: body.data.allocationId,
        metadata: {
          componentId: body.data.componentId, creditNoteId: body.data.creditNoteId,
          status: result.applied.status, source: body.data.source,
        },
      });
      res.json({ ok: true, result });
    } catch {
      noStore(res).status(500).json({ error: "We could not record this Group Plan refund. Reload the queue and try again." });
    }
  });

  // GROUP-qa gap 3: an administrator approves or revokes an institution for the Group Plan
  // institution-only 10% (D-413 (4)(a)). The quote witness reads this decision; buyer input and
  // email domains never assert it. No price or money rule changes here.
  app.post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH, parseJson, async (req, res) => {
    try {
      noStore(res);
      if (!isTrustedAuthPost(req)) {
        res.status(403).json({ error: "Use SkipWait to record this Group Plan institution decision." });
        return;
      }
      const admin = await deps.resolveAdmin(req).catch(() => undefined);
      if (!admin) {
        res.status(403).json({ error: "Administrator access is required" });
        return;
      }
      if (!deps.institutions) {
        res.status(503).json({ error: "Group Plan institution approvals are unavailable right now" });
        return;
      }
      const body = groupInstitutionApprovalInputSchema.safeParse(req.body ?? {});
      if (!body.success) {
        res.status(400).json({ error: "Choose a valid Group Plan institution decision" });
        return;
      }
      const configured = deps.site?.();
      if (configured && (body.data.site !== configured.site || body.data.environment !== configured.environment)) {
        res.status(400).json({ error: "That institution belongs to a different billing site" });
        return;
      }
      const decision = await deps.institutions.decide({
        ...body.data, actorUserId: admin.userId, now: (deps.now ?? (() => new Date()))(),
      });
      record({
        actorUserId: admin.userId, action: GROUP_PLAN_INSTITUTION_APPROVAL_ACTION, outcome: "success",
        resourceType: "group_institution", resourceId: String(body.data.buyerCanonicalPersonId),
        metadata: { status: decision.status, note: body.data.note ?? null },
      });
      res.json({ ok: true, status: decision.status });
    } catch {
      noStore(res).status(500).json({ error: "We could not record this Group Plan institution decision. Try again." });
    }
  });

  app.get(GROUP_PLAN_BUYER_RECOVERY_PATH, async (req, res) => {
    try {
      noStore(res);
      const caller = await deps.resolveCaller(req).catch(() => undefined);
      if (!caller) {
        res.status(401).json({ code: "sign_in_required", error: "Sign in to check this order." });
        return;
      }
      const orderId = idOf(req.params.orderId);
      if (!orderId) {
        res.status(404).json({ code: "not_found", error: "We could not find that order." });
        return;
      }
      const order: GroupBuyerRecoveryView | null = await deps.store.readBuyerRecoveryView({ orderId, userId: caller.userId });
      if (!order) {
        res.status(404).json({ code: "not_found", error: "We could not find that order." });
        return;
      }
      res.json({ order });
    } catch {
      noStore(res).status(500).json({ code: "unavailable", error: "We could not check this order's recovery status" });
    }
  });

  app.post(GROUP_PLAN_BUYER_RECOVERY_PATH, parseJson, async (req, res) => {
    try {
      noStore(res);
      if (!isTrustedAuthPost(req)) {
        res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to recover this order." });
        return;
      }
      const caller = await deps.resolveCaller(req).catch(() => undefined);
      if (!caller) {
        res.status(401).json({ code: "sign_in_required", error: "Sign in to recover this order." });
        return;
      }
      const orderId = idOf(req.params.orderId);
      if (!orderId) {
        res.status(404).json({ code: "not_found", error: "We could not find that order." });
        return;
      }
      const order = await deps.store.readBuyerRecoveryView({ orderId, userId: caller.userId });
      if (!order) {
        res.status(404).json({ code: "not_found", error: "We could not find that order." });
        return;
      }
      const results: GroupPlanBuyerRecoveryResult[] = [];
      for (const component of order.components) {
        if (!component.hasInvoice || (component.state !== "pending_payment" && component.state !== "requires_review")) continue;
        const result = await deps.recovery.recoverComponentPayment(component.id, "return");
        results.push({
          componentId: component.id, status: result.status,
          ...(result.reason === undefined ? {} : { reason: result.reason }),
        });
      }
      const fresh = await deps.store.readBuyerRecoveryView({ orderId, userId: caller.userId });
      record({
        actorUserId: caller.userId, action: GROUP_PLAN_BUYER_RECOVERY_ACTION,
        outcome: results.some(result => result.status === "failed") ? "failure" : "success",
        resourceType: "group_order", resourceId: orderId,
        metadata: {
          checked: results.length,
          settled: results.filter(result => result.status === "settled").length,
          requiresReview: results.filter(result => result.status === "requires_review").length,
        },
      });
      res.json({ ok: true, order: fresh ?? order, results });
    } catch {
      noStore(res).status(500).json({ code: "unavailable", error: "We could not recover this order right now" });
    }
  });
}
