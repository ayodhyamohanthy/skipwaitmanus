// PUSH-backend (D-427/D-435, §4.3–§4.4): durable admission, per-device fan-out,
// one logical update per canonical person per UTC day, quiet-hour deferral and
// fenced at-most-one handoff. A 201 is provider acceptance only; an ambiguous
// submission becomes terminal `unknown` and is never automatically resent.
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { webPushDeliveries, webPushEvents, webPushRecipients, webPushSubscriptions } from "../drizzle/schema";
import { MAX_PUSH_UPDATES_PER_UTC_DAY } from "../shared/pushNotifications";
import { getDb } from "./db";
import {
  createVapidAuthorization, readPushConfig, sendZeroBodyPush,
  type PushReadyConfig, type PushRuntimeConfig, type PushSendResult,
} from "./pushNotificationEndpoint";
import {
  dailyCapConsumed, isPushRecipientEligible, nextQuietEnd, openStoredEndpoint,
  withPushRecipientGate, type PushDb, type PushTx,
} from "./pushNotificationStore";

export const PUSH_DRAIN_BATCH_SIZE = 50;
export const PUSH_DRAIN_CONCURRENCY = 2;
export const PUSH_LEASE_MS = 60_000;
export const PUSH_POLL_INTERVAL_MS = 30_000;
const CONFIGURATION_RETRY_MS = 60 * 60_000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000;

export type PushDrainResult = {
  admitted: number; suppressed: number; expired: number;
  accepted: number; unknown: number; rejected: number; retried: number; failed: number;
};
const emptyDrain = (): PushDrainResult => ({ admitted: 0, suppressed: 0, expired: 0, accepted: 0, unknown: 0, rejected: 0, retried: 0, failed: 0 });

export type PushDeliveryPlan = {
  state: "accepted" | "unknown" | "rejected";
  providerOutcome: "accepted" | "unknown" | "rejected" | "endpoint_gone" | "retryable_rejection";
  terminal: boolean;
  retryDelayMs?: number;
  retireSubscription?: boolean;
  pauseDispatch?: boolean;
};

/**
 * Pure completion plan: unknown/timeout is terminal, retries stay below three
 * attempts, and a provider endpoint-gone retires only its own binding.
 */
export function planDeliveryCompletion(input: { attemptCount: number; result: PushSendResult; now: Date }): PushDeliveryPlan {
  const { attemptCount, result } = input;
  switch (result.kind) {
    case "accepted":
      return { state: "accepted", providerOutcome: "accepted", terminal: true };
    case "unknown":
      return { state: "unknown", providerOutcome: "unknown", terminal: true };
    case "endpoint_gone":
      return { state: "rejected", providerOutcome: "endpoint_gone", terminal: true, retireSubscription: true };
    case "rejected":
      return { state: "rejected", providerOutcome: "rejected", terminal: true };
    case "configuration_error":
      return attemptCount < 3
        ? { state: "rejected", providerOutcome: "retryable_rejection", terminal: false, retryDelayMs: Math.min(CONFIGURATION_RETRY_MS, MAX_RETRY_AFTER_MS), pauseDispatch: true }
        : { state: "rejected", providerOutcome: "retryable_rejection", terminal: true, pauseDispatch: true };
    case "retryable_rejection":
      return attemptCount < 3
        ? { state: "rejected", providerOutcome: "retryable_rejection", terminal: false, retryDelayMs: Math.min(Math.max(result.retryAfterMs, 1000), MAX_RETRY_AFTER_MS) }
        : { state: "rejected", providerOutcome: "retryable_rejection", terminal: true };
  }
}

async function suppressDeliveryTx(tx: PushTx, deliveryId: string, now: Date, state: "suppressed" | "expired", leaseId?: string): Promise<boolean> {
  const where = leaseId
    ? and(eq(webPushDeliveries.id, deliveryId), eq(webPushDeliveries.state, "leased"), eq(webPushDeliveries.leaseId, leaseId))
    : and(eq(webPushDeliveries.id, deliveryId), inArray(webPushDeliveries.state, ["pending", "leased"]));
  const [updated] = await tx.update(webPushDeliveries).set({
    state, terminalAt: now, leaseId: null, leaseExpiresAt: null, providerOutcome: null, updatedAt: now,
  }).where(where);
  return updated.affectedRows === 1;
}

