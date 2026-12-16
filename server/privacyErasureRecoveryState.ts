// PRIVACY-erasure-recovery: pure receipt transitions. No storage, network or clock reads here.
//
// Every function takes the current strict v2 receipt and returns the next strict receipt; the caller
// persists it under a revision/fence compare-and-swap lease. Deletion must be confirmed before a notice
// is dispatched; the captured recipient is encrypted before identity removal and purged before completion.
import {
  ERASURE_STEPS, withStepState, type ErasureFailureReason, type ErasureLog, type ErasureStepId, type ErasureStepState,
} from "../shared/privacyErasure";
import {
  ERASURE_DELETION_STEPS, ERASURE_MAX_NOTICE_ATTEMPTS, ERASURE_RECIPIENT_TTL_MS, ERASURE_RECOVERY_LEASE_MS,
  erasureRecoveryNextAction, erasureRecoveryReceiptSchema, type ErasureRecoveryAction, type ErasureRecoveryReceipt,
} from "../shared/privacyErasureRecovery";
import { encryptErasureRecipient, type ErasureNoticeProvider, type ErasureRecoveryKeyRing } from "./privacyErasureDelivery";

export type ErasureDeletionStepId = (typeof ERASURE_DELETION_STEPS)[number];
export type ErasureDeletionOutcome =
  | { readonly state: "done" | "not_needed" }
  | { readonly state: "failed"; readonly reason: ErasureFailureReason };

const iso = (date: Date) => date.toISOString();
const ms = (value: string) => Date.parse(value);

function checked(next: ErasureRecoveryReceipt, now: Date): ErasureRecoveryReceipt {
  if (ms(next.updatedAt) < ms(next.createdAt)) throw new Error("Erasure recovery receipt timestamps are invalid");
  if (iso(now) !== next.updatedAt) throw new Error("Erasure recovery transition must stamp the supplied clock");
  return erasureRecoveryReceiptSchema.parse(next);
}

export function initialErasureRecoveryReceipt(input: {  requestId: number; subject: ErasureRecoveryReceipt["subject"]; legacyNotice: "none" | "uncertain";
  noticeKey: string; messageDigest: string; now: Date;
}): ErasureRecoveryReceipt {
  const at = iso(input.now);
  return erasureRecoveryReceiptSchema.parse({
    v: 2, requestId: input.requestId, subject: input.subject, revision: 1, fence: 1, lease: null,
    deletion: {
      steps: {
        access_ended: "pending", open_work_closed: "pending", profile_removed: "pending",
        documents_deleted: "pending", messages_replaced: "pending", provider_account_deleted: "pending", identity_removed: "pending",
      },
      confirmedAt: null, reason: null,
    },
    notice: {
      key: input.noticeKey, messageDigest: input.messageDigest, state: "pending", attempts: 0, provider: null,
      attemptedAt: null, retryAt: null, acceptedAt: null, evidenceDigest: null,
    },
    recipient: { state: "unresolved" }, legacyNotice: input.legacyNotice,
    createdAt: at, updatedAt: at, completedAt: null,
  });
}

/** Clears an expired lease (cancelling its fence) and turns an interrupted dispatch into `uncertain`. */
export function normalizeExpiredLease(receipt: ErasureRecoveryReceipt, now: Date): { receipt: ErasureRecoveryReceipt; changed: boolean } {
  if (!receipt.lease || ms(iso(now)) < ms(receipt.lease.expiresAt)) return { receipt, changed: false };
  const at = iso(now);
  const next = erasureRecoveryReceiptSchema.parse({
    ...receipt, lease: null,
    notice: receipt.notice.state === "sending" ? { ...receipt.notice, state: "uncertain" as const } : receipt.notice,
    revision: receipt.revision + 1, fence: receipt.fence + 1, updatedAt: at,
  });
  return { receipt: next, changed: true };
}

