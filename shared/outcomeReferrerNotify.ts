import { z } from "zod";
import { referralOutcomeValueSchema } from "./referralOutcomes";

/** The one in-app notification kind and category written when a seeker shares an outcome with their referrer. */
export const OUTCOME_REFERRER_NOTIFY_KIND = "outcome_update";
export const OUTCOME_REFERRER_NOTIFY_CATEGORY = "referral" as const;
/** Only a real outcome reaches the referrer; "referred" and "no_news" never notify. */
export const OUTCOME_REFERRER_NOTIFY_VALUES = ["interview", "offer", "hired"] as const;
export type OutcomeReferrerNotifyValue = (typeof OUTCOME_REFERRER_NOTIFY_VALUES)[number];
/** The existing referrer inbox lists the shared outcome in the conversation. */
export const OUTCOME_REFERRER_NOTIFY_PATH = "/inbox";
/** D-060: at most one such email per person per UTC day; in-app notices stay one per event. */
export const OUTCOME_REFERRER_NOTIFY_MAX_EMAILS_PER_UTC_DAY = 1;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const signedIdSchema = z.number().int().min(1).max(2147483647);
const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const notifyValueSchema = z.enum(OUTCOME_REFERRER_NOTIFY_VALUES);

/** The stored seeker outcome report a notification may come from. Private fields never enter the copy. */
export const outcomeReferrerNotifyReportSchema = z.strictObject({
  id: signedIdSchema,
  requestId: signedIdSchema,
  acceptEventId: signedIdSchema,
  reporterPersonId: signedIdSchema,
  actorUserId: signedIdSchema,
  reporterRole: z.enum(["seeker", "referrer"]),
  revision: signedIdSchema,
  value: referralOutcomeValueSchema.nullable(),
  shareWithPartner: z.boolean(),
  reportedAt: utcTimestampSchema,
});
export type OutcomeReferrerNotifyReport = z.infer<typeof outcomeReferrerNotifyReportSchema>;

export const outcomeReferrerNotifyCopySchema = z.object({
  eventKey: z.string().min(1).max(120),
  value: notifyValueSchema,
  eventDate: z.string().regex(/^[1-9]\d? (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/),
  title: z.string().min(1).max(180),
  body: z.string().min(1).max(2000),
  emailSubject: z.string().min(1).max(180),
  emailLead: z.string().min(1).max(300),
});
export type OutcomeReferrerNotifyCopy = z.infer<typeof outcomeReferrerNotifyCopySchema>;

export const outcomeReferrerNotifyDecisionSchema = z.discriminatedUnion("notify", [
  z.strictObject({ notify: z.literal(false), reason: z.enum(["referrer_reported", "no_outcome", "consent_withheld"]) }),
  outcomeReferrerNotifyCopySchema.extend({ notify: z.literal(true) }),
]);
export type OutcomeReferrerNotifyDecision = z.infer<typeof outcomeReferrerNotifyDecisionSchema>;

/** One stable key per referral acceptance epoch and outcome value, so a replay or edit never notifies twice. */
export function outcomeReferrerNotifyEventKey(input: { requestId: number; acceptEventId: number; value: string }): string {
  const parsed = z.strictObject({ requestId: signedIdSchema, acceptEventId: signedIdSchema, value: notifyValueSchema }).parse(input);
  return `outcome-update:${parsed.requestId}:${parsed.acceptEventId}:${parsed.value}`;
}

/** "12 Dec" formatted from the exact stored UTC timestamp; never depends on the server locale. */
export function formatOutcomeReferrerNotifyDate(reportedAt: string): string {
  const parsed = utcTimestampSchema.parse(reportedAt);
  const date = new Date(parsed);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

const OUTCOME_WORD: Record<OutcomeReferrerNotifyValue, string> = {
  interview: "an interview",
  offer: "an offer",
  hired: "hired",
};

/** Pure decision: only the seeker, only with explicit sharing consent, only for interview/offer/hired. */
export function decideOutcomeReferrerNotification(input: OutcomeReferrerNotifyReport): OutcomeReferrerNotifyDecision {
  const report = outcomeReferrerNotifyReportSchema.parse(input);
  if (report.reporterRole !== "seeker") return { notify: false, reason: "referrer_reported" };
  if (report.value === null || !(OUTCOME_REFERRER_NOTIFY_VALUES as readonly string[]).includes(report.value)) {
    return { notify: false, reason: "no_outcome" };
  }
  if (!report.shareWithPartner) return { notify: false, reason: "consent_withheld" };
  const value = report.value as OutcomeReferrerNotifyValue;
  const eventKey = outcomeReferrerNotifyEventKey({ requestId: report.requestId, acceptEventId: report.acceptEventId, value });
  const eventDate = formatOutcomeReferrerNotifyDate(report.reportedAt);
  const outcomeWord = OUTCOME_WORD[value];
  const headline = `Your referral got ${outcomeWord} on ${eventDate}.`;
  const title = `Your referral got ${outcomeWord}`;
  const body = `${headline} You received this because the person you referred chose to share it with you. It stays private to you. Open your referrals to see the update.`;
  return outcomeReferrerNotifyDecisionSchema.parse({
    notify: true, eventKey, value, eventDate, title, body, emailSubject: title, emailLead: headline,
  });
}

function publicOrigin(value: string): string {
  const parsed = z.string().url().parse(value);
  const url = new URL(parsed);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("outcome_notify_origin_protocol");
  if (url.username || url.password) throw new Error("outcome_notify_origin_credentials");
  return parsed.replace(/\/+$/, "");
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);

/** Plain-text email body: the event and date, the existing referrer inbox link, and the privacy line. */
export function outcomeReferrerNotifyEmailText(copyInput: OutcomeReferrerNotifyCopy, origin: string): string {
  const copy = outcomeReferrerNotifyCopySchema.parse(copyInput);
  const base = publicOrigin(origin);
  return `${copy.emailLead}\n\nOpen your referrals: ${base}${OUTCOME_REFERRER_NOTIFY_PATH}\n\n`
    + "You received this because the person you referred chose to share it with you. It stays private to you.";
}

/** Minimal HTML email: no seeker name, no extra data, escaped link. */
export function outcomeReferrerNotifyEmailHtml(copyInput: OutcomeReferrerNotifyCopy, origin: string): string {
  const copy = outcomeReferrerNotifyCopySchema.parse(copyInput);
  const base = publicOrigin(origin);
  const href = `${base}${OUTCOME_REFERRER_NOTIFY_PATH}`;
  return `<p>${escapeHtml(copy.emailLead)}</p>`
    + "<p>You received this because the person you referred chose to share it with you. It stays private to you.</p>"
    + `<p><a href="${escapeHtml(href)}">Open your referrals</a></p>`;
}