async function admitPendingEvents(db: PushDb, now: Date, config: PushReadyConfig, result: PushDrainResult): Promise<void> {
  const pending = await db.select({ id: webPushEvents.id, canonicalPersonId: webPushEvents.canonicalPersonId })
    .from(webPushEvents).where(eq(webPushEvents.state, "pending"))
    .orderBy(asc(webPushEvents.createdAt), asc(webPushEvents.id)).limit(PUSH_DRAIN_BATCH_SIZE);
  for (const candidate of pending) {
    try {
      const outcome = await db.transaction(async tx => withPushRecipientGate(tx, [candidate.canonicalPersonId], async gates => {
        const event = (await tx.select().from(webPushEvents).where(eq(webPushEvents.id, candidate.id)).limit(1).for("update"))[0];
        if (!event || event.state !== "pending") return "skip" as const;
        if (event.expiresAt.getTime() <= now.getTime()) {
          await tx.update(webPushEvents).set({ state: "expired", outcome: "expired", admittedAt: null })
            .where(and(eq(webPushEvents.id, event.id), eq(webPushEvents.state, "pending")));
          return "expired" as const;
        }
        if (!(await isPushRecipientEligible(tx, event))) {
          await tx.update(webPushEvents).set({ state: "suppressed", outcome: "suppressed", admittedAt: null })
            .where(and(eq(webPushEvents.id, event.id), eq(webPushEvents.state, "pending")));
          return "suppressed" as const;
        }
        const subscriptions = (await tx.select().from(webPushSubscriptions).where(and(
          eq(webPushSubscriptions.canonicalPersonId, event.canonicalPersonId),
          eq(webPushSubscriptions.state, "active"), gt(webPushSubscriptions.expiresAt, now),
        )).limit(4)).filter(row => row.encryptedEndpointEnvelope !== null
          && row.encryptionKeyFingerprint === config.encryptionKeyFingerprint && row.consentVersion >= 1);
        if (!subscriptions.length) {
          await tx.update(webPushEvents).set({ state: "suppressed", outcome: "suppressed", admittedAt: null })
            .where(and(eq(webPushEvents.id, event.id), eq(webPushEvents.state, "pending")));
          return "suppressed" as const;
        }
        const gate = gates.get(event.canonicalPersonId);
        if (MAX_PUSH_UPDATES_PER_UTC_DAY < 1 || dailyCapConsumed(gate?.lastAdmittedAt ?? null, now)) {
          await tx.update(webPushEvents).set({ state: "suppressed", outcome: "suppressed", admittedAt: null })
            .where(and(eq(webPushEvents.id, event.id), eq(webPushEvents.state, "pending")));
          return "suppressed" as const;
        }
        await tx.update(webPushEvents).set({ state: "admitted", outcome: "admitted", admittedAt: now })
          .where(and(eq(webPushEvents.id, event.id), eq(webPushEvents.state, "pending")));
        await tx.update(webPushRecipients).set({ lastAdmittedAt: now, updatedAt: now })
          .where(eq(webPushRecipients.canonicalPersonId, event.canonicalPersonId));
        for (const subscription of subscriptions) {
          let nextAttemptAt = now;
          try {
            nextAttemptAt = nextQuietEnd(now, subscription.timeZone, subscription.quietStartMinute, subscription.quietEndMinute) ?? now;
          } catch {
            nextAttemptAt = now;
          }
          await tx.insert(webPushDeliveries).values({
            id: randomUUID(), eventId: event.id, subscriptionId: subscription.id,
            bindingGeneration: subscription.generation, state: "pending", attemptCount: 0,
            nextAttemptAt, leaseId: null, leaseExpiresAt: null, submissionAt: null, terminalAt: null,
            providerOutcome: null, createdAt: now, updatedAt: now,
          }).onDuplicateKeyUpdate({ set: { eventId: sql`${webPushDeliveries.eventId}` } });
        }
        return "admitted" as const;
      }, now));
      if (outcome === "admitted") result.admitted += 1;
      else if (outcome === "suppressed") result.suppressed += 1;
      else if (outcome === "expired") result.expired += 1;
    } catch {
      result.failed += 1;
    }
  }
}

type PrepareOutcome =
  | { kind: "ready"; endpoint: string; leaseId: string; attemptCount: number }
  | { kind: "expired" } | { kind: "suppressed" } | { kind: "deferred" } | { kind: "skip" }
  | { kind: "configuration_error" };

