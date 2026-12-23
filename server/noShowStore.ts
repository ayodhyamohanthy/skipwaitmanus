// NO-SHOW-ban (D-1141): the MySQL binding for server/noShowService.ts, plus the two identity
// reads a ban needs - the keys to record when one is issued, and the lookup that refuses a new
// sign-up presenting a banned email or mobile.
//
// Suspension reuses db.setUserSuspended: it is the one lever every sign-in path and every
// request already honours, it bumps sessionsValidAfter so a live session dies, and it carries
// the D-400 founder protection, which means a report can never suspend the owner's account.
// Enforcement decisions reuse appeals.ts so a suspended person gets the same 14-day appeal and
// notice token as any other decision, instead of a second, parallel sanction system.

import { and, desc, eq, gte, isNotNull, lte, or } from "drizzle-orm";
import { bannedIdentities, moderationEvents, referralCalls, referralRequests, safetyReports, users } from "../drizzle/schema";
import { banIdentityKeys, type BanIdentityKeys } from "./banIdentity";
import { issueModerationDecisionAndNotify } from "./appeals";
import { createNotification, getDb, recordOperationalActivity, setUserSuspended } from "./db";
import type { CallRow, NoShowStore } from "./noShowService";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The pepper a ban hash is salted with. Set `NO_SHOW_BAN_PEPPER`; a stable fallback keeps a
 *  ban holding across restarts, and rotating it invalidates every stored hash, so it is not
 *  changed casually. */
function pepper(): string {
  return process.env.NO_SHOW_BAN_PEPPER?.trim() || "skipwait-no-show-ban-v1";
}

function toCallRow(row: typeof referralCalls.$inferSelect, request: { jobSeekerId: number; referrerId: number | null }): CallRow | null {
  if (request.referrerId === null) return null;
  return {
    id: row.id,
    referralRequestId: row.referralRequestId,
    proposedByUserId: row.proposedByUserId,
    startsAt: row.startsAt,
    minutes: row.minutes,
    status: row.status,
    seekerId: request.jobSeekerId,
    referrerId: request.referrerId,
    seekerAttendance: row.seekerAttendance,
    referrerAttendance: row.referrerAttendance,
  };
}

/** The levers the store borrows from the rest of the server. Injectable so an end-to-end test can
 *  run the real SQL against a real database without standing up the whole moderation machinery; the
 *  defaults are exactly what production uses, so nothing about the live path changes. */
export type NoShowStoreDeps = {
  database?: typeof getDb;
  setUserSuspended?: typeof setUserSuspended;
  issueDecision?: typeof issueModerationDecisionAndNotify;
  notify?: typeof createNotification;
  record?: typeof recordOperationalActivity;
};

export async function createNoShowStore(deps: NoShowStoreDeps = {}): Promise<NoShowStore> {
  const db = await (deps.database ?? getDb)();
  if (!db) throw new Error("Database unavailable");
  const suspend = deps.setUserSuspended ?? setUserSuspended;
  const issueDecision = deps.issueDecision ?? issueModerationDecisionAndNotify;
  const notify = deps.notify ?? createNotification;
  const record = deps.record ?? recordOperationalActivity;

  const requestOf = async (requestId: number) =>
    (await db.select({ id: referralRequests.id, status: referralRequests.status, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId })
      .from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1))[0] ?? null;

  return {
    loadRequest: requestOf,

    loadCall: async callId => {
      const row = (await db.select().from(referralCalls).where(eq(referralCalls.id, callId)).limit(1))[0];
      if (!row) return null;
      const request = await requestOf(row.referralRequestId);
      return request ? toCallRow(row, request) : null;
    },

    insertCall: async input => {
      const inserted = await db.insert(referralCalls).values({
        referralRequestId: input.referralRequestId,
        proposedByUserId: input.proposedByUserId,
        startsAt: input.startsAt,
        minutes: input.minutes,
        status: input.status,
        seekerAttendance: input.seekerAttendance,
        referrerAttendance: input.referrerAttendance,
      });
      return Number(inserted[0].insertId);
    },

    updateCall: async (callId, patch) => {
      await db.update(referralCalls).set({
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.seekerAttendance ? { seekerAttendance: patch.seekerAttendance } : {}),
        ...(patch.referrerAttendance ? { referrerAttendance: patch.referrerAttendance } : {}),
        ...(patch.status === "confirmed" ? { confirmedAt: new Date() } : {}),
      }).where(eq(referralCalls.id, callId));
    },

    countReportsForCall: async (reporterUserId, callId) =>
      (await db.select({ id: safetyReports.id }).from(safetyReports)
        .where(and(eq(safetyReports.reporterUserId, reporterUserId), eq(safetyReports.callId, callId))).limit(1)).length,

    insertReport: async input => {
      const inserted = await db.insert(safetyReports).values({
        reporterUserId: input.reporterUserId,
        reportedUserId: input.reportedUserId,
        referralRequestId: input.referralRequestId,
        callId: input.callId,
        reason: "Did not turn up to an agreed call",
        details: input.details,
        urgent: input.urgent,
        severity: input.urgent ? "urgent" : "normal",
      });
      const id = Number(inserted[0].insertId);
      try {
        await db.insert(moderationEvents).values({ reportId: id, actorKind: "reporter", actorUserId: input.reporterUserId, kind: "opened", note: "No-show on an agreed call" });
      } catch { /* the report stands even if the case note fails */ }
      return { id, reference: `R-${1000 + id}` };
    },

    suspendUser: async (userId, input) => {
      await suspend(userId, true);
      // The provisional hold's lapse time lives on the report that caused it, so the sweep can
      // restore the account without a second source of truth.
      await db.update(safetyReports).set({ holdLapsesAt: input.holdLapsesAt })
        .where(and(eq(safetyReports.reportedUserId, userId), eq(safetyReports.status, "open"), isNotNull(safetyReports.callId)));
    },

    restoreUser: async userId => { await suspend(userId, false); },

    banUser: async (userId, input) => {
      await suspend(userId, true);
      await recordBannedIdentities(db, userId, input.identities, input.reason);
    },

    identitiesOf: async userId => identitiesOf(db, userId),

    displayNameOf: async userId => (await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0]?.name ?? null,

    countOverturnedReportsBy: async (reporterUserId, since) => {
      const rows = await db.select({ id: safetyReports.id }).from(safetyReports)
        .where(and(eq(safetyReports.reporterUserId, reporterUserId), eq(safetyReports.status, "dismissed"), gte(safetyReports.updatedAt, since)));
      return rows.length;
    },

    listLapsedHolds: async now => {
      const rows = await db.select({ userId: safetyReports.reportedUserId, reportId: safetyReports.id }).from(safetyReports)
        .where(and(eq(safetyReports.status, "open"), isNotNull(safetyReports.holdLapsesAt), lte(safetyReports.holdLapsesAt, now)));
      return rows.filter((row): row is { userId: number; reportId: number } => row.userId !== null);
    },

    issueDecision: async input => {
      const issued = await issueDecision(
        { userId: input.userId, kind: input.kind, reason: input.reason, ...(input.reportId ? { reportId: input.reportId } : {}) },
        {},
      );
      return { decisionId: issued.decisionId };
    },

    notify: async (userId, title, body) => { await notify(userId, "system", title, body); },

    recordActivity: input => {
      // Promise.resolve, not .catch on the return: an injected recorder may answer with nothing, and
      // activity is never allowed to break the decision it is recording.
      void Promise.resolve(record({
        actorUserId: input.actorUserId,
        action: input.action,
        outcome: input.outcome,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
      })).catch(() => undefined);
    },
  };
}

