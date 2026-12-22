// NO-SHOW-ban (owner, 23 Dec 2026, phonemsg-01MAG24NGGRGN6KDBN63SB130S): a job seeker
// who is referred and then does not turn up to calls, because the referral came easily,
// is suspended while the report is checked and permanently banned - name, email and
// mobile recorded - when the report holds. "Do everything which makes everyone to take
// the platform seriously" / "Because there will be consequences on account suspension".
//
// The ladder runs both ways: a referrer who agrees a call and stands up a seeker is
// reported and suspended by exactly the same rules.
//
// The trust anchor, so a ban cannot be a grudge weapon: a no-show can only be reported
// against a call the reported person themselves confirmed in the product, once that
// call's start time has passed, inside the report window. The platform then holds the
// call's own facts (who proposed it, when it was confirmed, who said they attended) and
// copies the request thread as evidence at filing time. A report on a call the other
// side has already said they attended does not suspend anyone by itself; it goes to
// review with both statements on file.
//
// Pure functions only. db.ts owns the queries, safetyRoutes.ts the transport, and
// shared/noShowPolicy.test.ts proves every rule below.

import { createHash } from "node:crypto";

/** The reason string a no-show report is filed under (D-153: names the actual action). */
export const NO_SHOW_REASON = "Did not turn up to an agreed call";

/** Minutes after a call's start time before "did not turn up" is a fact rather than an early report. */
export const NO_SHOW_GRACE_MINUTES = 15;
/** How long after the call a no-show report may be filed. */
export const NO_SHOW_REPORT_WINDOW_DAYS = 14;
/** The first review is due within this window; the suspended person is told this number. */
export const NO_SHOW_REVIEW_HOURS = 48;
/** A provisional hold with no decision lapses after this long: nobody stays suspended by silence. */
export const PROVISIONAL_HOLD_LAPSE_DAYS = 7;
/** The appeal window on the enforcement decision (D-490 B9 keeps 14 days). */
export const NO_SHOW_APPEAL_DAYS = 14;
/** False reports are counted inside a rolling window of this many days. */
export const REPORTER_STRIKE_WINDOW_DAYS = 90;
/** This many overturned reports inside the window suspends the reporter. */
export const REPORTER_STRIKES_TO_SUSPEND = 2;
/** This many overturned reports inside the window bans the reporter. */
export const REPORTER_STRIKES_TO_BAN = 3;

export type CallStatus = "proposed" | "confirmed" | "declined" | "cancelled";
export type Attendance = "pending" | "attended" | "missed";

export type NoShowCall = {
  id: number;
  referralRequestId: number;
  status: CallStatus;
  startsAt: Date;
  proposedByUserId: number;
  seekerId: number;
  referrerId: number;
  seekerAttendance: Attendance;
  referrerAttendance: Attendance;
};

/** The request statuses in which a call can be agreed (an ask that was accepted). */
export const ACCEPTED_REQUEST_STATUSES = ["approved", "intro_made", "interview", "offer", "closed"] as const;

export type NoShowReportInput = {
  reporterUserId: number;
  requestStatus: string;
  call: NoShowCall | null;
  /** The reporter states they attended or waited for the call. */
  reporterWasThere: boolean;
  /** This reporter already filed a no-show report for this same call. */
  alreadyReportedByReporter: boolean;
  now: Date;
};

export type NoShowEligibility = { eligible: true; reportedUserId: number; otherPartyAttended: boolean } | { eligible: false; reason: string };

const DAY_MS = 86_400_000;

/**
 * Whether this no-show report may be filed at all. Every refusal is a sentence the
 * person can act on, never "invalid request".
 */
