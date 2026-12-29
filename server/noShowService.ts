// NO-SHOW-ban (D-1141, owner 23 Dec 2026): the suspension ladder for a referred person who
// agrees a call and does not turn up, run for seekers and referrers alike.
//
// This module is the orchestration and it is deliberately storage-agnostic: every read and
// write goes through NoShowStore, so server/noShowService.test.ts proves the whole ladder in
// memory (who gets suspended, who gets restored, what a ban records, when a hold lapses)
// without a database, and server/noShowStore.ts binds the same interface to MySQL.
//
// The rules themselves are pure and live in shared/noShowPolicy.ts. Nothing here invents a
// rule: it calls the policy, then writes the consequences in the order that keeps a half-done
// suspension from existing (report row, then suspension, then the notice).

import {
  NO_SHOW_REASON,
  actionOnFiledReport,
  appealDeadlineAt,
  canProposeCall,
  ladderEffect,
  noShowEligibility,
  reporterConsequence,
  reviewDueAt,
  suspensionNotice,
  type Attendance,
  type CallStatus,
  type ReviewOutcome,
} from "../shared/noShowPolicy";

export type CallRow = {
  id: number;
  referralRequestId: number;
  proposedByUserId: number;
  startsAt: Date;
  minutes: number;
  status: CallStatus;
  seekerId: number;
  referrerId: number;
  seekerAttendance: Attendance;
  referrerAttendance: Attendance;
};

export type RequestRow = { id: number; status: string; jobSeekerId: number; referrerId: number | null };

export type BanIdentities = { emailHash: string | null; phoneHash: string | null; nameKey: string | null };

/** Everything the ladder needs from storage. server/noShowStore.ts implements it over MySQL. */
export type NoShowStore = {
  loadRequest(requestId: number): Promise<RequestRow | null>;
  loadCall(callId: number): Promise<CallRow | null>;
  insertCall(input: Omit<CallRow, "id">): Promise<number>;
  updateCall(callId: number, patch: Partial<Pick<CallRow, "status" | "seekerAttendance" | "referrerAttendance">>): Promise<void>;
  countReportsForCall(reporterUserId: number, callId: number): Promise<number>;
  insertReport(input: { reporterUserId: number; reportedUserId: number; referralRequestId: number; callId: number; details: string | null; urgent: boolean }): Promise<{ id: number; reference: string }>;
  /** The reported account is suspended while the report is checked. */
  suspendUser(userId: number, input: { reviewDueAt: Date; holdLapsesAt: Date; reason: string }): Promise<void>;
  restoreUser(userId: number): Promise<void>;
  /** Permanent: the account stays suspended and its email and mobile become blocked identities. */
  banUser(userId: number, input: { reason: string; identities: BanIdentities }): Promise<void>;
  identitiesOf(userId: number): Promise<BanIdentities>;
  displayNameOf(userId: number): Promise<string | null>;
  countOverturnedReportsBy(reporterUserId: number, since: Date): Promise<number>;
  listLapsedHolds(now: Date): Promise<Array<{ userId: number; reportId: number }>>;
  issueDecision(input: { userId: number; kind: "suspension" | "ban" | "warning"; reason: string; reportId?: number }): Promise<{ decisionId: number }>;
  notify(userId: number, title: string, body: string): Promise<void>;
  recordActivity?(input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }): void;
};

/**
 * The operational notice for a filed report. A report is filed into a queue that is only ever read
 * by someone who opens it, so the notice carries the two statements a reviewer needs - what each
 * side said about turning up - rather than a pointer to go and look. Best effort by design: filing
 * must succeed whether or not the notice can be sent.
 */
export type NoShowFiledNotice = {
  reportId: number;
  reference: string;
  referralRequestId: number;
  callId: number;
  callStartsAt: Date;
  reporterUserId: number;
  reportedUserId: number;
  /** Both names as the accounts hold them, so an ops alert names the people, not only the ids. */
  reporterName: string | null;
  reportedName: string | null;
  reporterWasThere: boolean;
  reporterAttendance: Attendance;
  reportedAttendance: Attendance;
  details: string | null;
  suspended: boolean;
  reviewDueAt: Date;
};