/**
 * The keys a ban is recorded on: the account's email, the mobile number it has used, and its
 * name for the reviewer. The phone comes from the contact details on the person's referrals,
 * because that is the only place the product has ever stored one.
 */
export async function identitiesOf(db: Db, userId: number): Promise<BanIdentityKeys> {
  const account = (await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0];
  const phoneRow = (await db.select({ phone: referralRequests.contactPhone }).from(referralRequests)
    .where(and(eq(referralRequests.jobSeekerId, userId), isNotNull(referralRequests.contactPhone)))
    .orderBy(desc(referralRequests.createdAt)).limit(1))[0];
  return banIdentityKeys({ email: account?.email ?? null, phone: phoneRow?.phone ?? null, name: account?.name ?? null }, pepper());
}

async function recordBannedIdentities(db: Db, userId: number, keys: BanIdentityKeys, reason: string): Promise<void> {
  const rows: Array<typeof bannedIdentities.$inferInsert> = [];
  if (keys.emailHash) rows.push({ userId, emailHash: keys.emailHash, nameKey: keys.nameKey, reason });
  if (keys.phoneHash) rows.push({ userId, phoneHash: keys.phoneHash, nameKey: keys.nameKey, reason });
  if (rows.length === 0) rows.push({ userId, nameKey: keys.nameKey, reason });
  await db.insert(bannedIdentities).values(rows);
}

export type BanCheckInput = { email?: string | null; phone?: string | null; name?: string | null };

/**
 * Whether a sign-up may proceed. Called before an account is created on every path. A matching
 * email or mobile refuses it; a matching name alone never does, because people share names.
 */
export async function signUpBlockedByBan(input: BanCheckInput): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const keys = banIdentityKeys(input, pepper());
  if (!keys.emailHash && !keys.phoneHash) return false;
  const matches = [
    ...(keys.emailHash ? [eq(bannedIdentities.emailHash, keys.emailHash)] : []),
    ...(keys.phoneHash ? [eq(bannedIdentities.phoneHash, keys.phoneHash)] : []),
  ];
  const match = (await db.select({ id: bannedIdentities.id }).from(bannedIdentities).where(or(...matches)).limit(1))[0];
  return Boolean(match);
}

/** The message a refused sign-up sees: it names the consequence and the way back. */
export const BAN_SIGNUP_REFUSAL = "This email or mobile number is banned from SkipWait. If you think that is wrong, appeal at skipwait.me/appeal with the reference from your notice.";

/** The calls on one referral, newest first, for the thread panel both sides see. */
export async function listReferralCalls(requestId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(referralCalls).where(eq(referralCalls.referralRequestId, requestId)).orderBy(desc(referralCalls.startsAt));
  return rows.map(row => ({
    id: row.id,
    startsAt: row.startsAt.toISOString(),
    minutes: row.minutes,
    status: row.status,
    proposedByUserId: row.proposedByUserId,
    seekerAttendance: row.seekerAttendance,
    referrerAttendance: row.referrerAttendance,
  }));
}
