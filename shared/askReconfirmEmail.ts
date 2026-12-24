// WAIT-reconfirm-email (D-060, D-061, D-631): the pending-action email contract for an old waiting request
// whose reconfirm is now requested. Pure: copy, direct link, the one-email-per-request rule and the D-060
// one-email-per-person-per-UTC-day cap. No urgency, no invented deadline, no request text or documents.
import { z } from "zod";
import { ASK_RECONFIRM_COST, ASK_RECONFIRM_NOTICE_TITLE, ASK_RECONFIRM_PROMPT } from "./moneyCopy";

export const ASK_RECONFIRM_EMAIL_STATUSES = ["pending", "leased", "sent", "failed", "unknown", "skipped"] as const;
export const askReconfirmEmailStatusSchema = z.enum(ASK_RECONFIRM_EMAIL_STATUSES);
export type AskReconfirmEmailStatus = z.infer<typeof askReconfirmEmailStatusSchema>;

export const ASK_RECONFIRM_EMAIL_SKIP_REASONS = [
  "already_sent", "reconfirmed", "withdrawn", "closed", "no_longer_waiting", "suspended", "erased", "no_email",
] as const;
export const askReconfirmEmailSkipReasonSchema = z.enum(ASK_RECONFIRM_EMAIL_SKIP_REASONS);
export type AskReconfirmEmailSkipReason = z.infer<typeof askReconfirmEmailSkipReasonSchema>;

/** One initial attempt plus one bounded retry; the request's single outbox row is the only dedupe. */
export const ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS = 2;
export const ASK_RECONFIRM_EMAIL_RETRY_DELAY_MS = 5 * 60_000;
export const ASK_RECONFIRM_EMAIL_MAX_RETRY_DELAY_MS = 60 * 60_000;
export const ASK_RECONFIRM_EMAIL_LEASE_MS = 2 * 60_000;
export const ASK_RECONFIRM_EMAIL_BATCH = 25;
export const ASK_RECONFIRM_EMAIL_PATH = "/requests";

/** The one direct link: the signed-in /requests page where the Confirm control already sits (never tokenized). */
export function askReconfirmEmailLink(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${ASK_RECONFIRM_EMAIL_PATH}`;
}

export const askReconfirmEmailMessageSchema = z.strictObject({
  subject: z.literal(ASK_RECONFIRM_NOTICE_TITLE),
  text: z.string().min(1).max(2_000),
});
export type AskReconfirmEmailMessage = z.infer<typeof askReconfirmEmailMessageSchema>;

/** Subject and body from the existing shared copy; the link is the only URL and nothing else is personal. */
export function askReconfirmEmailMessage(origin: string): AskReconfirmEmailMessage {
  return askReconfirmEmailMessageSchema.parse({
    subject: ASK_RECONFIRM_NOTICE_TITLE,
    text: `${ASK_RECONFIRM_PROMPT}\n${ASK_RECONFIRM_COST}\n\nOpen your referral requests and confirm:\n${askReconfirmEmailLink(origin)}`,
  });
}

export const askReconfirmEmailStateSchema = z.strictObject({
  status: z.string().min(1).max(64),
  waitingForCoverage: z.boolean(),
  reconfirmed: z.boolean(),
  withdrawn: z.boolean(),
  closed: z.boolean(),
  alreadySent: z.boolean(),
  suspended: z.boolean(),
  erased: z.boolean(),
  hasEmail: z.boolean(),
  samePersonEmailedToday: z.boolean(),
});
export type AskReconfirmEmailState = z.infer<typeof askReconfirmEmailStateSchema>;

export const askReconfirmEmailDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("send") }),
  z.strictObject({ action: z.literal("skip"), reason: askReconfirmEmailSkipReasonSchema }),
  z.strictObject({ action: z.literal("defer"), reason: z.literal("daily_cap") }),
]);
export type AskReconfirmEmailDecision = z.infer<typeof askReconfirmEmailDecisionSchema>;

/** Pure send/skip/defer decision; a person's second email on one UTC day waits for the next UTC day. */
export function decideAskReconfirmEmail(input: AskReconfirmEmailState): AskReconfirmEmailDecision {
  const state = askReconfirmEmailStateSchema.parse(input);
  if (state.alreadySent) return { action: "skip", reason: "already_sent" };
  if (state.reconfirmed) return { action: "skip", reason: "reconfirmed" };
  if (state.withdrawn) return { action: "skip", reason: "withdrawn" };
  if (state.closed) return { action: "skip", reason: "closed" };
  if (state.status !== "pending" || !state.waitingForCoverage) return { action: "skip", reason: "no_longer_waiting" };
  if (state.suspended) return { action: "skip", reason: "suspended" };
  if (state.erased) return { action: "skip", reason: "erased" };
  if (!state.hasEmail) return { action: "skip", reason: "no_email" };
  if (state.samePersonEmailedToday) return { action: "defer", reason: "daily_cap" };
  return { action: "send" };
}

/** The UTC day containing `now` and the start of the next UTC day (for the D-060 daily cap deferral). */
export function askReconfirmEmailDay(now: Date): { dayStart: Date; nextDay: Date } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { dayStart: new Date(start), nextDay: new Date(start + 86_400_000) };
}

/** Bounded backoff for a failed or uncertain provider delivery. */
export function askReconfirmEmailRetryAt(now: Date, attemptCount: number): Date {
  const delay = Math.min(ASK_RECONFIRM_EMAIL_MAX_RETRY_DELAY_MS, ASK_RECONFIRM_EMAIL_RETRY_DELAY_MS * Math.max(1, Math.trunc(attemptCount)));
  return new Date(now.getTime() + delay);
}
