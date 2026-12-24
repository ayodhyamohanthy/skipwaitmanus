/**
 * GROUP-checkout routes (packet §6.5). The routes are not mounted here;
 * GROUP-api binds them once. While GROUP_PLAN_ENABLED is off both routes
 * answer 404 before body parsing, identity or store reads.
 *
 *   POST /api/group-plans/orders/:orderId/checkout           start or replay
 *   POST /api/group-plans/orders/:orderId/checkout/recover   recover a stored page
 *
 * Every response is `private, no-store`. Mutations require the existing session
 * and a same-origin JSON POST. Responses and activity carry no buyer address,
 * quote snapshot or provider URL in activity metadata.
 */
import express, { type Express, type Request, type Response } from "express";
import { groupPlanIdSchema } from "../shared/groupPlan";
import { jsonBodyError } from "./bodyErrors";
import { readGroupPlanFlags } from "./groupPlanFlags";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import {
  GROUP_PLAN_CHECKOUT_BODY_LIMIT, GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE,
  createGroupPlanCheckout,
  type GroupPlanCheckoutDeps, type GroupPlanCheckoutProvider, type GroupPlanCheckoutResult,
  type GroupPlanCheckoutStore,
} from "./groupPlanCheckout";
import type { GroupPlanFounding } from "./groupPlanFounding";

export const GROUP_PLAN_CHECKOUT_PATH = "/api/group-plans/orders/:orderId/checkout";
export const GROUP_PLAN_CHECKOUT_RECOVER_PATH = "/api/group-plans/orders/:orderId/checkout/recover";

export type GroupPlanCheckoutRouteCaller = { readonly userId: number };

export type GroupPlanCheckoutRouteDeps = {
  readonly store: GroupPlanCheckoutStore;
  readonly provider: GroupPlanCheckoutProvider;
  readonly founding: GroupPlanFounding;
  readonly applicationApproved?: GroupPlanCheckoutDeps["applicationApproved"];
  readonly resolveCaller: (req: Request) => Promise<GroupPlanCheckoutRouteCaller | undefined>;
  readonly site: string;
  readonly environment: "test" | "live";
  readonly enabled?: () => boolean;
  readonly now?: () => number;
  readonly recordActivity?: (input: {
    actorUserId?: number; action: string; outcome: "success" | "failure" | "denied";
    resourceType?: string; resourceId?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }) => Promise<unknown>;
};

function refusalBody(result: Extract<GroupPlanCheckoutResult, { ok: false }>) {
  return {
    code: result.code,
    error: GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE[result.code] ?? "This group checkout cannot continue.",
  };
}

