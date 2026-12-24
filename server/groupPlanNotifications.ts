/**
 * GROUP-notifications (§6.7): paid-allocation activation emails with a durable, capped outbox.
 *
 * Binding rules kept here, not only in copy:
 * - No email before a verified paid allocation. Only a durable allocation with a paid state plus both
 *   payment witnesses (paidAt and paymentComponentId) creates the one activation obligation.
 * - One obligation per allocation/purpose (the groupPlanEmailOutbox unique key). A duplicate payment
 *   event or a replayed enqueue never creates a second obligation or a second acknowledged send.
 * - Provider acceptance is recorded truthfully and is terminal. "Accepted" is provider acceptance,
 *   never inbox delivery; no status claims the person received or opened the email.
 * - A lease is taken by an atomic conditional update before the provider call (no network under a
 *   database lock). The claim writes the pre-send state (`pending` with attempts > 0); `markProviderCall`
 *   writes `unknown` immediately before the provider call. A crash before that write sent nothing and may
 *   retry inside the same UTC day; a crash or a lost acknowledgement from there on stays `unknown` and
 *   reserves the recipient's day. Retries are capped at five attempts with capped exponential backoff,
 *   then the row becomes durable admin review.
 * - At most one activation email per recipient per UTC day (D-060). A second obligation for the same
 *   destination waits for the next UTC day instead of being dropped or sent twice; a row that may have
 *   reached the provider today (`unknown`, `accepted`, or `review` after attempts) reserves the day.
 * - The claim link uses the canonical public origin and the existing `mintClaimToken` /
 *   `hashedClaimToken` contract. Only the token hash is stored; no token, address, credential or buyer
 *   detail is logged here. The email carries no buyer identity and no other recipient's address.
 * - Transactional fulfillment, not marketing: no unsubscribe/marketing preference store is invented.
 *   A caller-supplied `canEmail` preference hook is respected; the default allows.
 *
 * The notifier is unmounted: GROUP-api composes it with a resolved session/job and the real store once
 * the upstream GROUP-payments settlement exists. Group switches stay off.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { char, index, mysqlTable, primaryKey, timestamp, varchar } from "drizzle-orm/mysql-core";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import { groupPlanAllocations, groupPlanEmailOutbox } from "../drizzle/schema";
import type { GroupPlanAllocationState } from "../shared/groupPlan";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { createTransactionalEmailSender, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";
import { GROUP_CLAIM_TOKEN_TTL_MS, hashedClaimToken, mintClaimToken } from "./groupPlanClaim";

/**
 * 0161 `groupPlanEmailDayClaims` (GROUP-email-day-claim, D-522): one row per claimed
 * (`recipientKey`, `utcDay`). The primary key settles the race across retries and aliases; the table
 * holds no token, address, body or marketing field. Defined here because this row owns only this file.
 */
