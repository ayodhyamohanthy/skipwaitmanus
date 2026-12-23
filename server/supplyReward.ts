// FLYWHEEL-supply-backend (D-473 / §8.2–8.4): supply reward lifecycle, banded
// allocation helpers, private aggregate summary and the 10% monthly guardrail.
//
// The storage table is created by `drizzle/deploy/0141_supply_reward_grants.sql`.
// Its Drizzle model is declared here for the runtime queries while the
// migration child's schema/reconcile stage (drizzle/schema.ts,
// server/schemaReconcile.ts) is still pending; both describe the same 17
// columns and named keys.
//
// Every path is dark while SUPPLY_REWARD_V2_ENABLED is false: the existing
// one-credit coverage reward and the included/free/purchased allocator run
// unchanged, and no supplyRewardGrants read or write occurs.
import { createHash } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { datetime, index, int, mysqlEnum, mysqlTable, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
import {
  canonicalPeople,
  companies,
  companyCoverageInvitations,
  companyDomains,
  notifications,
  profiles,
  referralRequests,
  referralTransitionEvents,
  tokenTransactions,
  users,
  verifiedLoginAliases,
} from "../drizzle/schema";
import { SUPPLY_REWARD_RULES, supplyRewardCycleKeySchema, supplyRewardExpiresAt, supplyRewardMonthKey, supplyRewardSummarySchema, supplyRewardUnlockStatus, type SupplyRewardSummary } from "../shared/supplyReward";
import { isSandboxAccount, isSandboxSeeker, SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { REFERRAL_LEVELS } from "../shared/planFamily";
import { isOwnEmployer } from "../shared/ownEmployer";
import { writeLedgerRow, type LedgerTx } from "./creditLedger";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { isDuplicateKeyError } from "./dbErrors";

export const supplyRewardGrants = mysqlTable("supplyRewardGrants", {
  id: int("id").autoincrement().primaryKey(),
  inviterCanonicalPersonId: int("inviterCanonicalPersonId").notNull(),
  inviterUserId: int("inviterUserId").notNull(),
  joinerCanonicalPersonId: int("joinerCanonicalPersonId").notNull(),
  joinerUserId: int("joinerUserId").notNull(),
  companyKey: varchar("companyKey", { length: 255 }).notNull(),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  invitationId: int("invitationId").notNull(),
  status: mysqlEnum("status", ["pending_first_decision", "unlocked", "capped", "expired"]).default("pending_first_decision").notNull(),
  grantedMonthKey: varchar("grantedMonthKey", { length: 7 }),
  unitsGranted: int("unitsGranted").default(3).notNull(),
  unitsRemaining: int("unitsRemaining").default(0).notNull(),
  unlockedAt: datetime("unlockedAt", { fsp: 3 }),
  expiresAt: datetime("expiresAt", { fsp: 3 }),
  unlockTransitionEventId: int("unlockTransitionEventId"),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("supply_reward_company_uq").on(table.inviterCanonicalPersonId, table.companyKey),
  uniqueIndex("supply_reward_joiner_uq").on(table.joinerCanonicalPersonId),
  uniqueIndex("supply_reward_invitation_uq").on(table.invitationId),
  index("supply_reward_available_idx").on(table.inviterCanonicalPersonId, table.status, table.expiresAt),
  index("supply_reward_month_idx").on(table.inviterCanonicalPersonId, table.grantedMonthKey),
  index("supply_reward_inviter_user_idx").on(table.inviterUserId),
  index("supply_reward_joiner_user_idx").on(table.joinerUserId),
]);
export type SupplyRewardGrantRow = typeof supplyRewardGrants.$inferSelect;

type SupplyRewardTx = Pick<LedgerTx, "select" | "insert" | "update">;

/** The notification copy the inviter receives at verification and at unlock (D-473 §8.2). */
export const SUPPLY_REWARD_PENDING_NOTICE_TITLE = "Supply reward pending";
export const SUPPLY_REWARD_UNLOCKED_NOTICE_TITLE = "Supply reward unlocked";
export const supplyRewardPendingNoticeBody = (companyDomain: string): string =>
  `A verified employee joined at ${companyDomain}. Your ${SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests unlock after their first decision on a request.`;
export const supplyRewardUnlockedNoticeBody = (): string =>
  `${SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests unlocked (valid for ${SUPPLY_REWARD_RULES.expiryDays} days).`;

/**
 * Ledger cycle identity for a grant, bounded to tokenTransactions.sourceCycleKey
 * (varchar(16)). The canonical `supply:<grantId>` fits for every grant ID up to
 * nine digits; a signed INT ID with more digits uses a deterministic 16-char
 * digest. The debit's creditGrantId = grant.id remains the authoritative link,
 * so replay and refund reconstruct the canonical `supply:<grantId>` cost key.
 */
export function supplyRewardLedgerCycleKey(grantId: number): string {
  const canonical = supplyRewardCycleKeySchema.parse(`supply:${grantId}`);
  return canonical.length <= 16 ? canonical : createHash("sha256").update(`supply-reward-cycle|${canonical}`).digest("hex").slice(0, 16);
}

/** Canonical public cost key for a locked grant row. */
export function supplyRewardCostCycleKey(grantId: number): string {
  return supplyRewardCycleKeySchema.parse(`supply:${grantId}`);
}

/** Read-only canonical person of a user row; null when the legacy account has not been linked yet. */
export async function canonicalPersonIdOfUserTx(tx: Pick<LedgerTx, "select">, userId: number): Promise<number | null> {
  const row = (await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1))[0];
  return row?.canonicalPersonId ?? null;
}

/**
 * Canonical person of a user row for reward attribution, creating one when the
 * legacy account has none (never merging on an unverified address; the same
 * isolation rule as an unverified login).
 */
export async function resolveCanonicalPersonIdTx(tx: SupplyRewardTx, userId: number, now: Date): Promise<number> {
  const locked = (await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1).for("update"))[0];
  if (!locked) throw new Error("Account not found");
  if (locked.canonicalPersonId !== null && locked.canonicalPersonId !== undefined) return locked.canonicalPersonId;
  const alias = (await tx.select({ canonicalPersonId: verifiedLoginAliases.canonicalPersonId }).from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, userId)).limit(1))[0];
  let personId = alias?.canonicalPersonId ?? null;
  if (personId === null) {
    const inserted = await tx.insert(canonicalPeople).values({ normalizedVerifiedEmail: null, suspended: false, reviewReason: null, sessionsValidAfter: now });
    personId = Number(inserted[0]?.insertId);
    if (!Number.isInteger(personId) || personId <= 0) throw new Error("Canonical person allocation failed");
  }
  const updated = await tx.update(users).set({ canonicalPersonId: personId }).where(and(eq(users.id, userId), isNull(users.canonicalPersonId)));
  if (Number(updated[0]?.affectedRows ?? 0) !== 1) {
    const current = (await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1))[0];
    if (current?.canonicalPersonId) return current.canonicalPersonId;
    throw new Error("Canonical person link failed");
  }
  return personId;
}

