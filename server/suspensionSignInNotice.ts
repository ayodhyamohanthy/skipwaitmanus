// NO-SHOW-ban (D-1131): what a suspended or banned person is told on the sign-in screen itself.
//
// Owner's rule: "Because there will be consequences on account suspension", and the parent's
// instruction for this build: a suspended person must be told which rule they broke, the call it
// was about and the date they can appeal, on the sign-in screen, not only in an email they may
// never open.
//
// This is only ever read AFTER the person proved they control the account's email (they entered
// the six-digit code), so it discloses nothing to someone who merely knows an address. It amends
// the earlier generic-refusal stance in the OTP paths, which was written before a suspension could
// be caused by a report; the amendment is recorded in D-1131 and is trivially revertible by
// returning the old sentence.
import { desc, eq } from "drizzle-orm";
import { moderationDecisions, referralCalls, safetyReports } from "../../drizzle/schema";
import { getDb } from "../db";
import { NO_SHOW_REASON } from "../../shared/noShowPolicy";

const DAY_MS = 86_400_000;
const format = (value: Date) => value.toISOString().replace("T", " ").slice(0, 16) + " UTC";

export type SuspensionSignInNotice = { kind: "suspension" | "ban"; message: string };

/**
 * The sentence the sign-in screen shows. Null when the account is not under a no-show decision,
 * so callers keep their existing wording for every other kind of refusal.
 */
export async function suspensionSignInNotice(userId: number): Promise<SuspensionSignInNotice | null> {
  const db = await getDb();
  if (!db) return null;
  const decision = (await db.select({ kind: moderationDecisions.kind, reason: moderationDecisions.reason, issuedAt: moderationDecisions.issuedAt, appealDeadlineAt: moderationDecisions.appealDeadlineAt })
    .from(moderationDecisions)
    .where(eq(moderationDecisions.userId, userId))
    .orderBy(desc(moderationDecisions.issuedAt)).limit(1))[0];
  if (!decision || (decision.kind !== "suspension" && decision.kind !== "ban")) return null;

  const report = (await db.select({ callId: safetyReports.callId, createdAt: safetyReports.createdAt })
    .from(safetyReports)
    .where(eq(safetyReports.reportedUserId, userId))
    .orderBy(desc(safetyReports.createdAt)).limit(1))[0];
  const call = report?.callId
    ? (await db.select({ startsAt: referralCalls.startsAt }).from(referralCalls).where(eq(referralCalls.id, report.callId)).limit(1))[0]
    : undefined;
  const callLine = call ? ` on ${format(call.startsAt)}` : "";
  const appealBy = decision.appealDeadlineAt.toISOString().slice(0, 10);

  if (decision.kind === "ban") {
    return {
      kind: "ban",
      // Short sentences on purpose (MOBILE-PWA-STANDARD: this is read on a phone, one-handed, by
      // someone who is upset). Rule, call, consequence, appeal - nothing else.
      message: `Your account is banned permanently. Rule: did not turn up to an agreed call${callLine}. This email and mobile number cannot sign up again. You can appeal until ${appealBy} at skipwait.me/appeal.`,
    };
  }
  const decideBy = new Date(Math.min(decision.issuedAt.getTime() + 2 * DAY_MS, decision.appealDeadlineAt.getTime()));
  return {
    kind: "suspension",
    message: `Your account is suspended while we check a missed call${callLine}. Rule: ${NO_SHOW_REASON.toLowerCase()}. We decide by ${format(decideBy)}. If the report holds, the account is banned permanently. If it does not, the account is restored. You can appeal until ${appealBy} at skipwait.me/appeal.`,
  };
}

/** The old generic sentence, kept as the fallback for every other refusal. */
export const GENERIC_SIGN_IN_REFUSAL = "We could not complete sign-in. Contact support@skipwait.me.";
