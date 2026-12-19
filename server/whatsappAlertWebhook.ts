// ALERTS-channels (D-571): Meta WhatsApp Business Cloud API webhook. GET answers the provider's
// verification challenge only with the configured verify token; POST verifies X-Hub-Signature-256
// HMAC-SHA256 over the bounded raw body before parsing JSON, and acts only on an inbound text
// message body equal to STOP or UNSUBSCRIBE (trimmed, case-insensitive). No auto-reply is sent
// and no phone number, code, signature or message body is logged.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { ALERTS_CHANNELS_ENABLED, WHATSAPP_ALERTS_ENABLED, WHATSAPP_WEBHOOK_PATH } from "../shared/alertChannels";
import { ALERT_CHANNEL_ACTIVITIES, getAlertChannelsStore, type AlertChannelActivity } from "./alertChannelsStore";
import { captureServerError } from "./sentry";
import { readWhatsAppProviderConfig } from "./whatsappAlertDelivery";

export const MAX_WHATSAPP_WEBHOOK_BYTES = 64 * 1024;
export const WHATSAPP_WEBHOOK_RATE_LIMIT_PER_MINUTE = 300;
const CHALLENGE_PATTERN = /^[A-Za-z0-9._-]{1,256}$/;

const metaMessageSchema = z.object({
  from: z.string().max(64).optional(),
  type: z.string().max(32).optional(),
  text: z.object({ body: z.string().max(2048) }).optional(),
}).passthrough();
const metaChangeSchema = z.object({
  value: z.object({ messages: z.array(metaMessageSchema).optional() }).optional(),
}).passthrough();
const metaEntrySchema = z.object({
  changes: z.array(metaChangeSchema).optional(),
}).passthrough();
const metaWebhookPayloadSchema = z.object({
  entry: z.array(metaEntrySchema).optional(),
}).passthrough();

/** Constant-time comparison for the provider verification token. */
function equalTokens(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyWhatsAppWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined | null,
  appSecret: string,
): boolean {
  const secret = appSecret.trim();
  if (!secret || !signatureHeader) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const provided = (match[1] ?? "").toLowerCase();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Inbound phone numbers whose text body is STOP or UNSUBSCRIBE (trimmed, case-insensitive). */
export function extractWhatsAppStopPhones(payload: unknown): string[] {
  const parsed = metaWebhookPayloadSchema.safeParse(payload);
  if (!parsed.success) return [];
  const phones: string[] = [];
  for (const entry of parsed.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const message of change.value?.messages ?? []) {
        if (message.type !== undefined && message.type !== "text") continue;
        const body = message.text?.body?.trim().toUpperCase();
        if (body !== "STOP" && body !== "UNSUBSCRIBE") continue;
        if (typeof message.from === "string" && message.from.length > 0) phones.push(message.from);
      }
    }
  }
  return phones;
}

