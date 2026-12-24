import { z } from "zod";
import { ERASURE_LOG_PREFIX, ERASURE_STEPS, erasureCompletionResponseSchema, erasureFailureReasonSchema, erasureLogSchema, erasureStepStateSchema, type ErasureLog } from "./privacyErasure";

// ERASURE_STEPS remains the frozen erasure-v1 wire order, not the v2 execution order.
export const ERASURE_DELETION_STEPS = [
  "access_ended", "open_work_closed", "profile_removed", "documents_deleted",
  "messages_replaced", "provider_account_deleted", "identity_removed",
] as const;
export const ERASURE_RECIPIENT_TTL_MS = 86_400_000;
export const ERASURE_RECOVERY_LEASE_MS = 30_000;
export const ERASURE_MAX_NOTICE_ATTEMPTS = 5;
const id = z.number().int().positive().max(2_147_483_647);
const counter = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const erasureRecoveryTimeSchema = z.iso.datetime({ precision: 3 }).refine(value => new Date(value).toISOString() === value);
const time = erasureRecoveryTimeSchema;
const milliseconds = (value: string) => Date.parse(value);
const settled = (state: string) => state === "done" || state === "not_needed";

export const erasureRecoverySubjectSchema = z.strictObject({
  userId: id, personId: id.nullable(), accountIds: z.array(id).min(1),
}).refine(subject => subject.accountIds.includes(subject.userId)
  && subject.accountIds.every((value, index) => index === 0 || value > subject.accountIds[index - 1]), "Use the authoritative, sorted, distinct account scope");
export const erasureDeletionProgressSchema = z.strictObject({
  steps: z.record(z.enum(ERASURE_DELETION_STEPS), erasureStepStateSchema),
  confirmedAt: time.nullable(), reason: erasureFailureReasonSchema.exclude(["email_failed"]).nullable(),
}).superRefine((progress, ctx) => {
  const states = ERASURE_DELETION_STEPS.map(step => progress.steps[step]);
  if (!/^[dn]*(?:fp*|p*)$/.test(states.map(state => state.charAt(0)).join(""))) ctx.addIssue({ code: "custom", message: "Deletion checkpoints must form an ordered prefix" });
  if (states.every(settled) !== (progress.confirmedAt !== null)) ctx.addIssue({ code: "custom", message: "Confirm deletion atomically with the last verified step" });
  if (states.includes("failed") !== (progress.reason !== null)) ctx.addIssue({ code: "custom", message: "A failed deletion step requires one closed reason" });
});

const recipientWindow = { capturedAt: time, expiresAt: time };
export const erasureRecoveryRecipientSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unresolved") }),
  z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({ state: z.literal("verified_absent"), checkedAt: time }),
  z.strictObject({
    state: z.literal("encrypted"), ...recipientWindow, algorithm: z.literal("A256GCM"), keyId: digest,
    iv: z.string().regex(/^[a-f0-9]{24}$/), tag: z.string().regex(/^[a-f0-9]{32}$/),
    ciphertext: z.string().min(2).max(2560).regex(/^(?:[a-f0-9]{2})+$/),
  }),
  z.strictObject({ state: z.literal("purged"), ...recipientWindow, purgedAt: time }),
]);
export const erasureNoticeStateSchema = z.enum(["pending", "sending", "sent", "uncertain", "failed", "not_needed"]);
export const erasureNoticeProviderSchema = z.enum(["zeptomail", "resend"]);
export const erasureRecoveryNoticeSchema = z.strictObject({
  key: z.uuid(), messageDigest: digest, state: erasureNoticeStateSchema,
  attempts: z.number().int().min(0).max(ERASURE_MAX_NOTICE_ATTEMPTS), provider: erasureNoticeProviderSchema.nullable(),
  attemptedAt: time.nullable(), retryAt: time.nullable(), acceptedAt: time.nullable(), evidenceDigest: digest.nullable(),
}).superRefine((notice, ctx) => {
  const attempted = !["pending", "not_needed"].includes(notice.state);
  if (attempted !== (notice.attempts > 0) || attempted !== (notice.attemptedAt !== null)
    || (attempted && notice.provider === null) || (notice.state === "not_needed" && notice.provider !== null)) {
    ctx.addIssue({ code: "custom", message: "Attempt state, provider and dispatch checkpoint must agree" });
  }
  if ((notice.state === "sent") !== (notice.acceptedAt !== null && notice.evidenceDigest !== null)
    || (notice.state !== "sent" && (notice.acceptedAt !== null || notice.evidenceDigest !== null))) {
    ctx.addIssue({ code: "custom", message: "Only a proven provider acceptance settles a notice" });
  }
  if ((notice.state === "failed") !== (notice.retryAt !== null)
    || (notice.retryAt && notice.attemptedAt && milliseconds(notice.retryAt) - milliseconds(notice.attemptedAt) < 60_000)) {
    ctx.addIssue({ code: "custom", message: "Only a definite rejection permits a bounded, delayed retry" });
  }
  if (notice.acceptedAt && notice.attemptedAt && notice.acceptedAt < notice.attemptedAt) ctx.addIssue({ code: "custom", message: "Acceptance precedes dispatch" });
});