async function claimDelivery(db: PushDb, deliveryId: string, now: Date): Promise<{ leaseId: string; attemptCount: number } | null> {
  return db.transaction(async tx => {
    const row = (await tx.select().from(webPushDeliveries).where(eq(webPushDeliveries.id, deliveryId)).limit(1).for("update"))[0];
    if (!row) return null;
    if (row.state === "pending" && row.nextAttemptAt.getTime() <= now.getTime() && row.attemptCount === 0) {
      const leaseId = randomUUID();
      const [updated] = await tx.update(webPushDeliveries).set({
        state: "leased", attemptCount: 1, leaseId, leaseExpiresAt: new Date(now.getTime() + PUSH_LEASE_MS), updatedAt: now,
      }).where(and(eq(webPushDeliveries.id, row.id), eq(webPushDeliveries.state, "pending"), eq(webPushDeliveries.attemptCount, 0)));
      return updated.affectedRows === 1 ? { leaseId, attemptCount: 1 } : null;
    }
    if (row.state === "leased" && row.leaseExpiresAt instanceof Date && row.leaseExpiresAt.getTime() <= now.getTime()) {
      const leaseId = randomUUID();
      const [updated] = await tx.update(webPushDeliveries).set({
        leaseId, leaseExpiresAt: new Date(now.getTime() + PUSH_LEASE_MS), updatedAt: now,
      }).where(and(eq(webPushDeliveries.id, row.id), eq(webPushDeliveries.state, "leased"), eq(webPushDeliveries.attemptCount, row.attemptCount)));
      return updated.affectedRows === 1 ? { leaseId, attemptCount: row.attemptCount } : null;
    }
    if (row.state === "rejected" && row.providerOutcome === "retryable_rejection" && row.terminalAt === null
      && row.attemptCount < 3 && row.nextAttemptAt.getTime() <= now.getTime()) {
      const leaseId = randomUUID();
      const attemptCount = row.attemptCount + 1;
      const [updated] = await tx.update(webPushDeliveries).set({
        state: "leased", attemptCount, submissionAt: null, leaseId,
        leaseExpiresAt: new Date(now.getTime() + PUSH_LEASE_MS), updatedAt: now,
      }).where(and(eq(webPushDeliveries.id, row.id), eq(webPushDeliveries.state, "rejected"), eq(webPushDeliveries.attemptCount, row.attemptCount), isNull(webPushDeliveries.terminalAt)));
      return updated.affectedRows === 1 ? { leaseId, attemptCount } : null;
    }
    return null;
  });
}

