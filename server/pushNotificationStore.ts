// PUSH-backend (D-427/D-435, §4.2–§4.4): durable recipient gates, enqueue,
// device consent/subscription bookkeeping, safe preview and person-wide
// revocation. Access-changing writers and dispatch share the same ascending
// recipient gate; no process memory holds consent or cap state.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "./db";
import {
  canonicalPeople, companies, companyDomains, profiles, referralRequests,
  referrerEmploymentEvents, userBlocks, users, webPushDeliveries, webPushEvents,
  webPushRecipients, webPushSubscriptions,
} from "../drizzle/schema";
import {
  MAX_ACTIVE_PUSH_INSTALLATIONS, MAX_PUSH_GENERATION, PUSH_EVENT_TTL_MS,
  PUSH_SUBSCRIPTION_MAX_AGE_DAYS, pushEventKindSchema, pushEventSchema,
  pushPreviewSchema, pushSubscriptionDeleteResponseSchema,
  pushSubscriptionResponseSchema, type PushEventKind, type PushPreview,
  type PushSubscriptionDeleteInput, type PushSubscriptionDeleteResponse,
  type PushSubscriptionInput, type PushSubscriptionResponse,
  type PushPreferencesInput,
} from "../shared/pushNotifications";
import {
  isApprovedPushEndpoint, openPushEndpoint, pushEndpointDigest,
  sealPushEndpoint, sha256Hex, type PushReadyConfig, type PushRuntimeConfig,
} from "./pushNotificationEndpoint";

export type PushDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type PushTx = Parameters<Parameters<PushDb["transaction"]>[0]>[0];
export type PushRecipientGate = typeof webPushRecipients.$inferSelect;
export type PushEventRow = typeof webPushEvents.$inferSelect;
export type PushSubscriptionRow = typeof webPushSubscriptions.$inferSelect;

export type PushStoreErrorCode =
  | "identity_required" | "session_chain_required" | "invalid_input" | "conflict"
  | "stale_generation" | "stale_key" | "installation_cap" | "endpoint_in_use"
  | "not_found" | "configuration_error" | "unavailable";

const STATUS_BY_CODE: Readonly<Record<PushStoreErrorCode, number>> = {
  identity_required: 401, session_chain_required: 403, invalid_input: 400, conflict: 409,
  stale_generation: 409, stale_key: 409, installation_cap: 409, endpoint_in_use: 409,
  not_found: 404, configuration_error: 409, unavailable: 503,
};

export class PushStoreError extends Error {
  readonly status: number;
  constructor(readonly code: PushStoreErrorCode, message: string) {
    super(message);
    this.name = "PushStoreError";
    this.status = STATUS_BY_CODE[code];
  }
}

export type PushActor = { canonicalPersonId: number; recipientUserId: number; sessionChainId: string };
/** AGENT-ACT-push-notifications (D-443 (2), D-1379): a live grant acting for its owner. */
export type PushGrantActor = { canonicalPersonId: number; recipientUserId: number; grantId: number };
export type PushSettingsActor = PushActor | PushGrantActor;
/** One device's push summary for the agent read: ids, generation, enabled state and quiet hours only. */
export type PushSubscriptionSummary = {
  subscriptionId: string; generation: number; enabled: boolean;
  timeZone: string; quietStartMinute: number; quietEndMinute: number;
};
const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const positiveId = z.number().int().min(1).max(2_147_483_647);

export function isPushGrantActor(actor: PushSettingsActor): actor is PushGrantActor {
  return "grantId" in actor;
}

/** The per-credential slot in every operation digest: unchanged for a session chain, the grant for an agent. */
function actorCredential(actor: PushSettingsActor): string {
  return isPushGrantActor(actor) ? `agent-grant:${actor.grantId}` : actor.sessionChainId;
}

/** True when the subscription row belongs to this actor: its own account, and its own chain for a web session. */
function ownsSubscriptionRow(row: Pick<PushSubscriptionRow, "canonicalPersonId" | "recipientUserId" | "sessionChainId">, actor: PushSettingsActor): boolean {
  return row.canonicalPersonId === actor.canonicalPersonId && row.recipientUserId === actor.recipientUserId
    && (isPushGrantActor(actor) || row.sessionChainId === actor.sessionChainId);
}

export function sessionChainIdFromSessionKey(sessionKey: string | undefined): string | undefined {
  if (!sessionKey) return undefined;
  const match = /^app:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(sessionKey);
  return match && uuidSchema.safeParse(match[1]).success ? match[1].toLowerCase() : undefined;
}