const groupPlanEmailDayClaims = mysqlTable("groupPlanEmailDayClaims", {
  recipientKey: varchar("recipientKey", { length: 80 }).notNull(),
  utcDay: char("utcDay", { length: 10 }).notNull(),
  claimedAt: timestamp("claimedAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ columns: [table.recipientKey, table.utcDay] }),
  index("group_plan_email_day_claim_day_idx").on(table.utcDay),
]);

export const GROUP_ACTIVATION_PURPOSE = "activation" as const;
export const GROUP_ACTIVATION_MAX_ATTEMPTS = 5;
export const GROUP_ACTIVATION_LEASE_MS = 2 * 60_000;
export const GROUP_ACTIVATION_BACKOFF_BASE_MS = 60_000;
export const GROUP_ACTIVATION_BACKOFF_MAX_MS = 6 * 60 * 60_000;
export const GROUP_ACTIVATION_CLAIM_PATH = "/groups/claim";
export const GROUP_ACTIVATION_EMAIL_SUBJECT = "Your SkipWait plan is ready to activate";
export const GROUP_ACTIVATION_MAX_BATCH = 100;

const PAID_STATES: readonly GroupPlanAllocationState[] = ["paid", "claimed", "activating", "active"];
const RETRYABLE_STATES = ["pending", "failed", "unknown"] as const;

export type GroupActivationProviderState = "pending" | "accepted" | "failed" | "unknown" | "review";

/** The outbox row as the service sees it; mirrors one groupPlanEmailOutbox row. */
export interface GroupActivationOutboxRow {
  readonly id: number;
  readonly allocationId: string;
  readonly destination: string;
  readonly tokenHash: string | null;
  readonly tokenExpiresAt: string | null;
  readonly attempts: number;
  readonly leaseUntil: string | null;
  readonly nextAttemptAt: string;
  readonly providerState: GroupActivationProviderState;
  readonly providerMessageId: string | null;
  readonly failureCode: string | null;
  readonly acknowledgedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Durable allocation facts the enqueue reads; a buyer body or stale client snapshot is never trusted. */
export interface GroupActivationAllocationFacts {
  readonly id: string;
  readonly normalizedEmail: string;
  readonly state: GroupPlanAllocationState;
  readonly paidAt: string | null;
  readonly paymentComponentId: string | null;
  /** Bound canonical person once the candidate claims; null before claim (0161 recipient key). */
  readonly candidateCanonicalPersonId: number | null;
}

export type GroupActivationSendOutcome =
  | { readonly providerState: "accepted"; readonly providerMessageId: string | null; readonly failureCode: null }
  | { readonly providerState: "failed" | "unknown" | "review"; readonly providerMessageId: null; readonly failureCode: string };

export type GroupClaimForSendInput = {
  readonly id: number;
  readonly expectedAttempts: number;
  readonly now: string;
  readonly leaseUntil: string;
  readonly dayStart: string;
  readonly dayEnd: string;
  /** 0161 recipient key: `person:<canonicalPersonId>` when bound, else `email:<sha256>`. */
  readonly recipientKey: string;
  /** 0161 UTC calendar day `YYYY-MM-DD` from the sender's timestamp. */
  readonly utcDay: string;
  readonly tokenHash: string;
  readonly tokenExpiresAt: string;
  readonly allowed: boolean;
};

export type GroupClaimForSendResult =
  | {
    readonly status: "claimed"; readonly row: GroupActivationOutboxRow; readonly attempt: number;
    readonly leaseUntil: string; readonly recipientKey: string; readonly utcDay: string; readonly dayEnd: string;
  }
  | { readonly status: "not_due" | "preferences" }
  | { readonly status: "day_capped"; readonly nextAttemptAt: string };

export type GroupCompleteAttemptInput = {
  readonly id: number;
  readonly attempt: number;
  readonly leaseUntil: string;
  readonly now: string;
  readonly providerState: GroupActivationProviderState;
  readonly failureCode: string | null;
  readonly providerMessageId: string | null;
  readonly acknowledgedAt: string | null;
  readonly nextAttemptAt: string;
  readonly recipientKey: string;
  readonly utcDay: string;
};

/** The pre-provider-call write: the claim's attempt and lease fence it; it also takes the 0161 day claim. */
export type GroupProviderCallInput = {
  readonly id: number;
  readonly attempt: number;
  readonly leaseUntil: string;
  readonly now: string;
  readonly recipientKey: string;
  readonly utcDay: string;
  readonly dayEnd: string;
};

/** `marked`: the row is `unknown` and this attempt holds the recipient's UTC-day claim. `stale`: the fence
 * refused the write. `day_capped`: another obligation or a pre-reserved claim holds the day, so the row is
 * released back to `pending` and deferred to the next UTC day without a provider call. */
export type GroupProviderCallResult = "marked" | "stale" | "day_capped";

/** Storage boundary. The Drizzle adapter below implements it against the migrated groupPlanEmailOutbox. */
export interface GroupNotificationStore {
  readAllocation(allocationId: string): Promise<GroupActivationAllocationFacts | null>;
  findActivation(allocationId: string): Promise<GroupActivationOutboxRow | null>;
  insertActivation(input: { allocationId: string; destination: string; now: string }): Promise<{ row: GroupActivationOutboxRow; created: boolean }>;
  listDue(input: { now: string; limit: number }): Promise<readonly GroupActivationOutboxRow[]>;
  /** Paid allocations with no activation obligation yet (settlement or recovery missed the enqueue). */
  listPaidWithoutActivation?(input: { limit: number }): Promise<readonly string[]>;
  /** Moves retryable rows at the attempt cap (for example after a crash on the final attempt) to durable review. */
  sweepExhausted(input: { now: string }): Promise<number>;
  claimForSend(input: GroupClaimForSendInput): Promise<GroupClaimForSendResult>;
  /**
   * Writes the provider-call state (`unknown`) immediately before the provider call, fenced on the claim's
   * attempt and lease, and atomically takes the 0161 recipient/day claim. A claim that dies before this write
   * stays `pending` with attempts > 0 (nothing was sent, so it may retry inside the same UTC day); a lost
   * acknowledgement stays `unknown` and reserves the day. When the day claim is already held, the row is
   * released back to `pending` and deferred to the next UTC day without a provider call.
   */
  markProviderCall(input: GroupProviderCallInput): Promise<GroupProviderCallResult>;
  completeAttempt(input: GroupCompleteAttemptInput): Promise<boolean>;
  listReview(limit: number): Promise<readonly GroupActivationOutboxRow[]>;
}

export type GroupEnqueueResult =
  | { readonly status: "enqueued"; readonly allocationId: string }
  | { readonly status: "exists"; readonly allocationId: string }
  | { readonly status: "allocation_not_found" }
  | { readonly status: "not_paid" };

export interface GroupActivationRunSummary {
  readonly claimed: number;
  readonly sent: number;
  readonly failed: number;
  readonly unknown: number;
  readonly review: number;
  readonly deferred: number;
  readonly skipped: number;
  readonly stale: number;
}

export interface GroupActivationStatus {
  readonly allocationId: string;
  readonly state: GroupActivationProviderState;
  readonly attempts: number;
  readonly providerAccepted: boolean;
  readonly providerMessageId: string | null;
  readonly acknowledgedAt: string | null;
  readonly failureCode: string | null;
  readonly nextAttemptAt: string;
  readonly inboxDelivery: "not_tracked";
}

export interface GroupActivationNotifier {
  enqueuePaidActivation(allocationId: string): Promise<GroupEnqueueResult>;
  /** Enqueues every paid allocation that has no activation obligation yet (GROUP-qa gap 4). */
  enqueueMissingPaid(input?: { limit?: number }): Promise<number>;
  runDue(input?: { limit?: number }): Promise<GroupActivationRunSummary>;
  readStatus(allocationId: string): Promise<GroupActivationStatus | null>;
  readReviewQueue(limit?: number): Promise<readonly GroupActivationStatus[]>;
}

export interface GroupActivationNotificationDeps {
  readonly store: GroupNotificationStore;
  readonly send?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  readonly origin?: () => string | undefined;
  readonly now?: () => Date;
  readonly canEmail?: (destination: string) => Promise<boolean>;
  readonly mintToken?: () => string;
}

export class GroupNotificationOriginMissingError extends Error {
  constructor() {
    super("Public origin is not configured (PUBLIC_BASE_URL or WORKOS_REDIRECT_URI); activation emails cannot be sent");
    this.name = "GroupNotificationOriginMissingError";
  }
}

/** Paid allocation proof: a paid state and both stored payment witnesses; payment alone never binds a person. */
export function isPaidAllocationForActivation(allocation: GroupActivationAllocationFacts): boolean {
  return PAID_STATES.includes(allocation.state) && allocation.paidAt !== null && allocation.paymentComponentId !== null;
}

/** Capped exponential backoff after the given failed attempt (1-based). */
export function retryDelayMs(attempts: number): number {
  const normalized = Number.isFinite(attempts) ? Math.max(1, Math.floor(attempts)) : 1;
  return Math.min(GROUP_ACTIVATION_BACKOFF_BASE_MS * 2 ** Math.min(normalized - 1, 20), GROUP_ACTIVATION_BACKOFF_MAX_MS);
}

export function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function nextUtcDayStart(date: Date): Date {
  return new Date(utcDayStart(date).getTime() + 24 * 60 * 60_000);
}

/** 0161 UTC calendar day `YYYY-MM-DD` from the sender's own timestamp (never database NOW()). */
export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * 0161 recipient key: `person:<canonicalPersonId>` when the allocation is bound to a canonical person, else
 * `email:<sha256 lowercase hex of the trimmed, lowercased address>` so no address is copied into the claim
 * table. The 0161 CHECK constraint accepts exactly these two shapes.
 */
export function activationRecipientKey(input: { candidateCanonicalPersonId: number | null; normalizedEmail: string }): string {
  const personId = input.candidateCanonicalPersonId;
  if (typeof personId === "number" && Number.isSafeInteger(personId) && personId > 0 && personId <= 9_999_999_999) {
    return `person:${personId}`;
  }
  const email = input.normalizedEmail.trim().toLowerCase();
  return `email:${createHash("sha256").update(email).digest("hex")}`;
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const iso = (date: Date) => date.toISOString();
const boundedFailure = (code: string) => code.slice(0, 80);

/** The candidate claim link: canonical origin, token only in the URL fragment (never a query or path). */
export function claimLink(origin: string, token: string): string {
  const base = new URL(origin).origin;
  return `${base}${GROUP_ACTIVATION_CLAIM_PATH}#token=${encodeURIComponent(token)}`;
}

/** Minimal transactional copy: no buyer identity, no other recipient, no credentials, no marketing. */
export function buildActivationEmail(input: { to: string; origin: string; token: string }): TransactionalEmailInput {
  const link = claimLink(input.origin, input.token);
  const expiryDays = Math.max(1, Math.round(GROUP_CLAIM_TOKEN_TTL_MS / (24 * 60 * 60_000)));
  const text = [
    "A Group Plan seat was bought for this email address.",
    "",
    "Sign in with this email address to claim it:",
    link,
    "",
    `This link expires in ${expiryDays} days. If this was not meant for you, ignore this email.`,
  ].join("\n");
  const html = `<main style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#131311"><section style="border:1px solid #e6e6e1;border-radius:3px;padding:24px"><p style="margin:0;color:#5f5f58;font-size:12px;font-weight:700;letter-spacing:.12em">SKIPWAIT.ME · GROUP PLAN</p><h1 style="margin:14px 0 0;font-size:22px">${escapeHtml(GROUP_ACTIVATION_EMAIL_SUBJECT)}</h1><p style="margin:14px 0 0;color:#5f5f58;line-height:1.5">A Group Plan seat was bought for this email address. Sign in with this email address to claim it.</p><a href="${escapeHtml(link)}" style="display:block;margin-top:22px;border-radius:2px;background:#131311;padding:14px;color:#f4f4f1;text-align:center;font-weight:700;text-decoration:none">Claim your seat</a><p style="margin:14px 0 0;color:#5f5f58;line-height:1.5">This link expires in ${expiryDays} days. If this was not meant for you, ignore this email.</p></section></main>`;
  return { to: input.to, subject: GROUP_ACTIVATION_EMAIL_SUBJECT, text, html };
}

/** Maps the existing transactional sender result to a truthful outbox outcome; acceptance is not inbox delivery. */
export function classifySendOutcome(result: TransactionalEmailResult): GroupActivationSendOutcome {
  if (result.sent) return { providerState: "accepted", providerMessageId: result.requestId ?? null, failureCode: null };
  if (result.reason === "suppressed") return { providerState: "review", providerMessageId: null, failureCode: "recipient_suppressed" };
  if (result.reason === "not_configured") return { providerState: "failed", providerMessageId: null, failureCode: "not_configured" };
  return {
    providerState: "failed", providerMessageId: null,
    failureCode: result.providerStatus === undefined ? "delivery_failed" : `provider_${result.providerStatus}`,
  };
}

export function describeActivationStatus(row: GroupActivationOutboxRow): GroupActivationStatus {
  return {
    allocationId: row.allocationId,
    state: row.providerState,
    attempts: row.attempts,
    providerAccepted: row.providerState === "accepted",
    providerMessageId: row.providerMessageId,
    acknowledgedAt: row.acknowledgedAt,
    failureCode: row.failureCode,
    nextAttemptAt: row.nextAttemptAt,
    inboxDelivery: "not_tracked",
  };
}

export function createGroupActivationNotifier(deps: GroupActivationNotificationDeps): GroupActivationNotifier {
  const send = deps.send ?? createTransactionalEmailSender();
  const origin = deps.origin ?? configuredPublicOrigin;
  const now = deps.now ?? (() => new Date());
  const canEmail = deps.canEmail ?? (async () => true);
  const mint = deps.mintToken ?? mintClaimToken;

  async function enqueuePaidActivation(rawAllocationId: string): Promise<GroupEnqueueResult> {
    const allocationId = z.uuid().parse(rawAllocationId);
    const allocation = await deps.store.readAllocation(allocationId);
    if (!allocation) return { status: "allocation_not_found" };
    if (!isPaidAllocationForActivation(allocation)) return { status: "not_paid" };
    const destination = z.email().max(254).parse(allocation.normalizedEmail.trim().toLowerCase());
    const existing = await deps.store.findActivation(allocationId);
    if (existing) return { status: "exists", allocationId };
    const inserted = await deps.store.insertActivation({ allocationId, destination, now: iso(now()) });
    return { status: inserted.created ? "enqueued" : "exists", allocationId };
  }

  async function enqueueMissingPaid(input: { limit?: number } = {}): Promise<number> {
    if (!deps.store.listPaidWithoutActivation) return 0;
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 25), 1), GROUP_ACTIVATION_MAX_BATCH);
    const ids = await deps.store.listPaidWithoutActivation({ limit });
    let enqueued = 0;
    for (const allocationId of ids) {
      const result = await enqueuePaidActivation(allocationId);
      if (result.status === "enqueued") enqueued += 1;
    }
    return enqueued;
  }

  async function runDue(input: { limit?: number } = {}): Promise<GroupActivationRunSummary> {
    // Fail loudly before any row is touched, as the other outbound-link jobs do.
    const baseOrigin = origin();
    if (!baseOrigin) throw new GroupNotificationOriginMissingError();
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 25), 1), GROUP_ACTIVATION_MAX_BATCH);
    const startedAt = now();
    await deps.store.sweepExhausted({ now: iso(startedAt) });
    const due = await deps.store.listDue({ now: iso(startedAt), limit });
    const summary = { claimed: 0, sent: 0, failed: 0, unknown: 0, review: 0, deferred: 0, skipped: 0, stale: 0 };

    for (const row of due) {
      const allowed = await canEmail(row.destination);
      const token = mint();
      const attemptAt = now();
      const leaseUntil = iso(new Date(attemptAt.getTime() + GROUP_ACTIVATION_LEASE_MS));
      // 0161: the recipient key is the bound canonical person when known, else the email hash, so two
      // aliases of one person share one UTC-day claim.
      const allocation = await deps.store.readAllocation(row.allocationId);
      const recipientKey = activationRecipientKey({
        candidateCanonicalPersonId: allocation?.candidateCanonicalPersonId ?? null,
        normalizedEmail: row.destination,
      });
      const claim = await deps.store.claimForSend({
        id: row.id, expectedAttempts: row.attempts, now: iso(attemptAt), leaseUntil,
        dayStart: iso(utcDayStart(attemptAt)), dayEnd: iso(nextUtcDayStart(attemptAt)),
        recipientKey, utcDay: utcDayKey(attemptAt),
        tokenHash: hashedClaimToken(token), tokenExpiresAt: iso(new Date(attemptAt.getTime() + GROUP_CLAIM_TOKEN_TTL_MS)),
        allowed,
      });
      if (claim.status !== "claimed") {
        if (claim.status === "not_due") summary.skipped += 1;
        else if (claim.status === "day_capped") summary.deferred += 1;
        else summary.review += 1;
        continue;
      }
      summary.claimed += 1;
      // The claim wrote the pre-send state (`pending` with attempts > 0): a crash before this write sent
      // nothing and may retry inside the same UTC day. Mark the provider call before calling the provider,
      // so a crash or a lost acknowledgement from here on stays `unknown` and reserves the recipient's day.
      const marked = await deps.store.markProviderCall({
        id: claim.row.id, attempt: claim.attempt, leaseUntil: claim.leaseUntil, now: iso(attemptAt),
        recipientKey: claim.recipientKey, utcDay: claim.utcDay, dayEnd: claim.dayEnd,
      });
      if (marked === "day_capped") { summary.deferred += 1; continue; }
      if (marked !== "marked") { summary.stale += 1; continue; }

      let outcome: GroupActivationSendOutcome;
      try {
        outcome = classifySendOutcome(await send(buildActivationEmail({ to: claim.row.destination, origin: baseOrigin, token })));
      } catch {
        outcome = { providerState: "unknown", providerMessageId: null, failureCode: "send_error" };
      }
      const completedAt = now();
      const exhausted = outcome.providerState !== "accepted" && outcome.providerState !== "review" && claim.attempt >= GROUP_ACTIVATION_MAX_ATTEMPTS;
      const providerState: GroupActivationProviderState = exhausted ? "review" : outcome.providerState;
      const terminal = providerState === "accepted" || providerState === "review";
      const nextAttemptAt = terminal ? iso(completedAt) : iso(new Date(completedAt.getTime() + retryDelayMs(claim.attempt)));
      const recorded = await deps.store.completeAttempt({
        id: claim.row.id, attempt: claim.attempt, leaseUntil: claim.leaseUntil, now: iso(completedAt),
        providerState, failureCode: outcome.failureCode === null ? null : boundedFailure(outcome.failureCode),
        providerMessageId: outcome.providerMessageId, acknowledgedAt: providerState === "accepted" ? iso(completedAt) : null,
        nextAttemptAt, recipientKey: claim.recipientKey, utcDay: claim.utcDay,
      });
      if (!recorded) { summary.stale += 1; continue; }
      if (providerState === "accepted") summary.sent += 1;
      else if (providerState === "review") summary.review += 1;
      else if (providerState === "failed") summary.failed += 1;
      else summary.unknown += 1;
    }
    return summary;
  }

  async function readStatus(allocationId: string): Promise<GroupActivationStatus | null> {
    const row = await deps.store.findActivation(z.uuid().parse(allocationId));
    return row ? describeActivationStatus(row) : null;
  }

  async function readReviewQueue(limit = 50): Promise<readonly GroupActivationStatus[]> {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), GROUP_ACTIVATION_MAX_BATCH);
    return (await deps.store.listReview(bounded)).map(describeActivationStatus);
  }

  return { enqueuePaidActivation, enqueueMissingPaid, runDue, readStatus, readReviewQueue };
}

