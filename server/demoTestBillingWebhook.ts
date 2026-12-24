/**
 * QA-demo-test-billing-parts (D-393, D-641): the demo seeker's Chargebee TEST-site webhook.
 *
 * `POST /api/chargebee/test-webhook` exists only while DEMO_TEST_BILLING_ENABLED is true, verifies
 * the TEST webhook secret (`CHARGEBEE_WEBHOOK_SECRET`, never the live one), parses the same events
 * as the live webhook and applies an event only when its invoice, hosted page or subscription maps
 * to a `site: "test"` banded checkout intent/subscription of the fixed demo seeker account. Anything
 * else is recorded once, grants nothing and alerts the owner. The live `/api/chargebee/webhook`
 * stays untouched and still never applies a TEST-site event.
 */
import { and, eq, or, type SQL } from "drizzle-orm";
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { bandedCheckoutIntents, operationalActivityLogs, users } from "../drizzle/schema";
import {
  basicAuthMatches,
  getChargebeeEventId,
  parsePaidPaymentEvent,
  parseRefundEvent,
  parseSubscriptionEvent,
  type ParsedPaidPaymentEvent,
  type ParsedRefundEvent,
  type ParsedSubscriptionEvent,
} from "./chargebee";
import { DEMO_TEST_BILLING_EMAIL, demoTestBillingEnabled, resolveDemoTestWebhookSecret } from "./demoTestBilling";
import { applyChargebeePaymentRefund, applyChargebeeSubscriptionEvent, fulfillChargebeePayment, getDb } from "./db";
import { sendAdminAlertEmail } from "./errorAlerting";

export const DEMO_TEST_WEBHOOK_PATH = "/api/chargebee/test-webhook";
/** D-393 route limit: webhooks are server-to-server and low volume; this bounds abuse of the secret endpoint. */
export const DEMO_TEST_WEBHOOK_RATE_LIMIT_PER_MINUTE = 120;
const DEMO_TEST_EVENT_REFUSED_ACTION = "billing.demo_test_webhook_refused";

export type DemoTestWebhookIntent = { id: number; userId: number | null; kind: "plan" | "referral"; status: string };
export type DemoTestIntentFilter = { checkoutIntentId?: string; hostedPageId?: string; invoiceId?: string; subscriptionId?: string };
export type DemoTestWebhookApplyResult = { status?: string; reason?: string } | undefined;

export type DemoTestWebhookDeps = {
  resolveIntent: (filter: DemoTestIntentFilter) => Promise<DemoTestWebhookIntent | null>;
  demoSeekerUserId: () => Promise<number | null>;
  /** Records a refused event once through the activity log; true only for its first delivery. */
  recordEventOnce: (input: { eventId: string; eventType: string; reason: string }) => Promise<boolean>;
  applySubscription: (input: ParsedSubscriptionEvent & { site: "test" }) => Promise<DemoTestWebhookApplyResult>;
  fulfillPayment: (input: ParsedPaidPaymentEvent & { site: "test" }) => Promise<DemoTestWebhookApplyResult>;
  applyRefund: (input: ParsedRefundEvent & { site: "test" }) => Promise<DemoTestWebhookApplyResult>;
  recordActivity?: (input: { action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;
  alert: (input: { eventId: string; eventType: string; reason: string }) => Promise<unknown>;
};

async function defaultResolveIntent(filter: DemoTestIntentFilter): Promise<DemoTestWebhookIntent | null> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const matches: SQL[] = [];
  if (filter.checkoutIntentId) matches.push(eq(bandedCheckoutIntents.checkoutIntentId, filter.checkoutIntentId));
  if (filter.hostedPageId) matches.push(eq(bandedCheckoutIntents.hostedPageId, filter.hostedPageId));
  if (filter.invoiceId) matches.push(eq(bandedCheckoutIntents.invoiceId, filter.invoiceId));
  if (filter.subscriptionId) matches.push(eq(bandedCheckoutIntents.subscriptionId, filter.subscriptionId));
  if (matches.length === 0) return null;
  const [row] = await db.select({ id: bandedCheckoutIntents.id, userId: bandedCheckoutIntents.userId, kind: bandedCheckoutIntents.kind, status: bandedCheckoutIntents.status })
    .from(bandedCheckoutIntents)
    .where(and(eq(bandedCheckoutIntents.site, "test"), or(...matches)!))
    .limit(1);
  return row ?? null;
}

async function defaultDemoSeekerUserId(): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_TEST_BILLING_EMAIL)).limit(1);
  return row?.id ?? null;
}