export function noShowEligibility(input: NoShowReportInput): NoShowEligibility {
  const { reporterUserId, requestStatus, call, reporterWasThere, alreadyReportedByReporter, now } = input;
  if (!(ACCEPTED_REQUEST_STATUSES as readonly string[]).includes(requestStatus)) {
    return { eligible: false, reason: "A no-show can only be reported after someone accepted the referral." };
  }
  if (!call) return { eligible: false, reason: "Agree a call with them first. A no-show is reported against a call you both confirmed." };
  if (call.status === "declined" || call.status === "cancelled") {
    return { eligible: false, reason: "That call was declined or cancelled, so nobody was expected to turn up." };
  }
  if (call.status !== "confirmed") {
    return { eligible: false, reason: "That call has not been confirmed by both sides yet." };
  }
  if (reporterUserId !== call.seekerId && reporterUserId !== call.referrerId) {
    return { eligible: false, reason: "You can only report a call you were part of." };
  }
  if (!reporterWasThere) {
    return { eligible: false, reason: "A no-show report is for the person who turned up and waited. Say that you were there." };
  }
  if (now.getTime() < call.startsAt.getTime() + NO_SHOW_GRACE_MINUTES * 60_000) {
    return { eligible: false, reason: `You can report a no-show ${NO_SHOW_GRACE_MINUTES} minutes after the call was due to start.` };
  }
  if (now.getTime() > call.startsAt.getTime() + NO_SHOW_REPORT_WINDOW_DAYS * DAY_MS) {
    return { eligible: false, reason: `A no-show has to be reported within ${NO_SHOW_REPORT_WINDOW_DAYS} days of the call.` };
  }
  if (alreadyReportedByReporter) return { eligible: false, reason: "You have already reported this call." };
  const reportedUserId = reporterUserId === call.seekerId ? call.referrerId : call.seekerId;
  const otherAttendance = reporterUserId === call.seekerId ? call.referrerAttendance : call.seekerAttendance;
  return { eligible: true, reportedUserId, otherPartyAttended: otherAttendance === "attended" };
}

/**
 * What happens to the reported account the moment the report is filed. The owner's rule is
 * an immediate suspension while the report is looked at; the one exception is a call the
 * other side has already said they attended, where the platform holds two statements and
 * suspends nobody until a reviewer decides.
 */
export function actionOnFiledReport(eligibility: { otherPartyAttended: boolean }): "provisional_suspension" | "review_only" {
  return eligibility.otherPartyAttended ? "review_only" : "provisional_suspension";
}

export type ReviewOutcome = "upheld" | "overturned";

/** The reviewer's decision, in product terms. */
export type LadderEffect = {
  account: "permanent_ban" | "restore";
  /** Record the reported person's email and mobile as blocked identities. */
  blockIdentities: boolean;
  /** Count this overturned report against the reporter. */
  reporterStrike: boolean;
  /** The enforcement decision kind written to moderationDecisions. */
  decisionKind: "ban" | "warning";
};

export function ladderEffect(outcome: ReviewOutcome): LadderEffect {
  return outcome === "upheld"
    ? { account: "permanent_ban", blockIdentities: true, reporterStrike: false, decisionKind: "ban" }
    : { account: "restore", blockIdentities: false, reporterStrike: true, decisionKind: "warning" };
}

export type ReporterConsequence = "none" | "warning" | "suspension" | "ban";

/**
 * What a person who files reports that do not hold faces. Reporting is not free, and it is
 * not a ban either: the first overturned report is a warning, the second suspends the
 * reporter's own account while it is checked, the third bans it.
 */
export function reporterConsequence(overturnedReportsInWindow: number): ReporterConsequence {
  if (overturnedReportsInWindow >= REPORTER_STRIKES_TO_BAN) return "ban";
  if (overturnedReportsInWindow >= REPORTER_STRIKES_TO_SUSPEND) return "suspension";
  if (overturnedReportsInWindow >= 1) return "warning";
  return "none";
}

/** A provisional hold nobody reviewed lapses, so silence is never a punishment. */
export function provisionalHoldLapsed(holdStartedAt: Date, now: Date): boolean {
  return now.getTime() - holdStartedAt.getTime() >= PROVISIONAL_HOLD_LAPSE_DAYS * DAY_MS;
}

export function reviewDueAt(now: Date): Date {
  return new Date(now.getTime() + NO_SHOW_REVIEW_HOURS * 3_600_000);
}

export function appealDeadlineAt(now: Date): Date {
  return new Date(now.getTime() + NO_SHOW_APPEAL_DAYS * DAY_MS);
}

/** A call may be proposed by either side while the request is live; it becomes a fact when the other side confirms. */
export function canProposeCall(input: { requestStatus: string; proposedStartsAt: Date; now: Date; isParticipant: boolean }): NoShowEligibility {
  if (!input.isParticipant) return { eligible: false, reason: "You can only propose a call on your own referral." };
  if (!(ACCEPTED_REQUEST_STATUSES as readonly string[]).includes(input.requestStatus)) {
    return { eligible: false, reason: "A call can be agreed once the referral is accepted." };
  }
  if (input.proposedStartsAt.getTime() <= input.now.getTime()) {
    return { eligible: false, reason: "Pick a time in the future." };
  }
  return { eligible: true, reportedUserId: 0, otherPartyAttended: false };
}

