// PRIVACY-erasure-workflow (D-436): the contract for completing a reviewed deletion request.
//
// An administrator completes an in-review erasure request in one audited action. The server runs
// ERASURE_STEPS in order; each step is safe to run twice and records its outcome. The step log is
// kept in the request's existing `resolution` column (no migration), after the administrator's note,
// as `erasure-v1:{...}`: one state letter per step, the failed step and a closed reason code. It never
// holds a name, an email address or a provider identifier.
//
// While ERASURE_COMPLETION_ENABLED is false the completion endpoint keeps its earlier 409 answer and
// the admin page offers no completion control. Production is on: wrangler.jsonc:123 sets "ERASURE_COMPLETION_ENABLED": "true".
import { z } from "zod";
import { runtimeFlag } from "./runtimeFlag";

// RELEASE-flag-runtime: the constant stays the default; the deployed Worker overrides it
// from ERASURE_COMPLETION_ENABLED so this one switch can go off again without a rebuild.
export const ERASURE_COMPLETION_ENABLED = runtimeFlag("ERASURE_COMPLETION_ENABLED", false);

export const ERASURE_STEPS = [
  "access_ended",
  "open_work_closed",
  "profile_removed",
  "documents_deleted",
  "messages_replaced",
  "provider_account_deleted",
  "completion_email_sent",
  "identity_removed",
] as const;
export const erasureStepIdSchema = z.enum(ERASURE_STEPS);
export type ErasureStepId = z.infer<typeof erasureStepIdSchema>;

/** Plain labels for the admin page, one per step, in run order. */
export const ERASURE_STEP_LABELS: Readonly<Record<ErasureStepId, string>> = {
  access_ended: "Sign-in ended for every login",
  open_work_closed: "Open requests and claims closed",
  profile_removed: "Profile, preferences and notifications removed",
  documents_deleted: "Resumes, documents and exports deleted",
  messages_replaced: "Written messages replaced",
  provider_account_deleted: "Sign-in provider account deleted",
  completion_email_sent: "Completion email sent",
  identity_removed: "Name and email addresses removed",
};

export const ERASURE_STEP_STATES = ["pending", "done", "not_needed", "failed"] as const;
export const erasureStepStateSchema = z.enum(ERASURE_STEP_STATES);
export type ErasureStepState = z.infer<typeof erasureStepStateSchema>;
const STATE_LETTER: Readonly<Record<ErasureStepState, string>> = { pending: "p", done: "d", not_needed: "n", failed: "f" };
const LETTER_STATE: Readonly<Record<string, ErasureStepState>> = { p: "pending", d: "done", n: "not_needed", f: "failed" };

export const ERASURE_FAILURE_REASONS = [
  "waiting_on_referrer",
  "unreleasable_hold",
  "storage_unconfirmed",
  "storage_unsupported",
  "provider_unavailable",
  "provider_failed",
  "email_failed",
  "step_error",
] as const;
export const erasureFailureReasonSchema = z.enum(ERASURE_FAILURE_REASONS);
export type ErasureFailureReason = z.infer<typeof erasureFailureReasonSchema>;

/** What the administrator reads next to a failed step. Each names what is true and what to do. */
export const ERASURE_FAILURE_COPY: Readonly<Record<ErasureFailureReason, string>> = {
  waiting_on_referrer: "A verified employee has picked up or accepted one of this person's requests, so the usual rules do not let it be withdrawn yet. Retry after they decide or their 48-hour claim ends.",
  unreleasable_hold: "One request was sent to this person through a personal link, and there is no step that releases it. The sender can withdraw it; then retry.",
  storage_unconfirmed: "The storage provider did not confirm that every file is gone. Nothing was marked deleted; retry.",
  storage_unsupported: "The configured file storage cannot delete files from here. Nothing was marked deleted.",
  provider_unavailable: "The sign-in provider is not configured or could not be reached. Retry when it is available.",
  provider_failed: "The sign-in provider did not confirm deleting the account. Retry.",
  email_failed: "The completion email was not sent. The deletion is confirmed; retry sends only the notice.",
  step_error: "This step stopped with an unexpected error. Later steps did not run; retry.",
};

export const ERASURE_LOG_PREFIX = "erasure-v1:";
export const PRIVACY_RESOLUTION_MAX = 500;

export const erasureLogSchema = z.strictObject({
  v: z.literal(1),
  s: z.string().regex(new RegExp(`^[pdnf]{${ERASURE_STEPS.length}}$`)),
  f: erasureStepIdSchema.optional(),
  r: erasureFailureReasonSchema.optional(),
  n: z.number().int().min(1).max(9999),
  at: z.iso.datetime(),
});
export type ErasureLog = z.infer<typeof erasureLogSchema>;

export type ErasureStepView = { readonly id: ErasureStepId; readonly label: string; readonly state: ErasureStepState };

export function emptyErasureLog(attempt: number, at: Date): ErasureLog {
  return { v: 1, s: "p".repeat(ERASURE_STEPS.length), n: attempt, at: at.toISOString() };
}

export function stepStateOf(log: ErasureLog, step: ErasureStepId): ErasureStepState {
  return LETTER_STATE[log.s.charAt(ERASURE_STEPS.indexOf(step))] ?? "pending";
}

