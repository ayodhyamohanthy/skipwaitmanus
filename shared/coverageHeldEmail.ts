// ASK-held-email (D-060, D-047): the pending-action email contract for a waiting request that became held for
// credit when an available verified employee appeared and the seeker had no credit at that moment. Pure: copy,
// the direct link, the one-email-per-request rule and the D-060 one-email-per-person-per-UTC-day cap.
// No urgency, no invented deadline, no company counts, no request text or documents.
import { z } from "zod";
import { addCreditPhrase } from "./moneyCopy";

export const COVERAGE_HELD_EMAIL_STATUSES = ["pending", "leased", "sent", "failed", "unknown", "skipped"] as const;
export const coverageHeldEmailStatusSchema = z.enum(COVERAGE_HELD_EMAIL_STATUSES);
export type CoverageHeldEmailStatus = z.infer<typeof coverageHeldEmailStatusSchema>;

export const COVERAGE_HELD_EMAIL_SKIP_REASONS = [
  "already_sent", "withdrawn", "closed", "no_longer_held", "suspended", "erased", "paused", "notify_new_ask_off", "no_email",
] as const;
export const coverageHeldEmailSkipReasonSchema = z.enum(COVERAGE_HELD_EMAIL_SKIP_REASONS);
export type CoverageHeldEmailSkipReason = z.infer<typeof coverageHeldEmailSkipReasonSchema>;

/** One initial attempt plus one bounded retry; the request's single outbox row is the only dedupe. */
export const COVERAGE_HELD_EMAIL_MAX_ATTEMPTS = 2;
export const COVERAGE_HELD_EMAIL_RETRY_DELAY_MS = 5 * 60_000;
export const COVERAGE_HELD_EMAIL_MAX_RETRY_DELAY_MS = 60 * 60_000;
export const COVERAGE_HELD_EMAIL_LEASE_MS = 2 * 60_000;
export const COVERAGE_HELD_EMAIL_BATCH = 25;
export const COVERAGE_HELD_EMAIL_PATH = "/requests";

/** The one direct link: the signed-in /requests page where the seeker adds credit (never tokenized). */
export function coverageHeldEmailLink(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${COVERAGE_HELD_EMAIL_PATH}`;
}

export const coverageHeldEmailMessageSchema = z.strictObject({
  subject: z.string().min(1).max(200),
  text: z.string().min(1).max(2_000),
});
export type CoverageHeldEmailMessage = z.infer<typeof coverageHeldEmailMessageSchema>;

/**
 * Subject and body from the D-047 words: a verified employee at the company can see referral requests now, add a
 * credit to send yours, and nothing is charged until the request is sent. The link is the only URL and nothing
 * else is personal.
 */
export function coverageHeldEmailMessage(input: { origin: string; company: string; levelCost?: boolean }): CoverageHeldEmailMessage {
  const add = addCreditPhrase(input.levelCost === true);
  const company = input.company.trim();
  return coverageHeldEmailMessageSchema.parse({
    subject: `${add} to send your referral request`,
    text: [
      `A verified employee at ${company} can see referral requests now. ${add} to send yours.`,
      "Nothing is charged until your referral request is sent.",
      "",
      "Open your referral requests:",
      coverageHeldEmailLink(input.origin),
    ].join("\n"),
  });
}

export const coverageHeldEmailStateSchema = z.strictObject({
  status: z.string().min(1).max(64),
  waitingForCoverage: z.boolean(),
  /** referralRequests.coverageHeldAt is set: the request is held for credit right now. */
  held: z.boolean(),
  /** referralRequests.jobSeekerId is the outbox recipient: the obligation belongs to this seeker's request. */
  recipientIsSeeker: z.boolean(),
  withdrawn: z.boolean(),
  closed: z.boolean(),
  alreadySent: z.boolean(),
  suspended: z.boolean(),
  erased: z.boolean(),
  paused: z.boolean(),
  /** profiles.notifyNewAsk: the recipient's email switch, default on. */
  notifyNewAsk: z.boolean(),
  hasEmail: z.boolean(),
  samePersonEmailedToday: z.boolean(),
});
export type CoverageHeldEmailState = z.infer<typeof coverageHeldEmailStateSchema>;

export const coverageHeldEmailDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("send") }),
  z.strictObject({ action: z.literal("skip"), reason: coverageHeldEmailSkipReasonSchema }),
  z.strictObject({ action: z.literal("defer"), reason: z.literal("daily_cap") }),
]);
export type CoverageHeldEmailDecision = z.infer<typeof coverageHeldEmailDecisionSchema>;

/** Pure send/skip/defer decision; a person's second pending-action email on one UTC day waits for the next UTC day. */
export function decideCoverageHeldEmail(input: CoverageHeldEmailState): CoverageHeldEmailDecision {
  const state = coverageHeldEmailStateSchema.parse(input);
  if (state.alreadySent) return { action: "skip", reason: "already_sent" };
  if (state.withdrawn) return { action: "skip", reason: "withdrawn" };
  if (state.closed) return { action: "skip", reason: "closed" };
  if (!state.recipientIsSeeker || state.status !== "pending" || !state.waitingForCoverage || !state.held) {
    return { action: "skip", reason: "no_longer_held" };
  }
  if (state.suspended) return { action: "skip", reason: "suspended" };
  if (state.erased) return { action: "skip", reason: "erased" };
  if (state.paused) return { action: "skip", reason: "paused" };
  if (!state.notifyNewAsk) return { action: "skip", reason: "notify_new_ask_off" };
  if (!state.hasEmail) return { action: "skip", reason: "no_email" };
  if (state.samePersonEmailedToday) return { action: "defer", reason: "daily_cap" };
  return { action: "send" };
}

/** The UTC day containing `now` and the start of the next UTC day (for the D-060 daily cap deferral). */
export function coverageHeldEmailDay(now: Date): { dayStart: Date; nextDay: Date } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { dayStart: new Date(start), nextDay: new Date(start + 86_400_000) };
}

/** Bounded backoff for a failed or uncertain provider delivery. */
export function coverageHeldEmailRetryAt(now: Date, attemptCount: number): Date {
  const delay = Math.min(COVERAGE_HELD_EMAIL_MAX_RETRY_DELAY_MS, COVERAGE_HELD_EMAIL_RETRY_DELAY_MS * Math.max(1, Math.trunc(attemptCount)));
  return new Date(now.getTime() + delay);
}