async function defaultRecordEventOnce(input: { eventId: string; eventType: string; reason: string }): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db.transaction(async tx => {
    const existing = await tx.select({ id: operationalActivityLogs.id }).from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, DEMO_TEST_EVENT_REFUSED_ACTION), eq(operationalActivityLogs.resourceId, input.eventId)))
      .limit(1);
    if (existing[0]) return false;
    await tx.insert(operationalActivityLogs).values({
      action: DEMO_TEST_EVENT_REFUSED_ACTION,
      outcome: "failure",
      resourceType: "chargebee_test_webhook",
      resourceId: input.eventId,
      metadata: JSON.stringify({ eventType: input.eventType, reason: input.reason }),
    });
    return true;
  });
}

/** Owner alert for an unmapped or non-demo TEST event: ids only, no body, address or secret. */
export async function alertDemoTestWebhook(input: { eventId: string; eventType: string; reason: string }) {
  return sendAdminAlertEmail(undefined, {
    subject: `skipwait.me demo TEST webhook event needs review · ${input.eventId}`,
    text: [
      "The Chargebee TEST webhook received an event that does not map to the fixed demo seeker's TEST-site checkout.",
      "Nothing was credited and no wallet or ledger row was changed.",
      `Event: ${input.eventId}`,
      `Type: ${input.eventType}`,
      `Reason: ${input.reason}`,
      "Check the TEST-site checkout and webhook endpoint in the Chargebee TEST dashboard.",
    ].join("\n"),
  });
}

export const defaultDemoTestWebhookDeps: DemoTestWebhookDeps = {
  resolveIntent: defaultResolveIntent,
  demoSeekerUserId: defaultDemoSeekerUserId,
  recordEventOnce: defaultRecordEventOnce,
  applySubscription: async input => applyChargebeeSubscriptionEvent(input) as Promise<DemoTestWebhookApplyResult>,
  fulfillPayment: async input => fulfillChargebeePayment(input) as Promise<DemoTestWebhookApplyResult>,
  applyRefund: async input => applyChargebeePaymentRefund(input) as Promise<DemoTestWebhookApplyResult>,
  alert: alertDemoTestWebhook,
};

