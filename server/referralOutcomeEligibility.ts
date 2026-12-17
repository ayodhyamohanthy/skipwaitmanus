import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { canonicalPeople, referralTransitionEvents, userBlocks, users } from "../drizzle/schema";
import { isPostApprovalReferralStatus } from "../shared/referral";
import { isSandboxAccount, isSandboxReferrer, isSandboxSeeker } from "../shared/sandboxRequests";
import type { LedgerTx } from "./creditLedger";

export type OutcomeSource = Pick<LedgerTx, "select">;
export type OutcomeDatabase = MySql2Database<Record<string, unknown>>;
export type OutcomeRequestRow = {
  id: number;
  jobId: number;
  jobSeekerId: number;
  referrerId: number | null;
  status: string;
};
export type OutcomeAccountFact = {
  id: number;
  canonicalPersonId: number | null;
  suspended: boolean;
  email: string | null;
  role?: string | null;
};
export type OutcomePersonFact = { id: number; suspended: boolean };
export type OutcomeTransitionFact = { id: number; action: string; resultingStatus: string; actorUserId: number };
export type OutcomeEpoch = { acceptEventId: number; acceptedReferrerUserId: number };

export const OUTCOME_ACCEPTANCE_ACTIONS = ["approve", "review", "step_back", "referred_lapse"] as const;

/** Current acceptance epoch: the latest acceptance/revocation cycle event must be an approval. */
export function resolveReferralOutcomeEpoch(events: readonly OutcomeTransitionFact[]): OutcomeEpoch | null {
  let latest: OutcomeTransitionFact | undefined;
  for (const event of events) {
    if (!(OUTCOME_ACCEPTANCE_ACTIONS as readonly string[]).includes(event.action)) continue;
    if (!latest || event.id > latest.id) latest = event;
  }
  if (!latest || (latest.action !== "approve" && latest.action !== "review") || latest.resultingStatus !== "approved") return null;
  return { acceptEventId: latest.id, acceptedReferrerUserId: latest.actorUserId };
}

/** A real intro_made progress or seeker_confirmed_referred event after this epoch's acceptance. */
export function hasReferralOutcomeReferredProof(events: readonly OutcomeTransitionFact[], acceptEventId: number): boolean {
  return events.some(event => event.id > acceptEventId
    && (event.action === "seeker_confirmed_referred"
      || (event.action === "progress" && event.resultingStatus === "intro_made")));
}

export type OutcomeEligibilityFacts = {
  request: OutcomeRequestRow | null;
  actorUserId: number;
  actorAccount: OutcomeAccountFact | null;
  actorPerson: OutcomePersonFact | null;
  seekerAccount: OutcomeAccountFact | null;
  seekerPerson: OutcomePersonFact | null;
  acceptedReferrerAccount: OutcomeAccountFact | null;
  acceptedReferrerPerson: OutcomePersonFact | null;
  epoch: OutcomeEpoch | null;
  referredProof: boolean;
  blocked: boolean;
};
export type OutcomeEligibilityFailure = "not_available" | "not_referred" | "work_email_code_required";
export type ReferralOutcomeAuthorization = {
  requestId: number;
  acceptEventId: number;
  reporterPersonId: number;
  partnerPersonId: number;
  reporterRole: "seeker" | "referrer";
  actorUserId: number;
  acceptedReferrerUserId: number;
  acceptedReferrerPersonId: number;
  canReport: boolean;
};
export type OutcomeEligibilityDecision =
  | { state: "authorized"; authorization: ReferralOutcomeAuthorization }
  | { state: "denied"; reason: OutcomeEligibilityFailure };

const denied = (reason: OutcomeEligibilityFailure): OutcomeEligibilityDecision => ({ state: "denied", reason });