export function withStepState(log: ErasureLog, step: ErasureStepId, state: ErasureStepState, reason?: ErasureFailureReason): ErasureLog {
  const index = ERASURE_STEPS.indexOf(step);
  const s = `${log.s.slice(0, index)}${STATE_LETTER[state]}${log.s.slice(index + 1)}`;
  const base: ErasureLog = { v: 1, s, n: log.n, at: log.at };
  return state === "failed" ? { ...base, f: step, r: reason ?? "step_error" } : base;
}

export function erasureStepViews(log: ErasureLog | null): ErasureStepView[] {
  return ERASURE_STEPS.map(id => ({ id, label: ERASURE_STEP_LABELS[id], state: log ? stepStateOf(log, id) : "pending" }));
}

export const isErasureComplete = (log: ErasureLog) => ERASURE_STEPS.every(step => ["done", "not_needed"].includes(stepStateOf(log, step)));

/** Splits a stored resolution into the administrator's note and the step log (null when none or unreadable). */
export function parseErasureResolution(resolution: string | null | undefined): { note: string; log: ErasureLog | null } {
  const text = resolution ?? "";
  const at = text.lastIndexOf(ERASURE_LOG_PREFIX);
  if (at < 0) return { note: text, log: null };
  const note = text.slice(0, at).replace(/\n$/, "");
  try {
    const parsed = erasureLogSchema.safeParse(JSON.parse(text.slice(at + ERASURE_LOG_PREFIX.length)));
    return { note, log: parsed.success ? parsed.data : null };
  } catch {
    return { note, log: null };
  }
}

/** The note (cut to fit) then the log, never over the column's 500 characters. */
export function encodeErasureResolution(note: string, log: ErasureLog): string {
  const encoded = `${ERASURE_LOG_PREFIX}${JSON.stringify(erasureLogSchema.parse(log))}`;
  const room = PRIVACY_RESOLUTION_MAX - encoded.length - 1;
  const kept = note.trim().slice(0, Math.max(0, room)).trim();
  return kept ? `${kept}\n${encoded}` : encoded;
}

export const erasureCompletionResponseSchema = z.object({
  request: z.object({ id: z.number().int().positive(), status: z.enum(["in_review", "completed"]), resolution: z.string() }),
  erasure: z.object({
    outcome: z.enum(["completed", "incomplete"]),
    failedStep: erasureStepIdSchema.nullable(),
    reason: erasureFailureReasonSchema.nullable(),
  }),
});
export type ErasureCompletionResponse = z.infer<typeof erasureCompletionResponseSchema>;

// PRIVACY-erasure-decline (D-534): an administrator can decline a requested or in-review deletion
// request with a required plain resolution note. Declining closes the request and clears activeKey, so
// the person may submit a new request later; the account, its credits and documents stay untouched.
export const privacyDeclineRequestSchema = z.strictObject({
  status: z.literal("declined"),
  resolution: z.string().trim().min(1, "Add a resolution note before declining this request.").max(PRIVACY_RESOLUTION_MAX, "Keep the resolution note to 500 characters or fewer."),
});
export type PrivacyDeclineRequest = z.infer<typeof privacyDeclineRequestSchema>;

export const privacyInReviewRequestSchema = z.strictObject({
  status: z.literal("in_review"),
  resolution: z.string().optional(),
});

export const privacyReviewRequestSchema = z.discriminatedUnion("status", [privacyInReviewRequestSchema, privacyDeclineRequestSchema]);
export type PrivacyReviewRequest = z.infer<typeof privacyReviewRequestSchema>;

/** The review endpoint's answer: the request's new status and the stored resolution note. */
export const privacyReviewResponseSchema = z.strictObject({
  request: z.strictObject({
    id: z.number().int().positive(),
    status: z.enum(["in_review", "declined"]),
    resolution: z.string().nullable().optional(),
  }),
});
export type PrivacyReviewResponse = z.infer<typeof privacyReviewResponseSchema>;

/** A review or decline that targets an already terminal request (completed or declined) changed nothing. */
export class PrivacyReviewConflictError extends Error {
  constructor() { super("This privacy request is already closed."); this.name = "PrivacyReviewConflictError"; }
}

/** The one email the person gets, to their last verified address, before that address is removed. */
export const ERASURE_COMPLETE_EMAIL = {
  subject: "Your SkipWait account has been deleted",
  lines: [
    "We have completed your request to delete your SkipWait account.",
    "Your profile, resumes, documents and preferences are deleted, messages you wrote now read \"Deleted message\", and this account can no longer be signed in to.",
    "We keep payment, refund and credit records, without your name or email address, for financial records and fraud prevention, as our Privacy page says.",
    "If you did not ask for this, contact support@skipwait.me.",
  ],
} as const;

// PRIVACY-self-serve-account-deletion (D-2023): the account holder can start deletion themselves from
// /settings. The destructive request requires the exact typed word, and a completed run answers only
// { deleted: true }; paused and incomplete runs answer the route's ordinary error shape with words.
export const SELF_SERVE_DELETE_CONFIRMATION = "DELETE" as const;
export const selfServeDeletionRequestSchema = z.strictObject({
  confirm: z.literal(SELF_SERVE_DELETE_CONFIRMATION),
});
export const selfServeErasureResultSchema = z.strictObject({ deleted: z.literal(true) });
export type SelfServeErasureResult = z.infer<typeof selfServeErasureResultSchema>;