/** The canonical-person and suspension checks shared by the session and grant push actors. */
async function resolvePushIdentity(db: PushDb, userId: number): Promise<{ canonicalPersonId: number; recipientUserId: number }> {
  if (!positiveId.safeParse(userId).success) throw new PushStoreError("identity_required", "Sign in to continue");
  const user = (await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, userId)).limit(1))[0];
  if (!user || user.suspended || user.canonicalPersonId === null) throw new PushStoreError("identity_required", "Sign in to continue");
  const person = (await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1))[0];
  if (!person || person.suspended || person.reviewReason) throw new PushStoreError("identity_required", "Sign in to continue");
  return { canonicalPersonId: person.id, recipientUserId: user.id };
}

/** Resolves a proved canonical actor or refuses legacy/ambiguous/suspended identity. */
export async function resolvePushActor(db: PushDb, input: { userId: number; sessionKey?: string }): Promise<PushActor> {
  const sessionChainId = sessionChainIdFromSessionKey(input.sessionKey);
  if (!sessionChainId) throw new PushStoreError("session_chain_required", "Sign in again to manage notifications on this device");
  const identity = await resolvePushIdentity(db, input.userId);
  return { ...identity, sessionChainId };
}

/**
 * AGENT-ACT-push-notifications (D-443 (2), D-1379): the grant owner's canonical push actor. The grant
 * is the credential, so it carries its own id in place of a browser session chain; the canonical-person
 * and suspended checks are the same ones the session actor applies.
 */
export async function resolvePushGrantActor(db: PushDb, input: { userId: number; grantId: number }): Promise<PushGrantActor> {
  if (!positiveId.safeParse(input.grantId).success) throw new PushStoreError("identity_required", "Sign in to continue");
  const identity = await resolvePushIdentity(db, input.userId);
  return { ...identity, grantId: input.grantId };
}

/** The grant owner's own device summaries: ids, generation, enabled state and quiet hours, never an endpoint or key. */
export async function listPushSubscriptionSummaries(db: PushDb, actor: PushSettingsActor): Promise<PushSubscriptionSummary[]> {
  const filters = [
    eq(webPushSubscriptions.canonicalPersonId, actor.canonicalPersonId),
    eq(webPushSubscriptions.recipientUserId, actor.recipientUserId),
    ...(isPushGrantActor(actor) ? [] : [eq(webPushSubscriptions.sessionChainId, actor.sessionChainId)]),
  ];
  const rows = await db.select({
    id: webPushSubscriptions.id, generation: webPushSubscriptions.generation, state: webPushSubscriptions.state,
    timeZone: webPushSubscriptions.timeZone, quietStartMinute: webPushSubscriptions.quietStartMinute, quietEndMinute: webPushSubscriptions.quietEndMinute,
  }).from(webPushSubscriptions).where(and(...filters))
    .orderBy(asc(webPushSubscriptions.createdAt), asc(webPushSubscriptions.id));
  return rows.map(row => ({
    subscriptionId: row.id, generation: row.generation, enabled: row.state === "active",
    timeZone: row.timeZone, quietStartMinute: row.quietStartMinute, quietEndMinute: row.quietEndMinute,
  }));
}

export async function ensurePushRecipientTx(tx: PushTx, canonicalPersonId: number, now: Date): Promise<PushRecipientGate> {
  if (!positiveId.safeParse(canonicalPersonId).success) throw new PushStoreError("invalid_input", "Invalid recipient");
  await tx.insert(webPushRecipients).values({ canonicalPersonId, generation: 1, createdAt: now, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { canonicalPersonId: sql`${webPushRecipients.canonicalPersonId}` } });
  const row = (await tx.select().from(webPushRecipients)
    .where(eq(webPushRecipients.canonicalPersonId, canonicalPersonId)).limit(1).for("update"))[0];
  if (!row) throw new PushStoreError("unavailable", "Notifications are unavailable right now");
  return row;
}

/**
 * Acquires recipient gates in ascending canonical-person order. Callers must
 * hold no business/session locks yet; dispatch and access-changing writers use
 * the same gate so revocation serializes against the real provider handoff.
 */
export async function withPushRecipientGate<T>(
  tx: PushTx,
  canonicalPersonIds: readonly number[],
  fn: (gates: ReadonlyMap<number, PushRecipientGate>) => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  const ids = Array.from(new Set(canonicalPersonIds)).sort((left, right) => left - right);
  const gates = new Map<number, PushRecipientGate>();
  for (const id of ids) gates.set(id, await ensurePushRecipientTx(tx, id, now));
  return fn(gates);
}

