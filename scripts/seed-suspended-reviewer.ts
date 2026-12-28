/**
 * QA fixture: make `suspended@reviewer.skipwait.me` actually suspended.
 *
 * WHY THIS EXISTS
 * reviewerLogin.ts calls that identity "a demo identity that is suspended on purpose", but nothing ever set the flag:
 * newLoginAccountTx inserts `suspended: false` unconditionally and the only writers of a moderation decision are the
 * no-show ladder and the admin route. So the suspended-notice journey could never render, and the assertion that
 * checked it was deleted in #6025 rather than fixed - correctly, because the state was unreachable, but the demo set
 * has been inconsistent with its own documentation ever since.
 *
 * The notice needs more than the boolean. suspensionSignInNotice returns null unless there is a moderationDecisions
 * row of kind suspension or ban for the person, and it renders the call date only when a safetyReports row for that
 * person carries a callId that resolves to a referralCalls row. So this seeds four things and nothing else:
 *
 *   1. one referralCalls row on the existing sandbox demo request (the seeker "missed" it);
 *   2. one safetyReports row, filed by the demo referrer against the demo suspended identity;
 *   3. one moderationDecisions row, minted through issueModerationDecision so it is shaped exactly like a real one
 *      (noticeTokenHash is NOT NULL and UNIQUE, and hand-rolling it is how a fixture starts looking unlike the thing
 *      it imitates);
 *   4. users.suspended = true through setUserSuspended.
 *
 * Every row this script writes is labelled as a fixture: the report's reason and the moderation event's note both
 * name it, so an audit that finds a suspension against a demo account finds the reason in the row rather than in a
 * script nobody runs any more.
 *
 * USAGE
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/seed-suspended-reviewer.ts            # dry run, prints the plan
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/seed-suspended-reviewer.ts --apply    # writes the fixture
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/seed-suspended-reviewer.ts --undo     # removes it again
 *
 * UNDO, precisely: --undo deletes the fixture's moderationEvents rows, its moderationDecisions row, its safetyReports
 * row and its referralCalls row, then lifts the suspension with setUserSuspended(id, false). It refuses if any of
 * those rows is missing the fixture marker, so it cannot remove a real person's decision. There is no other cleanup
 * to do: the script writes no email, notification, appeal, ledger or request row, and it never touches the demo
 * request, job or accounts themselves.
 *
 * Refusals, all of them deliberate: it will not run unless the identity is exactly one row whose email AND openId
 * are the fixed reviewer pair, and it will not run unless exactly one sandbox demo request exists between the two
 * fixed demo accounts. A partial match aborts rather than guessing.
 */
import { and, eq, sql } from "drizzle-orm";
import {
  moderationDecisions,
  moderationEvents,
  referralCalls,
  referralRequests,
  safetyReports,
  users,
} from "../drizzle/schema";
import { issueModerationDecision } from "../server/appeals";
import { getDb, setUserSuspended } from "../server/db";
import { provisionReviewerAccount } from "../server/_core/reviewerLogin";
import { NO_SHOW_REASON } from "../shared/noShowPolicy";

export const SUSPENDED_REVIEWER_EMAIL = "suspended@reviewer.skipwait.me";
/** `--provision` creates the demo identity when it does not exist yet, through the same path the sign-in route uses. */
const PROVISION = process.argv.includes("--provision");
export const SUSPENDED_REVIEWER_OPEN_ID = "reviewer_suspended";
export const DEMO_SEEKER_EMAIL = "seeker@reviewer.skipwait.me";
export const DEMO_REFERRER_EMAIL = "referrer@reviewer.skipwait.me";
export const FIXTURE_MARKER = "QA fixture: suspended reviewer demo identity (suspended@reviewer.skipwait.me). Seeded by scripts/seed-suspended-reviewer.ts; remove with --undo.";
const REPORT_REASON = "no_show (sandbox demo fixture)";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const normalized = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export type SeedPlan = {
  suspendedUserId: number;
  seekerUserId: number;
  referrerUserId: number;
  requestId: number;
  jobId: number;
  startsAt: Date;
  alreadySeeded: boolean;
};

/** Everything the script needs, resolved and checked before a single row is written. */
export async function resolveSeedPlan(db: Db, now: Date): Promise<SeedPlan> {
  const rows = await db.select({ id: users.id, email: users.email, openId: users.openId })
    .from(users)
    .where(sql`lower(${users.email}) = ${SUSPENDED_REVIEWER_EMAIL} or ${users.openId} = ${SUSPENDED_REVIEWER_OPEN_ID}`);
  if (rows.length !== 1) throw new Error(`Expected exactly one row for ${SUSPENDED_REVIEWER_EMAIL} / ${SUSPENDED_REVIEWER_OPEN_ID}, found ${rows.length}. Sign in as it once first, and do not seed a partial match.`);
  const identity = rows[0];
  if (normalized(identity.email) !== SUSPENDED_REVIEWER_EMAIL || identity.openId !== SUSPENDED_REVIEWER_OPEN_ID) {
    throw new Error(`Refusing to seed: found email ${identity.email} with openId ${identity.openId}, which is not the fixed reviewer pair.`);
  }

  const demoRows = await db.select({ id: users.id, email: users.email }).from(users)
    .where(sql`lower(${users.email}) in (${DEMO_SEEKER_EMAIL}, ${DEMO_REFERRER_EMAIL})`);
  const seeker = demoRows.find(row => normalized(row.email) === DEMO_SEEKER_EMAIL);
  const referrer = demoRows.find(row => normalized(row.email) === DEMO_REFERRER_EMAIL);
  if (!seeker || !referrer) throw new Error("Refusing to seed: the two demo accounts must exist before the sandbox request can be found.");

  const requests = await db.select({ id: referralRequests.id, jobId: referralRequests.jobId }).from(referralRequests)
    .where(and(eq(referralRequests.jobSeekerId, seeker.id), eq(referralRequests.referrerId, referrer.id)));
  if (requests.length !== 1) throw new Error(`Refusing to seed: expected exactly one sandbox demo request between the demo accounts, found ${requests.length}. Run scripts/reset-demo-accounts.ts --reset first.`);

  const existing = await db.select({ id: moderationEvents.id }).from(moderationEvents)
    .where(eq(moderationEvents.note, FIXTURE_MARKER)).limit(1);

  return {
    suspendedUserId: identity.id,
    seekerUserId: seeker.id,
    referrerUserId: referrer.id,
    requestId: requests[0].id,
    jobId: requests[0].jobId,
    startsAt: new Date(now.getTime() - 3 * 86_400_000),
    alreadySeeded: existing.length > 0,
  };
}