export type SupplyRewardEnrollmentOutcome =
  | { outcome: "pending"; grantId: number }
  | { outcome: "ineligible"; reason: "ineligible" | "reward_limit" }
  | { outcome: "unavailable" };

/**
 * At work-email verification with an active coverage invitation (D-473 §8.2):
 * create one pending grant (never spendable yet) after refusing self, sandbox,
 * own-employer (D-414) and duplicate-company/joiner attempts. The invitation is
 * marked ineligible on every refusal that concerns this joiner; the inviter is
 * told exactly when the reward unlocks.
 */
export async function createPendingSupplyRewardTx(
  tx: SupplyRewardTx,
  input: { invitationId: number; joinerUserId: number; workEmailDomain: string },
): Promise<SupplyRewardEnrollmentOutcome> {
  const now = new Date();
  const domain = input.workEmailDomain.trim().toLowerCase();
  const invitation = (await tx.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, input.invitationId)).limit(1).for("update"))[0];
  if (!invitation || invitation.status !== "active") return { outcome: "unavailable" };
  const markIneligible = async (reason: "ineligible" | "reward_limit"): Promise<SupplyRewardEnrollmentOutcome> => {
    await tx.update(companyCoverageInvitations).set({ status: "ineligible", joinerUserId: input.joinerUserId }).where(and(eq(companyCoverageInvitations.id, invitation.id), eq(companyCoverageInvitations.status, "active")));
    return { outcome: "ineligible", reason };
  };
  if (!domain || invitation.inviterUserId === input.joinerUserId) return markIneligible("ineligible");
  // D-956: a listed company's registered domains are one company (D-363, D-828); an unlisted domain stays a singleton.
  const invitationFamily = await resolveListedCompanyDomainFamily(tx, invitation.companyDomain);
  if (!invitationFamily.domains.includes(domain)) return markIneligible("ineligible");
  const inviterCanonicalPersonId = await resolveCanonicalPersonIdTx(tx, invitation.inviterUserId, now);
  const joinerCanonicalPersonId = await resolveCanonicalPersonIdTx(tx, input.joinerUserId, now);
  if (inviterCanonicalPersonId === joinerCanonicalPersonId) return markIneligible("ineligible");
  const parties = await tx.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, [invitation.inviterUserId, input.joinerUserId]));
  if (parties.some(row => isSandboxAccount(row.email))) return markIneligible("ineligible");
  const directoryCompany = (await tx.select({ companyId: companyDomains.companyId }).from(companyDomains)
    .innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(and(eq(companyDomains.domain, domain), eq(companies.status, "listed"))).limit(1))[0];
  const companyKey = directoryCompany ? `company:${directoryCompany.companyId}` : `domain:${domain}`;
  const directoryDomains = directoryCompany
    ? (await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, directoryCompany.companyId))).map(row => row.domain.trim().toLowerCase()).filter(Boolean)
    : [];
  const companyDomainsForGuard = Array.from(new Set([domain, ...directoryDomains]));
  const inviterAccounts = await tx.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, inviterCanonicalPersonId));
  const inviterUserIds = Array.from(new Set([invitation.inviterUserId, ...inviterAccounts.map(row => row.id)]));
  const inviterWorkEmails = await tx.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt }).from(profiles)
    .where(and(inArray(profiles.userId, inviterUserIds), isNotNull(profiles.workEmailVerifiedAt)));
  if (isOwnEmployer(inviterWorkEmails, companyDomainsForGuard)) return markIneligible("ineligible");
  const priorCompany = (await tx.select({ id: supplyRewardGrants.id }).from(supplyRewardGrants)
    .where(and(eq(supplyRewardGrants.inviterCanonicalPersonId, inviterCanonicalPersonId), eq(supplyRewardGrants.companyKey, companyKey))).limit(1))[0];
  const priorJoiner = (await tx.select({ id: supplyRewardGrants.id }).from(supplyRewardGrants)
    .where(eq(supplyRewardGrants.joinerCanonicalPersonId, joinerCanonicalPersonId)).limit(1))[0];
  if (priorCompany || priorJoiner) return markIneligible("reward_limit");
  let grantId: number;
  try {
    const inserted = await tx.insert(supplyRewardGrants).values({
      inviterCanonicalPersonId, inviterUserId: invitation.inviterUserId, joinerCanonicalPersonId, joinerUserId: input.joinerUserId,
      companyKey, companyDomain: domain, invitationId: invitation.id, status: "pending_first_decision", grantedMonthKey: null,
      unitsGranted: SUPPLY_REWARD_RULES.requestsPerCompany, unitsRemaining: 0, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null,
      createdAt: now, updatedAt: now,
    });
    grantId = Number(inserted[0]?.insertId);
  } catch (error) {
    if (isDuplicateKeyError(error)) return markIneligible("reward_limit");
    throw error;
  }
  if (!Number.isInteger(grantId) || grantId <= 0) throw new Error("Supply reward grant allocation failed");
  const completed = await tx.update(companyCoverageInvitations).set({ status: "completed", joinerUserId: input.joinerUserId, completedAt: now })
    .where(and(eq(companyCoverageInvitations.id, invitation.id), eq(companyCoverageInvitations.status, "active")));
  if (Number(completed[0]?.affectedRows ?? 0) !== 1) throw new Error("Coverage invitation changed during reward creation");
  await tx.insert(notifications).values({
    userId: invitation.inviterUserId, category: "system", title: SUPPLY_REWARD_PENDING_NOTICE_TITLE,
    body: supplyRewardPendingNoticeBody(domain), eventKey: `supply-reward-pending:${invitation.id}`,
  }).onDuplicateKeyUpdate({ set: { eventKey: `supply-reward-pending:${invitation.id}` } });
  return { outcome: "pending", grantId };
}