const enqueueSchema = z.strictObject({
  notificationId: positiveId, canonicalPersonId: positiveId, recipientUserId: positiveId,
  kind: pushEventKindSchema,
  requestId: positiveId.nullish(), requestRevision: positiveId.nullish(),
  companyId: positiveId.nullish(), employmentEpoch: z.number().int().min(0).max(4_294_967_295).nullish(),
});
export type EnqueuePushInput = z.input<typeof enqueueSchema>;

/**
 * Atomically writes one source push event in the caller's existing business
 * transaction. Never acquires recipient gates, never calls a provider and never
 * copies notification text; the unique (notificationId, canonicalPersonId) key
 * makes replay idempotent.
 */
export async function enqueuePushNotificationTx(tx: PushTx, input: EnqueuePushInput, now: Date = new Date()): Promise<{ eventId: string; inserted: boolean }> {
  const parsed = enqueueSchema.safeParse(input);
  if (!parsed.success) throw new PushStoreError("invalid_input", "Invalid push event");
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new PushStoreError("invalid_input", "Invalid push event time");
  const value = parsed.data;
  const referrerKind = value.kind === "referrer_request" || value.kind === "referrer_released";
  if (referrerKind) {
    if (value.companyId == null || value.employmentEpoch == null) throw new PushStoreError("invalid_input", "Referrer push needs company and employment epoch");
    pushEventSchema.parse({ version: 1, kind: value.kind, companyId: value.companyId, employmentEpoch: value.employmentEpoch });
  } else {
    if (value.companyId != null || value.employmentEpoch != null) throw new PushStoreError("invalid_input", "Seeker push carries no company or employment epoch");
    pushEventSchema.parse({ version: 1, kind: value.kind });
  }
  const id = randomUUID();
  const createdAt = now;
  const expiresAt = new Date(createdAt.getTime() + PUSH_EVENT_TTL_MS);
  if (!Number.isFinite(expiresAt.getTime())) throw new PushStoreError("invalid_input", "Invalid push event time");
  await tx.insert(webPushEvents).values({
    id, notificationId: value.notificationId, canonicalPersonId: value.canonicalPersonId,
    recipientUserId: value.recipientUserId, kind: value.kind,
    requestId: value.requestId ?? null, requestRevision: value.requestRevision ?? null,
    companyId: referrerKind ? value.companyId ?? null : null,
    employmentEpoch: referrerKind ? value.employmentEpoch ?? null : null,
    state: "pending", admittedAt: null, createdAt, expiresAt, outcome: null,
  }).onDuplicateKeyUpdate({ set: { notificationId: sql`${webPushEvents.notificationId}` } });
  const stored = (await tx.select({ id: webPushEvents.id }).from(webPushEvents)
    .where(and(eq(webPushEvents.notificationId, value.notificationId), eq(webPushEvents.canonicalPersonId, value.canonicalPersonId))).limit(1))[0];
  if (!stored) throw new PushStoreError("unavailable", "Notifications are unavailable right now");
  // A duplicate keeps the first event's id; only a row that carries our fresh id was inserted by this call.
  return { eventId: stored.id, inserted: stored.id === id };
}

export function subscriptionOperationDigest(input: PushSubscriptionInput, actor: PushSettingsActor): string {
  return sha256Hex(JSON.stringify(["push-subscribe-v1", actor.canonicalPersonId, actor.recipientUserId, actorCredential(actor),
    input.version, input.operationId, input.installationId, input.expectedGeneration, input.endpoint, input.vapidKeyId, input.timeZone]));
}

export function preferencesOperationDigest(input: PushPreferencesInput, actor: PushSettingsActor): string {
  return sha256Hex(JSON.stringify(["push-preferences-v1", actor.canonicalPersonId, actor.recipientUserId, actorCredential(actor),
    input.version, input.operationId, input.expectedGeneration, input.subscriptionId, input.timeZone, input.quietStartMinute, input.quietEndMinute]));
}

export function deleteOperationDigest(input: PushSubscriptionDeleteInput, actor: PushSettingsActor, subscriptionId: string): string {
  return sha256Hex(JSON.stringify(["push-delete-v1", actor.canonicalPersonId, actor.recipientUserId, actorCredential(actor),
    subscriptionId, input.version, input.operationId, input.expectedGeneration]));
}

export const pushPreferencesResponseSchema = z.strictObject({
  version: z.literal(1), subscriptionId: uuidSchema,
  generation: z.number().int().min(1).max(MAX_PUSH_GENERATION), state: z.literal("enabled"),
  timeZone: z.string().min(1).max(100), quietStartMinute: z.number().int().min(0).max(1439),
  quietEndMinute: z.number().int().min(0).max(1439),
});
export type PushPreferencesResponse = z.infer<typeof pushPreferencesResponseSchema>;