async function prepareDelivery(db: PushDb, input: { deliveryId: string; leaseId: string; attemptCount: number; config: PushReadyConfig; now: Date }): Promise<{ outcome: PrepareOutcome; canonicalPersonId?: number }> {
  const snapshot = (await db.select({ eventId: webPushDeliveries.eventId, subscriptionId: webPushDeliveries.subscriptionId })
    .from(webPushDeliveries).where(eq(webPushDeliveries.id, input.deliveryId)).limit(1))[0];
  if (!snapshot) return { outcome: { kind: "skip" } };
  const eventRow = (await db.select({ canonicalPersonId: webPushEvents.canonicalPersonId })
    .from(webPushEvents).where(eq(webPushEvents.id, snapshot.eventId)).limit(1))[0];
  if (!eventRow) return { outcome: { kind: "skip" } };
  const canonicalPersonId = eventRow.canonicalPersonId;
  const outcome = await db.transaction(async tx => withPushRecipientGate(tx, [canonicalPersonId], async () => {
    const event = (await tx.select().from(webPushEvents).where(eq(webPushEvents.id, snapshot.eventId)).limit(1).for("update"))[0];
    const subscription = (await tx.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, snapshot.subscriptionId)).limit(1).for("update"))[0];
    const delivery = (await tx.select().from(webPushDeliveries).where(eq(webPushDeliveries.id, input.deliveryId)).limit(1).for("update"))[0];
    if (!event || !subscription || !delivery) return { kind: "skip" } as PrepareOutcome;
    if (delivery.state !== "leased" || delivery.leaseId !== input.leaseId) return { kind: "skip" } as PrepareOutcome;
    if (!(delivery.leaseExpiresAt instanceof Date) || delivery.leaseExpiresAt.getTime() <= input.now.getTime()) return { kind: "skip" } as PrepareOutcome;
    if (event.state !== "admitted" || event.expiresAt.getTime() <= input.now.getTime()) {
      await suppressDeliveryTx(tx, delivery.id, input.now, event.expiresAt.getTime() <= input.now.getTime() ? "expired" : "suppressed", input.leaseId);
      return { kind: "expired" } as PrepareOutcome;
    }
    if (subscription.canonicalPersonId !== event.canonicalPersonId || subscription.state !== "active"
      || subscription.generation !== delivery.bindingGeneration
      || subscription.expiresAt.getTime() <= input.now.getTime() || subscription.consentVersion < 1) {
      await suppressDeliveryTx(tx, delivery.id, input.now, "suppressed", input.leaseId);
      return { kind: "suppressed" } as PrepareOutcome;
    }
    if (!(await isPushRecipientEligible(tx, event))) {
      await suppressDeliveryTx(tx, delivery.id, input.now, "suppressed", input.leaseId);
      return { kind: "suppressed" } as PrepareOutcome;
    }
    let quietEnd: Date | null;
    try {
      quietEnd = nextQuietEnd(input.now, subscription.timeZone, subscription.quietStartMinute, subscription.quietEndMinute);
    } catch {
      quietEnd = input.now;
    }
    if (quietEnd && quietEnd.getTime() > input.now.getTime()) {
      await tx.update(webPushDeliveries).set({ leaseExpiresAt: quietEnd, updatedAt: input.now })
        .where(and(eq(webPushDeliveries.id, delivery.id), eq(webPushDeliveries.leaseId, input.leaseId), eq(webPushDeliveries.state, "leased")));
      return { kind: "deferred" } as PrepareOutcome;
    }
    const newer = (await tx.select({ id: webPushDeliveries.id }).from(webPushDeliveries)
      .innerJoin(webPushEvents, eq(webPushDeliveries.eventId, webPushEvents.id))
      .where(and(
        eq(webPushDeliveries.subscriptionId, subscription.id),
        eq(webPushDeliveries.bindingGeneration, subscription.generation),
        inArray(webPushDeliveries.state, ["pending", "leased"]),
        eq(webPushEvents.state, "admitted"), gt(webPushEvents.expiresAt, input.now),
        or(gt(webPushEvents.createdAt, event.createdAt), and(eq(webPushEvents.createdAt, event.createdAt), gt(webPushEvents.id, event.id))),
      )).limit(1))[0];
    if (newer) {
      await suppressDeliveryTx(tx, delivery.id, input.now, "suppressed", input.leaseId);
      return { kind: "suppressed" } as PrepareOutcome;
    }
    const endpoint = openStoredEndpoint(subscription, input.config);
    if (!endpoint) {
      await suppressDeliveryTx(tx, delivery.id, input.now, "suppressed", input.leaseId);
      return { kind: "configuration_error" } as PrepareOutcome;
    }
    const [updated] = await tx.update(webPushDeliveries).set({
      state: "submitting", submissionAt: input.now,
      leaseExpiresAt: new Date(input.now.getTime() + PUSH_LEASE_MS), updatedAt: input.now,
    }).where(and(eq(webPushDeliveries.id, delivery.id), eq(webPushDeliveries.state, "leased"), eq(webPushDeliveries.leaseId, input.leaseId)));
    if (updated.affectedRows !== 1) return { kind: "skip" } as PrepareOutcome;
    return { kind: "ready", endpoint, leaseId: input.leaseId, attemptCount: delivery.attemptCount } as PrepareOutcome;
  }, input.now));
  return { outcome, canonicalPersonId };
}