export type ServiceDeps = {
  store: NoShowStore;
  now?: () => Date;
  /** One operational notice per filed report. Never allowed to fail the filing. */
  notifyOperator?: (notice: NoShowFiledNotice) => Promise<unknown> | unknown;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function isParticipant(request: RequestRow, userId: number): boolean {
  return request.jobSeekerId === userId || request.referrerId === userId;
}

/** Either side proposes a call; it is not a fact until the other side confirms it. */
export async function proposeCall(
  deps: ServiceDeps,
  actorUserId: number,
  input: { referralRequestId: number; startsAt: Date; minutes: number },
): Promise<Result<{ callId: number }>> {
  const now = (deps.now ?? (() => new Date()))();
  const request = await deps.store.loadRequest(input.referralRequestId);
  if (!request) return fail("That referral could not be found.");
  const check = canProposeCall({ requestStatus: request.status, proposedStartsAt: input.startsAt, now, isParticipant: isParticipant(request, actorUserId) });
  if (!check.eligible) return fail(check.reason);
  if (!Number.isInteger(input.minutes) || input.minutes < 10 || input.minutes > 120) return fail("Pick a call between 10 and 120 minutes.");
  if (request.referrerId === null) return fail("A call can be agreed once a referrer accepted the referral.");
  const callId = await deps.store.insertCall({
    referralRequestId: request.id,
    proposedByUserId: actorUserId,
    startsAt: input.startsAt,
    minutes: input.minutes,
    status: "proposed",
    seekerId: request.jobSeekerId,
    referrerId: request.referrerId,
    seekerAttendance: "pending",
    referrerAttendance: "pending",
  });
  await deps.store.notify(
    actorUserId === request.jobSeekerId ? request.referrerId : request.jobSeekerId,
    "A call was proposed",
    `${actorUserId === request.jobSeekerId ? "The job seeker" : "The referrer"} proposed a ${input.minutes}-minute call on ${input.startsAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Confirm it or propose another time.`,
  );
  deps.store.recordActivity?.({ actorUserId, action: "referral_call.proposed", outcome: "success", resourceType: "referral_call", resourceId: callId });
  return { ok: true, value: { callId } };
}

/** The other side confirms or declines. Confirming is what makes a no-show reportable. */
export async function respondToCall(
  deps: ServiceDeps,
  actorUserId: number,
  input: { callId: number; accept: boolean },
): Promise<Result<{ status: CallStatus }>> {
  const call = await deps.store.loadCall(input.callId);
  if (!call) return fail("That call could not be found.");
  if (actorUserId !== call.seekerId && actorUserId !== call.referrerId) return fail("You can only answer a call you were part of.");
  if (call.proposedByUserId === actorUserId) return fail("The other person proposes, you confirm. Ask them to confirm this one.");
  if (call.status !== "proposed") return fail("That call is no longer waiting for an answer.");
  const status: CallStatus = input.accept ? "confirmed" : "declined";
  await deps.store.updateCall(call.id, { status });
  deps.store.recordActivity?.({ actorUserId, action: `referral_call.${status}`, outcome: "success", resourceType: "referral_call", resourceId: call.id });
  return { ok: true, value: { status } };
}

/** After the call, either side says whether they turned up. This is what makes a dispute visible before anyone is suspended. */
export async function recordAttendance(
  deps: ServiceDeps,
  actorUserId: number,
  input: { callId: number; attended: boolean },
): Promise<Result<{ attendance: Attendance }>> {
  const now = (deps.now ?? (() => new Date()))();
  const call = await deps.store.loadCall(input.callId);
  if (!call) return fail("That call could not be found.");
  if (actorUserId !== call.seekerId && actorUserId !== call.referrerId) return fail("You can only answer for a call you were part of.");
  if (call.status !== "confirmed") return fail("Only a confirmed call can be marked.");
  if (now.getTime() < call.startsAt.getTime()) return fail("The call has not started yet.");
  const attendance: Attendance = input.attended ? "attended" : "missed";
  await deps.store.updateCall(call.id, actorUserId === call.seekerId ? { seekerAttendance: attendance } : { referrerAttendance: attendance });
  return { ok: true, value: { attendance } };
}

/**
 * File the no-show. On a report that meets every rule the reported account is suspended
 * immediately and told which call, which rule and what happens next; a report where the other
 * side has already said they attended suspends nobody and goes to review with both statements.
 */
export async function fileNoShow(
  deps: ServiceDeps,
  reporterUserId: number,
  input: { referralRequestId: number; callId: number; reporterWasThere: boolean; details?: string | null },
): Promise<Result<{ reportId: number; reference: string; suspended: boolean }>> {
  const now = (deps.now ?? (() => new Date()))();
  const request = await deps.store.loadRequest(input.referralRequestId);
  if (!request) return fail("That referral could not be found.");
  const call = await deps.store.loadCall(input.callId);
  if (!call || call.referralRequestId !== request.id) return fail("That call does not belong to this referral.");
  const alreadyReportedByReporter = (await deps.store.countReportsForCall(reporterUserId, call.id)) > 0;
  const check = noShowEligibility({
    reporterUserId,
    requestStatus: request.status,
    call: {
      id: call.id,
      referralRequestId: call.referralRequestId,
      status: call.status,
      startsAt: call.startsAt,
      proposedByUserId: call.proposedByUserId,
      seekerId: call.seekerId,
      referrerId: call.referrerId,
      seekerAttendance: call.seekerAttendance,
      referrerAttendance: call.referrerAttendance,
    },
    reporterWasThere: input.reporterWasThere,
    alreadyReportedByReporter,
    now,
  });
  if (!check.eligible) {
    deps.store.recordActivity?.({ actorUserId: reporterUserId, action: "safety_report.no_show_refused", outcome: "denied", resourceType: "referral_call", resourceId: call.id });
    return fail(check.reason);
  }
  const details = typeof input.details === "string" && input.details.trim() ? input.details.trim().slice(0, 2000) : null;
  const report = await deps.store.insertReport({
    reporterUserId,
    reportedUserId: check.reportedUserId,
    referralRequestId: request.id,
    callId: call.id,
    details,
    urgent: false,
  });
  const action = actionOnFiledReport(check);
  const otherName = (await deps.store.displayNameOf(reporterUserId)) ?? "";
  const reportedName = (await deps.store.displayNameOf(check.reportedUserId)) ?? null;
  const notice = suspensionNotice({
    role: reporterUserId === call.seekerId ? "referrer" : "seeker",
    otherPartyName: otherName,
    callStartsAt: call.startsAt,
    reviewDueAt: reviewDueAt(now),
    appealDeadlineAt: appealDeadlineAt(now),
  });
  const reason = `${NO_SHOW_REASON}. ${notice.body}`;
  if (action === "provisional_suspension") {
    await deps.store.suspendUser(check.reportedUserId, {
      reviewDueAt: reviewDueAt(now),
      holdLapsesAt: new Date(now.getTime() + 7 * 86_400_000),
      reason,
    });
    await deps.store.issueDecision({ userId: check.reportedUserId, kind: "suspension", reason, reportId: report.id });
    await deps.store.notify(check.reportedUserId, notice.title, notice.body);
  } else {
    await deps.store.notify(
      check.reportedUserId,
      "A report was filed about a call",
      "Someone reported that you did not turn up to a call you both confirmed, and you have already marked yourself as attending. Nothing is suspended. We will look at both statements before deciding.",
    );
  }
  deps.store.recordActivity?.({ actorUserId: reporterUserId, action: "safety_report.no_show_filed", outcome: "success", resourceType: "safety_report", resourceId: report.id });
  await notifyFiledReport(deps, {
    reportId: report.id,
    reference: report.reference,
    referralRequestId: request.id,
    callId: call.id,
    callStartsAt: call.startsAt,
    reporterUserId,
    reportedUserId: check.reportedUserId,
    reporterName: otherName || null,
    reportedName,
    reporterWasThere: input.reporterWasThere,
    reporterAttendance: reporterUserId === call.seekerId ? call.seekerAttendance : call.referrerAttendance,
    reportedAttendance: check.reportedUserId === call.seekerId ? call.seekerAttendance : call.referrerAttendance,
    details,
    suspended: action === "provisional_suspension",
    reviewDueAt: reviewDueAt(now),
  });
  return { ok: true, value: { reportId: report.id, reference: report.reference, suspended: action === "provisional_suspension" } };
}

/** Best effort: a report that was filed stays filed even when the notice cannot be sent. */
async function notifyFiledReport(deps: ServiceDeps, notice: NoShowFiledNotice): Promise<void> {
  if (!deps.notifyOperator) return;
  try {
    await deps.notifyOperator(notice);
  } catch {
    // The queue still holds the report; a failed notice is not a failed filing.
  }
}

/** The reviewer's queue, as an absolute link: an ops alert is opened away from the site. */
export function safetyQueueUrl(): string {
  const configured = process.env.PUBLIC_BASE_URL || process.env.WORKOS_REDIRECT_URI || "";
  try { return `${new URL(configured).origin}/admin-review`; } catch { return "https://skipwait.me/admin-review"; }
}

/**
 * The words the operator receives. Both attendance statements are in the notice, not behind it, and
 * the notice carries every fact a reviewer needs to open the right row: the report's id and
 * reference, the reason, both accounts, and a link to the queue that actually exists.
 */
export function formatNoShowFiledNotice(notice: NoShowFiledNotice): { subject: string; text: string } {
  const word = (attendance: Attendance) => attendance === "attended" ? "marked themselves as attending" : attendance === "missed" ? "marked themselves as not attending" : "had not marked their attendance";
  const who = (userId: number, name: string | null) => name ? `${name} (user ${userId})` : `user ${userId}`;
  return {
    subject: `No-show report ${notice.reference} filed · ${notice.suspended ? "account suspended pending review" : "goes to review, nobody suspended"}`,
    text: [
      `Report ${notice.reportId} (reference ${notice.reference}) was filed and is waiting for a reviewer.`,
      `Reason: ${NO_SHOW_REASON}.`,
      `Reporter: ${who(notice.reporterUserId, notice.reporterName)}. Reported account: ${who(notice.reportedUserId, notice.reportedName)}.`,
      `Call ${notice.callId} on referral request ${notice.referralRequestId}, scheduled ${notice.callStartsAt.toISOString()}.`,
      "",
      "Both statements, as recorded:",
      `- The reporter (user ${notice.reporterUserId}) says they ${notice.reporterWasThere ? "did" : "did not"} turn up, and had ${word(notice.reporterAttendance)}.`,
      `- The reported person (user ${notice.reportedUserId}) had ${word(notice.reportedAttendance)}.`,
      notice.details ? `- The reporter's details: ${notice.details}` : "- The reporter gave no further details.",
      "",
      notice.suspended
        ? `The reported account is suspended pending review; the review is due ${notice.reviewDueAt.toISOString()}.`
        : "Nobody was suspended, because the other side had already said they attended. Both statements decide it.",
      `Review the queue: ${safetyQueueUrl()} (report ${notice.reportId}).`,
    ].join("\n"),
  };
}

/**
 * The reviewer's decision. Upheld bans the account permanently and blocks its email and mobile;
 * overturned restores it and counts the report against the person who filed it.
 */
export async function decideNoShowReport(
  deps: ServiceDeps,
  reviewerUserId: number,
  input: { reportId: number; reportedUserId: number; reporterUserId: number; outcome: ReviewOutcome; note: string },
): Promise<Result<{ account: "permanent_ban" | "restore"; reporterConsequence: string }>> {
  const now = (deps.now ?? (() => new Date()))();
  if (!input.note.trim()) return fail("A reviewer note is required.");
  const effect = ladderEffect(input.outcome);
  if (effect.account === "permanent_ban") {
    const identities = await deps.store.identitiesOf(input.reportedUserId);
    await deps.store.banUser(input.reportedUserId, { reason: `${NO_SHOW_REASON}. ${input.note.trim()}`, identities });
    await deps.store.issueDecision({ userId: input.reportedUserId, kind: "ban", reason: `${NO_SHOW_REASON}. ${input.note.trim()}`, reportId: input.reportId });
    await deps.store.notify(input.reportedUserId, "Your account is banned", "We reviewed the missed call and the report held. Your account is banned permanently, and this email and mobile number cannot be used to sign up again.");
  } else {
    await deps.store.restoreUser(input.reportedUserId);
    await deps.store.issueDecision({ userId: input.reporterUserId, kind: "warning", reason: "A no-show report you filed did not hold.", reportId: input.reportId });
    await deps.store.notify(input.reportedUserId, "Your account is restored", "We reviewed the missed call and the report did not hold. Your account is restored and the report counts against the person who filed it.");
  }
  let consequence = "none";
  if (effect.reporterStrike) {
    const strikes = await deps.store.countOverturnedReportsBy(input.reporterUserId, new Date(now.getTime() - 90 * 86_400_000));
    consequence = reporterConsequence(strikes);
    if (consequence === "suspension") {
      await deps.store.suspendUser(input.reporterUserId, {
        reviewDueAt: reviewDueAt(now),
        holdLapsesAt: new Date(now.getTime() + 7 * 86_400_000),
        reason: `Two no-show reports you filed did not hold in the last 90 days. Your account is suspended while we check.`,
      });
      await deps.store.notify(input.reporterUserId, "Your account is suspended", "Two no-show reports you filed did not hold in the last 90 days. Your account is suspended while we check, and one more bans it.");
    } else if (consequence === "ban") {
      const identities = await deps.store.identitiesOf(input.reporterUserId);
      await deps.store.banUser(input.reporterUserId, { reason: "Three no-show reports filed from this account did not hold.", identities });
      await deps.store.notify(input.reporterUserId, "Your account is banned", "Three no-show reports you filed did not hold. Your account is banned permanently.");
    }
  }
  deps.store.recordActivity?.({ actorUserId: reviewerUserId, action: "safety_report.no_show_decided", outcome: "success", resourceType: "safety_report", resourceId: input.reportId });
  return { ok: true, value: { account: effect.account, reporterConsequence: consequence } };
}

/** A provisional suspension nobody reviewed lapses, so silence is never a punishment. */
export async function lapseUnreviewedHolds(deps: ServiceDeps): Promise<{ restored: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const due = await deps.store.listLapsedHolds(now);
  let restored = 0;
  for (const row of due) {
    await deps.store.restoreUser(row.userId);
    await deps.store.notify(row.userId, "Your account is restored", "We did not finish checking the report in time, so your account is restored. The report stays open.");
    restored += 1;
  }
  return { restored };
}