function queryValue(req: Request, key: string): string | undefined {
  const query = req.query as Record<string, unknown> | undefined;
  const value = query?.[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

const rawParser = express.raw({ type: () => true, limit: MAX_WHATSAPP_WEBHOOK_BYTES });

/** Bounded raw-body reader; oversized bodies answer 413 and any other read error 400 without details. */
export function whatsAppWebhookRawBody(req: Request, res: Response, next: NextFunction): void {
  rawParser(req, res, (error: unknown) => {
    if (error) {
      const typed = error as { status?: number; statusCode?: number; type?: string };
      const tooLarge = typed.status === 413 || typed.statusCode === 413 || typed.type === "entity.too.large";
      res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Request body is too large." : "Invalid request body." });
      return;
    }
    next();
  });
}

export type WhatsAppWebhookStore = {
  deactivateByWhatsAppPhone(phone: string, nowMs?: number): Promise<{ deactivated: boolean; destinationId?: number }>;
};

export type WhatsAppWebhookDeps = {
  enabled?: () => boolean;
  whatsappEnabled?: () => boolean;
  env?: () => Record<string, string | undefined>;
  store?: () => Promise<WhatsAppWebhookStore> | WhatsAppWebhookStore;
  recordActivity?: (entry: AlertChannelActivity) => Promise<void> | void;
  now?: () => number;
  captureError?: (error: Error, context: Record<string, string>) => void;
};

export function registerWhatsAppWebhookRoutes(app: Express, deps: WhatsAppWebhookDeps = {}): void {
  const envOf = deps.env ?? (() => process.env);
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: WHATSAPP_WEBHOOK_RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req: Request, res: Response) => {
      res.set("Retry-After", "60");
      res.status(429).json({ error: "Too many requests. Try again in a moment." });
    },
  });
  const enabled = deps.enabled ?? (() => ALERTS_CHANNELS_ENABLED);
  const whatsappEnabled = deps.whatsappEnabled ?? (() => WHATSAPP_ALERTS_ENABLED);
  const nowOf = deps.now ?? Date.now;
  const captureError = deps.captureError ?? ((error, context) => { captureServerError(error, context); });
  const storeOf = async (): Promise<WhatsAppWebhookStore> => (deps.store ? deps.store() : getAlertChannelsStore());
  const record = (entry: AlertChannelActivity): void => {
    try {
      const result = deps.recordActivity?.(entry);
      if (result && typeof (result as Promise<void>).then === "function") void (result as Promise<void>).catch(() => undefined);
    } catch {
      // Activity telemetry is best-effort and never changes the webhook response.
    }
  };

  app.get(WHATSAPP_WEBHOOK_PATH, limiter, (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled() || !whatsappEnabled()) return res.status(404).json({ error: "WhatsApp webhook is not available." });
    const config = readWhatsAppProviderConfig(envOf());
    if (!config.webhookVerifyToken) return res.status(503).json({ error: "WhatsApp webhook is not configured." });
    const mode = queryValue(req, "hub.mode");
    const token = queryValue(req, "hub.verify_token");
    const challenge = queryValue(req, "hub.challenge");
    if (mode !== "subscribe" || !token || !equalTokens(token, config.webhookVerifyToken)
      || !challenge || !CHALLENGE_PATTERN.test(challenge)) {
      return res.status(403).json({ error: "Verification failed." });
    }
    // Plain text only: the challenge charset is URL-unreserved, so encoding is a byte-for-byte no-op.
    return res.status(200).set("Content-Type", "text/plain; charset=utf-8").send(encodeURIComponent(challenge));
  });

  app.post(WHATSAPP_WEBHOOK_PATH, limiter, whatsAppWebhookRawBody, async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled() || !whatsappEnabled()) return res.status(404).json({ error: "WhatsApp webhook is not available." });
    const config = readWhatsAppProviderConfig(envOf());
    if (!config.appSecret) return res.status(503).json({ error: "WhatsApp webhook is not configured." });
    const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
    if (!rawBody) return res.status(400).json({ error: "Invalid request body." });
    if (rawBody.length > MAX_WHATSAPP_WEBHOOK_BYTES) return res.status(413).json({ error: "Request body is too large." });
    if (!verifyWhatsAppWebhookSignature(rawBody, req.header("x-hub-signature-256"), config.appSecret)) {
      return res.status(403).json({ error: "Invalid signature." });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.json({ received: true });
    }
    const stopPhones = extractWhatsAppStopPhones(payload);
    if (stopPhones.length > 0) {
      try {
        const store = await storeOf();
        const seen = new Set<string>();
        const nowMs = nowOf();
        for (const phone of stopPhones) {
          if (seen.has(phone)) continue;
          seen.add(phone);
          const result = await store.deactivateByWhatsAppPhone(phone, nowMs);
          if (result.deactivated) {
            record({
              action: ALERT_CHANNEL_ACTIVITIES.whatsappStopped,
              outcome: "success",
              resourceType: "alert_channel_destination",
              resourceId: result.destinationId,
              metadata: { channel: "whatsapp" },
            });
          }
        }
      } catch {
        // Report only a closed diagnostic; never the raw body, phone, signature or secret.
        try { captureError(new Error("WhatsApp webhook processing failed"), { area: "alert_channels", route: "whatsapp_webhook" }); } catch { /* same */ }
        return res.status(500).json({ error: "Webhook processing retry required" });
      }
    }
    return res.json({ received: true });
  });
}