async function completeDelivery(db: PushDb, input: {
  deliveryId: string; canonicalPersonId: number; leaseId: string; attemptCount: number;
  result: PushSendResult; now: Date;
}): Promise<PushDeliveryPlan | null> {
  return db.transaction(async tx => withPushRecipientGate(tx, [input.canonicalPersonId], async () => {
    const delivery = (await tx.select().from(webPushDeliveries).where(eq(webPushDeliveries.id, input.deliveryId)).limit(1).for("update"))[0];
    if (!delivery || delivery.state !== "submitting" || delivery.leaseId !== input.leaseId) return null;
    const plan = planDeliveryCompletion({ attemptCount: input.attemptCount, result: input.result, now: input.now });
    const terminalAt = plan.terminal ? input.now : null;
    const nextAttemptAt = plan.retryDelayMs ? new Date(input.now.getTime() + plan.retryDelayMs) : delivery.nextAttemptAt;
    const [updated] = await tx.update(webPushDeliveries).set({
      state: plan.state, providerOutcome: plan.providerOutcome, terminalAt, nextAttemptAt,
      leaseId: null, leaseExpiresAt: null, updatedAt: input.now,
    }).where(and(eq(webPushDeliveries.id, delivery.id), eq(webPushDeliveries.state, "submitting"), eq(webPushDeliveries.leaseId, input.leaseId)));
    if (updated.affectedRows !== 1) return null;
    if (plan.retireSubscription) {
      const subscription = (await tx.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, delivery.subscriptionId)).limit(1).for("update"))[0];
      if (subscription && subscription.state === "active" && subscription.generation < Number.MAX_SAFE_INTEGER) {
        await tx.update(webPushSubscriptions).set({
          state: "revoked", generation: subscription.generation + 1, encryptedEndpointEnvelope: null,
          encryptionKeyFingerprint: null, updatedAt: input.now,
        }).where(and(eq(webPushSubscriptions.id, subscription.id), eq(webPushSubscriptions.generation, subscription.generation)));
      }
      await tx.update(webPushDeliveries).set({
        state: "suppressed", terminalAt: input.now, leaseId: null, leaseExpiresAt: null,
        providerOutcome: null, updatedAt: input.now,
      }).where(and(eq(webPushDeliveries.subscriptionId, delivery.subscriptionId),
        inArray(webPushDeliveries.state, ["pending", "leased"]), isNull(webPushDeliveries.submissionAt)));
    }
    return plan;
  }, input.now));
}

type DeliveryProcessOutcome = { kind: "accepted" | "unknown" | "rejected" | "retried" | "deferred" | "suppressed" | "expired" | "skip" | "failed" } & { pauseDispatch?: boolean };