export function registerGroupPlanCheckoutRoutes(app: Express, deps: GroupPlanCheckoutRouteDeps): void {
  const configuredEnabled = deps.enabled ?? (() => readGroupPlanFlags().groupPlanEnabled);
  const enabled = () => { try { return configuredEnabled(); } catch { return false; } };
  const service = createGroupPlanCheckout({
    store: deps.store, provider: deps.provider, founding: deps.founding,
    applicationApproved: deps.applicationApproved,
    enabled,
    now: () => new Date(deps.now?.() ?? Date.now()),
  });
  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");
  const notFound = (res: Response) => noStore(res).status(404).json({
    code: "not_available", error: GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE.not_available,
  });
  const orderNotFound = (res: Response) => noStore(res).status(404).json({
    code: "not_found", error: GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE.not_found,
  });
  const orderIdOf = (req: Request): string | null => {
    const value = typeof req.params.orderId === "string" ? req.params.orderId : "";
    return groupPlanIdSchema.safeParse(value).success ? value : null;
  };
  const record = (input: Parameters<NonNullable<GroupPlanCheckoutRouteDeps["recordActivity"]>>[0]) => {
    void deps.recordActivity?.(input).catch(() => undefined);
  };
  const guarded = (handler: (req: Request, res: Response, orderId: string, caller: GroupPlanCheckoutRouteCaller) => Promise<void>) => {
    const parseJson = (req: Request, res: Response, next: express.NextFunction) => {
      if (!req.is("application/json")) {
        noStore(res).status(400).json({ code: "invalid_input", error: "Send a JSON body." });
        return;
      }
      express.json({ limit: GROUP_PLAN_CHECKOUT_BODY_LIMIT })(req, res, error => {
        if (error) {
          const failure = jsonBodyError(error);
          noStore(res).status(failure.status).json({ code: "invalid_input", ...failure.body });
          return;
        }
        next();
      });
    };
    return [
      (req: Request, res: Response, next: express.NextFunction) => {
        noStore(res);
        if (!enabled()) { notFound(res); return; }
        parseJson(req, res, next);
      },
      async (req: Request, res: Response) => {
        if (!isTrustedAuthPost(req)) {
          noStore(res).status(403).json({ code: "forbidden_origin", error: "Use SkipWait to start a group checkout." });
          return;
        }
        let caller: GroupPlanCheckoutRouteCaller | undefined;
        try { caller = await deps.resolveCaller(req); } catch { caller = undefined; }
        if (!caller) {
          noStore(res).status(401).json({ code: "sign_in_required", error: "Sign in to start a group checkout." });
          return;
        }
        const orderId = orderIdOf(req);
        if (!orderId) { orderNotFound(res); return; }
        await handler(req, res, orderId, caller);
      },
    ];
  };

  app.post(GROUP_PLAN_CHECKOUT_PATH, ...guarded(async (req, res, orderId, caller) => {
    let result: GroupPlanCheckoutResult;
    try {
      result = await service.start({
        scope: { userId: caller.userId, site: deps.site, environment: deps.environment },
        orderId, input: req.body,
      });
    } catch {
      noStore(res).status(500).json({ code: "unavailable", error: "We could not start that group checkout." });
      return;
    }
    if (!result.ok) {
      record({ actorUserId: caller.userId, action: "group.checkout.refused", outcome: "denied",
        resourceType: "group_order", resourceId: orderId, metadata: { code: result.code } });
      noStore(res).status(result.status).json(refusalBody(result));
      return;
    }
    record({ actorUserId: caller.userId, action: "group.checkout.started", outcome: "success",
      resourceType: "group_order", resourceId: orderId,
      metadata: { replayed: result.replayed, pages: result.pages.length } });
    noStore(res).json({
      ok: true, orderId: result.orderId, checkoutIntentId: result.checkoutIntentId,
      checkoutUrl: result.checkoutUrl, hostedPageId: result.hostedPageId, replayed: result.replayed,
      pages: result.pages.map(page => ({
        hostedPageId: page.hostedPageId, checkoutUrl: page.checkoutUrl,
        componentId: page.componentId, state: page.state,
      })),
    });
  }));

  app.post(GROUP_PLAN_CHECKOUT_RECOVER_PATH, ...guarded(async (req, res, orderId, caller) => {
    let result: GroupPlanCheckoutResult;
    try {
      result = await service.recover({
        scope: { userId: caller.userId, site: deps.site, environment: deps.environment },
        orderId, input: req.body,
      });
    } catch {
      noStore(res).status(500).json({ code: "unavailable", error: "We could not recover that group checkout." });
      return;
    }
    if (!result.ok) {
      record({ actorUserId: caller.userId, action: "group.checkout.refused", outcome: "denied",
        resourceType: "group_order", resourceId: orderId, metadata: { code: result.code, phase: "recover" } });
      noStore(res).status(result.status).json(refusalBody(result));
      return;
    }
    record({ actorUserId: caller.userId, action: "group.checkout.recovered", outcome: "success",
      resourceType: "group_order", resourceId: orderId,
      metadata: { replayed: result.replayed, pages: result.pages.length } });
    noStore(res).json({
      ok: true, orderId: result.orderId, checkoutIntentId: result.checkoutIntentId,
      checkoutUrl: result.checkoutUrl, hostedPageId: result.hostedPageId, replayed: result.replayed,
      pages: result.pages.map(page => ({
        hostedPageId: page.hostedPageId, checkoutUrl: page.checkoutUrl,
        componentId: page.componentId, state: page.state,
      })),
    });
  }));
}