// ---------------------------------------------------------------------------
// Identity keys: what a ban is enforced on.
//
// Email and mobile are the keys, because they are the two things a new sign-up has to
// present and the two the owner named. Both are normalised before hashing so a ban holds
// across "+91 72072 34883", "7207234883" and "+917207234883". Names are recorded for the
// reviewer, never used as a key on their own: people share names, and a ban that fires on
// a name alone punishes strangers. A person who returns with a brand-new email and a
// brand-new number is caught by the next report, by a work-email verification that links
// back to a banned canonical person, or by review - that limit is stated to the owner
// rather than papered over.
// ---------------------------------------------------------------------------

export function normalizeEmail(raw: string): string | null {
  const value = raw.trim().normalize("NFC").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) || value.length > 320) return null;
  return value;
}

/** Digits only, with a country code: "+91 72072 34883" and "7207234883" both become "917207234883". */
export function normalizePhone(raw: string, defaultCountryCode = "91"): string | null {
  const cleaned = raw.replace(/[^\d+]/g, "");
  if (!cleaned) return null;
  let digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (!/^\d+$/.test(digits)) return null;
  if (!cleaned.startsWith("+")) digits = digits.length === 10 ? `${defaultCountryCode}${digits}` : digits;
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

export function normalizeName(raw: string): string {
  return raw.trim().normalize("NFC").toLowerCase().replace(/\s+/g, " ").slice(0, 120);
}

/** Hashes a normalised identity so the database never holds the email or number of a banned person in the clear. */
export function identityHash(kind: "email" | "phone", normalizedValue: string, pepper: string): string {
  return createHash("sha256").update(`${kind}:${normalizedValue}:${pepper}`).digest("hex");
}

export type BanIdentityInput = { email?: string | null; phone?: string | null; name?: string | null };
export type BanIdentityKeys = { emailHash: string | null; phoneHash: string | null; nameKey: string | null };

export function banIdentityKeys(input: BanIdentityInput, pepper: string, defaultCountryCode = "91"): BanIdentityKeys {
  const email = input.email ? normalizeEmail(input.email) : null;
  const phone = input.phone ? normalizePhone(input.phone, defaultCountryCode) : null;
  return {
    emailHash: email ? identityHash("email", email, pepper) : null,
    phoneHash: phone ? identityHash("phone", phone, pepper) : null,
    nameKey: input.name && input.name.trim() ? normalizeName(input.name) : null,
  };
}

/** Whether a sign-up may proceed: a matching email or mobile is refused, a matching name alone is not. */
export function signUpBlocked(keys: BanIdentityKeys, banned: { emailHashes: string[]; phoneHashes: string[] }): boolean {
  if (keys.emailHash && banned.emailHashes.includes(keys.emailHash)) return true;
  if (keys.phoneHash && banned.phoneHashes.includes(keys.phoneHash)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Copy (D-153: state the action, the outcome and the cost plainly; promise only what works).
// ---------------------------------------------------------------------------

/** Shown to a seeker before they request a referral. */
export const NO_SHOW_CONSEQUENCE_SEEKER =
  "If you get a referral and miss a call you both agreed, your account is suspended while we check, and banned for good if the report holds. Both sides can report a missed call.";

/** Shown to a referrer before they accept, because the ladder runs both ways. */
export const NO_SHOW_CONSEQUENCE_REFERRER =
  "If you accept and miss a call you both agreed, your account is suspended while we check, and banned for good if the report holds. Seekers can report a missed call too.";

export type SuspensionNoticeInput = {
  role: "seeker" | "referrer";
  otherPartyName: string;
  callStartsAt: Date;
  reviewDueAt: Date;
  appealDeadlineAt: Date;
};

/**
 * What a suspended person is told: the rule, the call it is about, what happens next and by
 * when, and the appeal. No vague "policy violation".
 */
export function suspensionNotice(input: SuspensionNoticeInput): { title: string; body: string } {
  const when = input.callStartsAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const reviewBy = input.reviewDueAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const appealBy = input.appealDeadlineAt.toISOString().slice(0, 10);
  const other = input.otherPartyName.trim() || "the other person";
  return {
    title: "Your account is suspended",
    body:
      `You both agreed a call with ${other} on ${when}, and ${other} reported that you did not turn up. ` +
      `Your account is suspended while we check that, so you cannot request or give referrals until it is decided. ` +
      `We decide by ${reviewBy}. If the report holds, your account is banned permanently and this email and mobile number cannot be used to sign up again. ` +
      `If it does not hold, your account is restored and the report counts against the person who filed it. ` +
      `You can appeal until ${appealBy}.`,
  };
}