export const erasureRecoveryReceiptSchema = z.strictObject({
  v: z.literal(2), requestId: id, subject: erasureRecoverySubjectSchema, revision: counter, fence: counter,
  lease: z.strictObject({ token: z.uuid(), claimedAt: time, expiresAt: time }).nullable(),
  deletion: erasureDeletionProgressSchema, notice: erasureRecoveryNoticeSchema, recipient: erasureRecoveryRecipientSchema,
  legacyNotice: z.enum(["none", "uncertain"]),
  createdAt: time, updatedAt: time, completedAt: time.nullable(),
}).superRefine((receipt, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  const { deletion, notice, recipient, lease } = receipt;
  const timestamps = [deletion.confirmedAt, notice.attemptedAt, notice.acceptedAt, receipt.completedAt];
  if (lease) {
    timestamps.push(lease.claimedAt);
    if (milliseconds(lease.expiresAt) - milliseconds(lease.claimedAt) !== ERASURE_RECOVERY_LEASE_MS) fail("Use the fixed lease duration");
  }
  if (recipient.state === "encrypted" || recipient.state === "purged") {
    timestamps.push(recipient.capturedAt);
    if (milliseconds(recipient.expiresAt) - milliseconds(recipient.capturedAt) !== ERASURE_RECIPIENT_TTL_MS) fail("Recipient expiry cannot be extended");
    if (recipient.state === "purged") timestamps.push(recipient.purgedAt);
    if (recipient.state === "purged" && recipient.purgedAt < recipient.capturedAt) fail("Purge precedes capture");
    if (notice.attemptedAt && (notice.attemptedAt < recipient.capturedAt || notice.attemptedAt >= recipient.expiresAt
      || (recipient.state === "purged" && notice.attemptedAt > recipient.purgedAt))) fail("Dispatch must occur while the captured recipient is usable");
  }
  if (recipient.state === "verified_absent") timestamps.push(recipient.checkedAt);
  if (deletion.confirmedAt && ((recipient.state === "encrypted" || recipient.state === "purged")
    ? deletion.confirmedAt < recipient.capturedAt : recipient.state === "verified_absent" && deletion.confirmedAt < recipient.checkedAt)) fail("Resolve the recipient before confirming deletion");
  if (receipt.updatedAt < receipt.createdAt || timestamps.some(value => value !== null && (value < receipt.createdAt || value > receipt.updatedAt))) fail("Checkpoint timestamps must fit the receipt lifetime");
  if (recipient.state === "unresolved" && ERASURE_DELETION_STEPS.some(step => deletion.steps[step] !== "pending")) fail("Resolve the verified recipient before deleting identity data");
  if (recipient.state === "unavailable" && receipt.legacyNotice !== "uncertain") fail("An unavailable legacy address cannot waive a notice");
  if (receipt.legacyNotice === "uncertain" && notice.state !== "pending") fail("Reconcile historical notice uncertainty before admitting a new dispatch");
  if ((notice.state === "not_needed") !== (recipient.state === "verified_absent")) fail("Only a verified absence waives the notice");
  if (!["pending", "not_needed"].includes(notice.state) && deletion.confirmedAt === null) fail("No notice dispatch before confirmed deletion");
  if (notice.attemptedAt && deletion.confirmedAt && notice.attemptedAt < deletion.confirmedAt) fail("Dispatch precedes deletion confirmation");
  if (notice.state === "sending" && lease === null) fail("Dispatch requires a durable lease and fence");
  if (notice.state === "sent" && recipient.state !== "encrypted" && recipient.state !== "purged") fail("A sent notice requires captured-recipient evidence");
  const complete = receipt.legacyNotice === "none" && deletion.confirmedAt !== null && ((notice.state === "sent" && recipient.state === "purged") || notice.state === "not_needed");
  if (receipt.completedAt !== null && (!complete || lease !== null)) fail("Completion requires settled notice, purged recipient and no lease");
  const completedAt = receipt.completedAt;
  if (completedAt && [deletion.confirmedAt, notice.acceptedAt, recipient.state === "purged" ? recipient.purgedAt : recipient.state === "verified_absent" ? recipient.checkedAt : null].some(value => value !== null && value > completedAt)) fail("Completion precedes a required checkpoint");
});
export type ErasureRecoveryReceipt = z.infer<typeof erasureRecoveryReceiptSchema>;