/** Acquires a fresh lease after the caller has normalized an expired one away (`lease === null`). */
export function claimErasureRecoveryLease(receipt: ErasureRecoveryReceipt, token: string, now: Date): ErasureRecoveryReceipt {
  if (receipt.lease !== null) throw new Error("An erasure recovery lease is already held");
  const at = iso(now);
  return checked({
    ...receipt, lease: { token, claimedAt: at, expiresAt: iso(new Date(now.getTime() + ERASURE_RECOVERY_LEASE_MS)) },
    revision: receipt.revision + 1, fence: receipt.fence + 1, updatedAt: at,
  }, now);
}

/** Extends our own unexpired lease without changing its fence. */
export function renewErasureRecoveryLease(receipt: ErasureRecoveryReceipt, token: string, now: Date): ErasureRecoveryReceipt | null {
  if (!receipt.lease || receipt.lease.token !== token || ms(iso(now)) >= ms(receipt.lease.expiresAt)) return null;
  const at = iso(now);
  return checked({
    ...receipt, lease: { token, claimedAt: at, expiresAt: iso(new Date(now.getTime() + ERASURE_RECOVERY_LEASE_MS)) },
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

/** Captures the last verified address into the 24-hour envelope before any deletion step. */
export function captureErasureRecipient(
  receipt: ErasureRecoveryReceipt, address: string | null, now: Date, keyRing: ErasureRecoveryKeyRing,
): ErasureRecoveryReceipt {
  if (receipt.recipient.state !== "unresolved") throw new Error("The erasure recipient is already resolved");
  if (!receipt.lease) throw new Error("Recipient capture requires an active lease");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  if (address !== null) {
    const encrypted = encryptErasureRecipient({
      address, requestId: receipt.requestId, subject: receipt.subject, noticeKey: receipt.notice.key,
      capturedAt: at, expiresAt: iso(new Date(now.getTime() + ERASURE_RECIPIENT_TTL_MS)), keyRing,
    });
    return checked({ ...receipt, recipient: encrypted, revision: receipt.revision + 1, updatedAt: at }, now);
  }
  if (receipt.legacyNotice === "uncertain") {
    return checked({ ...receipt, recipient: { state: "unavailable" }, revision: receipt.revision + 1, updatedAt: at }, now);
  }
  return checked({
    ...receipt, recipient: { state: "verified_absent", checkedAt: at },
    notice: { ...receipt.notice, state: "not_needed", attempts: 0, provider: null, attemptedAt: null, retryAt: null, acceptedAt: null, evidenceDigest: null },
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

/** Records one deletion checkpoint; confirmation commits atomically with the last settled step. */
export function applyErasureDeletionOutcome(
  receipt: ErasureRecoveryReceipt, step: ErasureDeletionStepId, outcome: ErasureDeletionOutcome, now: Date,
): ErasureRecoveryReceipt {
  if (!ERASURE_DELETION_STEPS.includes(step)) throw new Error("Unknown erasure deletion step");
  const current = receipt.deletion.steps[step];
  if (current === "done" || current === "not_needed") throw new Error("A settled deletion step cannot regress");
  if (outcome.state === "failed" && outcome.reason === "email_failed") throw new Error("email_failed is not a deletion reason");
  const at = iso(now);
  const steps = { ...receipt.deletion.steps, [step]: outcome.state };
  const allSettled = ERASURE_DELETION_STEPS.every(name => steps[name] === "done" || steps[name] === "not_needed");
  const failed = ERASURE_DELETION_STEPS.some(name => steps[name] === "failed");
  const confirmedAt = allSettled ? receipt.deletion.confirmedAt ?? at : null;
  const reason = failed ? (outcome.state === "failed" ? (outcome.reason === "email_failed" ? "step_error" : outcome.reason) : receipt.deletion.reason) : null;
  return checked({
    ...receipt, deletion: { steps, confirmedAt, reason }, lease: outcome.state === "failed" ? null : receipt.lease,
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

function assertDispatchable(receipt: ErasureRecoveryReceipt, now: Date): void {
  if (receipt.deletion.confirmedAt === null) throw new Error("Deletion is not confirmed");
  if (receipt.legacyNotice !== "none") throw new Error("Historical notice uncertainty must be reconciled first");
  if (receipt.recipient.state !== "encrypted") throw new Error("A captured encrypted recipient is required to dispatch");
  if (!receipt.lease) throw new Error("Dispatch requires an active lease");
  if (receipt.notice.attempts >= ERASURE_MAX_NOTICE_ATTEMPTS) throw new Error("The erasure notice retry limit is reached");
  if (!["pending", "failed"].includes(receipt.notice.state)) throw new Error("The erasure notice is not dispatchable in this state");
  if (receipt.notice.state === "failed" && receipt.notice.retryAt && ms(iso(now)) < ms(receipt.notice.retryAt)) throw new Error("The retry delay has not elapsed");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  if (ms(iso(now)) < ms(receipt.deletion.confirmedAt) || ms(iso(now)) >= ms(receipt.recipient.expiresAt)) throw new Error("Dispatch must occur while the captured recipient is usable");
  if (ms(iso(now)) >= ms(receipt.lease.expiresAt)) throw new Error("The lease expired before dispatch");
}

/** Durable pre-dispatch checkpoint: pins provider, increments attempts and marks `sending` before network I/O. */
export function markErasureNoticeDispatch(receipt: ErasureRecoveryReceipt, provider: ErasureNoticeProvider, now: Date): ErasureRecoveryReceipt {
  assertDispatchable(receipt, now);
  if (receipt.notice.provider !== null && receipt.notice.provider !== provider) throw new Error("The pinned notice provider cannot change");
  const at = iso(now);
  return checked({
    ...receipt,
    notice: {
      ...receipt.notice, state: "sending", attempts: receipt.notice.attempts + 1, provider: receipt.notice.provider ?? provider,
      attemptedAt: at, retryAt: null, acceptedAt: null, evidenceDigest: null,
    },
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

/** A conclusive rejection only: clears the lease and schedules one bounded delayed retry. */
export function applyErasureNoticeRejection(receipt: ErasureRecoveryReceipt, now: Date): { receipt: ErasureRecoveryReceipt; retryAt: string } {
  if (!["sending", "uncertain"].includes(receipt.notice.state)) throw new Error("Only a dispatched notice can be rejected");
  const attemptedAt = receipt.notice.attemptedAt;
  if (!attemptedAt || !receipt.notice.provider || receipt.notice.attempts === 0) throw new Error("A rejected notice requires a recorded dispatch");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  const retryAt = iso(new Date(Math.max(ms(attemptedAt) + 60_000, now.getTime() + 60_000)));
  const next = checked({
    ...receipt, lease: null,
    notice: { ...receipt.notice, state: "failed", retryAt, acceptedAt: null, evidenceDigest: null },
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
  return { receipt: next, retryAt };
}

/** An ambiguous dispatch (timeout, lost response, crash or accepted-but-unconfirmed): never a resend. */
export function applyErasureNoticeUncertain(receipt: ErasureRecoveryReceipt, now: Date): ErasureRecoveryReceipt {
  if (!["sending", "uncertain"].includes(receipt.notice.state)) throw new Error("Only a dispatched notice can become uncertain");
  if (!receipt.notice.attemptedAt || !receipt.notice.provider || receipt.notice.attempts === 0) throw new Error("An uncertain notice requires a recorded dispatch");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  return checked({
    ...receipt, lease: null,
    notice: { ...receipt.notice, state: "uncertain", retryAt: null, acceptedAt: null, evidenceDigest: null },
    revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

/** Provider acceptance: settles the notice, purges the envelope and completes the workflow in one receipt. */
export function applyErasureNoticeAcceptance(
  receipt: ErasureRecoveryReceipt, input: { evidenceDigest: string; observedAt: string; now: Date },
): ErasureRecoveryReceipt {
  if (!["sending", "uncertain"].includes(receipt.notice.state)) throw new Error("Only a dispatched notice can be accepted");
  if (!receipt.notice.attemptedAt || !receipt.notice.provider || receipt.notice.attempts === 0) throw new Error("An accepted notice requires a recorded dispatch");
  if (receipt.legacyNotice !== "none" || receipt.deletion.confirmedAt === null) throw new Error("Acceptance requires confirmed deletion without historical uncertainty");
  if (receipt.recipient.state !== "encrypted" && receipt.recipient.state !== "purged") throw new Error("Acceptance requires captured-recipient evidence");
  const acceptedAt = iso(new Date(Math.max(ms(input.observedAt), ms(receipt.notice.attemptedAt))));
  const purgedAt = receipt.recipient.state === "purged" ? receipt.recipient.purgedAt : acceptedAt;
  const effective = new Date(Math.max(input.now.getTime(), ms(receipt.deletion.confirmedAt), ms(acceptedAt), ms(purgedAt)));
  if (effective.getTime() < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(effective);
  const recipient = receipt.recipient.state === "purged"
    ? receipt.recipient
    : { state: "purged" as const, capturedAt: receipt.recipient.capturedAt, expiresAt: receipt.recipient.expiresAt, purgedAt };
  return checked({
    ...receipt, lease: null, recipient,
    notice: { ...receipt.notice, state: "sent", acceptedAt, evidenceDigest: input.evidenceDigest, retryAt: null },
    completedAt: at, revision: receipt.revision + 1, updatedAt: at,
  }, effective);
}

/** Purges an expired envelope regardless of notification success; cancels any lease and marks a dispatch uncertain. */
export function expireErasureRecipient(receipt: ErasureRecoveryReceipt, now: Date): { receipt: ErasureRecoveryReceipt; changed: boolean } {
  if (receipt.recipient.state !== "encrypted" || ms(iso(now)) < ms(receipt.recipient.expiresAt)) return { receipt, changed: false };
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  const recipient = { state: "purged" as const, capturedAt: receipt.recipient.capturedAt, expiresAt: receipt.recipient.expiresAt, purgedAt: at };
  const sending = receipt.notice.state === "sending";
  const notice = sending ? { ...receipt.notice, state: "uncertain" as const, retryAt: null, acceptedAt: null, evidenceDigest: null } : receipt.notice;
  const leaseWasHeld = receipt.lease !== null;
  const next = checked({
    ...receipt, recipient, notice, lease: null,
    revision: receipt.revision + 1, fence: receipt.fence + (leaseWasHeld ? 1 : 0), updatedAt: at,
  }, now);
  return { receipt: next, changed: true };
}

/** Purges an accepted-but-not-yet-purged envelope and finalizes completion. */
export function finalizeAcceptedErasure(receipt: ErasureRecoveryReceipt, now: Date): ErasureRecoveryReceipt {
  if (receipt.notice.state !== "sent" || receipt.recipient.state !== "encrypted") throw new Error("Only an accepted notice with a live envelope needs purge-and-finalize");
  if (receipt.legacyNotice !== "none" || receipt.deletion.confirmedAt === null) throw new Error("Completion requires confirmed deletion without historical uncertainty");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  return checked({
    ...receipt, lease: null,
    recipient: { state: "purged", capturedAt: receipt.recipient.capturedAt, expiresAt: receipt.recipient.expiresAt, purgedAt: at },
    completedAt: at, revision: receipt.revision + 1, updatedAt: at,
  }, now);
}

/** Marks a fully settled receipt complete (settled notice or proven absent recipient, no lease). */
export function finalizeSettledErasure(receipt: ErasureRecoveryReceipt, now: Date): ErasureRecoveryReceipt {
  const noticeSettled = (receipt.notice.state === "sent" && receipt.recipient.state === "purged")
    || (receipt.notice.state === "not_needed" && receipt.recipient.state === "verified_absent");
  if (receipt.legacyNotice !== "none" || receipt.deletion.confirmedAt === null || !noticeSettled) throw new Error("Erasure completion requires confirmed deletion and a settled notice");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  return checked({ ...receipt, lease: null, completedAt: at, revision: receipt.revision + 1, updatedAt: at }, now);
}

/** Releases our own active lease without changing the fence (normal release, not an expiry cancellation). */
export function releaseErasureLease(receipt: ErasureRecoveryReceipt, now: Date): ErasureRecoveryReceipt {
  if (!receipt.lease) throw new Error("There is no lease to release");
  if (ms(iso(now)) >= ms(receipt.lease.expiresAt)) throw new Error("An expired lease must be normalized, not released");
  if (ms(iso(now)) < ms(receipt.updatedAt)) throw new Error("The clock precedes recorded progress");
  const at = iso(now);
  return checked({ ...receipt, lease: null, revision: receipt.revision + 1, updatedAt: at }, now);
}

/** The action for the current run: another worker's live lease is `wait`, our own lease does not block our work. */
export function erasureRecoveryRunAction(receipt: ErasureRecoveryReceipt, at: Date, ownLeaseToken: string | null): ErasureRecoveryAction {
  const parsed = erasureRecoveryReceiptSchema.parse(receipt);
  const nowMs = at.getTime();
  if (parsed.lease && nowMs < ms(parsed.lease.expiresAt)) {
    if (parsed.lease.token !== ownLeaseToken) return "wait";
    if (parsed.notice.state === "sending") return "wait";
    return erasureRecoveryNextAction({ ...parsed, lease: null }, iso(at));
  }
  return erasureRecoveryNextAction(parsed, iso(at));
}

/** Rebuilds the frozen erasure-v1 step positions from v2 receipt truth, never the other way around. */
export function erasureLogForReceipt(receipt: ErasureRecoveryReceipt, n: number, at: string): ErasureLog {
  const attempt = Math.min(9999, Math.max(1, Math.floor(n)));
  let log: ErasureLog = { v: 1, s: "p".repeat(ERASURE_STEPS.length), n: attempt, at };
  for (const step of ERASURE_DELETION_STEPS) {
    const state = receipt.deletion.steps[step];
    if (state !== "pending") log = withStepState(log, step, state, state === "failed" ? receipt.deletion.reason ?? "step_error" : undefined);
  }
  const noticeState: ErasureStepState = receipt.notice.state === "sent" ? "done"
    : receipt.notice.state === "not_needed" ? "not_needed"
      : receipt.notice.state === "failed" ? "failed" : "pending";
  // Apply the notice state without dropping a deletion failure marker already set on the log.
  const emailIndex = ERASURE_STEPS.indexOf("completion_email_sent");
  const letter = { pending: "p", done: "d", not_needed: "n", failed: "f" }[noticeState];
  log = { ...log, s: `${log.s.slice(0, emailIndex)}${letter}${log.s.slice(emailIndex + 1)}` };
  const failedDeletion = ERASURE_DELETION_STEPS.find(step => receipt.deletion.steps[step] === "failed");
  if (failedDeletion) return { ...log, f: failedDeletion, r: receipt.deletion.reason ?? "step_error" };
  return noticeState === "failed" ? { ...log, f: "completion_email_sent", r: "email_failed" } : log;
}

/** The next deletion step still needing work (a failed step is retried before later steps). */
export function nextErasureDeletionStep(receipt: ErasureRecoveryReceipt): ErasureDeletionStepId | null {
  for (const step of ERASURE_DELETION_STEPS) {
    const state = receipt.deletion.steps[step];
    if (state !== "done" && state !== "not_needed") return step;
  }
  return null;
}

export type { ErasureStepId };
