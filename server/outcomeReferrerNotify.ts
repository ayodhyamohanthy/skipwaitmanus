import { and, desc, eq, gt, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  notifications, profiles, referralOutcomeReports, referralRequests, users, webPushRecipients, webPushSubscriptions,
} from "../drizzle/schema";
import {
  OUTCOME_REFERRER_NOTIFY_CATEGORY, OUTCOME_REFERRER_NOTIFY_KIND, OUTCOME_REFERRER_NOTIFY_MAX_EMAILS_PER_UTC_DAY,
  OUTCOME_REFERRER_NOTIFY_VALUES, decideOutcomeReferrerNotification, outcomeReferrerNotifyEmailHtml,
  outcomeReferrerNotifyEmailText, outcomeReferrerNotifyReportSchema, type OutcomeReferrerNotifyCopy,
  type OutcomeReferrerNotifyReport,
} from "../shared/outcomeReferrerNotify";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailInput } from "./emailDelivery";
import { dailyCapConsumed } from "./pushNotificationStore";
import {
  decideReferralOutcomeEligibility, loadReferralOutcomeEligibilityFacts, type OutcomeDatabase, type OutcomeRequestRow,
} from "./referralOutcomeEligibility";
import { captureServerError } from "./sentry";

export type OutcomeReferrerNotifyRow = typeof referralOutcomeReports.$inferSelect;
const signedId = z.number().int().min(1).max(2147483647);
const requestSchema = z.strictObject({ reportId: signedId });
export type OutcomeReferrerNotifyRequest = z.input<typeof requestSchema>;
const reconcileSchema = z.strictObject({ limit: z.number().int().min(1).max(200).optional() });
export type OutcomeReferrerNotifyReconcileRequest = z.input<typeof reconcileSchema>;

export type OutcomeReferrerNotifyEmailResult =
  | "sent" | "not_sent" | "suppressed" | "not_configured" | "failed" | "consent_off" | "daily_cap" | "no_address" | "replayed";
export type OutcomeReferrerNotifySuppressedReason = "report_not_found" | "referrer_reported" | "no_outcome" | "consent_withheld" | "stale_report" | "not_authorized";
export type OutcomeReferrerNotifyResult =
  | { ok: true; notified: false; reason: OutcomeReferrerNotifySuppressedReason }
  | { ok: true; notified: true; replayed: false; notificationId: number; email: OutcomeReferrerNotifyEmailResult; pushEligible: boolean }
  | { ok: true; notified: true; replayed: true; notificationId: number; email: "replayed"; pushEligible: false }
  | { ok: false; error: "invalid_input" | "temporarily_unavailable" };
export type OutcomeReferrerNotifyReconcileResult =
  | { ok: true; processed: number; notified: number; replayed: number; suppressed: number; failed: number }
  | { ok: false; error: "invalid_input" | "temporarily_unavailable" };

export type OutcomeReferrerNotifyDeps = {
  database?: () => Promise<OutcomeDatabase | null>;
  sendEmail?: (input: { to: string; subject: string; text: string; html: string }) => Promise<{ sent: boolean; reason?: string }>;
  now?: () => Date;
  origin?: () => string | null;
  captureError?: (error: Error, extra: Record<string, unknown>) => void;
};

export type OutcomeReferrerNotifier = {
  notifyReport(input: OutcomeReferrerNotifyRequest): Promise<OutcomeReferrerNotifyResult>;
  reconcile(input?: OutcomeReferrerNotifyReconcileRequest): Promise<OutcomeReferrerNotifyReconcileResult>;
};

/** Decodes one stored outcome report; corrupt or non-exact timestamps fail closed. */
export function decodeOutcomeReferrerNotifyReport(row: OutcomeReferrerNotifyRow): OutcomeReferrerNotifyReport {
  if (!(row.createdAt instanceof Date) || !Number.isFinite(row.createdAt.getTime())) throw new Error("outcome_notify_invalid_timestamp");
  return outcomeReferrerNotifyReportSchema.parse({
    id: row.id, requestId: row.requestId, acceptEventId: row.acceptEventId,
    reporterPersonId: row.reporterPersonId, actorUserId: row.actorUserId, reporterRole: row.reporterRole,
    revision: row.revision, value: row.value ?? null, shareWithPartner: Boolean(row.shareWithPartner),
    reportedAt: row.createdAt.toISOString(),
  });
}

function isRetryableOutcomeNotifyConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") return false;
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (value.code === "ER_DUP_ENTRY" || value.errno === 1062
      || value.code === "ER_LOCK_DEADLOCK" || value.errno === 1213
      || value.code === "ER_LOCK_WAIT_TIMEOUT" || value.errno === 1205) return true;
    current = value.cause;
  }
  return false;
}

type WritePlan =
  | { kind: "suppressed"; reason: "stale_report" | "not_authorized" }
  | { kind: "replayed"; notificationId: number }
  | { kind: "inserted"; notificationId: number; emailPlan: "ready" | "consent_off" | "daily_cap" | "no_address"; recipientEmail: string | null; pushEligible: boolean };

async function notifyInTransaction(
  tx: OutcomeDatabase,
  report: OutcomeReferrerNotifyReport,
  copy: OutcomeReferrerNotifyCopy,
  now: Date,
): Promise<WritePlan> {
  // Same lock order as the outcome write: the request row first, then current eligibility.
  const [request] = await tx.select({
    id: referralRequests.id, jobId: referralRequests.jobId, jobSeekerId: referralRequests.jobSeekerId,
    referrerId: referralRequests.referrerId, status: referralRequests.status,
  }).from(referralRequests).where(eq(referralRequests.id, report.requestId)).limit(1).for("update");
  if (!request) return { kind: "suppressed", reason: "not_authorized" };
  const facts = await loadReferralOutcomeEligibilityFacts(tx, { request: request as OutcomeRequestRow, actorUserId: report.actorUserId });
  const decision = decideReferralOutcomeEligibility(facts, { requireReferred: true });
  if (decision.state !== "authorized") return { kind: "suppressed", reason: "not_authorized" };
  const authorization = decision.authorization;
  if (authorization.reporterRole !== "seeker" || authorization.reporterPersonId !== report.reporterPersonId
    || authorization.acceptEventId !== report.acceptEventId || authorization.actorUserId !== report.actorUserId
    || !authorization.canReport) return { kind: "suppressed", reason: "not_authorized" };
  // Only the reporter's latest revision speaks: a later removal or private edit cancels an unsent notice.
  const [latest] = await tx.select({ id: referralOutcomeReports.id }).from(referralOutcomeReports).where(and(
    eq(referralOutcomeReports.requestId, report.requestId),
    eq(referralOutcomeReports.acceptEventId, report.acceptEventId),
    eq(referralOutcomeReports.reporterPersonId, report.reporterPersonId),
  )).orderBy(desc(referralOutcomeReports.revision)).limit(1);
  if (!latest || latest.id !== report.id) return { kind: "suppressed", reason: "stale_report" };
  const [referrer] = await tx.select({ id: users.id, email: users.email, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.id, authorization.acceptedReferrerUserId)).limit(1);
  if (!referrer) return { kind: "suppressed", reason: "not_authorized" };
  const [profile] = await tx.select({ notifyNewAsk: profiles.notifyNewAsk }).from(profiles)
    .where(eq(profiles.userId, referrer.id)).limit(1);
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sentToday = await tx.select({ id: notifications.id }).from(notifications).where(and(
    eq(notifications.userId, referrer.id),
    eq(notifications.kind, OUTCOME_REFERRER_NOTIFY_KIND),
    gte(notifications.createdAt, dayStart),
  )).limit(OUTCOME_REFERRER_NOTIFY_MAX_EMAILS_PER_UTC_DAY + 5);
  const emailPlan: "ready" | "consent_off" | "daily_cap" | "no_address" =
    profile?.notifyNewAsk === false ? "consent_off"
      : sentToday.length >= OUTCOME_REFERRER_NOTIFY_MAX_EMAILS_PER_UTC_DAY ? "daily_cap"
        : !referrer.email ? "no_address" : "ready";
  const inserted = await tx.insert(notifications).values({
    userId: referrer.id, category: OUTCOME_REFERRER_NOTIFY_CATEGORY, kind: OUTCOME_REFERRER_NOTIFY_KIND,
    refId: report.requestId, title: copy.title, body: copy.body, eventKey: copy.eventKey,
  }).onDuplicateKeyUpdate({ set: { eventKey: copy.eventKey } });
  const header = (Array.isArray(inserted) ? inserted[0] : inserted) as { affectedRows?: number; insertId?: number | string } | undefined;
  if (Number(header?.affectedRows ?? 0) !== 1) {
    const [existing] = await tx.select({ id: notifications.id }).from(notifications).where(and(
      eq(notifications.userId, referrer.id), eq(notifications.eventKey, copy.eventKey),
    )).limit(1);
    if (!existing) throw new Error("outcome_notify_missing_replay");
    return { kind: "replayed", notificationId: existing.id };
  }
  const notificationId = Number(header?.insertId ?? 0);
  if (!Number.isInteger(notificationId) || notificationId <= 0) throw new Error("outcome_notify_insert_without_id");
  // Existing push consent and cap only; no new push event kind is invented here.
  let pushEligible = false;
  if (referrer.canonicalPersonId !== null) {
    const subscriptions = await tx.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions).where(and(
      eq(webPushSubscriptions.canonicalPersonId, referrer.canonicalPersonId),
      eq(webPushSubscriptions.state, "active"),
      gt(webPushSubscriptions.expiresAt, now),
      gte(webPushSubscriptions.consentVersion, 1),
    )).limit(1);
    const [gate] = await tx.select({ lastAdmittedAt: webPushRecipients.lastAdmittedAt }).from(webPushRecipients)
      .where(eq(webPushRecipients.canonicalPersonId, referrer.canonicalPersonId)).limit(1);
    pushEligible = subscriptions.length > 0 && !dailyCapConsumed(gate?.lastAdmittedAt ?? null, now);
  }
  return { kind: "inserted", notificationId, emailPlan, recipientEmail: referrer.email ?? null, pushEligible };
}

