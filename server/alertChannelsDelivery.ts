// ALERTS-channels (D-571): best-effort delivery of the seeker daily digest to one connected
// non-email channel (Slack, Microsoft Teams or owner-gated WhatsApp). One durable
// alertChannelDeliveries row per canonical person per UTC day is the cap and lease: a sent,
// failed or uncertain day is never retried, an expired lease is closed as unknown, and a failed
// channel never blocks email, another person or request creation. Native fetch only, 10 s timeout,
// redirects refused, and no destination URL or phone number ever reaches logs or activity metadata.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { alertChannelDeliveries } from "../drizzle/schema";
import {
  ALERTS_CHANNELS_ENABLED, WHATSAPP_ALERTS_ENABLED, buildSlackDigestMessage, buildTeamsDigestCard,
  buildWhatsAppDigestTemplate, type AlertChannelDigestInput,
} from "../shared/alertChannels";
import {
  ALERT_CHANNEL_ACTIVITIES, createAlertChannelsStore,
  type AlertChannelActivity, type AlertChannelsDb, type AlertChannelsStore,
} from "./alertChannelsStore";
import { isDuplicateKeyError } from "./dbErrors";
import { captureServerError } from "./sentry";
import {
  WHATSAPP_HTTP_TIMEOUT_MS, createWhatsAppAlertTransport, readWhatsAppProviderConfig,
  type WhatsAppAlertTransport,
} from "./whatsappAlertDelivery";

export const ALERT_CHANNEL_DELIVERY_LEASE_MS = 15 * 60_000;

export type AlertChannelDeliveryOutcome =
  | "sent" | "failed" | "unknown" | "skipped" | "budget_exhausted" | "not_configured";

export type AlertChannelDigestDeliveryInput = {
  db: AlertChannelsDb;
  canonicalPersonId: number;
  utcDay: string;
  companyItems: readonly { companyName?: string; companyUrl?: string }[];
  jobItems: readonly { title?: string; companyName?: string; locationLine?: string; url?: string }[];
  nowMs: number;
};

export type AlertChannelDeliveryDeps = {
  now?: () => number;
  newLeaseOwner?: () => string;
  secret?: () => string;
  recordActivity?: (entry: AlertChannelActivity) => Promise<void> | void;
  fetchImpl?: typeof fetch;
  env?: () => Record<string, string | undefined>;
  enabled?: () => boolean;
  whatsappEnabled?: () => boolean;
  store?: AlertChannelsStore;
  whatsappTransport?: WhatsAppAlertTransport;
  captureError?: (error: Error, context: Record<string, string>) => void;
};

/** A 2xx provider answer is sent; a network/timeout throw is uncertain; anything else is a definite failure. */
export function classifyWebhookResponse(status: number | "network"): "sent" | "failed" | "unknown" {
  if (status === "network") return "unknown";
  return status >= 200 && status < 300 ? "sent" : "failed";
}

function insertedDeliveryId(result: unknown): number | undefined {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === "object" && "insertId" in header) {
    const id = Number((header as { insertId?: number }).insertId);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  return undefined;
}

async function claimDeliveryRow(db: AlertChannelsDb, input: {
  canonicalPersonId: number;
  destinationId: number;
  channel: "slack" | "teams" | "whatsapp";
  utcDay: string;
  leaseOwner: string;
  leaseExpiresAt: Date;
  now: Date;
  nowMs: number;
}): Promise<{ claimed: true; deliveryId: number } | { claimed: false }> {
  const attempt = async (): Promise<{ claimed: true; deliveryId: number } | { claimed: false }> =>
    db.transaction(async tx => {
      const existing = await tx.select({
        id: alertChannelDeliveries.id,
        status: alertChannelDeliveries.status,
        leaseExpiresAt: alertChannelDeliveries.leaseExpiresAt,
      }).from(alertChannelDeliveries).where(and(
        eq(alertChannelDeliveries.canonicalPersonId, input.canonicalPersonId),
        eq(alertChannelDeliveries.utcDay, input.utcDay),
      )).limit(1).for("update");
      const row = existing[0];
      if (!row) {
        const inserted = await tx.insert(alertChannelDeliveries).values({
          canonicalPersonId: input.canonicalPersonId,
          destinationId: input.destinationId,
          channel: input.channel,
          utcDay: input.utcDay,
          status: "leased",
          leaseOwner: input.leaseOwner,
          leaseExpiresAt: input.leaseExpiresAt,
          attemptCount: 1,
          sentAt: null,
          createdAt: input.now,
          updatedAt: input.now,
        });
        const deliveryId = insertedDeliveryId(inserted);
        if (deliveryId === undefined) throw new Error("delivery row id missing");
        return { claimed: true as const, deliveryId };
      }
      if (row.status === "leased") {
        const expiresAtMs = row.leaseExpiresAt ? new Date(row.leaseExpiresAt).getTime() : Number.NaN;
        if (Number.isFinite(expiresAtMs) && expiresAtMs > input.nowMs) return { claimed: false as const };
        // An expired lease is an uncertain prior send: close it without another message this UTC day.
        await tx.update(alertChannelDeliveries).set({
          status: "unknown", leaseOwner: null, leaseExpiresAt: null, updatedAt: input.now,
        }).where(eq(alertChannelDeliveries.id, row.id));
        return { claimed: false as const };
      }
      // sent, failed or unknown: a failed/uncertain attempt is never retried on the same UTC day.
      return { claimed: false as const };
    });
  try {
    return await attempt();
  } catch (error) {
    if (isDuplicateKeyError(error)) return { claimed: false };
    throw error;
  }
}

