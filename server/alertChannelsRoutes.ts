// ALERTS-channels (D-571): the one API envelope for people and agents. Every path answers 404
// before body parsing, identity or storage work while ALERTS_CHANNELS_ENABLED is false, and the
// WhatsApp endpoints answer 404 while WHATSAPP_ALERTS_ENABLED is false too. Every route is
// ownership-scoped to the caller's canonical person, answers `private, no-store`, and never
// echoes a raw webhook URL, phone number or verification code.
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  ALERTS_CHANNELS_ENABLED, ALERT_CHANNELS_PATH, WHATSAPP_ALERTS_ENABLED, WHATSAPP_WEBHOOK_PATH,
  alertChannelMutationResponseSchema, alertChannelStatusResponseSchema,
} from "../shared/alertChannels";
import { configuredPublicOrigin, isTrustedAuthPost } from "./_core/authPostGuard";
import {
  ALERT_CHANNEL_ACTIVITIES, AlertChannelsStoreError, getAlertChannelsStore,
  type AlertChannelActivity, type AlertChannelsStore,
} from "./alertChannelsStore";
import { captureServerError } from "./sentry";

export const ALERT_CHANNELS_WRITE_RATE_LIMIT_PER_MINUTE = 60;

const SLACK_PATH = `${ALERT_CHANNELS_PATH}/slack`;
const TEAMS_PATH = `${ALERT_CHANNELS_PATH}/teams`;
const WHATSAPP_START_PATH = `${ALERT_CHANNELS_PATH}/whatsapp/start`;
const WHATSAPP_VERIFY_PATH = `${ALERT_CHANNELS_PATH}/whatsapp/verify`;
const CHANNELS_FAMILY = /^\/api\/alert-channels(?:\/.*)?$/;
const WHATSAPP_FAMILY = /^\/api\/alert-channels\/whatsapp(?:\/.*)?$/;
const WHATSAPP_WEBHOOK_ROUTE = new RegExp(`^${WHATSAPP_WEBHOOK_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?$`);

export function isAlertChannelsPath(path: string): boolean {
  return CHANNELS_FAMILY.test(path) || WHATSAPP_WEBHOOK_ROUTE.test(path);
}

function privateNoStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

/**
 * Early switch gate: off answers 404 before body parsers, session renewal, identity or store work.
 * Both switches must be true for the WhatsApp endpoints and the inbound WhatsApp webhook.
 */
export function createAlertChannelsFeatureGate(
  enabled: () => boolean = () => ALERTS_CHANNELS_ENABLED,
  whatsappEnabled: () => boolean = () => WHATSAPP_ALERTS_ENABLED,
): RequestHandler {
  return (req, res, next) => {
    const channels = CHANNELS_FAMILY.test(req.path);
    const webhook = WHATSAPP_WEBHOOK_ROUTE.test(req.path);
    if (!channels && !webhook) return next();
    privateNoStore(res);
    if (!enabled()) return res.status(404).json({ error: "Alert channels are not available." });
    if ((WHATSAPP_FAMILY.test(req.path) || webhook) && !whatsappEnabled()) {
      return res.status(404).json({ error: "Alert channels are not available." });
    }
    return next();
  };
}

export const alertChannelsFeatureGateMiddleware: RequestHandler = createAlertChannelsFeatureGate();

/** DELETE has no JSON body; still require a same-origin browser signal or matching Origin header. */
function isTrustedDelete(req: Request): boolean {
  const origin = req.header("origin");
  if (origin) {
    let presented: string;
    try { presented = new URL(origin).origin; } catch { return false; }
    const allowed = new Set<string>([`${req.protocol}://${req.get("host") ?? ""}`]);
    const configured = configuredPublicOrigin();
    if (configured) allowed.add(configured);
    return allowed.has(presented);
  }
  return req.header("sec-fetch-site") === "same-origin";
}

export type AlertChannelsRouteIdentity = { account: { id: number } };
export type AlertChannelsRouteDeps = {
  resolveIdentity: (req: Request) => Promise<AlertChannelsRouteIdentity | undefined | null>;
  store?: () => Promise<AlertChannelsStore> | AlertChannelsStore;
  enabled?: () => boolean;
  whatsappEnabled?: () => boolean;
  recordActivity?: (input: AlertChannelActivity) => Promise<void> | void;
  rateLimitMiddleware?: RequestHandler;
};