export function createOutcomeReferrerNotifier(deps: OutcomeReferrerNotifyDeps = {}): OutcomeReferrerNotifier {
  const database = deps.database ?? (async () => (await getDb()) as unknown as OutcomeDatabase | null);
  const sendEmail = deps.sendEmail ?? (async input => {
    const result = await sendTransactionalEmail(input as TransactionalEmailInput);
    return { sent: result.sent, reason: result.reason };
  });
  const nowFn = deps.now ?? (() => new Date());
  const originFn = deps.origin ?? (() => configuredPublicOrigin());
  const reportError = deps.captureError ?? ((error, extra) => captureServerError(error, extra));

  async function notifyDecoded(db: OutcomeDatabase, report: OutcomeReferrerNotifyReport): Promise<OutcomeReferrerNotifyResult> {
    const decision = decideOutcomeReferrerNotification(report);
    if (!decision.notify) return { ok: true, notified: false, reason: decision.reason };
    const now = nowFn();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return { ok: false, error: "temporarily_unavailable" };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const plan = await db.transaction(tx => notifyInTransaction(tx as unknown as OutcomeDatabase, report, decision, now));
        if (plan.kind === "suppressed") return { ok: true, notified: false, reason: plan.reason };
        if (plan.kind === "replayed") {
          return { ok: true, notified: true, replayed: true, notificationId: plan.notificationId, email: "replayed", pushEligible: false };
        }
        let email: OutcomeReferrerNotifyEmailResult = plan.emailPlan === "ready" ? "not_sent" : plan.emailPlan;
        if (plan.emailPlan === "ready" && plan.recipientEmail) {
          try {
            const origin = originFn() ?? "https://skipwait.me";
            const sent = await sendEmail({
              to: plan.recipientEmail, subject: decision.emailSubject,
              text: outcomeReferrerNotifyEmailText(decision, origin), html: outcomeReferrerNotifyEmailHtml(decision, origin),
            });
            email = sent.sent ? "sent" : sent.reason === "suppressed" ? "suppressed"
              : sent.reason === "not_configured" ? "not_configured" : "not_sent";
          } catch (error) {
            email = "failed";
            reportError(error instanceof Error ? error : new Error("outcome notify email failed"), { feature: "outcome_referrer_notify", stage: "email" });
          }
        }
        return { ok: true, notified: true, replayed: false, notificationId: plan.notificationId, email, pushEligible: plan.pushEligible };
      } catch (error) {
        if (isRetryableOutcomeNotifyConflict(error) && attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1)));
          continue;
        }
        reportError(error instanceof Error ? error : new Error("outcome notify write failed"), { feature: "outcome_referrer_notify", stage: attempt ? "write_replay" : "write" });
        return { ok: false, error: "temporarily_unavailable" };
      }
    }
    return { ok: false, error: "temporarily_unavailable" };
  }

  async function notifyReport(input: OutcomeReferrerNotifyRequest): Promise<OutcomeReferrerNotifyResult> {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    let db: OutcomeDatabase | null;
    try { db = await database(); } catch { db = null; }
    if (!db) return { ok: false, error: "temporarily_unavailable" };
    try {
      const [row] = await db.select().from(referralOutcomeReports).where(eq(referralOutcomeReports.id, parsed.data.reportId)).limit(1);
      if (!row) return { ok: true, notified: false, reason: "report_not_found" };
      return await notifyDecoded(db, decodeOutcomeReferrerNotifyReport(row));
    } catch (error) {
      reportError(error instanceof Error ? error : new Error("outcome notify read failed"), { feature: "outcome_referrer_notify", stage: "read" });
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  async function reconcile(input: OutcomeReferrerNotifyReconcileRequest = {}): Promise<OutcomeReferrerNotifyReconcileResult> {
    const parsed = reconcileSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    let db: OutcomeDatabase | null;
    try { db = await database(); } catch { db = null; }
    if (!db) return { ok: false, error: "temporarily_unavailable" };
    try {
      const rows = await db.select().from(referralOutcomeReports).where(and(
        eq(referralOutcomeReports.reporterRole, "seeker"),
        inArray(referralOutcomeReports.value, [...OUTCOME_REFERRER_NOTIFY_VALUES]),
        eq(referralOutcomeReports.shareWithPartner, true),
      )).orderBy(desc(referralOutcomeReports.id)).limit(parsed.data.limit ?? 100);
      let notified = 0, replayed = 0, suppressed = 0, failed = 0;
      for (const row of rows) {
        let result: OutcomeReferrerNotifyResult;
        try {
          result = await notifyDecoded(db, decodeOutcomeReferrerNotifyReport(row));
        } catch {
          failed += 1;
          continue;
        }
        if (!result.ok) failed += 1;
        else if (!result.notified) suppressed += 1;
        else if (result.replayed) replayed += 1;
        else notified += 1;
      }
      return { ok: true, processed: rows.length, notified, replayed, suppressed, failed };
    } catch (error) {
      reportError(error instanceof Error ? error : new Error("outcome notify reconcile failed"), { feature: "outcome_referrer_notify", stage: "reconcile" });
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  return { notifyReport, reconcile };
}

const defaultNotifier = createOutcomeReferrerNotifier();
export const notifyOutcomeReferrer = (input: OutcomeReferrerNotifyRequest): Promise<OutcomeReferrerNotifyResult> => defaultNotifier.notifyReport(input);
export const reconcileOutcomeReferrerNotifications = (input?: OutcomeReferrerNotifyReconcileRequest): Promise<OutcomeReferrerNotifyReconcileResult> =>
  defaultNotifier.reconcile(input);
