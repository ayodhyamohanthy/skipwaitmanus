// VOUCH-contracts (D-572, packet docs/plans/VOUCH-evidence.md): pure shared contracts for the
// referrer evidence view. The switch is on since VOUCH-evidence (false is the one-line rollback);
// the copy is closed and honest (no score, rank,
// employment claim or promise); the brief and evidence shapes are strict; the intro-call helper
// only drafts an editable message for the next two business days in the sender's time zone.
import { z } from "zod";
import { MAX_ASK_WORK_ITEMS, askWorkItemSchema } from "./askWorkItems";
import { isCorporateEmailDomain } from "./const";

/** One switch gates all four evidence pieces; true since VOUCH-evidence, false is the one-line rollback (D-572). */
export const VOUCH_EVIDENCE_ENABLED = true;

export const VOUCH_MAX_VERIFIED_EMPLOYERS = 5;
export const VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST = 3;
export const VOUCH_AI_BRIEF_MAX_MATCHED = 3;
export const VOUCH_AI_BRIEF_MAX_GAPS = 4;
export const VOUCH_AI_BRIEF_REQUIREMENT_MAX = 160;
export const VOUCH_AI_BRIEF_EVIDENCE_MAX = 240;
export const VOUCH_AI_BRIEF_GAP_MAX = 160;
export const VOUCH_AI_BRIEF_INPUT_MAX_CHARS = 12000;
export const VOUCH_AI_BRIEF_MAX_TOKENS = 700;
export const VOUCH_AI_BRIEF_TIMEOUT_MS = 12000;
export const VOUCH_EMPLOYER_NAME_MAX = 160;
export const VOUCH_EMAIL_DOMAIN_MAX = 255;
export const VOUCH_VERIFICATION_CODE_TTL_MINUTES = 10;
export const VOUCH_VERIFICATION_MAX_ATTEMPTS = 5;
export const VOUCH_VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;
export const VOUCH_VERIFICATION_MAX_RESENDS_PER_DAY = 3;
export const VOUCH_INTRO_CALL_MINUTES = 15;

/** Exact honest copy (D-572, D-153): an email code proves control of an address, never employment. */
export const VOUCH_PAST_EMPLOYER_NOTE = "SkipWait confirmed control of an email address at this domain on this date. It does not confirm a job title, dates or current employment.";
export const VOUCH_AI_CONSENT_LABEL = "Include an AI summary of my resume for this role";
export const VOUCH_AI_CONSENT_NOTE = "Off by default. The summary is written by an AI model from your resume and the job post and can be wrong. Your resume stays locked until you accept.";
export const VOUCH_AI_BRIEF_TITLE = "AI summary";
export const VOUCH_AI_BRIEF_NOTE = "Written by an AI model from the resume and job post. It can be wrong. The resume itself stays locked until you accept.";
export const VOUCH_AI_BRIEF_UNAVAILABLE = "Not available right now.";
export const INTRO_CALL_BUTTON_LABEL = "Suggest a 15-min call";
export const INTRO_CALL_BUTTON_NOTE = "Fills the message box. Nothing is sent until you press Send.";

export const VOUCH_EMPLOYERS_PATH = "/api/seeker/verified-employers";
export const VOUCH_EMPLOYER_CODE_PATH = `${VOUCH_EMPLOYERS_PATH}/code`;
export const VOUCH_EMPLOYER_VERIFY_PATH = `${VOUCH_EMPLOYERS_PATH}/verify`;

const signedId = z.number().int().min(1).max(2147483647);
function assertSignedId(value: number): number {
  const parsed = signedId.safeParse(value);
  if (!parsed.success) throw new Error("vouch_invalid_id");
  return parsed.data;
}

/** The one evidence read endpoint for a request (D-572 §3.6). */
export const vouchEvidencePath = (requestId: number): string => `/api/company-referrals/${assertSignedId(requestId)}/evidence`;
/** One verified employer row (list/delete). */
export const vouchEmployerPath = (employerId: number): string => `${VOUCH_EMPLOYERS_PATH}/${assertSignedId(employerId)}`;

const CONTROL_OR_MARKUP = /[\u0000-\u001F\u007F-\u009F<>]/;

/** A plain company name: trimmed, bounded, never markup or control characters. */
export const vouchEmployerNameSchema = z.string()
  .transform(value => value.trim())
  .pipe(z.string().min(1).max(VOUCH_EMPLOYER_NAME_MAX)
    .refine(value => !CONTROL_OR_MARKUP.test(value), "Use plain text without markup or control characters"));

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const normalizeDomain = (value: string): string => value.trim().toLowerCase().replace(/\.$/, "");

