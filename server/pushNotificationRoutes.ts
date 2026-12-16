// PUSH-backend (D-427/D-435, §4.2): strict same-origin routes for device push.
// Every mutation is JSON-only, bounded, versioned and private/no-store; the
// switch-off baseline answers before any endpoint, provider or sensitive read.
import type { Express, Request, Response } from "express";
import express from "express";
import {
  WEB_PUSH_ENABLED,
  pushPreferencesInputSchema,
  pushPreviewInputSchema,
  pushPreviewSchema,
  pushStateSchema,
  pushSubscriptionDeleteInputSchema,
  pushSubscriptionDeleteResponseSchema,
  pushSubscriptionInputSchema,
  pushSubscriptionResponseSchema,
  pushUnavailableResponseSchema,
  type PushUnavailableResponse,
} from "../shared/pushNotifications";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { getDb } from "./db";
import {
  deletePushSubscription, getSafePushPreview, pushPreferencesResponseSchema,
  registerPushSubscription, resolvePushActor, updatePushPreferences,
  PushStoreError, type PushActor, type PushDb,
} from "./pushNotificationStore";
import { pushStateOf, readPushConfig, type PushRuntimeConfig } from "./pushNotificationEndpoint";
import { captureServerError } from "./sentry";

export type PushRouteIdentity = { account: { id: number }; sessionKey?: string };
export type PushRouteDeps = {
  resolveIdentity: (req: Request) => Promise<PushRouteIdentity | undefined>;
  config?: () => Promise<PushRuntimeConfig>;
  database?: () => Promise<PushDb | null>;
  now?: () => Date;
};

const BODY_LIMIT = "2kb";
const GENERIC_PREVIEW = { version: 1 as const, kind: "generic" as const };

function noStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

function unavailable(reason: PushUnavailableResponse["reason"]): PushUnavailableResponse {
  return pushUnavailableResponseSchema.parse({ version: 1, state: "unavailable", reason });
}

function parseBody<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, body: unknown): T | undefined {
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

function storeErrorResponse(res: Response, error: unknown, area: string): void {
  if (error instanceof PushStoreError) {
    if (error.code === "stale_key") {
      res.status(error.status).json(unavailable("configuration_unavailable"));
      return;
    }
    res.status(error.status).json({ error: error.message });
    return;
  }
  captureServerError(error, { area });
  res.status(500).json({ error: "We could not update notifications on this device. Try again." });
}

export function registerPushNotificationRoutes(app: Express, deps: PushRouteDeps): void {
  const loadConfig = deps.config ?? (() => readPushConfig());
  const loadDatabase = deps.database ?? (() => getDb());
  const now = deps.now ?? (() => new Date());

  async function requireActor(req: Request, res: Response): Promise<{ actor: PushActor; db: PushDb } | null> {
    const identity = await deps.resolveIdentity(req);
    if (!identity) {
      res.status(401).json({ error: "Sign in to manage notifications on this device" });
      return null;
    }
    const db = await loadDatabase();
    if (!db) {
      res.status(503).json({ error: "Notifications are unavailable right now" });
      return null;
    }
    try {
      // The verified credential's stable session chain is required; legacy identities are refused.
      const actor = await resolvePushActor(db, { userId: identity.account.id, sessionKey: identity.sessionKey });
      return { actor, db };
    } catch (error) {
      if (error instanceof PushStoreError) {
        res.status(error.status).json({ error: error.message });
        return null;
      }
      throw error;
    }
  }

  app.get("/api/push/state", async (_req, res) => {
    noStore(res);
    try {
      res.json(pushStateSchema.parse(pushStateOf(await loadConfig())));
    } catch {
      res.json(pushStateSchema.parse({ version: 1, state: "unavailable", reason: "configuration_unavailable" }));
    }
  });

  app.post("/api/push/subscriptions", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    noStore(res);
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use the SkipWait app to change notifications" });
    try {
      const config = await loadConfig();
      if (config.state !== "ready") return res.status(503).json(unavailable(config.reason));
      const input = parseBody(pushSubscriptionInputSchema, req.body);
      if (!input) return res.status(400).json({ error: "Check the notification settings and try again" });
      const context = await requireActor(req, res);
      if (!context) return;
      const result = await registerPushSubscription(context.db, { actor: context.actor, input, config, now: now() });
      return res.json(pushSubscriptionResponseSchema.parse(result));
    } catch (error) {
      return storeErrorResponse(res, error, "push_subscription_register");
    }
  });

  app.delete("/api/push/subscriptions/:subscriptionId", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    noStore(res);
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use the SkipWait app to change notifications" });
    try {
      const input = parseBody(pushSubscriptionDeleteInputSchema, req.body);
      if (!input) return res.status(400).json({ error: "Check the notification settings and try again" });
      const context = await requireActor(req, res);
      if (!context) return;
      // The authenticated off path stays available after feature rollback and when keys are unavailable.
      const result = await deletePushSubscription(context.db, {
        actor: context.actor, subscriptionId: String(req.params.subscriptionId), input, now: now(),
      });
      return res.json(pushSubscriptionDeleteResponseSchema.parse(result));
    } catch (error) {
      return storeErrorResponse(res, error, "push_subscription_delete");
    }
  });

  app.post("/api/push/preferences", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    noStore(res);
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use the SkipWait app to change notifications" });
    try {
      const config = await loadConfig();
      if (config.state !== "ready") return res.status(503).json(unavailable(config.reason));
      const input = parseBody(pushPreferencesInputSchema, req.body);
      if (!input) return res.status(400).json({ error: "Check your quiet hours and try again" });
      const context = await requireActor(req, res);
      if (!context) return;
      const result = await updatePushPreferences(context.db, { actor: context.actor, input, now: now() });
      return res.json(pushPreferencesResponseSchema.parse(result));
    } catch (error) {
      return storeErrorResponse(res, error, "push_preferences_update");
    }
  });

  app.post("/api/push/preview", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    noStore(res);
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use the SkipWait app to open notifications" });
    try {
      const input = parseBody(pushPreviewInputSchema, req.body);
      if (!input) return res.status(400).json({ error: "Invalid notification preview" });
      const config = await loadConfig();
      // Off switch stops the sensitive read before any database lookup.
      if (config.state !== "ready") return res.json(pushPreviewSchema.parse(GENERIC_PREVIEW));
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to open notifications" });
      const db = await loadDatabase();
      if (!db) return res.status(503).json({ error: "Notifications are unavailable right now" });
      const actor = await resolvePushActor(db, { userId: identity.account.id, sessionKey: identity.sessionKey });
      const preview = await getSafePushPreview(db, {
        actor, subscriptionId: input.subscriptionId, generation: input.generation, config, now: now(),
      });
      return res.json(pushPreviewSchema.parse(preview));
    } catch (error) {
      if (error instanceof PushStoreError && error.status === 403) return res.status(403).json({ error: error.message });
      captureServerError(error, { area: "push_preview" });
      // A preview failure never invents a request or status.
      return res.json(pushPreviewSchema.parse(GENERIC_PREVIEW));
    }
  });
}

export const PUSH_ROUTES_ENABLED = WEB_PUSH_ENABLED;