/**
 * Inside a real referrer decision transaction (approve, review or pass only;
 * never claim, never a sandbox request), after the transition event is written.
 * Unlocks the joiner's pending grant when the inviter has fewer than three
 * unlocks in this UTC month, otherwise marks it capped. The deciding referrer
 * receives nothing (D-055).
 */
export async function unlockSupplyRewardForDecisionTx(
  tx: SupplyRewardTx,
  input: { actorUserId: number; eventId: number; requestId: number; now: Date },
): Promise<{ status: "unlocked" | "capped" } | null> {
  const actor = (await tx.select({ canonicalPersonId: users.canonicalPersonId, email: users.email }).from(users).where(eq(users.id, input.actorUserId)).limit(1))[0];
  if (!actor || actor.canonicalPersonId === null || actor.canonicalPersonId === undefined || isSandboxAccount(actor.email)) return null;
  const request = (await tx.select({ jobSeekerId: referralRequests.jobSeekerId }).from(referralRequests).where(eq(referralRequests.id, input.requestId)).limit(1))[0];
  if (!request) return null;
  const seeker = (await tx.select({ email: users.email }).from(users).where(eq(users.id, request.jobSeekerId)).limit(1))[0];
  if (isSandboxSeeker(seeker?.email)) return null;
  const grant = (await tx.select().from(supplyRewardGrants)
    .where(and(eq(supplyRewardGrants.joinerCanonicalPersonId, actor.canonicalPersonId), eq(supplyRewardGrants.status, "pending_first_decision")))
    .limit(1).for("update"))[0];
  if (!grant) return null;
  // Deterministic lock order (§8.2): transition event -> joiner pending grant -> inviter canonical person -> inviter wallet.
  const inviterPerson = (await tx.select({ id: canonicalPeople.id }).from(canonicalPeople).where(eq(canonicalPeople.id, grant.inviterCanonicalPersonId)).limit(1).for("update"))[0];
  if (!inviterPerson) return null;
  const monthKey = supplyRewardMonthKey(input.now);
  const unlockedThisMonth = await tx.select({ id: supplyRewardGrants.id }).from(supplyRewardGrants)
    .where(and(eq(supplyRewardGrants.inviterCanonicalPersonId, grant.inviterCanonicalPersonId), eq(supplyRewardGrants.grantedMonthKey, monthKey), eq(supplyRewardGrants.status, "unlocked")));
  if (supplyRewardUnlockStatus(unlockedThisMonth.length) === "capped") {
    const capped = await tx.update(supplyRewardGrants).set({ status: "capped", unitsRemaining: 0, updatedAt: input.now })
      .where(and(eq(supplyRewardGrants.id, grant.id), eq(supplyRewardGrants.status, "pending_first_decision")));
    if (Number(capped[0]?.affectedRows ?? 0) !== 1) throw new Error("Supply reward grant changed during unlock");
    return { status: "capped" };
  }
  const units = SUPPLY_REWARD_RULES.requestsPerCompany;
  const expiresAt = supplyRewardExpiresAt(input.now);
  const updated = await tx.update(supplyRewardGrants).set({
    status: "unlocked", grantedMonthKey: monthKey, unitsRemaining: units, unlockedAt: input.now, expiresAt,
    unlockTransitionEventId: input.eventId, updatedAt: input.now,
  }).where(and(eq(supplyRewardGrants.id, grant.id), eq(supplyRewardGrants.status, "pending_first_decision")));
  if (Number(updated[0]?.affectedRows ?? 0) !== 1) throw new Error("Supply reward grant changed during unlock");
  // Audit row only: no wallet bucket changes. The deciding referrer (actor) stays untouched (D-055).
  await writeLedgerRow(tx as LedgerTx, {
    userId: grant.inviterUserId, role: "job_seeker", tokenCount: units, kind: "invite_reward_granted",
    source: "banded:supply_reward", sourceCycleKey: supplyRewardLedgerCycleKey(grant.id), idempotencyKey: `supply-unlock:${grant.id}`,
  });
  await tx.insert(notifications).values({
    userId: grant.inviterUserId, category: "system", title: SUPPLY_REWARD_UNLOCKED_NOTICE_TITLE,
    body: supplyRewardUnlockedNoticeBody(), eventKey: `supply-reward-unlocked:${grant.id}`,
  }).onDuplicateKeyUpdate({ set: { eventKey: `supply-reward-unlocked:${grant.id}` } });
  return { status: "unlocked" };
}