/** The route handler: switch off -> 404, missing/wrong secret -> 401, mapped demo TEST event -> apply. */
export function createDemoTestWebhookHandler(deps: DemoTestWebhookDeps) {
  const refuse = async (key: string, eventType: string, reason: string) => {
    const recorded = await deps.recordEventOnce({ eventId: key, eventType, reason });
    if (recorded) void deps.alert({ eventId: key, eventType, reason }).catch(() => undefined);
    return { received: true, ignored: true, reason };
  };
  const mappedDemoIntent = async (filter: DemoTestIntentFilter, kind: "plan" | "referral" | null) => {
    const intent = await deps.resolveIntent(filter);
    if (!intent) return { ok: false as const, reason: "unmapped_event" };
    if (kind !== null && intent.kind !== kind) return { ok: false as const, reason: "intent_kind_mismatch" };
    const demoId = await deps.demoSeekerUserId();
    if (demoId === null || intent.userId !== demoId) return { ok: false as const, reason: "non_demo_account" };
    return { ok: true as const, intent };
  };
  return async (req: Request, res: Response) => {
    if (!demoTestBillingEnabled()) return res.status(404).json({ error: "Not found" });
    const secret = resolveDemoTestWebhookSecret();
    if (!secret || !basicAuthMatches(req.header("authorization"), secret)) {
      void deps.recordActivity?.({ action: "billing.demo_test_webhook_unauthorized", outcome: "denied", resourceType: "chargebee_test_webhook" }).catch(() => undefined);
      return res.status(401).send("Unauthorized");
    }
    try {
      const eventId = getChargebeeEventId(req.body);
      const eventType = typeof req.body?.event_type === "string" ? req.body.event_type : "";
      const subscription = parseSubscriptionEvent(req.body);
      const payment = parsePaidPaymentEvent(req.body);
      const refund = parseRefundEvent(req.body);
      if (!subscription && !payment && !refund) return res.status(202).json({ received: true, ignored: true });
      const key = subscription?.eventId ?? payment?.eventId ?? refund?.eventId ?? eventId;
      if (!key) return res.status(202).json({ received: true, ignored: true });
      const obligations: Record<string, unknown> = {};
      let handled = false;

      if (subscription) {
        const mapped = await mappedDemoIntent({
          checkoutIntentId: subscription.passThruContent,
          hostedPageId: subscription.hostedPageId,
          subscriptionId: subscription.subscriptionId,
        }, "plan");
        if (!mapped.ok) return res.status(200).json(await refuse(key, eventType, mapped.reason));
        const result = await deps.applySubscription({ ...subscription, site: "test" });
        if (result?.status !== "applied" && result?.status !== "duplicate") {
          return res.status(200).json(await refuse(key, eventType, result?.reason ?? result?.status ?? "subscription_refused"));
        }
        handled = true;
        obligations.subscription = result;
      }

      if (payment) {
        const mapped = await mappedDemoIntent({
          checkoutIntentId: payment.passThruContent,
          hostedPageId: payment.hostedPageId,
          invoiceId: payment.invoiceId,
          subscriptionId: payment.subscriptionId,
        }, null);
        if (!mapped.ok) return res.status(200).json(await refuse(key, eventType, mapped.reason));
        if (mapped.intent.kind === "plan") {
          // A plan's grant comes from its subscription event; its paid invoice adds no second grant.
          handled = true;
          obligations.payment = { status: "ignored", reason: "plan_payment_handled_by_subscription" };
        } else {
          const result = await deps.fulfillPayment({ ...payment, site: "test" });
          if (result?.status !== "credited" && result?.status !== "duplicate") {
            return res.status(200).json(await refuse(key, eventType, result?.reason ?? result?.status ?? "payment_refused"));
          }
          handled = true;
          obligations.payment = result;
        }
      }

      if (refund) {
        if (!refund.invoiceId) return res.status(200).json(await refuse(key, eventType, "unmapped_event"));
        const mapped = await mappedDemoIntent({ invoiceId: refund.invoiceId }, "referral");
        if (!mapped.ok) return res.status(200).json(await refuse(key, eventType, mapped.reason));
        const result = await deps.applyRefund({ ...refund, site: "test" });
        if (result?.status !== "revoked" && result?.status !== "duplicate") {
          return res.status(200).json(await refuse(key, eventType, result?.reason ?? result?.status ?? "refund_refused"));
        }
        handled = true;
        obligations.refund = result;
      }

      if (!handled) return res.status(202).json({ received: true, ignored: true });
      return res.status(200).json({ received: true, obligations });
    } catch (error) {
      console.error("[Chargebee] demo TEST webhook error", error);
      return res.status(500).json({ error: "Demo TEST webhook retry required" });
    }
  };
}

export function registerDemoTestBillingWebhookRoute(app: Express, deps: DemoTestWebhookDeps = defaultDemoTestWebhookDeps, limiter?: RequestHandler): void {
  const limit = limiter ?? rateLimit({
    windowMs: 60_000,
    limit: DEMO_TEST_WEBHOOK_RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req: Request, res: Response) => {
      res.set("Retry-After", "60");
      res.status(429).json({ error: "Too many requests. Try again in a moment." });
    },
  });
  app.post(DEMO_TEST_WEBHOOK_PATH, limit, createDemoTestWebhookHandler(deps));
}