const subscriptionExpiry = (now: Date) => new Date(now.getTime() + PUSH_SUBSCRIPTION_MAX_AGE_DAYS * 86_400_000);

async function supportedSubscriptionForInstallationTx(tx: PushTx, actor: PushActor, installationId: string): Promise<PushSubscriptionRow | undefined> {
  return (await tx.select().from(webPushSubscriptions).where(and(
    eq(webPushSubscriptions.canonicalPersonId, actor.canonicalPersonId),
    eq(webPushSubscriptions.sessionChainId, actor.sessionChainId),
    eq(webPushSubscriptions.installationId, installationId),
  )).limit(1).for("update"))[0];
}

async function assertEndpointAvailableTx(tx: PushTx, endpointDigest: string, ownId?: string): Promise<void> {
  const where = ownId
    ? and(eq(webPushSubscriptions.endpointDigest, endpointDigest), ne(webPushSubscriptions.id, ownId))
    : eq(webPushSubscriptions.endpointDigest, endpointDigest);
  const existing = (await tx.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions).where(where).limit(1))[0];
  if (existing) throw new PushStoreError("endpoint_in_use", "This browser is already linked to another account or session");
}

async function activeInstallationCountTx(tx: PushTx, canonicalPersonId: number): Promise<number> {
  const rows = await tx.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions)
    .where(and(eq(webPushSubscriptions.canonicalPersonId, canonicalPersonId), eq(webPushSubscriptions.state, "active")))
    .limit(MAX_ACTIVE_PUSH_INSTALLATIONS + 1);
  return rows.length;
}

/** Registers or re-enrolls this browser installation; replay is idempotent and fenced by generation. */
export async function registerPushSubscription(db: PushDb, input: {
  actor: PushActor; input: PushSubscriptionInput; config: PushRuntimeConfig; now: Date;
}): Promise<PushSubscriptionResponse> {
  const { actor, now } = input;
  if (input.config.state !== "ready") throw new PushStoreError("unavailable", "Notifications are unavailable right now");
  const config: PushReadyConfig = input.config;
  if (input.input.vapidKeyId !== config.vapidKeyId) throw new PushStoreError("stale_key", "Refresh the page and try again");
  if (!isApprovedPushEndpoint(input.input.endpoint)) throw new PushStoreError("invalid_input", "Use a supported browser push subscription");
  if (!uuidSchema.safeParse(actor.sessionChainId).success) throw new PushStoreError("session_chain_required", "Sign in again to manage notifications on this device");
  const digest = subscriptionOperationDigest(input.input, actor);
  const endpointDigest = pushEndpointDigest(input.input.endpoint);
  return db.transaction(async tx => withPushRecipientGate(tx, [actor.canonicalPersonId], async () => {
    const existing = await supportedSubscriptionForInstallationTx(tx, actor, input.input.installationId);
    if (existing) {
      if (existing.lastOperationId === input.input.operationId) {
        if (existing.lastOperationDigest !== digest) throw new PushStoreError("conflict", "This operation was already used for different settings");
        if (existing.state !== "active") throw new PushStoreError("conflict", "This operation can no longer be applied");
        return pushSubscriptionResponseSchema.parse({ version: 1, subscriptionId: existing.id, generation: existing.generation, state: "enabled" });
      }
      if (input.input.expectedGeneration !== existing.generation) throw new PushStoreError("stale_generation", "Refresh the page and try again");
      if (existing.generation >= MAX_PUSH_GENERATION) throw new PushStoreError("conflict", "This browser needs a fresh sign-in");
      await assertEndpointAvailableTx(tx, endpointDigest, existing.id);
      const generation = existing.generation + 1;
      const envelope = sealPushEndpoint(input.input.endpoint, { subscriptionId: existing.id, generation }, config.encryptionKey);
      const [updated] = await tx.update(webPushSubscriptions).set({
        endpointDigest, encryptedEndpointEnvelope: envelope,
        encryptionKeyFingerprint: config.encryptionKeyFingerprint, generation, state: "active",
        consentVersion: 1, consentedAt: now, confirmedAt: now, expiresAt: subscriptionExpiry(now),
        timeZone: input.input.timeZone, lastOperationId: input.input.operationId, lastOperationDigest: digest, updatedAt: now,
      }).where(and(eq(webPushSubscriptions.id, existing.id), eq(webPushSubscriptions.generation, existing.generation)));
      if (updated.affectedRows !== 1) throw new PushStoreError("stale_generation", "Refresh the page and try again");
      return pushSubscriptionResponseSchema.parse({ version: 1, subscriptionId: existing.id, generation, state: "enabled" });
    }
    if (input.input.expectedGeneration !== 0) throw new PushStoreError("stale_generation", "Refresh the page and try again");
    await assertEndpointAvailableTx(tx, endpointDigest);
    if (await activeInstallationCountTx(tx, actor.canonicalPersonId) >= MAX_ACTIVE_PUSH_INSTALLATIONS) {
      throw new PushStoreError("installation_cap", "Turn off notifications on another device first");
    }
    const subscriptionId = randomUUID();
    const generation = 1;
    const envelope = sealPushEndpoint(input.input.endpoint, { subscriptionId, generation }, config.encryptionKey);
    await tx.insert(webPushSubscriptions).values({
      id: subscriptionId, canonicalPersonId: actor.canonicalPersonId, recipientUserId: actor.recipientUserId,
      sessionChainId: actor.sessionChainId, installationId: input.input.installationId, endpointDigest,
      encryptedEndpointEnvelope: envelope, encryptionKeyFingerprint: config.encryptionKeyFingerprint,
      generation, state: "active", consentVersion: 1, consentedAt: now, confirmedAt: now,
      expiresAt: subscriptionExpiry(now), timeZone: input.input.timeZone,
      quietStartMinute: 1320, quietEndMinute: 480, lastOperationId: input.input.operationId,
      lastOperationDigest: digest, createdAt: now, updatedAt: now,
    });
    return pushSubscriptionResponseSchema.parse({ version: 1, subscriptionId, generation, state: "enabled" });
  }, now));
}