/**
 * Oldest-expiry active grant (and the active total) for a spender's canonical
 * person. Reads check `expiresAt > now` inline so an expired grant is never
 * quoted or spent even before the cleanup sweep runs.
 */
export async function readActiveSupplyRewardTx(
  tx: Pick<LedgerTx, "select">,
  userId: number,
  now: Date,
): Promise<{ personId: number | null; grant: SupplyRewardGrantRow | null; activeUnits: number }> {
  const personId = await canonicalPersonIdOfUserTx(tx, userId);
  if (personId === null) return { personId: null, grant: null, activeUnits: 0 };
  const grants = (await tx.select().from(supplyRewardGrants).where(and(
    eq(supplyRewardGrants.inviterCanonicalPersonId, personId),
    eq(supplyRewardGrants.status, "unlocked"),
    gt(supplyRewardGrants.unitsRemaining, 0),
    gt(supplyRewardGrants.expiresAt, now),
  )).orderBy(asc(supplyRewardGrants.expiresAt), asc(supplyRewardGrants.id)).for("update"))
    .sort((a, b) => (a.expiresAt?.getTime() ?? 0) - (b.expiresAt?.getTime() ?? 0) || a.id - b.id);
  const activeUnits = grants.reduce((sum, grant) => sum + grant.unitsRemaining, 0);
  return { personId, grant: grants[0] ?? null, activeUnits };
}