const observation = z.strictObject({ key: z.uuid(), provider: erasureNoticeProviderSchema, observedAt: time });
export const erasureDeliveryObservationSchema = z.discriminatedUnion("outcome", [
  observation.extend({ outcome: z.literal("accepted"), evidenceDigest: digest }),
  observation.extend({ outcome: z.literal("not_accepted"), evidenceDigest: digest }),
  observation.extend({ outcome: z.literal("uncertain") }),
]);
export type ErasureDeliveryObservation = z.infer<typeof erasureDeliveryObservationSchema>;

const actionSchema = z.enum([
  "capture_recipient", "resume_deletion", "send_notice", "wait", "reconcile_notice",
  "purge_recipient", "finalize", "complete", "operator_recovery", "clock_untrusted",
]);
export type ErasureRecoveryAction = z.infer<typeof actionSchema>;
export const ERASURE_RECOVERY_ACTION_COPY = {
  capture_recipient: "Verify and securely preserve the completion address before removing identity data.",
  resume_deletion: "Deletion is not confirmed. Resume the unfinished deletion steps; do not send a completion notice.",
  send_notice: "Deletion is confirmed. Send the pending completion notice through its recorded delivery obligation.",
  wait: "Another worker or a retry delay is active. Read the recorded result before continuing.",
  reconcile_notice: "The provider may have accepted the notice. Reconcile that attempt; do not send it again.",
  purge_recipient: "Remove the temporary encrypted address; preserve the notice recovery record.",
  finalize: "Deletion and notice obligations are settled, and no temporary address remains. Finalize the request.",
  complete: "Deletion is confirmed, the notice obligation is settled, and the temporary address is gone.",
  operator_recovery: "The address is unavailable or the retry limit was reached. Operator recovery is required; completion is not confirmed.",
  clock_untrusted: "The clock precedes recorded progress. Restore a trusted clock before continuing.",
} as const satisfies Readonly<Record<ErasureRecoveryAction, string>>;

/** An eligibility decision only: the store must acquire a fresh fence and recheck before effects. */
export function erasureRecoveryNextAction(value: ErasureRecoveryReceipt, at: string): ErasureRecoveryAction {
  return nextAction(erasureRecoveryReceiptSchema.parse(value), milliseconds(time.parse(at)));
}

function nextAction(receipt: ErasureRecoveryReceipt, now: number): ErasureRecoveryAction {
  const { recipient, notice, lease } = receipt;
  if (receipt.completedAt) return "complete";
  if (now < milliseconds(receipt.updatedAt)) return "clock_untrusted";
  if (recipient.state === "encrypted" && now >= milliseconds(recipient.expiresAt)) return "purge_recipient";
  if (lease && now < milliseconds(lease.expiresAt)) return "wait";
  if (recipient.state === "unresolved") return "capture_recipient";
  if (receipt.deletion.confirmedAt === null) return "resume_deletion";
  if (receipt.legacyNotice === "uncertain" || notice.state === "sending" || notice.state === "uncertain") return "reconcile_notice";
  if (notice.state === "sent") return recipient.state === "encrypted" ? "purge_recipient" : "finalize";
  if (notice.state === "not_needed") return "finalize";
  if (recipient.state === "purged" || recipient.state === "unavailable" || notice.attempts >= ERASURE_MAX_NOTICE_ATTEMPTS) return "operator_recovery";
  if (notice.retryAt && now < milliseconds(notice.retryAt)) return "wait";
  return "send_notice";
}

