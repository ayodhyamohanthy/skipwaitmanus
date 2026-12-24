// D-174-pool-nudges (D-193 §5.9): waiting-pool nudges.
//
// The switch (POOL_NUDGES_ENABLED) lives in shared/poolNudges.ts so server/db.ts
// can read it without an import cycle (D-384 (4)); it is re-exported here.
// Part 2, the pool review email, is the grant written at delivery
// (writeReviewGrantTx in server/db.ts) plus the hourly job in
// server/poolReviewEmail.ts.
import { and, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  canonicalPeople, companyDomains, notifications, profiles, referralAvailabilitySlots,
  referralRequestPasses, referralRequests, referrerEmploymentEvents, userBlocks, users,
} from "../drizzle/schema";
import { isSandboxSeeker } from "../shared/sandboxRequests";
import { blockedCounterpartsFailOpen } from "./blockedPairs";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import type { LedgerTx } from "./creditLedger";
import { enqueuePushNotificationTx } from "./pushNotificationStore";
import { DEFAULT_REFERRAL_CAPACITY } from "./referrerAvailability";

export { POOL_NUDGES_ENABLED } from "../shared/poolNudges";

/** The inserted row id from a drizzle insert result, or 0 when a duplicate/upsert wrote nothing new. */
export function insertedPushNotificationId(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  const id = header && typeof header === "object" && "insertId" in header ? Number(header.insertId) : 0;
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/** Fail closed for push: an unreadable block lookup suppresses the push, never the source notice. */
export async function pushPairBlockedTx(tx: any, userA: number, userB: number): Promise<boolean> {
  if (!userA || !userB) return false;
  if (userA === userB) return false;
  try {
    const row = (await tx.select({ id: userBlocks.id }).from(userBlocks).where(or(
      and(eq(userBlocks.blockerUserId, userA), eq(userBlocks.blockedUserId, userB)),
      and(eq(userBlocks.blockerUserId, userB), eq(userBlocks.blockedUserId, userA)),
    )).limit(1))[0];
    return row !== undefined;
  } catch {
    return true;
  }
}

export type ReferrerPushNotificationInput = {
  notification: unknown;
  recipientUserId: number;
  requestId: number;
  revision?: number | null;
  /** The company's domain family (resolved on main) the request belongs to. */
  companyDomains: readonly string[];
  kind: "referrer_request" | "referrer_released";
};

/**
 * PUSH-integration (§4.3): atomically enqueue one referrer update in the same
 * transaction as its source notification. Only a currently verified, unpaused,
 * under-capacity employee with no block with the seeker is admitted; every
 * other case creates no push event while the existing in-app/email notice stays
 * unchanged. Referrer events always carry the server-owned company id and
 * current employment-version snapshot.
 */
export async function enqueueReferrerNotificationPushTx(tx: any, input: ReferrerPushNotificationInput): Promise<void> {
  const notificationId = insertedPushNotificationId(input.notification);
  if (!notificationId || !Number.isInteger(input.recipientUserId) || input.recipientUserId <= 0 || !(input.requestId > 0)) return;
  const recipient = (await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, input.recipientUserId)).limit(1))[0];
  if (!recipient || recipient.suspended || !recipient.canonicalPersonId) return;
  const profile = (await tx.select({
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
    workEmailVerifiedAt: profiles.workEmailVerifiedAt, paused: profiles.paused, referralCapacity: profiles.referralCapacity,
  }).from(profiles).where(eq(profiles.userId, input.recipientUserId)).limit(1))[0];
  if (!profile || profile.paused || profile.accountType !== "referrer" || !profile.workEmailVerifiedAt || !profile.workEmailDomain) return;
  const workDomain = String(profile.workEmailDomain).trim().toLowerCase();
  const domains = input.companyDomains.map(domain => String(domain).trim().toLowerCase());
  if (!domains.includes(workDomain)) return;
  const person = (await tx.select({ suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, recipient.canonicalPersonId)).limit(1))[0];
  if (person && (person.suspended || person.reviewReason)) return;
  const request = (await tx.select({ jobSeekerId: referralRequests.jobSeekerId }).from(referralRequests)
    .where(eq(referralRequests.id, input.requestId)).limit(1))[0];
  if (!request) return;
  if (await pushPairBlockedTx(tx, input.recipientUserId, request.jobSeekerId)) return;
  const companyRow = (await tx.select({ companyId: companyDomains.companyId }).from(companyDomains)
    .where(eq(companyDomains.domain, workDomain)).limit(1))[0];
  if (!companyRow) return;
  const allocated = await tx.select({ id: referralAvailabilitySlots.id }).from(referralAvailabilitySlots).where(and(
    eq(referralAvailabilitySlots.referrerId, input.recipientUserId), eq(referralAvailabilitySlots.status, "allocated"),
  )).limit(10);
  if (allocated.length >= (profile.referralCapacity ?? DEFAULT_REFERRAL_CAPACITY)) return;
  const employment = await tx.select({
    employmentVersion: referrerEmploymentEvents.employmentVersion, kind: referrerEmploymentEvents.kind,
    nextCompanyDomain: referrerEmploymentEvents.nextCompanyDomain,
  }).from(referrerEmploymentEvents).where(eq(referrerEmploymentEvents.canonicalPersonId, recipient.canonicalPersonId));
  let employmentEpoch = 0;
  if (employment.length > 0) {
    let latest = employment[0];
    for (const row of employment) if (Number(row.employmentVersion) > Number(latest.employmentVersion)) latest = row;
    if (!latest || latest.kind === "gap" || latest.nextCompanyDomain !== workDomain) return;
    employmentEpoch = Number(latest.employmentVersion);
  }
  await enqueuePushNotificationTx(tx, {
    notificationId, canonicalPersonId: recipient.canonicalPersonId, recipientUserId: input.recipientUserId,
    kind: input.kind, requestId: input.requestId,
    ...(input.revision && input.revision > 0 ? { requestRevision: input.revision } : {}),
    companyId: companyRow.companyId, employmentEpoch,
  });
}
/** The in-app notice a released request writes to the company's other verified colleagues. */
export const POOL_RELEASE_NOTICE_KIND = "ask_released";
/** A release notice is a nudge, not a delivery: bound one release's fan-out. */
export const POOL_RELEASE_NOTICE_BATCH = 200;

