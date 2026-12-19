// AUDIT-appeal-path (D-490 B9): the Guidelines' 14-day appeal path.
// Contracts only: decision kinds, the exact 14-day window from the immutable
// issue time, statement and answer bounds, single-use token shape and the
// public/queue view shapes. No DB access, route or UI lives here.
import { z } from "zod";

export const APPEAL_WINDOW_DAYS = 14;
export const APPEAL_WINDOW_MS = APPEAL_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export const MODERATION_DECISION_KINDS = ["warning", "restriction", "suspension", "ban"] as const;
export const moderationDecisionKindSchema = z.enum(MODERATION_DECISION_KINDS);
export type ModerationDecisionKind = z.infer<typeof moderationDecisionKindSchema>;

/** The words a person sees for each kind of enforcement decision. */
export const APPEAL_DECISION_LABELS: Readonly<Record<ModerationDecisionKind, string>> = {
  warning: "Warning",
  restriction: "Temporary restriction",
  suspension: "Account suspension",
  ban: "Account ban",
};

export const APPEAL_STATEMENT_MIN = 10;
export const APPEAL_STATEMENT_MAX = 2000;
export const APPEAL_ANSWER_MAX = 500;
export const APPEAL_REASON_MAX = 600;

/** One single-use token minted into the enforcement notice: 32 random bytes as base64url (43 chars) or hex. */
export const APPEAL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export const APPEAL_OUTCOMES = ["upheld", "overturned"] as const;
export type AppealOutcome = (typeof APPEAL_OUTCOMES)[number];

export const APPEAL_PUBLIC_STATUSES = ["open", "expired", "submitted", "answered", "invalid"] as const;
export type AppealPublicStatus = (typeof APPEAL_PUBLIC_STATUSES)[number];

/** The immutable 14-day deadline counted from the decision's issuedAt. */
export function appealDeadlineAt(issuedAt: Date): Date {
  return new Date(issuedAt.getTime() + APPEAL_WINDOW_MS);
}

/** True while the 14-day window is open. The exact boundary (issuedAt + 14 days) is closed. */
export function isAppealWindowOpen(issuedAt: Date, now: Date): boolean {
  return now.getTime() < issuedAt.getTime() + APPEAL_WINDOW_MS;
}

export function appealWindowState(issuedAt: Date, now: Date): "open" | "expired" {
  return isAppealWindowOpen(issuedAt, now) ? "open" : "expired";
}

export const moderationDecisionReasonSchema = z.string().trim().min(1, "Write the reason shown in the notice.").max(APPEAL_REASON_MAX, `Keep the reason to ${APPEAL_REASON_MAX} characters or fewer.`);

export const moderationAppealSubmissionSchema = z.object({
  statement: z.string().trim()
    .min(APPEAL_STATEMENT_MIN, `Tell us what was wrong with this decision in at least ${APPEAL_STATEMENT_MIN} characters.`)
    .max(APPEAL_STATEMENT_MAX, `Keep your appeal to ${APPEAL_STATEMENT_MAX} characters or fewer.`),
}).strict();

export type AppealSubmissionCheck = { ok: true; statement: string } | { ok: false; message: string };

/** One message for the form field; the same check runs on the server before any write. */
export function validateAppealSubmission(input: unknown): AppealSubmissionCheck {
  const parsed = moderationAppealSubmissionSchema.safeParse(input);
  if (parsed.success) return { ok: true, statement: parsed.data.statement };
  return { ok: false, message: parsed.error.issues[0]?.message ?? "Write your appeal in the box." };
}

export const moderationAppealAnswerSchema = z.object({
  note: z.string().trim().min(1, "Write the answer that will be emailed to the person.").max(APPEAL_ANSWER_MAX, `Keep the answer to ${APPEAL_ANSWER_MAX} characters or fewer.`),
}).strict();

export const moderationDecisionInputSchema = z.object({
  userId: z.number().int().positive(),
  kind: moderationDecisionKindSchema,
  reason: moderationDecisionReasonSchema,
  reportId: z.number().int().positive().nullable().optional(),
}).strict();

/** What the appeal page reads back for a token holder. No email, account id or internal row ids. */
export const moderationAppealPreviewSchema = z.object({
  status: z.enum(APPEAL_PUBLIC_STATUSES),
  decisionKind: moderationDecisionKindSchema,
  reason: z.string(),
  issuedAt: z.string(),
  deadlineAt: z.string(),
  canSubmit: z.boolean(),
  submittedAt: z.string().nullable().optional(),
  outcome: z.enum(APPEAL_OUTCOMES).nullable().optional(),
  answerNote: z.string().nullable().optional(),
  answeredAt: z.string().nullable().optional(),
});
export type ModerationAppealPreview = z.infer<typeof moderationAppealPreviewSchema>;

/** The queue's reference for a moderation appeal row. */
export const displayAppealRef = (id: number) => `Ref-APL-${1000 + id}`;

/** Admin decision words: approving an appeal overturns the decision; rejecting it upholds it. */
export function appealOutcomeForDecision(decision: "approved" | "rejected"): AppealOutcome {
  return decision === "approved" ? "overturned" : "upheld";
}

/** The existing approval queue's status vocabulary for an appeal row. */
export function appealQueueStatus(row: { submittedAt?: Date | string | null; outcome?: AppealOutcome | null }): "pending" | "under_review" | "approved" | "declined" {
  if (!row.submittedAt) return "pending";
  if (row.outcome === "overturned") return "approved";
  if (row.outcome === "upheld") return "declined";
  return "under_review";
}