/** Pure current-facts decision; storage rechecks it for reads, writes, replay and before commit. */
export function decideReferralOutcomeEligibility(
  facts: OutcomeEligibilityFacts,
  options: { referrerSessionFresh?: boolean; requireReferred?: boolean } = {},
): OutcomeEligibilityDecision {
  const request = facts.request;
  if (!request || !isPostApprovalReferralStatus(request.status)) return denied("not_available");
  const epoch = facts.epoch;
  if (!epoch || epoch.acceptedReferrerUserId !== request.referrerId) return denied("not_available");
  const seeker = facts.seekerAccount;
  const referrer = facts.acceptedReferrerAccount;
  const actor = facts.actorAccount;
  if (!seeker || !referrer || !actor || seeker.id !== request.jobSeekerId) return denied("not_available");
  if (seeker.suspended || referrer.suspended || actor.suspended) return denied("not_available");
  const seekerPersonId = seeker.canonicalPersonId;
  const referrerPersonId = referrer.canonicalPersonId;
  const actorPersonId = actor.canonicalPersonId;
  if (seekerPersonId === null || referrerPersonId === null || actorPersonId === null) return denied("not_available");
  if (seekerPersonId === referrerPersonId) return denied("not_available");
  if (!facts.seekerPerson || !facts.acceptedReferrerPerson || !facts.actorPerson) return denied("not_available");
  if (facts.seekerPerson.suspended || facts.acceptedReferrerPerson.suspended || facts.actorPerson.suspended) return denied("not_available");
  let reporterRole: "seeker" | "referrer";
  if (actorPersonId === seekerPersonId) reporterRole = "seeker";
  else if (actorPersonId === referrerPersonId) reporterRole = "referrer";
  else return denied("not_available");
  if (facts.blocked) return denied("not_available");
  const sandbox = isSandboxAccount(seeker.email) || isSandboxAccount(referrer.email);
  const sandboxPair = isSandboxSeeker(seeker.email) && isSandboxReferrer(referrer.email);
  if (sandbox && !sandboxPair) return denied("not_available");
  if (reporterRole === "referrer" && options.referrerSessionFresh !== true) return denied("work_email_code_required");
  const canReport = facts.referredProof === true;
  if (options.requireReferred && !canReport) return denied("not_referred");
  return {
    state: "authorized",
    authorization: {
      requestId: request.id,
      acceptEventId: epoch.acceptEventId,
      reporterPersonId: reporterRole === "seeker" ? seekerPersonId : referrerPersonId,
      partnerPersonId: reporterRole === "seeker" ? referrerPersonId : seekerPersonId,
      reporterRole,
      actorUserId: facts.actorUserId,
      acceptedReferrerUserId: epoch.acceptedReferrerUserId,
      acceptedReferrerPersonId: referrerPersonId,
      canReport,
    },
  };
}

const accountColumns = {
  id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email, role: users.role,
};
const eventColumns = {
  id: referralTransitionEvents.id, action: referralTransitionEvents.action,
  resultingStatus: referralTransitionEvents.resultingStatus, actorUserId: referralTransitionEvents.actorUserId,
};

/** Loads every fact the pure decision needs, under the caller's request lock when writing. */
export async function loadReferralOutcomeEligibilityFacts(
  source: OutcomeSource,
  input: { request: OutcomeRequestRow; actorUserId: number },
): Promise<OutcomeEligibilityFacts> {
  const { request, actorUserId } = input;
  const [actor] = await source.select(accountColumns).from(users).where(eq(users.id, actorUserId)).limit(1);
  const [seeker] = await source.select(accountColumns).from(users).where(eq(users.id, request.jobSeekerId)).limit(1);
  const events: OutcomeTransitionFact[] = await source.select(eventColumns).from(referralTransitionEvents)
    .where(eq(referralTransitionEvents.referralRequestId, request.id)).orderBy(asc(referralTransitionEvents.id));
  const epoch = resolveReferralOutcomeEpoch(events);
  const [referrer] = epoch
    ? await source.select(accountColumns).from(users).where(eq(users.id, epoch.acceptedReferrerUserId)).limit(1)
    : [];
  const personIds = Array.from(new Set([actor, seeker, referrer].flatMap(account => account?.canonicalPersonId == null ? [] : [account.canonicalPersonId])));
  const people = personIds.length
    ? await source.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople).where(inArray(canonicalPeople.id, personIds))
    : [];
  const personById = new Map(people.map(person => [person.id, person]));
  const seekerPersonId = seeker?.canonicalPersonId ?? null;
  const referrerPersonId = referrer?.canonicalPersonId ?? null;
  let blocked = false;
  if (seekerPersonId !== null && referrerPersonId !== null && seekerPersonId !== referrerPersonId) {
    const accounts = await source.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users)
      .where(inArray(users.canonicalPersonId, [seekerPersonId, referrerPersonId]));
    const seekerAccounts = accounts.filter(row => row.canonicalPersonId === seekerPersonId).map(row => row.id);
    const referrerAccounts = accounts.filter(row => row.canonicalPersonId === referrerPersonId).map(row => row.id);
    if (seekerAccounts.length && referrerAccounts.length) {
      const [block] = await source.select({ id: userBlocks.id }).from(userBlocks).where(or(
        and(inArray(userBlocks.blockerUserId, seekerAccounts), inArray(userBlocks.blockedUserId, referrerAccounts)),
        and(inArray(userBlocks.blockerUserId, referrerAccounts), inArray(userBlocks.blockedUserId, seekerAccounts)),
      )).limit(1);
      blocked = Boolean(block);
    }
  }
  const accountFact = (row: typeof actor): OutcomeAccountFact | null => row ? { ...row, role: row.role ?? null } : null;
  const personFact = (personId: number | null | undefined): OutcomePersonFact | null => {
    if (personId == null) return null;
    const person = personById.get(personId);
    return person ? { id: person.id, suspended: person.suspended } : null;
  };
  return {
    request, actorUserId,
    actorAccount: accountFact(actor), actorPerson: personFact(actor?.canonicalPersonId),
    seekerAccount: accountFact(seeker), seekerPerson: personFact(seekerPersonId),
    acceptedReferrerAccount: accountFact(referrer), acceptedReferrerPerson: personFact(referrerPersonId),
    epoch,
    referredProof: epoch ? hasReferralOutcomeReferredProof(events, epoch.acceptEventId) : false,
    blocked,
  };
}
