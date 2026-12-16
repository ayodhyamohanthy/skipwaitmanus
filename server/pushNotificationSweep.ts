// PUSH-backend (D-427/D-435, §4.4): hourly recovery and retention. Runs while
// the switch is off so expired rows, cancelled handoffs and receipts still
// minimize; dispatch itself runs only when WEB_PUSH_ENABLED and keys are ready.
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { webPushDeliveries, webPushEvents, webPushSubscriptions } from "../drizzle/schema";
import { PUSH_RECEIPT_RETENTION_DAYS } from "../shared/pushNotifications";
import { getDb } from "./db";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { drainPushNotifications, type PushDrainResult } from "./pushNotificationDelivery";
import { readPushConfig, type PushRuntimeConfig } from "./pushNotificationEndpoint";
import { withPushRecipientGate, type PushDb } from "./pushNotificationStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

const DAY_MS = 86_400_000;
const BATCH_SIZE = 500;
const MAX_BATCHES = 20;
const SUBSCRIPTION_BOOKKEEPING_DAYS = 7;

async function cancelSubscriptionDeliveriesTx(tx: Parameters<Parameters<PushDb["transaction"]>[0]>[0], subscriptionIds: readonly string[], now: Date): Promise<void> {
  if (!subscriptionIds.length) return;
  await tx.update(webPushDeliveries).set({
    state: "suppressed", terminalAt: now, leaseId: null, leaseExpiresAt: null, providerOutcome: null, updatedAt: now,
  }).where(and(
    inArray(webPushDeliveries.subscriptionId, [...subscriptionIds]),
    inArray(webPushDeliveries.state, ["pending", "leased"]),
    isNull(webPushDeliveries.submissionAt),
  ));
}

/** Revokes bindings past their 30-day confirmation window and cancels their unsent handoffs. */
export async function expireDuePushSubscriptions(db: PushDb, now: Date, limit = 100): Promise<number> {
  const due = await db.select({ canonicalPersonId: webPushSubscriptions.canonicalPersonId })
    .from(webPushSubscriptions)
    .where(and(eq(webPushSubscriptions.state, "active"), lte(webPushSubscriptions.expiresAt, now)))
    .limit(limit);
  const people = Array.from(new Set(due.map(row => row.canonicalPersonId))).slice(0, limit);
  let revoked = 0;
  for (const canonicalPersonId of people) {
    revoked += await db.transaction(async tx => withPushRecipientGate(tx, [canonicalPersonId], async () => {
      const rows = await tx.select({ id: webPushSubscriptions.id, generation: webPushSubscriptions.generation })
        .from(webPushSubscriptions)
        .where(and(
          eq(webPushSubscriptions.canonicalPersonId, canonicalPersonId),
          eq(webPushSubscriptions.state, "active"),
          lte(webPushSubscriptions.expiresAt, now),
        )).for("update");
      for (const row of rows) {
        await tx.update(webPushSubscriptions).set({
          state: "revoked", generation: row.generation + 1, encryptedEndpointEnvelope: null,
          encryptionKeyFingerprint: null, updatedAt: now,
        }).where(and(eq(webPushSubscriptions.id, row.id), eq(webPushSubscriptions.generation, row.generation)));
      }
      await cancelSubscriptionDeliveriesTx(tx, rows.map(row => row.id), now);
      return rows.length;
    }, now));
  }
  return revoked;
}

/** Expires stale events/deliveries and terminalizes exhausted retries. Bounded and idempotent. */
export async function expirePushData(db: PushDb, now: Date): Promise<number> {
  let changed = 0;
  const [expiredEvents] = await db.update(webPushEvents)
    .set({ state: "expired", outcome: "expired", admittedAt: null })
    .where(and(eq(webPushEvents.state, "pending"), lte(webPushEvents.expiresAt, now)));
  changed += Number(expiredEvents.affectedRows ?? 0);
  const [expiredDeliveries] = await db.execute(sql`
    UPDATE webPushDeliveries d JOIN webPushEvents e ON e.id = d.eventId
    SET d.state = 'expired', d.terminalAt = ${now}, d.leaseId = NULL, d.leaseExpiresAt = NULL,
        d.providerOutcome = NULL, d.updatedAt = ${now}
    WHERE d.state IN ('pending','leased') AND d.submissionAt IS NULL AND e.expiresAt <= ${now}`);
  changed += Number(expiredDeliveries.affectedRows ?? 0);
  const [exhausted] = await db.update(webPushDeliveries).set({ terminalAt: now, updatedAt: now })
    .where(and(eq(webPushDeliveries.state, "rejected"), isNull(webPushDeliveries.terminalAt),
      sql`attemptCount >= 3`, eq(webPushDeliveries.providerOutcome, "retryable_rejection")));
  changed += Number(exhausted.affectedRows ?? 0);
  const [endedEvents] = await db.execute(sql`
    UPDATE webPushDeliveries d JOIN webPushEvents e ON e.id = d.eventId
    SET d.terminalAt = ${now}, d.updatedAt = ${now}
    WHERE d.state = 'rejected' AND d.terminalAt IS NULL AND d.providerOutcome = 'retryable_rejection' AND e.expiresAt <= ${now}`);
  changed += Number(endedEvents.affectedRows ?? 0);
  changed += await expireDuePushSubscriptions(db, now);
  return changed;
}

