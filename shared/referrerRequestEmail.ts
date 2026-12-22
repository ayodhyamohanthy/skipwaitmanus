// NOTIFY-referrer-request (D-1115): the email that tells a verified referrer a referral request is waiting for
// them. Pure: the copy, the one link, and the decision, so the rule is testable without a database or a provider.
//
// Why it exists: until this, the write path made an in-app row and a web push and nothing else (db.ts:4521-4522,
// poolNudges.ts:62-110), and web push needs a subscription a newly verified referrer does not have. Nothing on the
// site promised a notification, so no test could fail and nobody noticed. The seven-day answer goal is impossible
// without it: a verifier has no reason to come back, and every request sits in a queue nobody is told about.
//
// What the copy may promise, and nothing more: the request is hidden until the referrer accepts, it is never paid,
// the employer's own process decides, and referring is free.
import { z } from "zod";

export const REFERRER_REQUEST_EMAIL_STATUSES = ["pending", "leased", "sent", "failed", "unknown", "skipped"] as const;
export const referrerRequestEmailStatusSchema = z.enum(REFERRER_REQUEST_EMAIL_STATUSES);
export type ReferrerRequestEmailStatus = z.infer<typeof referrerRequestEmailStatusSchema>;

export const REFERRER_REQUEST_EMAIL_SKIP_REASONS = [
  "already_sent", "not_visible", "closed", "withdrawn", "no_longer_the_referrer", "paused", "suspended", "erased", "no_email",
] as const;
export const referrerRequestEmailSkipReasonSchema = z.enum(REFERRER_REQUEST_EMAIL_SKIP_REASONS);
export type ReferrerRequestEmailSkipReason = z.infer<typeof referrerRequestEmailSkipReasonSchema>;

/** One initial attempt plus one bounded retry; the request's single outbox row is the only dedupe. */
export const REFERRER_REQUEST_EMAIL_MAX_ATTEMPTS = 2;
export const REFERRER_REQUEST_EMAIL_RETRY_DELAY_MS = 5 * 60_000;
export const REFERRER_REQUEST_EMAIL_MAX_RETRY_DELAY_MS = 60 * 60_000;
export const REFERRER_REQUEST_EMAIL_LEASE_MS = 2 * 60_000;
export const REFERRER_REQUEST_EMAIL_BATCH = 25;
export const REFERRER_REQUEST_EMAIL_PATH = "/referrer";

export const REFERRER_REQUEST_EMAIL_SUBJECT = "A referral request is waiting for you";

/** The one direct link: the signed-in referrer page, never a tokenized URL. */
export function referrerRequestEmailLink(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${REFERRER_REQUEST_EMAIL_PATH}`;
}

export const referrerRequestEmailMessageSchema = z.strictObject({
  subject: z.literal(REFERRER_REQUEST_EMAIL_SUBJECT),
  text: z.string().min(1).max(2_000),
});
export type ReferrerRequestEmailMessage = z.infer<typeof referrerRequestEmailMessageSchema>;

/**
 * Subject and body. It names the role and the company, because that is what the referrer decides on, and says
 * nothing about the candidate: the request stays hidden until they accept.
 */
export function referrerRequestEmailMessage(input: { origin: string; role: string | null; company: string }): ReferrerRequestEmailMessage {
  const role = (input.role ?? "").trim();
  const opening = role ? `A candidate has asked for a referral to ${role} at ${input.company}.` : `A candidate has asked for a referral at ${input.company}.`;
  return referrerRequestEmailMessageSchema.parse({
    subject: REFERRER_REQUEST_EMAIL_SUBJECT,
    text: [
      opening,
      "You will see their name and resume only if you accept.",
      "Referrals are free for you: nobody pays you for one, and the employer's own hiring process decides what happens next.",
      "",
      "Open your referrer page to accept or pass:",
      referrerRequestEmailLink(input.origin),
    ].join("\n"),
  });
}

export const referrerRequestEmailStateSchema = z.strictObject({
  status: z.string().min(1).max(64),
  /** The request is still open and still routed to this referrer, so there is something to act on. */
  waitingForThisReferrer: z.boolean(),
  withdrawn: z.boolean(),
  closed: z.boolean(),
  alreadySent: z.boolean(),
  paused: z.boolean(),
  suspended: z.boolean(),
  erased: z.boolean(),
  hasEmail: z.boolean(),
});
export type ReferrerRequestEmailState = z.infer<typeof referrerRequestEmailStateSchema>;

export const referrerRequestEmailDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("send") }),
  z.strictObject({ action: z.literal("skip"), reason: referrerRequestEmailSkipReasonSchema }),
]);
export type ReferrerRequestEmailDecision = z.infer<typeof referrerRequestEmailDecisionSchema>;

/**
 * The rule, in one place. Order matters only for the reason it reports; every skip is a skip.
 * One email per request is enforced by the outbox's unique requestId, not by this function, so a rerun of the same
 * request can never send twice even if it reaches here twice.
 */
export function decideReferrerRequestEmail(state: ReferrerRequestEmailState): ReferrerRequestEmailDecision {
  if (state.alreadySent) return { action: "skip", reason: "already_sent" };
  if (state.withdrawn) return { action: "skip", reason: "withdrawn" };
  if (state.closed) return { action: "skip", reason: "closed" };
  if (!state.waitingForThisReferrer) return { action: "skip", reason: "no_longer_the_referrer" };
  if (state.erased) return { action: "skip", reason: "erased" };
  if (state.suspended) return { action: "skip", reason: "suspended" };
  if (state.paused) return { action: "skip", reason: "paused" };
  if (!state.hasEmail) return { action: "skip", reason: "no_email" };
  return { action: "send" };
}