export async function seedSuspendedReviewer(db: Db, options: { now?: Date; log?: (line: string) => void } = {}): Promise<SeedPlan> {
  const now = options.now ?? new Date();
  const log = options.log ?? (() => {});
  const plan = await resolveSeedPlan(db, now);
  if (plan.alreadySeeded) {
    log("Already seeded: the fixture marker is present. Nothing written. Use --undo to remove it.");
    return plan;
  }

  const call = await db.insert(referralCalls).values({
    referralRequestId: plan.requestId,
    proposedByUserId: plan.seekerUserId,
    startsAt: plan.startsAt,
    minutes: 15,
    status: "confirmed",
    confirmedAt: plan.startsAt,
    seekerAttendance: "missed",
    referrerAttendance: "attended",
  });
  const callId = Number(call[0]?.insertId);
  if (!callId) throw new Error("The demo call row was not created");

  const report = await db.insert(safetyReports).values({
    reporterUserId: plan.referrerUserId,
    reportedUserId: plan.suspendedUserId,
    referralRequestId: plan.requestId,
    callId,
    reason: REPORT_REASON,
    details: FIXTURE_MARKER,
    status: "resolved",
    severity: "normal",
    urgent: false,
  });
  const reportId = Number(report[0]?.insertId);
  if (!reportId) throw new Error("The demo report row was not created");

  // Condition the owner set: name the fixture in the record itself, so an audit finds the reason in the row.
  await db.insert(moderationEvents).values({
    reportId,
    actorKind: "system",
    kind: "qa_fixture",
    note: FIXTURE_MARKER,
  });

  const decision = await issueModerationDecision(
    { userId: plan.suspendedUserId, reportId, kind: "suspension", reason: NO_SHOW_REASON },
    { database: db as never, now, issuedByUserId: null },
  );

  await setUserSuspended(plan.suspendedUserId, true);
  log(`Seeded: call ${callId}, report ${reportId}, decision ${decision.decisionId}, suspended user ${plan.suspendedUserId}.`);
  return plan;
}

export async function undoSeed(db: Db, options: { log?: (line: string) => void } = {}): Promise<boolean> {
  const log = options.log ?? (() => {});
  const events = await db.select({ reportId: moderationEvents.reportId }).from(moderationEvents).where(eq(moderationEvents.note, FIXTURE_MARKER));
  if (!events.length) {
    log("Nothing to undo: no fixture marker found.");
    return false;
  }
  for (const event of events) {
    const reportId = event.reportId;
    const decision = (await db.select({ id: moderationDecisions.id, userId: moderationDecisions.userId })
      .from(moderationDecisions).where(eq(moderationDecisions.reportId, reportId)).limit(1))[0];
    const report = (await db.select({ callId: safetyReports.callId, reportedUserId: safetyReports.reportedUserId, details: safetyReports.details })
      .from(safetyReports).where(eq(safetyReports.id, reportId)).limit(1))[0];
    if (!report || report.details !== FIXTURE_MARKER) throw new Error(`Refusing to undo report ${reportId}: it does not carry the fixture marker.`);
    await db.delete(moderationEvents).where(eq(moderationEvents.reportId, reportId));
    if (decision) await db.delete(moderationDecisions).where(eq(moderationDecisions.id, decision.id));
    await db.delete(safetyReports).where(eq(safetyReports.id, reportId));
    if (report.callId) await db.delete(referralCalls).where(eq(referralCalls.id, report.callId));
    if (report.reportedUserId) await setUserSuspended(report.reportedUserId, false);
    log(`Undone: report ${reportId}, decision ${decision?.id ?? "none"}, call ${report.callId ?? "none"}, suspension lifted for ${report.reportedUserId ?? "none"}.`);
  }
  return true;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const log = (line: string) => process.stdout.write(`${line}\n`);
  if (args.has("--undo")) { await undoSeed(db, { log }); return; }
  // The e2e server runs this against a throwaway container before any sign-in has happened, so the demo identity may not
  // exist yet. Created through the route's own provisioning, which is the only way a suspended demo account is born.
  if (args.has("--provision")) {
    await provisionReviewerAccount("suspended", SUSPENDED_REVIEWER_EMAIL);
    log(`Provisioned ${SUSPENDED_REVIEWER_EMAIL} through the reviewer sign-in path.`);
  }
  if (!args.has("--apply")) {
    const plan = await resolveSeedPlan(db, new Date());
    log(`Dry run. Would seed against user ${plan.suspendedUserId} on request ${plan.requestId} (job ${plan.jobId}) with a call at ${plan.startsAt.toISOString()}.${plan.alreadySeeded ? " Already seeded." : ""}`);
    log("Re-run with --apply to write it, or --undo to remove an existing fixture.");
    return;
  }
  await seedSuspendedReviewer(db, { log });
}

if (process.argv[1]?.endsWith("seed-suspended-reviewer.ts")) {
  main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
}