/** Marks unlocked grants past `expiresAt` as expired (optionally for one inviter). */
export async function expireSupplyRewardGrantsTx(tx: Pick<LedgerTx, "update">, now: Date, inviterCanonicalPersonId?: number): Promise<number> {
  const conditions = [eq(supplyRewardGrants.status, "unlocked"), lte(supplyRewardGrants.expiresAt, now)];
  if (inviterCanonicalPersonId !== undefined) conditions.push(eq(supplyRewardGrants.inviterCanonicalPersonId, inviterCanonicalPersonId));
  const updated = await tx.update(supplyRewardGrants).set({ status: "expired", unitsRemaining: 0, updatedAt: now }).where(and(...conditions));
  return Number(updated[0]?.affectedRows ?? 0);
}

const emptySummary = (): SupplyRewardSummary => supplyRewardSummarySchema.parse({
  verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0,
  activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0,
  monthlyCompaniesCap: SUPPLY_REWARD_RULES.monthlyCompaniesCap,
});

/** The signed-in seeker's private aggregate summary, keyed to their canonical person (§8.4). */
export async function readSupplyRewardSummaryTx(tx: SupplyRewardTx, userId: number, now: Date): Promise<SupplyRewardSummary> {
  const personId = await canonicalPersonIdOfUserTx(tx, userId);
  if (personId === null) return emptySummary();
  await expireSupplyRewardGrantsTx(tx, now, personId);
  const sandboxIds = new Set((await tx.select({ id: users.id }).from(users)
    .where(inArray(users.email, [SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]))).map(row => row.id));
  const grants = (await tx.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.inviterCanonicalPersonId, personId)))
    .filter(grant => !sandboxIds.has(grant.inviterUserId) && !sandboxIds.has(grant.joinerUserId));
  const monthKey = supplyRewardMonthKey(now);
  let pendingFirstDecisionCount = 0;
  let activeRewardRequestsRemaining = 0;
  let nextExpiresAt: Date | null = null;
  let monthlyCompaniesUnlocked = 0;
  const joinerUserIds = new Set<number>();
  for (const grant of grants) {
    joinerUserIds.add(grant.joinerUserId);
    if (grant.status === "pending_first_decision") pendingFirstDecisionCount += 1;
    if (grant.status === "unlocked" && grant.unitsRemaining > 0 && grant.expiresAt && grant.expiresAt.getTime() > now.getTime()) {
      activeRewardRequestsRemaining += grant.unitsRemaining;
      if (!nextExpiresAt || grant.expiresAt.getTime() < nextExpiresAt.getTime()) nextExpiresAt = grant.expiresAt;
    }
    if (grant.grantedMonthKey === monthKey) monthlyCompaniesUnlocked += 1;
  }
  let peopleHelpedByThem = 0;
  if (joinerUserIds.size > 0) {
    const helped = await tx.select({ jobSeekerId: referralRequests.jobSeekerId })
      .from(referralTransitionEvents)
      .innerJoin(referralRequests, eq(referralRequests.id, referralTransitionEvents.referralRequestId))
      .where(and(
        inArray(referralTransitionEvents.actorUserId, Array.from(joinerUserIds)),
        inArray(referralTransitionEvents.resultingStatus, ["approved", "intro_made"]),
      ));
    peopleHelpedByThem = new Set(helped.map(row => row.jobSeekerId).filter(id => !sandboxIds.has(id))).size;
  }
  return supplyRewardSummarySchema.parse({
    verifiedReferrersBroughtIn: grants.length,
    pendingFirstDecisionCount,
    peopleHelpedByThem,
    activeRewardRequestsRemaining,
    nextExpiresAt: nextExpiresAt ? nextExpiresAt.toISOString() : null,
    monthlyCompaniesUnlocked,
    monthlyCompaniesCap: SUPPLY_REWARD_RULES.monthlyCompaniesCap,
  });
}

