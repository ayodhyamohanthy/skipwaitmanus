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
  "already_sent", "not_visible", "closed", "withdrawn", "no_longer_the_referrer", "paused", "notify_new_ask_off",
  "suspended", "erased", "no_email",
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

/** Where the link lands: the door a referrer can see before they are verified (REFER-door-arrival). */
export const REFERRER_REQUEST_EMAIL_ARRIVAL_PATH = "/refer";

export type ReferrerRequestEmailArrival = {
  /** The company as the email names it, so the door's h1 can read it out loud with no call. */
  company: string;
  requestId: number;
  role: string | null;
  location?: string | null;
  employment?: string | null;
  posted?: string | null;
};

/**
 * The one direct link. It carries the company, the request and the role so the door can show the shape of
 * the request without a single call - and never the candidate's note, name or resume: a URL lands in a mail
 * client, a browser history and whatever the referrer forwards it to (owner, 22 Dec 2026).
 */
export function referrerRequestEmailLink(origin: string, arrival?: ReferrerRequestEmailArrival): string {
  const base = origin.replace(/\/+$/, "");
  if (!arrival) return `${base}${REFERRER_REQUEST_EMAIL_PATH}`;
  const params = new URLSearchParams();
  params.set("company", arrival.company);
  params.set("request", String(arrival.requestId));
  if (arrival.role) params.set("role", arrival.role);
  if (arrival.location) params.set("location", arrival.location);
  if (arrival.employment) params.set("employment", arrival.employment);
  if (arrival.posted) params.set("posted", arrival.posted);
  return `${base}${REFERRER_REQUEST_EMAIL_ARRIVAL_PATH}?${params.toString()}`;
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
export function referrerRequestEmailMessage(input: { origin: string; role: string | null; company: string; requestId?: number; location?: string | null; employment?: string | null; posted?: string | null }): ReferrerRequestEmailMessage {
  const role = (input.role ?? "").trim();
  const arrival: ReferrerRequestEmailArrival | undefined = Number.isSafeInteger(input.requestId)
    ? { company: input.company, requestId: input.requestId as number, role: input.role, location: input.location, employment: input.employment, posted: input.posted }
    : undefined;
  const opening = role ? `A candidate has asked for a referral to ${role} at ${input.company}.` : `A candidate has asked for a referral at ${input.company}.`;
  return referrerRequestEmailMessageSchema.parse({
    subject: REFERRER_REQUEST_EMAIL_SUBJECT,
    text: [
      opening,
      "You will see their name and resume only if you accept.",
      "Referrals are free for you: nobody pays you for one, and the employer's own hiring process decides what happens next.",
      "",
      "Open your referrer page to accept or pass:",
      referrerRequestEmailLink(input.origin, arrival),
      "",
      // SHARE-note (owner, 3 Jan 2027): the ask landing is the one moment sharing pays the referrer, so the
      // email points at the post on their page. The page is the tool; this is the prompt.
      "If you are happy to take more requests, your referrer page has a post you can paste on LinkedIn, X or WhatsApp.",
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
  /** profiles.notifyNewAsk: the referrer's own "Email when a new referral request arrives" switch. */
  notifyNewAsk: z.boolean(),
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
  if (!state.notifyNewAsk) return { action: "skip", reason: "notify_new_ask_off" };
  if (!state.hasEmail) return { action: "skip", reason: "no_email" };
  return { action: "send" };
}