async function processDelivery(db: PushDb, deliveryId: string, config: PushReadyConfig, now: Date, fetchImpl?: typeof fetch): Promise<DeliveryProcessOutcome> {
  const snapshot = (await db.select({ state: webPushDeliveries.state, leaseId: webPushDeliveries.leaseId, leaseExpiresAt: webPushDeliveries.leaseExpiresAt })
    .from(webPushDeliveries).where(eq(webPushDeliveries.id, deliveryId)).limit(1))[0];
  if (!snapshot) return { kind: "skip" };
  if (snapshot.state === "submitting" && snapshot.leaseExpiresAt instanceof Date && snapshot.leaseExpiresAt.getTime() <= now.getTime()) {
    // A prepared attempt whose owner died is uncertain; never resend it.
    await db.transaction(async tx => {
      await tx.update(webPushDeliveries).set({
        state: "unknown", providerOutcome: "unknown", terminalAt: now, leaseId: null, leaseExpiresAt: null, updatedAt: now,
      }).where(and(eq(webPushDeliveries.id, deliveryId), eq(webPushDeliveries.state, "submitting"), lte(webPushDeliveries.leaseExpiresAt, now)));
    });
    return { kind: "unknown" };
  }
  const claimed = await claimDelivery(db, deliveryId, now);
  if (!claimed) return { kind: "skip" };
  const prepared = await prepareDelivery(db, { deliveryId, leaseId: claimed.leaseId, attemptCount: claimed.attemptCount, config, now });
  if (prepared.outcome.kind !== "ready") {
    const kind = prepared.outcome.kind === "skip" ? "skip" : prepared.outcome.kind === "configuration_error" ? "failed" : prepared.outcome.kind;
    return { kind, ...(prepared.outcome.kind === "configuration_error" ? { pauseDispatch: true } : {}) };
  }
  const authorization = await createVapidAuthorization({ endpoint: prepared.outcome.endpoint, config, nowMs: now.getTime() });
  const sendResult = await sendZeroBodyPush({
    endpoint: prepared.outcome.endpoint, authorization: authorization.authorization, nowMs: now.getTime(),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  const plan = await completeDelivery(db, {
    deliveryId, canonicalPersonId: prepared.canonicalPersonId ?? 0, leaseId: prepared.outcome.leaseId,
    attemptCount: prepared.outcome.attemptCount, result: sendResult, now,
  });
  if (!plan) return { kind: "failed" };
  if (plan.state === "accepted") return { kind: "accepted" };
  if (plan.state === "unknown") return { kind: "unknown" };
  if (!plan.terminal) return { kind: "retried", ...(plan.pauseDispatch ? { pauseDispatch: true } : {}) };
  return { kind: "rejected", ...(plan.pauseDispatch ? { pauseDispatch: true } : {}) };
}

export type DrainOptions = {
  now?: Date;
  database?: PushDb;
  config?: PushRuntimeConfig;
  fetchImpl?: typeof fetch;
};

/** Bounded durable outbox drain: admit pending events, then process at most 50 due deliveries. */
export async function drainPushNotifications(options: DrainOptions = {}): Promise<PushDrainResult> {
  const result = emptyDrain();
  const now = options.now ?? new Date();
  const config = options.config ?? await readPushConfig();
  if (config.state !== "ready") return result;
  const db = options.database ?? await getDb();
  if (!db) throw new Error("PUSH_DATABASE_UNAVAILABLE");
  await admitPendingEvents(db, now, config, result);
  const candidates = await db.select({ id: webPushDeliveries.id }).from(webPushDeliveries).where(or(
    and(eq(webPushDeliveries.state, "pending"), lte(webPushDeliveries.nextAttemptAt, now)),
    and(eq(webPushDeliveries.state, "leased"), lte(webPushDeliveries.leaseExpiresAt, now)),
    and(eq(webPushDeliveries.state, "submitting"), lte(webPushDeliveries.leaseExpiresAt, now)),
    and(eq(webPushDeliveries.state, "rejected"), eq(webPushDeliveries.providerOutcome, "retryable_rejection"),
      isNull(webPushDeliveries.terminalAt), lt(webPushDeliveries.attemptCount, 3), lte(webPushDeliveries.nextAttemptAt, now)),
  )).orderBy(asc(webPushDeliveries.nextAttemptAt), asc(webPushDeliveries.id)).limit(PUSH_DRAIN_BATCH_SIZE);
  let cursor = 0;
  let paused = false;
  const workers = Array.from({ length: Math.min(PUSH_DRAIN_CONCURRENCY, candidates.length) }, async () => {
    while (!paused && cursor < candidates.length) {
      const item = candidates[cursor];
      cursor += 1;
      if (!item) break;
      try {
        const outcome = await processDelivery(db, item.id, config, now, options.fetchImpl);
        if (outcome.kind === "accepted") result.accepted += 1;
        else if (outcome.kind === "unknown") result.unknown += 1;
        else if (outcome.kind === "rejected") result.rejected += 1;
        else if (outcome.kind === "retried") result.retried += 1;
        else if (outcome.kind === "suppressed") result.suppressed += 1;
        else if (outcome.kind === "expired") result.expired += 1;
        else if (outcome.kind === "failed") result.failed += 1;
        if (outcome.pauseDispatch) paused = true;
      } catch {
        result.failed += 1;
      }
    }
  });
  await Promise.all(workers);
  return result;
}

let inFlight: Promise<PushDrainResult> | null = null;
let pollTimer: NodeJS.Timeout | undefined;
let wakeTimer: NodeJS.Timeout | undefined;
let loopStarted = false;
let wakePending = false;

/** One bounded post-commit wake; coalesces bursts into a single drain. */
export function wakePushDispatch(): void {
  if (!loopStarted) return;
  if (inFlight) { wakePending = true; return; }
  if (wakeTimer) return;
  wakeTimer = setTimeout(() => {
    wakeTimer = undefined;
    void runWake();
  }, 0);
  if (typeof wakeTimer.unref === "function") wakeTimer.unref();
}

async function runWake(): Promise<void> {
  if (inFlight) { wakePending = true; return; }
  inFlight = drainPushNotifications().catch(() => emptyDrain()).finally(() => { inFlight = null; });
  await inFlight;
  if (wakePending) { wakePending = false; void runWake(); }
}

/** Startup drain plus a 30-second durable-outbox poll; inert while the switch/config is off. */
export function startPushDispatchLoop(): void {
  if (loopStarted) return;
  loopStarted = true;
  void runWake();
  pollTimer = setInterval(() => { void runWake(); }, PUSH_POLL_INTERVAL_MS);
  if (typeof pollTimer.unref === "function") pollTimer.unref();
}

export function stopPushDispatchLoop(): void {
  loopStarted = false;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = undefined; }
  if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = undefined; }
  wakePending = false;
}