/** A corporate domain: normalized, valid labels, a letter TLD and not a consumer mailbox provider. */
export function isValidEmployerDomain(value: string): boolean {
  const host = normalizeDomain(value);
  if (!host || host.length > VOUCH_EMAIL_DOMAIN_MAX) return false;
  if (!isCorporateEmailDomain(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every(label => DOMAIN_LABEL.test(label))) return false;
  return /^[a-z]{2,}$/.test(labels[labels.length - 1] ?? "");
}

export const vouchEmployerDomainSchema = z.string()
  .transform(normalizeDomain)
  .pipe(z.string().min(1).max(VOUCH_EMAIL_DOMAIN_MAX)
    .refine(isValidEmployerDomain, "Use a work email domain, not a personal email domain"));

const EMAIL_SHAPE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** A work email at a corporate domain: trimmed, lowercased, bounded, never a consumer mailbox. */
export const vouchWorkEmailSchema = z.string()
  .transform(value => value.trim().toLowerCase())
  .pipe(z.string().min(3).max(320).refine(value => {
    if (!EMAIL_SHAPE.test(value)) return false;
    const at = value.lastIndexOf("@");
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    return local.length <= 64 && isValidEmployerDomain(domain);
  }, "Use your work email at this employer"));

const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");

/** What a referrer sees for one verified past employer: company, domain and the verification date only. */
export const vouchPastEmployerSchema = z.strictObject({
  companyName: vouchEmployerNameSchema,
  emailDomain: vouchEmployerDomainSchema,
  verifiedAt: utcTimestampSchema,
});
export type VouchPastEmployer = z.infer<typeof vouchPastEmployerSchema>;

const vouchAiBriefMatchedSchema = z.strictObject({
  requirement: z.string().trim().min(1).max(VOUCH_AI_BRIEF_REQUIREMENT_MAX),
  evidence: z.string().trim().min(1).max(VOUCH_AI_BRIEF_EVIDENCE_MAX),
});

/** Strict AI brief: bounded matched items and gaps, at least one item, no unknown keys or score. */
export const vouchAiBriefSchema = z.strictObject({
  matched: z.array(vouchAiBriefMatchedSchema).max(VOUCH_AI_BRIEF_MAX_MATCHED),
  gaps: z.array(z.string().trim().min(1).max(VOUCH_AI_BRIEF_GAP_MAX)).max(VOUCH_AI_BRIEF_MAX_GAPS),
}).refine(value => value.matched.length + value.gaps.length >= 1, "At least one matched item or gap is required");
export type VouchAiBrief = z.infer<typeof vouchAiBriefSchema>;

export const VOUCH_AI_BRIEF_STATES = ["not_requested", "pending", "ready", "unavailable"] as const;
export type VouchAiBriefState = (typeof VOUCH_AI_BRIEF_STATES)[number];

/** Only a ready brief carries the validated JSON; every other state is a closed empty shape. */
export const vouchAiBriefViewSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("not_requested") }),
  z.strictObject({ state: z.literal("pending") }),
  z.strictObject({ state: z.literal("ready"), brief: vouchAiBriefSchema }),
  z.strictObject({ state: z.literal("unavailable") }),
]);
export type VouchAiBriefView = z.infer<typeof vouchAiBriefViewSchema>;

/** The one evidence read response (D-572 §3.6): snapshot pinned work, snapshotted past employers, brief. */
export const vouchEvidenceResponseSchema = z.strictObject({
  requestId: signedId,
  pinnedWork: z.array(askWorkItemSchema).max(MAX_ASK_WORK_ITEMS),
  pastEmployers: z.array(vouchPastEmployerSchema).max(VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST),
  aiBrief: vouchAiBriefViewSchema,
});
export type VouchEvidenceResponse = z.infer<typeof vouchEvidenceResponseSchema>;

export type IntroCallSlot = {
  /** Local calendar date in the sender's time zone, YYYY-MM-DD. */
  date: string;
  weekday: string;
  day: string;
  month: string;
  /** Local start time, HH:MM. */
  time: string;
  timeZone: string;
};
export type IntroCallDraft = { slots: [IntroCallSlot, IntroCallSlot]; message: string };

const INTRO_CALL_TIMES = ["10:00", "15:00"] as const;
const INTRO_CALL_OPENING = "Would a 15-minute intro call help?";
const INTRO_CALL_CLOSING = "I'll send a meeting link when you pick one.";

function localDateParts(now: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? Number.NaN);
  const year = get("year"), month = get("month"), day = get("day");
  if (![year, month, day].every(Number.isInteger)) throw new Error("vouch_intro_call_invalid_date");
  return { year, month, day };
}

function formatLocalDate(utcDate: Date, locale: string): { weekday: string; day: string; month: string } {
  const parts = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).formatToParts(utcDate);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return { weekday: get("weekday"), day: get("day"), month: get("month") };
}

/** Two 15-minute windows on the next two business days (Mon-Fri) in the sender's time zone. */
export function introCallSlots(now: Date, locale: string, timeZone: string): [IntroCallSlot, IntroCallSlot] {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error("vouch_intro_call_invalid_date");
  // Validate the time zone up front; an invalid zone is a caller bug, never a silent UTC fallback.
  new Intl.DateTimeFormat("en-US", { timeZone }).format(now);
  let resolvedLocale = locale;
  try { new Intl.DateTimeFormat(locale); } catch { resolvedLocale = "en-US"; }
  const start = localDateParts(now, timeZone);
  const cursor = new Date(Date.UTC(start.year, start.month - 1, start.day));
  const slots: IntroCallSlot[] = [];
  while (slots.length < 2) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const weekdayIndex = cursor.getUTCDay();
    if (weekdayIndex === 0 || weekdayIndex === 6) continue;
    const { weekday, day, month } = formatLocalDate(cursor, resolvedLocale);
    const date = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}-${String(cursor.getUTCDate()).padStart(2, "0")}`;
    slots.push({ date, weekday, day, month, time: INTRO_CALL_TIMES[slots.length] ?? "10:00", timeZone });
  }
  return [slots[0]!, slots[1]!];
}

/** The editable message the "Suggest a 15-min call" button fills into the message box; never sent. */
export function suggestIntroCallDraft(now: Date, locale: string, timeZone: string): IntroCallDraft {
  const slots = introCallSlots(now, locale, timeZone);
  const label = (slot: IntroCallSlot) => `${slot.weekday} ${slot.day} ${slot.month}, ${slot.time}`;
  const message = `${INTRO_CALL_OPENING} I can do ${label(slots[0])} or ${label(slots[1])} (${timeZone}). ${INTRO_CALL_CLOSING}`;
  return { slots, message };
}
