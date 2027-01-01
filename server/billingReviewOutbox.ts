import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, lte, or, isNull, isNotNull, count, sql } from "drizzle-orm";
import { z } from "zod";
import { billingReviewOutbox } from "../drizzle/schema";
import { getDb } from "./db";
import { resolveBillingEnvironment } from "./chargebeeEnvironment";
import type { RetiredPlanAlertInput } from "./errorAlerting";
import { FOUNDER_SUPER_ADMIN_EMAIL, administratorCopyRecipients, operationalAlertRecipients } from "./_core/adminIdentity";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const inputSchema = z.object({ reason: z.enum(["plan_retired", "unsupported_plan", "gift_claimed", "gift_claim_refused", "unknown_subscription", "unapplied_event"]), detail: z.string().min(1).max(80).optional(), eventId: z.string().min(1).max(255).optional(), eventType: z.string().min(1).max(100).optional(), subscriptionId: z.string().min(1).max(255).optional(), giftId: z.string().min(1).max(255).optional(), itemPriceId: z.string().min(1).max(255).optional() }).strict();
/**
 * D-400 (ADMIN-alert-seat-follows-config): a billing review goes to the founder primary and then to the
 * administrator seat SKIPWAIT_ADMIN_EMAIL names (`administratorCopyRecipients`). An envelope frozen before the
 * seat became configurable may address the literal admin@skipwait.me copy or the founder alone; both stay
 * readable, and no other address is accepted.
 */