async function completeDeliveryRow(db: AlertChannelsDb, input: {
  deliveryId: number;
  leaseOwner: string;
  verdict: "sent" | "failed" | "unknown";
  now: Date;
}): Promise<void> {
  await db.update(alertChannelDeliveries).set({
    status: input.verdict,
    sentAt: input.verdict === "sent" ? input.now : null,
    leaseOwner: null,
    leaseExpiresAt: null,
    updatedAt: input.now,
  }).where(and(
    eq(alertChannelDeliveries.id, input.deliveryId),
    eq(alertChannelDeliveries.leaseOwner, input.leaseOwner),
    eq(alertChannelDeliveries.status, "leased"),
  ));
}

async function sendWebhook(fetchImpl: typeof fetch, url: string, payload: unknown, timeoutMs: number): Promise<"sent" | "failed" | "unknown"> {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return classifyWebhookResponse(response.status);
  } catch {
    return "unknown";
  }
}

export function createAlertChannelDelivery(deps: AlertChannelDeliveryDeps = {}) {
  const nowFn = deps.now ?? (() => Date.now());
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const envOf = deps.env ?? (() => process.env);
  const enabled = deps.enabled ?? (() => ALERTS_CHANNELS_ENABLED);
  const whatsappEnabled = deps.whatsappEnabled ?? (() => WHATSAPP_ALERTS_ENABLED);
  const transport = deps.whatsappTransport ?? createWhatsAppAlertTransport({
    env: envOf, fetchImpl, enabled: () => whatsappEnabled(),
  });
  const captureError = deps.captureError ?? ((error, context) => { captureServerError(error, context); });
  const record = (entry: AlertChannelActivity): void => {
    try {
      const result = deps.recordActivity?.(entry);
      if (result && typeof (result as Promise<void>).then === "function") void (result as Promise<void>).catch(() => undefined);
    } catch {
      // Activity telemetry is best-effort.
    }
  };

  return async function deliverAlertChannelDigest(input: AlertChannelDigestDeliveryInput): Promise<AlertChannelDeliveryOutcome> {
    try {
      if (!enabled()) return "skipped";
      const store = deps.store ?? createAlertChannelsStore(input.db, { now: nowFn, secret: deps.secret });
      const destination = await store.getActiveDestinationForPerson(input.canonicalPersonId);
      if (!destination) return "skipped";
      const facts: AlertChannelDigestInput = { companyItems: input.companyItems, jobItems: input.jobItems };
      if (destination.channel === "whatsapp") {
        if (!whatsappEnabled()) return "skipped";
        const config = readWhatsAppProviderConfig(envOf());
        if (!config.token || !config.phoneNumberId || !config.alertTemplateName || config.monthlyMessageCap === null) {
          return "not_configured";
        }
        if (config.monthlyMessageCap <= 0) return "budget_exhausted";
        const now = new Date(input.nowMs);
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
        const sentThisMonth = await store.countWhatsAppSentThisMonth(monthStart, monthEnd);
        if (sentThisMonth >= config.monthlyMessageCap) return "budget_exhausted";
      }
      const slackMessage = destination.channel === "slack" ? buildSlackDigestMessage(facts) : null;
      const teamsMessage = destination.channel === "teams" ? buildTeamsDigestCard(facts) : null;
      if (destination.channel === "slack" && !slackMessage) return "skipped";
      if (destination.channel === "teams" && !teamsMessage) return "skipped";
      if (destination.channel === "whatsapp" && !buildWhatsAppDigestTemplate(facts)) return "skipped";

      const leaseOwner = (deps.newLeaseOwner ?? randomUUID)();
      const nowMs = input.nowMs;
      const now = new Date(nowMs);
      const claim = await claimDeliveryRow(input.db, {
        canonicalPersonId: input.canonicalPersonId,
        destinationId: destination.id,
        channel: destination.channel,
        utcDay: input.utcDay,
        leaseOwner,
        leaseExpiresAt: new Date(nowMs + ALERT_CHANNEL_DELIVERY_LEASE_MS),
        now,
        nowMs,
      });
      if (!claim.claimed) return "skipped";

      let verdict: "sent" | "failed" | "unknown";
      if (destination.channel === "slack" && slackMessage) {
        verdict = await sendWebhook(fetchImpl, destination.destination, slackMessage, 10_000);
      } else if (destination.channel === "teams" && teamsMessage) {
        verdict = await sendWebhook(fetchImpl, destination.destination, teamsMessage, 10_000);
      } else if (destination.channel === "whatsapp") {
        const result = await transport.sendDigest({ phone: destination.destination, facts });
        if (result.sent) verdict = "sent";
        else if (result.reason === "uncertain") verdict = "unknown";
        else verdict = "failed";
      } else {
        verdict = "failed";
      }
      await completeDeliveryRow(input.db, { deliveryId: claim.deliveryId, leaseOwner, verdict, now });
      record({
        action: verdict === "sent" ? ALERT_CHANNEL_ACTIVITIES.deliverySent : ALERT_CHANNEL_ACTIVITIES.deliveryFailed,
        outcome: verdict === "sent" ? "success" : "failure",
        resourceType: "alert_channel_delivery",
        resourceId: claim.deliveryId,
        metadata: { channel: destination.channel, status: verdict },
      });
      return verdict;
    } catch (error) {
      try {
        captureError(error instanceof Error ? error : new Error("Alert channel delivery failed"), {
          area: "alert_channels", route: "digest_delivery",
        });
      } catch {
        // Reporting must never change the caller's outcome.
      }
      return "failed";
    }
  };
}

export type AlertChannelDelivery = ReturnType<typeof createAlertChannelDelivery>;
export const WHATSAPP_DELIVERY_TIMEOUT_MS = WHATSAPP_HTTP_TIMEOUT_MS;