export type MonthlySupplyRewardShare = { supplyRewardSends: number; paidExtraSends: number; ratio: number; exceedsTenPercent: boolean };
const monthKeyPattern = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * D-457 (3)(c) / D-473 §8.4: monthly `banded:supply_reward:*` credit spends
 * against paid `banded:purchased:*` extra-referral spends. The trigger is
 * strictly over 10% (exactly 10% does not exceed it); a month with paid sends
 * but no supply sends is 0, and supply sends with zero paid sends is infinite.
 */
export async function readMonthlySupplyRewardShare(db: Pick<LedgerTx, "select">, monthKey: string): Promise<MonthlySupplyRewardShare> {
  const match = monthKeyPattern.exec(monthKey);
  if (!match) throw new Error("Month key must be YYYY-MM");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  const supplySources = REFERRAL_LEVELS.map(band => `banded:supply_reward:${band}`);
  const paidSources = REFERRAL_LEVELS.map(band => `banded:purchased:${band}`);
  const rows = await db.select({ source: tokenTransactions.source }).from(tokenTransactions).where(and(
    eq(tokenTransactions.kind, "credit_spend"),
    inArray(tokenTransactions.source, [...supplySources, ...paidSources]),
    gte(tokenTransactions.createdAt, start),
    lt(tokenTransactions.createdAt, end),
  ));
  const supplyRewardSends = rows.filter(row => row.source !== null && row.source.startsWith("banded:supply_reward:")).length;
  const paidExtraSends = rows.filter(row => row.source !== null && row.source.startsWith("banded:purchased:")).length;
  const ratio = paidExtraSends === 0 ? (supplyRewardSends === 0 ? 0 : Number.POSITIVE_INFINITY) : supplyRewardSends / paidExtraSends;
  return { supplyRewardSends, paidExtraSends, ratio, exceedsTenPercent: supplyRewardSends > 0 && supplyRewardSends * 10 > paidExtraSends };
}