/* ------------------------------------------------------------------------------------------------ */
/* Drizzle adapter over the migrated groupPlanEmailOutbox (0128). Only this file's owned paths.       */
/* ------------------------------------------------------------------------------------------------ */

export type GroupNotificationDb = MySql2Database;

type OutboxRow = typeof groupPlanEmailOutbox.$inferSelect;

function decodeOutbox(row: OutboxRow): GroupActivationOutboxRow {
  return {
    id: Number(row.id),
    allocationId: row.allocationId,
    destination: row.destination,
    tokenHash: row.tokenHash,
    tokenExpiresAt: row.tokenExpiresAt?.toISOString() ?? null,
    attempts: row.attempts,
    leaseUntil: row.leaseUntil?.toISOString() ?? null,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    providerState: row.providerState,
    providerMessageId: row.providerMessageId,
    failureCode: row.failureCode,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const activationIdentity = (allocationId: string) => and(
  eq(groupPlanEmailOutbox.allocationId, allocationId),
  eq(groupPlanEmailOutbox.purpose, GROUP_ACTIVATION_PURPOSE),
);

export function createGroupNotificationStore(db: GroupNotificationDb): GroupNotificationStore {
  return {
    async readAllocation(allocationId) {
      const [row] = await db.select({
        id: groupPlanAllocations.id, normalizedEmail: groupPlanAllocations.normalizedEmail,
        state: groupPlanAllocations.state, paidAt: groupPlanAllocations.paidAt,
        paymentComponentId: groupPlanAllocations.paymentComponentId,
        candidateCanonicalPersonId: groupPlanAllocations.candidateCanonicalPersonId,
      }).from(groupPlanAllocations).where(eq(groupPlanAllocations.id, allocationId)).limit(1);
      if (!row) return null;
      return {
        id: row.id, normalizedEmail: row.normalizedEmail, state: row.state,
        paidAt: row.paidAt?.toISOString() ?? null, paymentComponentId: row.paymentComponentId,
        candidateCanonicalPersonId: row.candidateCanonicalPersonId ?? null,
      };
    },

    async findActivation(allocationId) {
      const [row] = await db.select().from(groupPlanEmailOutbox).where(activationIdentity(allocationId)).limit(1);
      return row ? decodeOutbox(row) : null;
    },

    async insertActivation({ allocationId, destination, now }) {
      return db.transaction(async tx => {
        const at = new Date(now);
        const [existing] = await tx.select().from(groupPlanEmailOutbox).where(activationIdentity(allocationId)).limit(1).for("update");
        if (existing) return { row: decodeOutbox(existing), created: false };
        await tx.insert(groupPlanEmailOutbox).values({
          allocationId, purpose: GROUP_ACTIVATION_PURPOSE, destination, tokenHash: null, tokenExpiresAt: null,
          attempts: 0, leaseUntil: null, nextAttemptAt: at, providerState: "pending",
          providerMessageId: null, failureCode: null, acknowledgedAt: null, createdAt: at, updatedAt: at,
        }).onDuplicateKeyUpdate({ set: { allocationId: sql`${groupPlanEmailOutbox.allocationId}` } });
        const [stored] = await tx.select().from(groupPlanEmailOutbox).where(activationIdentity(allocationId)).limit(1).for("update");
        if (!stored) throw new Error("Group activation obligation could not be stored");
        return { row: decodeOutbox(stored), created: true };
      });
    },

    async listDue({ now, limit }) {
      const at = new Date(now);
      const rows = await db.select().from(groupPlanEmailOutbox).where(and(
        inArray(groupPlanEmailOutbox.providerState, [...RETRYABLE_STATES]),
        lt(groupPlanEmailOutbox.attempts, GROUP_ACTIVATION_MAX_ATTEMPTS),
        lte(groupPlanEmailOutbox.nextAttemptAt, at),
        or(isNull(groupPlanEmailOutbox.leaseUntil), lte(groupPlanEmailOutbox.leaseUntil, at)),
      )).orderBy(asc(groupPlanEmailOutbox.nextAttemptAt), asc(groupPlanEmailOutbox.id)).limit(limit);
      return rows.map(decodeOutbox);
    },

    async listPaidWithoutActivation({ limit }) {
      const rows = await db.select({ id: groupPlanAllocations.id }).from(groupPlanAllocations)
        .leftJoin(groupPlanEmailOutbox, and(
          eq(groupPlanEmailOutbox.allocationId, groupPlanAllocations.id),
          eq(groupPlanEmailOutbox.purpose, GROUP_ACTIVATION_PURPOSE),
        ))
        .where(and(
          inArray(groupPlanAllocations.state, [...PAID_STATES]),
          isNotNull(groupPlanAllocations.paidAt),
          isNotNull(groupPlanAllocations.paymentComponentId),
          isNull(groupPlanEmailOutbox.id),
        ))
        .orderBy(asc(groupPlanAllocations.updatedAt), asc(groupPlanAllocations.id)).limit(limit);
      return rows.map(row => row.id);
    },

    async sweepExhausted({ now }) {
      const at = new Date(now);
      const result = await db.update(groupPlanEmailOutbox).set({
        providerState: "review", failureCode: "attempts_exhausted", leaseUntil: null, updatedAt: at,
      }).where(and(
        eq(groupPlanEmailOutbox.purpose, GROUP_ACTIVATION_PURPOSE),
        inArray(groupPlanEmailOutbox.providerState, [...RETRYABLE_STATES]),
        lte(groupPlanEmailOutbox.attempts, GROUP_ACTIVATION_MAX_ATTEMPTS),
        sql`${groupPlanEmailOutbox.attempts} >= ${GROUP_ACTIVATION_MAX_ATTEMPTS}`,
        or(isNull(groupPlanEmailOutbox.leaseUntil), lte(groupPlanEmailOutbox.leaseUntil, at)),
      ));
      return Number(result[0]?.affectedRows ?? 0);
    },

    async claimForSend(input) {
      return db.transaction(async tx => {
        const at = new Date(input.now);
        const [probe] = await tx.select({ destination: groupPlanEmailOutbox.destination }).from(groupPlanEmailOutbox)
          .where(eq(groupPlanEmailOutbox.id, BigInt(input.id))).limit(1);
        if (!probe) return { status: "not_due" };
        // Lock all of this recipient's obligations in stable id order so the per-recipient/day cap
        // cannot race between two concurrent workers; only this recipient's rows are locked.
        const recipientRows = await tx.select().from(groupPlanEmailOutbox)
          .where(eq(groupPlanEmailOutbox.destination, probe.destination))
          .orderBy(asc(groupPlanEmailOutbox.id)).for("update");
        const current = recipientRows.find(row => Number(row.id) === input.id);
        if (!current) return { status: "not_due" };
        const due = (RETRYABLE_STATES as readonly string[]).includes(current.providerState)
          && current.attempts === input.expectedAttempts && current.attempts < GROUP_ACTIVATION_MAX_ATTEMPTS
          && current.nextAttemptAt.getTime() <= at.getTime()
          && (current.leaseUntil === null || current.leaseUntil.getTime() <= at.getTime());
        if (!due) return { status: "not_due" };
        if (!input.allowed) {
          await tx.update(groupPlanEmailOutbox).set({
            providerState: "review", failureCode: "recipient_preferences", leaseUntil: null, updatedAt: at,
          }).where(and(eq(groupPlanEmailOutbox.id, current.id), eq(groupPlanEmailOutbox.attempts, current.attempts)));
          return { status: "preferences" };
        }
        const dayStart = new Date(input.dayStart);
        // D-060 + 0161: a recipient/day claim row (canonical person or email key) reserves the day across
        // retries and aliases. An obligation that may already have reached the provider today reserves the
        // recipient's day; another obligation of the same destination attempted today reserves it
        // conservatively; this row's own earlier attempt reserves it only when it may have reached the
        // provider (`unknown`, `accepted`, or `review` after attempts). A `pending` row with attempts > 0 is
        // a claim that died before the provider call (nothing was sent), and a `failed` attempt was refused
        // by the provider; neither reserves the day, so both retry today.
        const [dayClaim] = await tx.select({ recipientKey: groupPlanEmailDayClaims.recipientKey })
          .from(groupPlanEmailDayClaims)
          .where(and(
            eq(groupPlanEmailDayClaims.recipientKey, input.recipientKey),
            eq(groupPlanEmailDayClaims.utcDay, input.utcDay),
          )).limit(1);
        const reservesDay = (row: typeof current) => row.attempts > 0
          && row.updatedAt.getTime() >= dayStart.getTime()
          && (Number(row.id) !== input.id || row.providerState === "unknown" || row.providerState === "accepted" || row.providerState === "review");
        const conflicting = dayClaim !== undefined || recipientRows.some(reservesDay);
        if (conflicting) {
          const next = new Date(input.dayEnd);
          await tx.update(groupPlanEmailOutbox).set({ nextAttemptAt: next, updatedAt: at }).where(and(
            eq(groupPlanEmailOutbox.id, current.id), eq(groupPlanEmailOutbox.attempts, current.attempts),
          ));
          return { status: "day_capped", nextAttemptAt: next.toISOString() };
        }
        // The claim writes the pre-send state (`pending` with attempts > 0); markProviderCall writes `unknown`
        // immediately before the provider call and takes the 0161 recipient/day claim.
        await tx.update(groupPlanEmailOutbox).set({
          attempts: current.attempts + 1, providerState: "pending", leaseUntil: new Date(input.leaseUntil),
          tokenHash: input.tokenHash, tokenExpiresAt: new Date(input.tokenExpiresAt), failureCode: null, updatedAt: at,
        }).where(and(
          eq(groupPlanEmailOutbox.id, current.id), eq(groupPlanEmailOutbox.attempts, current.attempts),
          inArray(groupPlanEmailOutbox.providerState, [...RETRYABLE_STATES]),
        ));
        const [updated] = await tx.select().from(groupPlanEmailOutbox).where(eq(groupPlanEmailOutbox.id, current.id)).limit(1);
        if (!updated) throw new Error("Group activation lease could not be recorded");
        return {
          status: "claimed", row: decodeOutbox(updated), attempt: updated.attempts,
          leaseUntil: input.leaseUntil, recipientKey: input.recipientKey, utcDay: input.utcDay, dayEnd: input.dayEnd,
        };
      });
    },

    async markProviderCall(input) {
      return db.transaction(async tx => {
        const at = new Date(input.now);
        const result = await tx.update(groupPlanEmailOutbox).set({
          providerState: "unknown", updatedAt: at,
        }).where(and(
          eq(groupPlanEmailOutbox.id, BigInt(input.id)),
          eq(groupPlanEmailOutbox.attempts, input.attempt),
          eq(groupPlanEmailOutbox.providerState, "pending"),
          eq(groupPlanEmailOutbox.leaseUntil, new Date(input.leaseUntil)),
        ));
        if (Number(result[0]?.affectedRows ?? 0) !== 1) return "stale";
        // 0161: atomically claim the recipient's UTC day before the provider call. The primary key settles
        // the race between two workers (including two aliases of one person); a duplicate is a no-op.
        const inserted = await tx.insert(groupPlanEmailDayClaims).values({
          recipientKey: input.recipientKey, utcDay: input.utcDay, claimedAt: at,
        }).onDuplicateKeyUpdate({ set: { recipientKey: sql`${groupPlanEmailDayClaims.recipientKey}` } });
        if (Number(inserted[0]?.affectedRows ?? 0) !== 1) {
          // Another obligation (or a pre-reserved claim) already holds the recipient's UTC day: release the
          // pre-send state and defer this row to the next UTC day without calling the provider.
          await tx.update(groupPlanEmailOutbox).set({
            providerState: "pending", leaseUntil: null, nextAttemptAt: new Date(input.dayEnd), updatedAt: at,
          }).where(and(
            eq(groupPlanEmailOutbox.id, BigInt(input.id)),
            eq(groupPlanEmailOutbox.attempts, input.attempt),
            eq(groupPlanEmailOutbox.providerState, "unknown"),
          ));
          return "day_capped";
        }
        return "marked";
      });
    },

    async completeAttempt(input) {
      return db.transaction(async tx => {
        const at = new Date(input.now);
        const result = await tx.update(groupPlanEmailOutbox).set({
          providerState: input.providerState,
          failureCode: input.failureCode,
          providerMessageId: input.providerMessageId,
          acknowledgedAt: input.acknowledgedAt === null ? null : new Date(input.acknowledgedAt),
          nextAttemptAt: new Date(input.nextAttemptAt),
          leaseUntil: null,
          updatedAt: at,
        }).where(and(
          eq(groupPlanEmailOutbox.id, BigInt(input.id)), eq(groupPlanEmailOutbox.attempts, input.attempt),
          eq(groupPlanEmailOutbox.providerState, "unknown"), eq(groupPlanEmailOutbox.leaseUntil, new Date(input.leaseUntil)),
        ));
        if (Number(result[0]?.affectedRows ?? 0) !== 1) return false;
        // A provider refusal sent nothing: release the recipient's UTC-day claim so the same-day retry runs.
        if (input.providerState === "failed") {
          await tx.delete(groupPlanEmailDayClaims).where(and(
            eq(groupPlanEmailDayClaims.recipientKey, input.recipientKey),
            eq(groupPlanEmailDayClaims.utcDay, input.utcDay),
          ));
        }
        return true;
      });
    },

    async listReview(limit) {
      const rows = await db.select().from(groupPlanEmailOutbox)
        .where(eq(groupPlanEmailOutbox.providerState, "review"))
        .orderBy(asc(groupPlanEmailOutbox.updatedAt), asc(groupPlanEmailOutbox.id)).limit(limit);
      return rows.map(decodeOutbox);
    },
  };
}