export const erasureRecoveryAdminViewSchema = z.strictObject({
  requestId: id, revision: counter, status: z.enum(["in_review", "completed"]),
  deletionConfirmed: z.boolean(), notification: erasureNoticeStateSchema,
  recipient: z.enum(["unresolved", "unavailable", "verified_absent", "encrypted", "purged"]),
  legacyNotice: z.enum(["none", "uncertain"]), action: actionSchema,
}).refine(view => (view.status === "completed") === (view.action === "complete")
  && (view.status !== "completed" || (view.deletionConfirmed && view.legacyNotice === "none"
    && ((view.notification === "sent" && view.recipient === "purged")
      || (view.notification === "not_needed" && view.recipient === "verified_absent")))), "A completed view must expose settled recovery")
  .refine(view => view.action !== "send_notice" || (view.deletionConfirmed && view.recipient === "encrypted"
    && view.legacyNotice === "none" && (view.notification === "pending" || view.notification === "failed")),
    "Sending requires confirmed deletion, an encrypted recipient and a pending or definitively failed notice without legacy uncertainty");
export function erasureRecoveryAdminView(value: ErasureRecoveryReceipt, at: string) {
  const receipt = erasureRecoveryReceiptSchema.parse(value);
  return erasureRecoveryAdminViewSchema.parse({
    requestId: receipt.requestId, revision: receipt.revision, status: receipt.completedAt ? "completed" : "in_review",
    deletionConfirmed: receipt.deletion.confirmedAt !== null, notification: receipt.notice.state,
    recipient: receipt.recipient.state, legacyNotice: receipt.legacyNotice, action: nextAction(receipt, milliseconds(time.parse(at))),
  });
}

export type LegacyErasureRecovery = { readonly kind: "none" | "invalid" } | {
  readonly kind: "legacy"; readonly log: ErasureLog; readonly requiresReverification: true; readonly noticeMayHaveBeenSent: boolean;
};
/** Never promotes old checkpoints to deletion truth, delivery proof or permission to resend. */
export function decodeLegacyErasureRecovery(resolution: string | null): LegacyErasureRecovery {
  if (resolution === null) return { kind: "none" };
  if (resolution.length > 500) return { kind: "invalid" };
  const marker = /erasure-v[^:\n]*:/.exec(resolution);
  if (!marker) return { kind: "none" };
  if (marker[0] !== ERASURE_LOG_PREFIX || resolution.indexOf(ERASURE_LOG_PREFIX) !== resolution.lastIndexOf(ERASURE_LOG_PREFIX)) return { kind: "invalid" };
  try {
    const parsed = erasureLogSchema.safeParse(JSON.parse(resolution.slice(marker.index + ERASURE_LOG_PREFIX.length)));
    if (!parsed.success) return { kind: "invalid" };
    const log = parsed.data;
    const failedAt = log.s.indexOf("f");
    if (!/^[dn]*(?:fp*|p*)$/.test(log.s) || (failedAt >= 0 ? log.f !== ERASURE_STEPS[failedAt] || log.r === undefined : log.f !== undefined || log.r !== undefined)) return { kind: "invalid" };
    // A pending email checkpoint can follow a send whose progress write was lost.
    return { kind: "legacy", log, requiresReverification: true, noticeMayHaveBeenSent: /^[dn]{6}/.test(log.s) };
  } catch { return { kind: "invalid" }; }
}

/** The completion response with the optional strict admin recovery view (never scope, envelope or receipts). */
export const erasureRecoveryCompletionResponseSchema = erasureCompletionResponseSchema.extend({
  recovery: erasureRecoveryAdminViewSchema.optional(),
}).refine(({ request, erasure }) => (request.status === "completed") === (erasure.outcome === "completed"),
  "Request status must match the erasure outcome")
  .refine(({ request, recovery }) => !recovery || (recovery.requestId === request.id && recovery.status === request.status),
    "Recovery must match the request ID and status");
export type ErasureRecoveryAdminView = z.infer<typeof erasureRecoveryAdminViewSchema>;