export function registerAlertChannelsRoutes(app: Express, deps: AlertChannelsRouteDeps): void {
  const storeOf = async (): Promise<AlertChannelsStore> => (deps.store ? deps.store() : getAlertChannelsStore());
  const enabled = deps.enabled ?? (() => ALERTS_CHANNELS_ENABLED);
  const whatsappOn = deps.whatsappEnabled ?? (() => WHATSAPP_ALERTS_ENABLED);
  const off = (res: Response, whatsapp = false): Response | null => {
    if (!enabled() || (whatsapp && !whatsappOn())) {
      return res.status(404).json({ error: "Alert channels are not available." });
    }
    return null;
  };
  const limiter = deps.rateLimitMiddleware ?? rateLimit({
    windowMs: 60_000,
    limit: ALERT_CHANNELS_WRITE_RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req: Request, res: Response) => {
      res.set("Retry-After", "60");
      res.status(429).json({ error: "Too many requests. Try again in a moment." });
    },
  });
  const record = (input: AlertChannelActivity): void => {
    try {
      const result = deps.recordActivity?.(input);
      if (result && typeof (result as Promise<void>).then === "function") void (result as Promise<void>).catch(() => undefined);
    } catch {
      // Activity telemetry is best-effort.
    }
  };

  function unavailable(res: Response, error: unknown, route: string, fallback: string): Response {
    if (error instanceof AlertChannelsStoreError) return res.status(error.status).json({ error: error.message });
    try {
      console.error("[AlertChannels] request failed", { route });
      captureServerError(new Error("Alert channels request failed"), { area: "alert_channels", route });
      res.locals.errorReported = true;
    } catch {
      // Reporting must never change the response.
    }
    return res.status(500).json({ error: fallback });
  }

  app.get(ALERT_CHANNELS_PATH, async (req, res) => {
    privateNoStore(res);
    const refused = off(res);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your alerts." });
      const status = await (await storeOf()).getStatus(identity.account.id);
      return res.json(alertChannelStatusResponseSchema.parse(status));
    } catch (error) {
      return unavailable(res, error, "status", "We could not load your alert channel.");
    }
  });

  app.put(SLACK_PATH, limiter, async (req, res) => {
    privateNoStore(res);
    const refused = off(res);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to connect Slack alerts." });
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to change your alert channel." });
      const saved = await (await storeOf()).connectWebhook(identity.account.id, "slack", req.body);
      record({
        actorUserId: identity.account.id, action: ALERT_CHANNEL_ACTIVITIES.slackConnected, outcome: "success",
        resourceType: "alert_channel_destination", resourceId: saved.destinationId, metadata: { channel: "slack" },
      });
      return res.json(alertChannelMutationResponseSchema.parse({ destination: saved.destination }));
    } catch (error) {
      return unavailable(res, error, "slack", "We could not connect Slack alerts.");
    }
  });

  app.put(TEAMS_PATH, limiter, async (req, res) => {
    privateNoStore(res);
    const refused = off(res);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to connect Microsoft Teams alerts." });
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to change your alert channel." });
      const saved = await (await storeOf()).connectWebhook(identity.account.id, "teams", req.body);
      record({
        actorUserId: identity.account.id, action: ALERT_CHANNEL_ACTIVITIES.teamsConnected, outcome: "success",
        resourceType: "alert_channel_destination", resourceId: saved.destinationId, metadata: { channel: "teams" },
      });
      return res.json(alertChannelMutationResponseSchema.parse({ destination: saved.destination }));
    } catch (error) {
      return unavailable(res, error, "teams", "We could not connect Microsoft Teams alerts.");
    }
  });

  app.post(WHATSAPP_START_PATH, limiter, async (req, res) => {
    privateNoStore(res);
    const refused = off(res, true);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to connect WhatsApp alerts." });
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to change your alert channel." });
      const saved = await (await storeOf()).startWhatsApp(identity.account.id, req.body);
      record({
        actorUserId: identity.account.id, action: ALERT_CHANNEL_ACTIVITIES.whatsappStarted, outcome: "success",
        resourceType: "alert_channel_destination", resourceId: saved.destinationId, metadata: { channel: "whatsapp" },
      });
      return res.status(202).json(alertChannelMutationResponseSchema.parse({ destination: saved.destination }));
    } catch (error) {
      return unavailable(res, error, "whatsapp_start", "We could not send a verification code.");
    }
  });

  app.post(WHATSAPP_VERIFY_PATH, limiter, async (req, res) => {
    privateNoStore(res);
    const refused = off(res, true);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to verify WhatsApp alerts." });
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to change your alert channel." });
      const saved = await (await storeOf()).verifyWhatsApp(identity.account.id, req.body);
      record({
        actorUserId: identity.account.id, action: ALERT_CHANNEL_ACTIVITIES.whatsappVerified, outcome: "success",
        resourceType: "alert_channel_destination", resourceId: saved.destinationId, metadata: { channel: "whatsapp" },
      });
      return res.json(alertChannelMutationResponseSchema.parse({ destination: saved.destination }));
    } catch (error) {
      return unavailable(res, error, "whatsapp_verify", "We could not verify that code.");
    }
  });

  app.delete(ALERT_CHANNELS_PATH, limiter, async (req, res) => {
    privateNoStore(res);
    const refused = off(res);
    if (refused) return refused;
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to change your alert channel." });
      if (!isTrustedDelete(req)) return res.status(403).json({ error: "Use SkipWait to change your alert channel." });
      const status = await (await storeOf()).disconnect(identity.account.id);
      record({
        actorUserId: identity.account.id, action: ALERT_CHANNEL_ACTIVITIES.disconnected, outcome: "success",
        resourceType: "alert_channel_destination",
      });
      return res.json(alertChannelStatusResponseSchema.parse(status));
    } catch (error) {
      return unavailable(res, error, "disconnect", "We could not disconnect this alert channel.");
    }
  });
}