export function validReviewEnvelopeRecipients(to: readonly string[], configured: string | null | undefined = process.env.SKIPWAIT_ADMIN_EMAIL): boolean {
  if (!Array.isArray(to) || to.length < 1 || to.length > 2) return false;
  if (to[0] !== FOUNDER_SUPER_ADMIN_EMAIL) return false;
  if (to.length === 1) return true;
  if (to[1] === FOUNDER_SUPER_ADMIN_EMAIL) return false;
  return to[1] === "admin@skipwait.me" || administratorCopyRecipients(configured).includes(to[1]);
}
const envelopeSchema = z.object({ from: z.string().email().max(320), to: z.array(z.string().email().max(320)).min(1).max(2), subject: z.string().max(512), text: z.string().max(8192) }).strict().superRefine((envelope, ctx) => {
  if (!validReviewEnvelopeRecipients(envelope.to)) ctx.addIssue({ code: "custom", message: "Review envelope recipients must be the founder and the administrator seat" });
});
const payloadSchema = z.object({ version: z.literal(1), classification: z.enum(["retired", "unsupported", "unapplied"]), trigger: z.enum(["subscription", "gift"]), evidence: inputSchema }).strict();
const frozenEnvelopeSchema = z.object({ version: z.literal(1), bytes: z.string().max(16384) }).strict();
export const reviewStateSchema = z.object({
  obligationKey: z.string().regex(/^[0-9a-f]{64}$/),
  status: z.enum(["pending", "accepted", "unknown", "resolved"]),
  submissionState: z.enum(["never_submitted", "known_rejected", "ambiguous"]),
  attempts: z.number().int().nonnegative(),
  leaseOwner: z.string().min(1).max(64).nullable(), leaseUntil: z.date().nullable(),
  acceptedAt: z.date().nullable(), providerMessageId: z.string().min(1).max(255).nullable(), lastError: z.string().max(80).nullable(),
}).superRefine((row, ctx) => {
  if ((row.leaseOwner === null) !== (row.leaseUntil === null)) ctx.addIssue({ code: "custom", message: "Lease must be paired" });
  if (row.status !== "pending" && row.leaseOwner !== null) ctx.addIssue({ code: "custom", message: "Terminal state retains lease" });
  if (row.status === "accepted" && (!row.acceptedAt || !row.providerMessageId)) ctx.addIssue({ code: "custom", message: "Acceptance evidence missing" });
  if (row.status === "unknown" && !row.lastError) ctx.addIssue({ code: "custom", message: "Unknown reason missing" });
});
const DAY = 24 * 60 * 60_000;
// ZeptoMail first (prod transactional provider), Resend only when Zepto is not configured.
// ZeptoMail has no idempotency key, so a retry after an ambiguous attempt can send the owner a
// second copy (at-least-once). The obligationKey row still makes the obligation itself unique.
function providerConfigured() { return Boolean(process.env.ZEPTOMAIL_API_KEY || process.env.RESEND_API_KEY); }
function providerRequest(bytes: string, obligationKey: string): [string, RequestInit] {
  if (process.env.ZEPTOMAIL_API_KEY) {
    const e = envelopeSchema.parse(JSON.parse(bytes));
    return ["https://api.zeptomail.com/v1.1/email", { method: "POST", headers: { Authorization: `Zoho-enczapikey ${process.env.ZEPTOMAIL_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: { address: e.from, name: process.env.ZEPTOMAIL_FROM_NAME || "skipwait.me" }, to: e.to.map(address => ({ email_address: { address } })), subject: e.subject, textbody: e.text, client_reference: obligationKey.slice(0, 64) }), signal: AbortSignal.timeout(10_000) }];
  }
  return ["https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `billing-review-v1/${obligationKey}` }, body: bytes, signal: AbortSignal.timeout(10_000) }];
}
function parseReceipt(body: unknown): { id: string } {
  const resend = z.object({ id: z.string().min(1).max(255) }).safeParse(body);
  if (resend.success) return resend.data;
  return { id: z.object({ request_id: z.string().min(1).max(255) }).parse(body).request_id };
}
/**
 * ONE PROVIDER EVENT, ONE OBLIGATION (owner, 24 Dec 2026). This is the only identity an obligation may have: the
 * provider event (or the gift, which is its own provider object). A redelivery carries the same event id by
 * definition, so keying here makes a redelivery idempotent by construction - the insert collides and writes nothing.
 *
 * Any future backfill must derive its key from this function's scheme rather than compose its own. Migration 0182
 * keyed on the activity-log row instead, which let one event hold two rows and made a normal provider retry look like
 * a second charge; 0187 moves those rows onto this key. The activity log is evidence about a decision, and there can
 * be several for one event, so it can never be the identity.
 */
export function billingReviewKey(input: RetiredPlanAlertInput) {
  const environment = resolveBillingEnvironment();
  const site = environment === "live" ? process.env.CHARGEBEE_LIVE_SITE : process.env.CHARGEBEE_SITE;
  if (!site?.trim()) throw new Error("Review site missing");
  if (!input.giftId && !input.eventId) throw new Error("Review identity missing");
  return createHash("sha256").update(JSON.stringify(["billing-review-v1", "chargebee", environment, site, input.giftId ? "gift" : "event", input.giftId ?? input.eventId])).digest("hex");
}
export async function enqueueBillingReviewTx(tx: Tx, value: RetiredPlanAlertInput) {
  const input = inputSchema.parse(value);
  // PAY-webhook-never-silent (owner, 22 Dec 2026): a provider event we could not apply is parked here rather than
  // recorded and forgotten - unknown_subscription when no wallet or checkout intent names it, unapplied_event for
  // every other early return. It reaches the same queue a human already reads.
  const classification = input.reason === "unsupported_plan" ? "unsupported" : input.reason === "unknown_subscription" || input.reason === "unapplied_event" ? "unapplied" : "retired";
  const payload = payloadSchema.parse({ version: 1, classification, trigger: input.giftId ? "gift" : "subscription", evidence: input });
  const serialized = JSON.stringify(payload);
  const conflictDigest = createHash("sha256").update(JSON.stringify(["review-conflict-v1", payload.classification, input.itemPriceId ?? null, input.subscriptionId ?? null, input.giftId ? null : input.eventType ?? null])).digest("hex");
  if (Buffer.byteLength(serialized) > 4096) throw new Error("Review payload too large");
  const key = billingReviewKey(input);
  await tx.insert(billingReviewOutbox).values({ obligationKey: key, conflictDigest, payload: serialized, status: "pending", submissionState: "never_submitted", attempts: 0, nextAttemptAt: new Date(), updatedAt: new Date(), createdAt: new Date() }).onDuplicateKeyUpdate({ set: { obligationKey: key } });
  const existing = (await tx.select().from(billingReviewOutbox).where(eq(billingReviewOutbox.obligationKey, key)).limit(1).for("update"))[0];
  if (existing.status === "accepted" && existing.payload === null) {
    if (existing.conflictDigest !== conflictDigest) console.error("[BillingReview] operator reconciliation required", { obligationKey: key, code: "accepted_classification_conflict" });
    return;
  }
  if (existing.payload === null) throw new Error("Unresolved review payload missing");
  const previous = payloadSchema.parse(JSON.parse(existing.payload));
  // Same gift may have different trigger evidence; classification must never silently change.
  if (previous.classification !== payload.classification || (previous.evidence.itemPriceId && input.itemPriceId && previous.evidence.itemPriceId !== input.itemPriceId) || (previous.evidence.subscriptionId && input.subscriptionId && previous.evidence.subscriptionId !== input.subscriptionId)) {
    await tx.update(billingReviewOutbox).set({ status: "unknown", lastError: "classification_conflict", leaseOwner: null, leaseUntil: null, updatedAt: new Date() }).where(eq(billingReviewOutbox.id, existing.id));
    console.error("[BillingReview] operator reconciliation required", { obligationKey: key, code: "classification_conflict" });
  }
}
export function reviewEnvelope(input: RetiredPlanAlertInput, sender: string) {
  const unsupported = input.reason === "unsupported_plan";
  const unapplied = input.reason === "unknown_subscription" || input.reason === "unapplied_event";
  return { from: sender, to: [...operationalAlertRecipients()], subject: `SkipWait billing review ${input.giftId ?? input.eventId}`, text: JSON.stringify(input) + "\n" + (unapplied
    ? "A Chargebee event could not be applied to any subscription we hold. Check the subscription in Chargebee and apply the change by hand; do not cancel or refund until it is classified."
    : unsupported ? "Unrecognised item price. Review the subscription; do not cancel or refund until classified." : "Retired plan. In Chargebee, cancel the subscription and refund any payment taken.") };
}
/**
 * PAY-invoice-queued (owner, 22 Dec 2026): the webhook's unmatched-payment branch runs outside a transaction, so it
 * needs the same enqueue without one. Same schema, same key, same conflict rules as the transactional form.
 */
export async function enqueueBillingReview(value: RetiredPlanAlertInput, database?: Db): Promise<void> {
  const db = database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.transaction(async tx => enqueueBillingReviewTx(tx, value));
}

/**
 * PAY-billing-review-outbox-read (D-1090): the newest outbox rows for the admin read. Only the fields an
 * operator needs to tell a never-attempted row from a failed one are selected; payload, envelope, conflict
 * digest, obligation key and lease fields are never read here, so no subject, body or recipient can leave
 * through this path. Returns undefined when the database is unavailable.
 */
export type BillingReviewOutboxRow = {
  id: number;
  status: string;
  attemptCount: number;
  lastError: string | null;
  nextAttemptAt: Date;
  providerMessageId: string | null;
  submissionState: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function listBillingReviewOutboxRows(limit: number, database?: Db): Promise<BillingReviewOutboxRow[] | undefined> {
  const db = database ?? await getDb();
  if (!db) return undefined;
  return db.select({
    id: billingReviewOutbox.id,
    status: billingReviewOutbox.status,
    attemptCount: billingReviewOutbox.attempts,
    lastError: billingReviewOutbox.lastError,
    nextAttemptAt: billingReviewOutbox.nextAttemptAt,
    providerMessageId: billingReviewOutbox.providerMessageId,
    submissionState: billingReviewOutbox.submissionState,
    createdAt: billingReviewOutbox.createdAt,
    updatedAt: billingReviewOutbox.updatedAt,
  }).from(billingReviewOutbox).orderBy(desc(billingReviewOutbox.createdAt), desc(billingReviewOutbox.id)).limit(limit);
}

/**
 * MONEY-verify-0187-obligations (issue #5399): migration 0187 re-keyed and tombstoned billingReviewOutbox rows,
 * so a green deploy is checked against the row invariants instead of trusted. Every field is a SQL aggregate
 * or a provider event id taken from a tombstoned row's resolution; payload, envelope, subject, recipient,
 * obligation key, conflict digest and resolution text never leave this query. Returns undefined when the
 * database is unavailable.
 */
export type BillingReview0187Summary = {
  tombstoned: number;
  survivingOnEventKey: number;
  candidatesRemaining: number;
  duplicateLiveEventIds: number;
  tombstonedEventIds: string[];
};

/** The hand-built event-key literal migration 0187 uses for the live/skipwait pair. */
export const BILLING_REVIEW_0187_EVENT_KEY_PREFIX = '["billing-review-v1","chargebee","live","skipwait","event","';

const review0187EventId = sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${billingReviewOutbox.payload}, '$.evidence.eventId'))`;
const review0187HasEventId = sql`(${billingReviewOutbox.payload} IS NOT NULL AND JSON_VALID(${billingReviewOutbox.payload}) AND ${review0187EventId} IS NOT NULL AND ${review0187EventId} <> 'null')`;
const review0187EventKey = sql`SHA2(CONCAT(${BILLING_REVIEW_0187_EVENT_KEY_PREFIX}, ${review0187EventId}, '"]'), 256)`;
const review0187Tombstoned = sql`(${billingReviewOutbox.obligationKey} = SHA2(CONCAT('superseded:', ${billingReviewOutbox.id}), 256) AND ${billingReviewOutbox.status} = 'resolved' AND ${billingReviewOutbox.resolution} LIKE 'superseded: one provider event is one obligation; this row duplicated event %')`;
const review0187TombstonedEventId = sql<string>`SUBSTRING_INDEX(SUBSTRING_INDEX(${billingReviewOutbox.resolution}, 'duplicated event ', -1), ' ', 1)`;

const review0187CountsSchema = z.object({
  tombstoned: z.coerce.number().int().nonnegative(),
  survivingOnEventKey: z.coerce.number().int().nonnegative(),
  candidatesRemaining: z.coerce.number().int().nonnegative(),
});
const review0187TombstonedEventIdSchema = z.object({ eventId: z.string().min(1).max(255) });

export async function listBillingReview0187Summary(database?: Db): Promise<BillingReview0187Summary | undefined> {
  const db = database ?? await getDb();
  if (!db) return undefined;
  const [counts] = await db.select({
    tombstoned: sql<number>`COUNT(CASE WHEN ${review0187Tombstoned} THEN 1 END)`,
    survivingOnEventKey: sql<number>`COUNT(CASE WHEN ${review0187HasEventId} AND NOT ${review0187Tombstoned} AND ${billingReviewOutbox.obligationKey} = ${review0187EventKey} THEN 1 END)`,
    candidatesRemaining: sql<number>`COUNT(CASE WHEN ${review0187HasEventId} AND NOT ${review0187Tombstoned} AND ${billingReviewOutbox.obligationKey} <> ${review0187EventKey} THEN 1 END)`,
  }).from(billingReviewOutbox);
  const parsedCounts = review0187CountsSchema.parse(counts);
  const duplicates = await db.select({ eventId: review0187EventId })
    .from(billingReviewOutbox)
    .where(sql`${review0187HasEventId} AND NOT ${review0187Tombstoned}`)
    .groupBy(review0187EventId)
    .having(sql`COUNT(*) > 1`);
  const tombstonedRows = await db.select({ eventId: review0187TombstonedEventId })
    .from(billingReviewOutbox)
    .where(sql`${review0187Tombstoned} AND ${review0187TombstonedEventId} <> ''`)
    .groupBy(review0187TombstonedEventId)
    .orderBy(review0187TombstonedEventId);
  return {
    tombstoned: parsedCounts.tombstoned,
    survivingOnEventKey: parsedCounts.survivingOnEventKey,
    candidatesRemaining: parsedCounts.candidatesRemaining,
    duplicateLiveEventIds: duplicates.length,
    tombstonedEventIds: tombstonedRows.map(row => review0187TombstonedEventIdSchema.parse(row).eventId),
  };
}

export async function runBillingReviewOutbox(options: { now?: () => Date; fetchImpl?: typeof fetch; database?: Db } = {}) {
  const db = options.database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  const now = options.now ?? (() => new Date());
  // Acceptance is terminal. Purge both transport fields atomically; never reopen or rotate identity.
  await db.update(billingReviewOutbox).set({ payload: null, envelope: null, updatedAt: now() }).where(and(eq(billingReviewOutbox.status, "accepted"), lte(billingReviewOutbox.acceptedAt, new Date(now().getTime() - 7 * DAY)), isNull(billingReviewOutbox.leaseOwner), isNull(billingReviewOutbox.leaseUntil), isNotNull(billingReviewOutbox.payload)));
  const pendingCount = (await db.select({ value: count() }).from(billingReviewOutbox).where(eq(billingReviewOutbox.status, "pending")))[0]?.value ?? 0;
  const unknownCount = (await db.select({ value: count() }).from(billingReviewOutbox).where(eq(billingReviewOutbox.status, "unknown")))[0]?.value ?? 0;
  const oldest = (await db.select({ createdAt: billingReviewOutbox.createdAt }).from(billingReviewOutbox).where(eq(billingReviewOutbox.status, "pending")).orderBy(asc(billingReviewOutbox.createdAt)).limit(1))[0];
  console.info("[BillingReview] queue health", { pendingCount: Number(pendingCount), unknownCount: Number(unknownCount), oldestPendingAgeMs: oldest ? Math.max(0, now().getTime() - oldest.createdAt.getTime()) : 0 });
  const due = await db.select().from(billingReviewOutbox).where(and(eq(billingReviewOutbox.status, "pending"), lte(billingReviewOutbox.nextAttemptAt, now()), or(isNull(billingReviewOutbox.leaseUntil), lte(billingReviewOutbox.leaseUntil, now())))).orderBy(asc(billingReviewOutbox.nextAttemptAt), asc(billingReviewOutbox.id)).limit(25);
  let processed = 0, failed = Number(unknownCount);
  if (Number(unknownCount)) console.error("[BillingReview] unresolved quarantine", { unknownCount: Number(unknownCount) });
  // Outage remains failed on subsequent ticks even while individual rows are backed off.
  if (Number(pendingCount) && (!process.env.ERROR_ALERT_FROM_EMAIL || !providerConfigured())) {
    console.error("[BillingReview] configuration repair required", { code: "configuration_missing", pendingCount: Number(pendingCount) });
    failed++;
  }
  for (const candidate of due) {
    const owner = randomUUID();
    const row = await db.transaction(async tx => {
      const current = (await tx.select().from(billingReviewOutbox).where(eq(billingReviewOutbox.id, candidate.id)).limit(1).for("update"))[0];
      const at = now();
      if (current) reviewStateSchema.parse(current);
      if (!current || current.status !== "pending" || current.nextAttemptAt > at || (current.leaseUntil && current.leaseUntil > at)) return undefined;
      if (current.submissionState === "ambiguous" && current.firstAttemptAt && at.getTime() - current.firstAttemptAt.getTime() >= DAY - 60_000) {
        await tx.update(billingReviewOutbox).set({ status: "unknown", lastError: "idempotency_window_expired", leaseOwner: null, leaseUntil: null, updatedAt: at }).where(eq(billingReviewOutbox.id, current.id));
        console.error("[BillingReview] operator reconciliation required", { obligationKey: current.obligationKey, code: "idempotency_window_expired" });
        failed++;
        return undefined;
      }
      const sender = process.env.ERROR_ALERT_FROM_EMAIL;
      if (!sender || !providerConfigured()) {
        await tx.update(billingReviewOutbox).set({ updatedAt: at, lastError: "configuration_missing", nextAttemptAt: new Date(at.getTime() + 60 * 60_000) }).where(eq(billingReviewOutbox.id, current.id));
        console.error("[BillingReview] configuration repair required", { obligationKey: current.obligationKey, code: "configuration_missing" });
        return undefined;
      }
      const stored = payloadSchema.parse(JSON.parse(current.payload ?? "null"));
      const bytes = current.envelope ? frozenEnvelopeSchema.parse(JSON.parse(current.envelope)).bytes : JSON.stringify(envelopeSchema.parse(reviewEnvelope(stored.evidence, sender)));
      if (Buffer.byteLength(bytes) > 16384) throw new Error("Review envelope too large");
      envelopeSchema.parse(JSON.parse(bytes));
      const envelope = current.envelope ?? JSON.stringify({ version: 1, bytes });
      const firstAttemptAt = current.firstAttemptAt ?? at;
      await tx.update(billingReviewOutbox).set({ envelope, firstAttemptAt, submissionState: "ambiguous", updatedAt: at, leaseOwner: owner, leaseUntil: new Date(at.getTime() + 60_000), attempts: current.attempts + 1 }).where(eq(billingReviewOutbox.id, current.id));
      return { ...current, envelope, firstAttemptAt, hadPriorAmbiguity: current.submissionState === "ambiguous", attempts: current.attempts + 1 };
    }).catch(() => { failed++; return undefined; });
    if (!row) continue;
    const fence = and(eq(billingReviewOutbox.id, row.id), eq(billingReviewOutbox.leaseOwner, owner), eq(billingReviewOutbox.status, "pending"));
    try {
      const frozen = frozenEnvelopeSchema.parse(JSON.parse(row.envelope));
      envelopeSchema.parse(JSON.parse(frozen.bytes));
      const response = await (options.fetchImpl ?? fetch)(...providerRequest(frozen.bytes, row.obligationKey));
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const conflict = response.status === 409 && typeof body === "object" && body !== null && "name" in body && body.name === "invalid_idempotent_request";
        if (conflict) {
          await db.update(billingReviewOutbox).set({ updatedAt: now(), status: "unknown", lastError: "payload_conflict", leaseOwner: null, leaseUntil: null }).where(fence);
          console.error("[BillingReview] operator reconciliation required", { obligationKey: row.obligationKey, code: "payload_conflict" });
          failed++; continue;
        }
        // An explicit rate rejection did not accept this submission. Honor Retry-After.
        if ([400, 401, 403, 422, 429].includes(response.status)) {
          const delaySeconds = Number(response.headers.get("Retry-After"));
          const delay = Number.isFinite(delaySeconds) && delaySeconds > 0 ? Math.min(delaySeconds * 1000, DAY) : 60 * 60_000;
          await db.update(billingReviewOutbox).set({ updatedAt: now(), submissionState: row.hadPriorAmbiguity ? "ambiguous" : "known_rejected", lastError: "provider_rejected", nextAttemptAt: new Date(now().getTime() + delay), leaseOwner: null, leaseUntil: null }).where(fence);
          failed++; continue;
        }
        throw new Error(`provider_${response.status}`);
      }
      const receipt = parseReceipt(await response.json());
      const accepted = await db.update(billingReviewOutbox).set({ updatedAt: now(), status: "accepted", acceptedAt: now(), providerMessageId: receipt.id, lastError: null, leaseOwner: null, leaseUntil: null }).where(fence);
      if (accepted[0].affectedRows === 1) processed++;
    } catch {
      failed++;
      await db.update(billingReviewOutbox).set({ updatedAt: now(), lastError: "submission_unconfirmed", nextAttemptAt: new Date(now().getTime() + Math.min(60 * 60_000, 60_000 * 2 ** Math.min(row.attempts, 6))), leaseOwner: null, leaseUntil: null }).where(fence);
    }
  }
  return { processed, failed };
}