/** Updates per-device quiet hours/timezone; owner, session chain and generation fenced. */
export async function updatePushPreferences(db: PushDb, input: {
  actor: PushSettingsActor; input: PushPreferencesInput; now: Date;
}): Promise<PushPreferencesResponse> {
  const { actor, now } = input;
  if (!uuidSchema.safeParse(input.input.subscriptionId).success) throw new PushStoreError("invalid_input", "Invalid subscription");
  const digest = preferencesOperationDigest(input.input, actor);
  return db.transaction(async tx => withPushRecipientGate(tx, [actor.canonicalPersonId], async () => {
    const row = (await tx.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, input.input.subscriptionId)).limit(1).for("update"))[0];
    if (!row || !ownsSubscriptionRow(row, actor)) {
      throw new PushStoreError("not_found", "That notification setting is not available");
    }
    if (row.lastOperationId === input.input.operationId) {
      if (row.lastOperationDigest !== digest) throw new PushStoreError("conflict", "This operation was already used for different settings");
      if (row.state !== "active") throw new PushStoreError("conflict", "This operation can no longer be applied");
      return pushPreferencesResponseSchema.parse({ version: 1, subscriptionId: row.id, generation: row.generation, state: "enabled",
        timeZone: row.timeZone, quietStartMinute: row.quietStartMinute, quietEndMinute: row.quietEndMinute });
    }
    if (row.state !== "active") throw new PushStoreError("stale_generation", "Enable notifications on this device again");
    if (input.input.expectedGeneration !== row.generation) throw new PushStoreError("stale_generation", "Refresh the page and try again");
    const [updated] = await tx.update(webPushSubscriptions).set({
      timeZone: input.input.timeZone, quietStartMinute: input.input.quietStartMinute,
      quietEndMinute: input.input.quietEndMinute, lastOperationId: input.input.operationId,
      lastOperationDigest: digest, updatedAt: now,
    }).where(and(eq(webPushSubscriptions.id, row.id), eq(webPushSubscriptions.generation, row.generation), eq(webPushSubscriptions.state, "active")));
    if (updated.affectedRows !== 1) throw new PushStoreError("stale_generation", "Refresh the page and try again");
    return pushPreferencesResponseSchema.parse({ version: 1, subscriptionId: row.id, generation: row.generation, state: "enabled",
      timeZone: input.input.timeZone, quietStartMinute: input.input.quietStartMinute, quietEndMinute: input.input.quietEndMinute });
  }, now));
}

async function cancelUnsentDeliveriesTx(tx: PushTx, subscriptionIds: readonly string[], now: Date): Promise<void> {
  if (!subscriptionIds.length) return;
  await tx.update(webPushDeliveries).set({
    state: "suppressed", terminalAt: now, leaseId: null, leaseExpiresAt: null, providerOutcome: null, updatedAt: now,
  }).where(and(
    inArray(webPushDeliveries.subscriptionId, [...subscriptionIds]),
    inArray(webPushDeliveries.state, ["pending", "leased"]),
    isNull(webPushDeliveries.submissionAt),
  ));
}