/** Child-first receipt purge: deliveries, events, then unreferenced revoked subscriptions. */
export async function purgePushRetention(db: PushDb, now: Date, options: { maxBatches?: number } = {}): Promise<number> {
  const cutoffEvents = new Date(now.getTime() - PUSH_RECEIPT_RETENTION_DAYS * DAY_MS);
  const cutoffSubscriptions = new Date(now.getTime() - SUBSCRIPTION_BOOKKEEPING_DAYS * DAY_MS);
  const maxBatches = options.maxBatches ?? MAX_BATCHES;
  let batches = 0;
  let deleted = 0;
  let deliveriesLeft = true, eventsLeft = true, subscriptionsLeft = true;
  while (batches < maxBatches && (deliveriesLeft || eventsLeft || subscriptionsLeft)) {
    if (deliveriesLeft) {
      batches += 1;
      const [header] = await db.execute(sql`
        DELETE FROM webPushDeliveries WHERE eventId IN (
          SELECT id FROM (SELECT id FROM webPushEvents WHERE createdAt < ${cutoffEvents} ORDER BY createdAt, id LIMIT ${BATCH_SIZE}) AS old_events
        ) LIMIT ${BATCH_SIZE}`);
      const count = Number(header.affectedRows ?? 0);
      deleted += count;
      deliveriesLeft = count === BATCH_SIZE;
      if (batches >= maxBatches) break;
    }
    if (eventsLeft) {
      batches += 1;
      const [header] = await db.execute(sql`
        DELETE FROM webPushEvents
        WHERE createdAt < ${cutoffEvents}
          AND NOT EXISTS (SELECT 1 FROM webPushDeliveries d WHERE d.eventId = webPushEvents.id)
        ORDER BY createdAt, id LIMIT ${BATCH_SIZE}`);
      const count = Number(header.affectedRows ?? 0);
      deleted += count;
      eventsLeft = count === BATCH_SIZE;
      if (batches >= maxBatches) break;
    }
    if (subscriptionsLeft) {
      batches += 1;
      const [header] = await db.execute(sql`
        DELETE FROM webPushSubscriptions
        WHERE state = 'revoked' AND updatedAt < ${cutoffSubscriptions}
          AND NOT EXISTS (SELECT 1 FROM webPushDeliveries d WHERE d.subscriptionId = webPushSubscriptions.id)
        ORDER BY updatedAt, id LIMIT ${BATCH_SIZE}`);
      const count = Number(header.affectedRows ?? 0);
      deleted += count;
      subscriptionsLeft = count === BATCH_SIZE;
    }
  }
  return deleted;
}

export type PushSweepDeps = {
  database?: () => Promise<PushDb | null>;
  config?: () => Promise<PushRuntimeConfig>;
  drain?: (options: { now: Date; database: PushDb; config: PushRuntimeConfig }) => Promise<PushDrainResult>;
  now?: Date;
};

export function createPushNotificationSweep(deps: PushSweepDeps = {}) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const database = deps.database ? await deps.database() : await getDb();
    if (!database) throw new JobRunStoreUnavailableError();
    const now = new Date(nowMs);
    const config = await (deps.config ?? readPushConfig)();
    let processed = 0;
    let failed = 0;
    if (config.state === "ready") {
      try {
        const drained = await (deps.drain ?? drainPushNotifications)({ now, database, config });
        processed += drained.admitted + drained.accepted + drained.rejected + drained.unknown + drained.suppressed + drained.expired;
        failed += drained.failed;
      } catch {
        failed += 1;
      }
    }
    processed += await expirePushData(database, now);
    processed += await purgePushRetention(database, now);
    return { processed, failed };
  };
}