export type PoolReleaseNoticeInput = {
  requestId: number;
  companyDomain: string;
  seekerUserId: number;
  /** The referrer whose pass or lapse released the request: never notified. */
  releasingReferrerId: number;
  /** The release transition's resulting revision: unique per release event. */
  revision: number;
};

/**
 * D-174-pool-nudges part 3: when a pass or a 48 h lapse releases a request, the
 * company's other verified colleagues who can now see it get one in-app notice.
 * The releasing referrer, anyone blocked with the seeker (either way) and anyone
 * who already passed are skipped. The notice never names the seeker, and the
 * eventKey makes a rerun of the same release a no-op. Callers gate on
 * `POOL_NUDGES_ENABLED` (server/db.ts), so the switch is read where it is mocked.
 */
export async function notifyColleaguesOfReleasedRequest(tx: Pick<LedgerTx, "select" | "insert">, input: PoolReleaseNoticeInput): Promise<number> {
  const companyDomain = input.companyDomain.trim().toLowerCase();
  if (!companyDomain) return 0;
  // D-393 (a): a sandbox request reaches no real person, so a release nudges nobody. The demo referrer is the only
  // referrer it may reach, and it is the releasing referrer here.
  const seekerEmail = (await tx.select({ email: users.email }).from(users).where(eq(users.id, input.seekerUserId)).limit(1))[0]?.email;
  if (isSandboxSeeker(seekerEmail)) return 0;
  const { domains } = await resolveListedCompanyDomainFamily(tx, companyDomain);
  const colleagues = await tx.select({ userId: profiles.userId }).from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
    .leftJoin(referralRequestPasses, and(eq(referralRequestPasses.referralRequestId, input.requestId), eq(referralRequestPasses.referrerId, profiles.userId)))
    .where(and(
      inArray(profiles.workEmailDomain, domains),
      eq(profiles.accountType, "referrer"),
      isNotNull(profiles.workEmailVerifiedAt),
      eq(profiles.paused, false),
      eq(users.suspended, false),
      or(isNull(canonicalPeople.suspended), eq(canonicalPeople.suspended, false)),
      ne(profiles.userId, input.releasingReferrerId),
      isNull(referralRequestPasses.id),
    ))
    .limit(POOL_RELEASE_NOTICE_BATCH);
  const candidates = Array.from(new Set(colleagues.map(row => Number(row.userId)).filter(id => Number.isInteger(id) && id > 0)));
  if (!candidates.length) return 0;
  const blocked = await blockedCounterpartsFailOpen(tx, input.seekerUserId, candidates, "pool_release_notice");
  const recipients = candidates.filter(userId => !blocked.has(userId));
  const title = `A referral request at ${companyDomain} is open again`;
  const body = `A verified employee at ${companyDomain} couldn't take it on, so it's open to you and your colleagues. Open your inbox to review it.`;
  for (const userId of recipients) {
    const eventKey = `pool-released:${input.requestId}:v${input.revision}:${userId}`.slice(0, 120);
    const notice = await tx.insert(notifications).values({ userId, category: "referral", kind: POOL_RELEASE_NOTICE_KIND, refId: input.requestId, title, body, eventKey }).onDuplicateKeyUpdate({ set: { eventKey } });
    await enqueueReferrerNotificationPushTx(tx, {
      notification: notice, recipientUserId: userId, requestId: input.requestId,
      revision: input.revision, companyDomains: domains, kind: "referrer_released",
    });
  }
  return recipients.length;
}