/** Owner- and session-scoped off switch; neutral and idempotent on absent/revoked rows. */
export async function deletePushSubscription(db: PushDb, input: {
  actor: PushSettingsActor; subscriptionId: string; input: PushSubscriptionDeleteInput; now: Date;
}): Promise<PushSubscriptionDeleteResponse> {
  const neutral: PushSubscriptionDeleteResponse = { version: 1, state: "off" };
  if (!uuidSchema.safeParse(input.subscriptionId).success) return neutral;
  const digest = deleteOperationDigest(input.input, input.actor, input.subscriptionId);
  return db.transaction(async tx => withPushRecipientGate(tx, [input.actor.canonicalPersonId], async () => {
    const row = (await tx.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, input.subscriptionId)).limit(1).for("update"))[0];
    if (!row || !ownsSubscriptionRow(row, input.actor)) {
      return pushSubscriptionDeleteResponseSchema.parse(neutral);
    }
    if (row.lastOperationId === input.input.operationId && row.lastOperationDigest !== digest) {
      throw new PushStoreError("conflict", "This operation was already used for different settings");
    }
    if (row.state === "revoked") return pushSubscriptionDeleteResponseSchema.parse(neutral);
    if (input.input.expectedGeneration !== row.generation) throw new PushStoreError("stale_generation", "Refresh the page and try again");
    if (row.generation >= MAX_PUSH_GENERATION) throw new PushStoreError("conflict", "This browser needs a fresh sign-in");
    const generation = row.generation + 1;
    await tx.update(webPushSubscriptions).set({
      state: "revoked", generation, encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null,
      lastOperationId: input.input.operationId, lastOperationDigest: digest, updatedAt: input.now,
    }).where(and(eq(webPushSubscriptions.id, row.id), eq(webPushSubscriptions.generation, row.generation)));
    await cancelUnsentDeliveriesTx(tx, [row.id], input.now);
    return pushSubscriptionDeleteResponseSchema.parse(neutral);
  }, input.now));
}

/**
 * Revokes active bindings (all for the person, or filtered to one session
 * chain/user) and suppresses their unsent handoffs. PUSH-integration calls this
 * inside logout, suspension, block, employment-change and erasure transactions
 * after acquiring the same recipient gate.
 */
export async function revokePushBindingsTx(tx: PushTx, input: {
  canonicalPersonId: number; now: Date; sessionChainId?: string; recipientUserId?: number;
}): Promise<number> {
  return withPushRecipientGate(tx, [input.canonicalPersonId], async gates => {
    const filters = [
      eq(webPushSubscriptions.canonicalPersonId, input.canonicalPersonId),
      eq(webPushSubscriptions.state, "active"),
      ...(input.sessionChainId ? [eq(webPushSubscriptions.sessionChainId, input.sessionChainId)] : []),
      ...(input.recipientUserId ? [eq(webPushSubscriptions.recipientUserId, input.recipientUserId)] : []),
    ];
    const rows = await tx.select({ id: webPushSubscriptions.id, generation: webPushSubscriptions.generation })
      .from(webPushSubscriptions).where(and(...filters)).for("update");
    for (const row of rows) {
      if (row.generation >= MAX_PUSH_GENERATION) continue;
      await tx.update(webPushSubscriptions).set({
        state: "revoked", generation: row.generation + 1, encryptedEndpointEnvelope: null,
        encryptionKeyFingerprint: null, updatedAt: input.now,
      }).where(and(eq(webPushSubscriptions.id, row.id), eq(webPushSubscriptions.generation, row.generation)));
    }
    await cancelUnsentDeliveriesTx(tx, rows.map(row => row.id), input.now);
    if (!input.sessionChainId && !input.recipientUserId) {
      const gate = gates.get(input.canonicalPersonId);
      if (gate && gate.generation < MAX_PUSH_GENERATION) {
        await tx.update(webPushRecipients).set({ generation: gate.generation + 1, updatedAt: input.now })
          .where(eq(webPushRecipients.canonicalPersonId, input.canonicalPersonId));
      }
    }
    return rows.length;
  }, input.now);
}

/** Current-access check shared by admission, preview and delivery handoff. Fails closed. */
export async function isPushRecipientEligible(
  db: PushTx | PushDb,
  event: Pick<PushEventRow, "canonicalPersonId" | "recipientUserId" | "kind" | "companyId" | "employmentEpoch" | "requestId">,
): Promise<boolean> {
  const user = (await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, event.recipientUserId)).limit(1))[0];
  if (!user || user.suspended || user.canonicalPersonId !== event.canonicalPersonId) return false;
  const person = (await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, event.canonicalPersonId)).limit(1))[0];
  if (!person || person.suspended || person.reviewReason) return false;
  const referrerKind = event.kind === "referrer_request" || event.kind === "referrer_released";
  if (event.requestId === null) return false;
  const request = (await db.select({ id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId, status: referralRequests.status })
    .from(referralRequests).where(eq(referralRequests.id, event.requestId)).limit(1))[0];
  if (!request) return false;
  const counterpart = referrerKind ? request.jobSeekerId : request.referrerId;
  if (counterpart !== null && counterpart !== event.recipientUserId) {
    const blocked = (await db.select({ id: userBlocks.id }).from(userBlocks).where(or(
      and(eq(userBlocks.blockerUserId, event.recipientUserId), eq(userBlocks.blockedUserId, counterpart)),
      and(eq(userBlocks.blockerUserId, counterpart), eq(userBlocks.blockedUserId, event.recipientUserId)),
    )).limit(1))[0];
    if (blocked) return false;
  }
  if (!referrerKind) return request.jobSeekerId === event.recipientUserId;
  if (request.status === "withdrawn" || request.status === "closed" || request.status === "declined") return false;
  if (event.companyId === null || event.employmentEpoch === null) return false;
  const profile = (await db.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt, paused: profiles.paused })
    .from(profiles).where(eq(profiles.userId, event.recipientUserId)).limit(1))[0];
  if (!profile || profile.paused || profile.workEmailDomain === null || profile.workEmailVerifiedAt === null) return false;
  const domains = await db.select({ domain: companyDomains.domain }).from(companyDomains)
    .where(eq(companyDomains.companyId, event.companyId)).limit(10);
  if (!domains.some(row => row.domain === profile.workEmailDomain)) return false;
  const employment = (await db.select({ employmentVersion: referrerEmploymentEvents.employmentVersion, kind: referrerEmploymentEvents.kind, nextCompanyDomain: referrerEmploymentEvents.nextCompanyDomain })
    .from(referrerEmploymentEvents).where(eq(referrerEmploymentEvents.canonicalPersonId, event.canonicalPersonId))
    .orderBy(desc(referrerEmploymentEvents.employmentVersion)).limit(1))[0];
  if (employment) {
    return employment.kind !== "gap" && employment.nextCompanyDomain === profile.workEmailDomain && employment.employmentVersion === event.employmentEpoch;
  }
  return event.employmentEpoch === 0;
}

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };
const partFormatters = new Map<string, Intl.DateTimeFormat>();
function localPartsOf(date: Date, timeZone: string): LocalParts {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hourCycle: "h23", hour: "2-digit", minute: "2-digit",
    });
    partFormatters.set(timeZone, formatter);
  }
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type === "year" || part.type === "month" || part.type === "day" || part.type === "hour" || part.type === "minute") {
      values[part.type] = Number(part.value);
    }
  }
  if (!Number.isFinite(values.year) || !Number.isFinite(values.month) || !Number.isFinite(values.day)
    || !Number.isFinite(values.hour) || !Number.isFinite(values.minute)) throw new Error("PUSH_TIMEZONE_INVALID");
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute };
}

export function localMinuteOfDay(date: Date, timeZone: string): number {
  const parts = localPartsOf(date, timeZone);
  return parts.hour * 60 + parts.minute;
}

export function isQuietMinute(minute: number, quietStartMinute: number, quietEndMinute: number): boolean {
  return quietStartMinute < quietEndMinute
    ? minute >= quietStartMinute && minute < quietEndMinute
    : minute >= quietStartMinute || minute < quietEndMinute;
}

function timeZoneOffsetMs(timeZone: string, date: Date): number {
  const local = localPartsOf(date, timeZone);
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, 0);
  return asUtc - Math.floor(date.getTime() / 60_000) * 60_000;
}

/** Returns the exact UTC instant quiet hours end, or null when the device is not quiet now. */
export function nextQuietEnd(now: Date, timeZone: string, quietStartMinute: number, quietEndMinute: number): Date | null {
  if (quietStartMinute === quietEndMinute) throw new Error("PUSH_QUIET_HOURS_INVALID");
  const local = localPartsOf(now, timeZone);
  const minute = local.hour * 60 + local.minute;
  if (!isQuietMinute(minute, quietStartMinute, quietEndMinute)) return null;
  const dayOffset = quietStartMinute < quietEndMinute ? 0 : (minute >= quietStartMinute ? 1 : 0);
  const target = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));
  const year = target.getUTCFullYear(), month = target.getUTCMonth() + 1, day = target.getUTCDate();
  const targetHour = Math.floor(quietEndMinute / 60), targetMinute = quietEndMinute % 60;
  let guess = Date.UTC(year, month - 1, day, targetHour, targetMinute);
  for (let step = 0; step < 4; step += 1) {
    const candidate = Date.UTC(year, month - 1, day, targetHour, targetMinute) - timeZoneOffsetMs(timeZone, new Date(guess));
    if (candidate === guess) break;
    guess = candidate;
  }
  let result = new Date(guess);
  // A spring-forward gap has no target wall minute; move to the first valid minute after it.
  for (let step = 0; step < 6; step += 1) {
    const parts = localPartsOf(result, timeZone);
    if (parts.year === year && parts.month === month && parts.day === day
      && parts.hour === targetHour && parts.minute === targetMinute) break;
    result = new Date(result.getTime() + 30 * 60_000);
  }
  if (result.getTime() <= now.getTime()) result = new Date(now.getTime() + 60_000);
  return result;
}

export function utcDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dailyCapConsumed(lastAdmittedAt: Date | null | undefined, now: Date): boolean {
  return lastAdmittedAt instanceof Date && utcDayOf(lastAdmittedAt) === utcDayOf(now);
}

/** Safe same-origin preview for the worker: class only, public company label only when still authorized. */
export async function getSafePushPreview(db: PushDb, input: {
  actor: PushSettingsActor; subscriptionId: string; generation: number; config: PushRuntimeConfig; now: Date;
}): Promise<PushPreview> {
  const generic: PushPreview = { version: 1, kind: "generic" };
  if (input.config.state !== "ready") return generic;
  if (!uuidSchema.safeParse(input.subscriptionId).success) return generic;
  const ownerFilters = [
    eq(webPushSubscriptions.id, input.subscriptionId),
    eq(webPushSubscriptions.canonicalPersonId, input.actor.canonicalPersonId),
    eq(webPushSubscriptions.recipientUserId, input.actor.recipientUserId),
    ...(isPushGrantActor(input.actor) ? [] : [eq(webPushSubscriptions.sessionChainId, input.actor.sessionChainId)]),
  ];
  const subscription = (await db.select({
    id: webPushSubscriptions.id, state: webPushSubscriptions.state, generation: webPushSubscriptions.generation,
    expiresAt: webPushSubscriptions.expiresAt, consentVersion: webPushSubscriptions.consentVersion,
    encryptionKeyFingerprint: webPushSubscriptions.encryptionKeyFingerprint, encryptedEndpointEnvelope: webPushSubscriptions.encryptedEndpointEnvelope,
  }).from(webPushSubscriptions).where(and(...ownerFilters)).limit(1))[0];
  if (!subscription || subscription.state !== "active" || subscription.generation !== input.generation
    || subscription.expiresAt.getTime() <= input.now.getTime() || subscription.consentVersion < 1
    || !subscription.encryptedEndpointEnvelope || subscription.encryptionKeyFingerprint !== input.config.encryptionKeyFingerprint) return generic;
  const event = (await db.select().from(webPushEvents).where(and(
    eq(webPushEvents.canonicalPersonId, input.actor.canonicalPersonId),
    eq(webPushEvents.state, "admitted"), gt(webPushEvents.expiresAt, input.now),
  )).orderBy(desc(webPushEvents.admittedAt), desc(webPushEvents.createdAt)).limit(1))[0];
  if (!event) return generic;
  try {
    if (!(await isPushRecipientEligible(db, event))) return generic;
  } catch {
    return generic;
  }
  if (event.kind === "referrer_request" || event.kind === "referrer_released") {
    if (event.companyId === null) return generic;
    const company = (await db.select({ name: companies.name }).from(companies)
      .where(and(eq(companies.id, event.companyId), eq(companies.status, "listed"))).limit(1))[0];
    if (!company) return generic;
    const parsed = pushPreviewSchema.safeParse({ version: 1, kind: "referrer_request", companyLabel: company.name });
    return parsed.success ? parsed.data : generic;
  }
  if (event.kind.startsWith("seeker_")) return { version: 1, kind: "seeker_update" };
  return generic;
}

/** Opens a stored envelope only when key fingerprint and binding generation still match. */
export function openStoredEndpoint(subscription: Pick<PushSubscriptionRow, "id" | "generation" | "encryptedEndpointEnvelope" | "encryptionKeyFingerprint">, config: PushReadyConfig): string | null {
  if (config.state !== "ready" || subscription.encryptionKeyFingerprint !== config.encryptionKeyFingerprint) return null;
  return openPushEndpoint(subscription.encryptedEndpointEnvelope, { subscriptionId: subscription.id, generation: subscription.generation }, config.encryptionKey);
}
