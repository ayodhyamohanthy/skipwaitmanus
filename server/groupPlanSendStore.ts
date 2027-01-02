/**
 * GROUP-send storage (§6.8, §4.3): MySQL adapters for the delegation reads/writes and the send service.
 * No route mounts these yet (GROUP-api owns mounting). Applied 0128 tables only; no migration.
 *
 * Send lock order, stable for every caller: approval (X) -> delegation (X) -> group (S) -> allocation (S),
 * then the unchanged creator's wallet and request locks. A revocation takes only the delegation row (X), so
 * revoke and send serialize there; grants and refunds take the group first, so a send and a grant never
 * hold group-plan rows in opposite orders. The transaction is SERIALIZABLE, as the D-480 seam's caller is:
 * every read before the creator's wallet lock is a locking read, so the creator's open-request and company
 * counts see each committed request. Deadlocks and lock waits retry the whole transaction up to three times;
 * the creator's own idempotency key makes a retry after commit a replay, never a second request or charge.
 * Every network read (job link, company, title) happens in `prepareRequest`, before any lock.
 */
import { and, count, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import {
  canonicalPeople, groupPlanAllocations, groupPlanDelegations, groupPlanGroups, groupPlanSendApprovals,
  operationalActivityLogs, userBlocks, users,
} from "../drizzle/schema";
import { delegationSchema, sendApprovalSchema, type Delegation, type SendApproval } from "../shared/groupPlan";
import { InsufficientCreditsError, CreditSpendConflictError, type LedgerTx } from "./creditLedger";
import {
  CompanyLinkMismatchError, ReferralIdempotencyConflictError, createPreparedCompanyReferralRequestInTx,
  prepareCompanyReferralRequestOutsideTx, type PreparedCompanyReferralRequestHandle,
} from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { getCompanyDirectoryEntry } from "./companyDirectory";
import { BlockedPersonalLinkError } from "./blockedPairs";
import { OwnEmployerError } from "./ownEmployerGuard";
import {
  AskPriceChangedError, CompanyCapReachedError, CoverageOpenedUpError, OpenAskSlotCapError, PlanLimitError,
  ReferralPricingUnavailableError,
} from "./planGates";
import type { GroupPlanDelegationAllocation, GroupPlanDelegationEvent, GroupPlanDelegationStore } from "./groupPlanDelegation";
import type { GroupPlanDb } from "./groupPlanStore";
import {
  GroupPlanSendRefusalError,
  type GroupPlanSendCreated, type GroupPlanSendEvent, type GroupPlanSendRefusal, type GroupPlanSendStore,
  type GroupPlanSendTransaction,
} from "./groupPlanSend";

type Queryable = Pick<GroupPlanDb, "select">;
const iso = (value: Date): string => value.toISOString();

function errorCodeOf(error: unknown): string | undefined {
  const source = error as { code?: unknown; cause?: unknown } | null;
  if (typeof source?.code === "string") return source.code;
  return source?.cause ? errorCodeOf(source.cause) : undefined;
}
const isLockConflict = (error: unknown): boolean => {
  const code = errorCodeOf(error);
  return code === "ER_LOCK_DEADLOCK" || code === "ER_LOCK_WAIT_TIMEOUT";
};

export function decodeGroupPlanDelegation(row: typeof groupPlanDelegations.$inferSelect): Delegation {
  return delegationSchema.parse({
    version: 1, id: row.id, groupId: row.groupId, buyerId: row.buyerCanonicalPersonId,
    candidateId: row.candidateCanonicalPersonId, allocationId: row.allocationId, revision: row.revision,
    scope: row.scope, consentVersion: row.consentVersion, consentedAt: iso(row.consentedAt),
    expiresAt: iso(row.expiresAt), revokedAt: row.revokedAt ? iso(row.revokedAt) : null,
  });
}

export function decodeGroupPlanSendApproval(row: typeof groupPlanSendApprovals.$inferSelect): SendApproval {
  return sendApprovalSchema.parse({
    version: 1, id: row.id, groupId: row.groupId, delegationId: row.delegationId, delegationRevision: row.delegationRevision,
    buyerId: row.buyerCanonicalPersonId, candidateId: row.candidateCanonicalPersonId, jobUrl: row.jobUrl,
    companySlug: row.companySlug, candidateMessage: row.candidateMessage, documentIds: row.documentIds,
    acceptedCost: row.acceptedCost, quoteFingerprint: row.quoteFingerprint, idempotencyKey: row.idempotencyKey,
    createdAt: iso(row.createdAt), expiresAt: iso(row.expiresAt), state: row.state,
    approvedAt: row.approvedAt ? iso(row.approvedAt) : null, requestId: row.requestId,
  });
}

const allocationFacts = (row: typeof groupPlanAllocations.$inferSelect): GroupPlanDelegationAllocation => ({
  id: row.id, groupId: row.groupId, buyerCanonicalPersonId: row.buyerCanonicalPersonId,
  candidateId: row.candidateCanonicalPersonId, state: row.state,
  paidAt: row.paidAt ? iso(row.paidAt) : null, claimedAt: row.claimedAt ? iso(row.claimedAt) : null,
});

/** A person is available when their canonical record is active and at least one account is not suspended. */
async function personState(db: Queryable, canonicalPersonId: number): Promise<{ suspended: boolean; deleted: boolean }> {
  const [person] = await db.select({ suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, canonicalPersonId)).limit(1);
  const accounts = await db.select({ suspended: users.suspended }).from(users).where(eq(users.canonicalPersonId, canonicalPersonId));
  if (!person || accounts.length === 0) return { suspended: false, deleted: true };
  return { suspended: person.suspended || person.reviewReason !== null || accounts.every(account => account.suspended), deleted: false };
}

/** Any block between any account of either person, in either direction. */
async function blocked(db: Queryable, firstPersonId: number, secondPersonId: number): Promise<boolean> {
  const accounts = await db.select({ id: users.id, personId: users.canonicalPersonId }).from(users)
    .where(inArray(users.canonicalPersonId, [firstPersonId, secondPersonId]));
  const first = accounts.filter(account => account.personId === firstPersonId).map(account => account.id);
  const second = accounts.filter(account => account.personId === secondPersonId).map(account => account.id);
  if (first.length === 0 || second.length === 0) return false;
  const rows = await db.select({ id: userBlocks.id }).from(userBlocks).where(or(
    and(inArray(userBlocks.blockerUserId, first), inArray(userBlocks.blockedUserId, second)),
    and(inArray(userBlocks.blockerUserId, second), inArray(userBlocks.blockedUserId, first)),
  )).limit(1);
  return rows.length > 0;
}

/** Read/write adapter for `authorizeBuyerDelegation`, consent and revocation over the applied 0128 table. */
export function createGroupPlanDelegationDbStore(db: GroupPlanDb): GroupPlanDelegationStore {
  return {
    async getAllocation(allocationId) {
      const [row] = await db.select().from(groupPlanAllocations).where(eq(groupPlanAllocations.id, allocationId)).limit(1);
      return row ? allocationFacts(row) : undefined;
    },
    async getDelegation(delegationId) {
      const [row] = await db.select().from(groupPlanDelegations).where(eq(groupPlanDelegations.id, delegationId)).limit(1);
      return row ? decodeGroupPlanDelegation(row) : undefined;
    },
    async latestForAllocation(allocationId) {
      const [row] = await db.select().from(groupPlanDelegations).where(eq(groupPlanDelegations.allocationId, allocationId))
        .orderBy(desc(groupPlanDelegations.revision)).limit(1);
      return row ? decodeGroupPlanDelegation(row) : undefined;
    },
    async insertDelegation(delegation) {
      try {
        await db.insert(groupPlanDelegations).values({
          id: delegation.id, groupId: delegation.groupId, allocationId: delegation.allocationId,
          buyerCanonicalPersonId: delegation.buyerId, candidateCanonicalPersonId: delegation.candidateId,
          revision: delegation.revision, scope: delegation.scope, consentVersion: delegation.consentVersion,
          consentedAt: new Date(delegation.consentedAt), expiresAt: new Date(delegation.expiresAt), revokedAt: null,
        });
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },
    async revokeDelegation({ delegationId, revokedAt }) {
      // One conditional update: it waits on a send holding the delegation row, so whichever commits first wins.
      const changed = await db.update(groupPlanDelegations).set({ revokedAt: new Date(revokedAt) })
        .where(and(eq(groupPlanDelegations.id, delegationId), isNull(groupPlanDelegations.revokedAt)));
      return Number(changed[0]?.affectedRows ?? 0) === 1;
    },
    accountState: canonicalPersonId => personState(db, canonicalPersonId),
    async recordEvent(event: GroupPlanDelegationEvent) {
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: event.action, outcome: event.outcome, resourceType: "group_plan_delegation",
        resourceId: (event.delegationId ?? event.allocationId ?? "").slice(0, 120) || null,
        metadata: JSON.stringify({ canonicalPersonId: event.canonicalPersonId ?? null, allocationId: event.allocationId ?? null, reason: event.detail ?? null }),
      });
    },
  };
}

/** Maps the unchanged creator's refusals; anything else is a real failure and propagates. */
export function groupPlanSendCreatorRefusal(error: unknown): GroupPlanSendRefusalError | undefined {
  if (error instanceof GroupPlanSendRefusalError) return error;
  if (error instanceof AskPriceChangedError) return new GroupPlanSendRefusalError("quote_changed", error.currentCost);
  if (error instanceof InsufficientCreditsError) return new GroupPlanSendRefusalError("insufficient_credits");
  if (error instanceof CreditSpendConflictError || error instanceof ReferralIdempotencyConflictError) return new GroupPlanSendRefusalError("request_conflict");
  if (error instanceof OpenAskSlotCapError || error instanceof CompanyCapReachedError || error instanceof CoverageOpenedUpError
    || error instanceof PlanLimitError || error instanceof ReferralPricingUnavailableError || error instanceof OwnEmployerError
    || error instanceof BlockedPersonalLinkError || error instanceof CompanyLinkMismatchError) {
    return new GroupPlanSendRefusalError("request_refused");
  }
  const message = error instanceof Error ? error.message : "";
  if (/^One or more resume documents/.test(message)) return new GroupPlanSendRefusalError("invalid_attachment");
  if (/^(This job|We could not|The confirmed company|A Target Role URL)/.test(message)) return new GroupPlanSendRefusalError("request_refused");
  return undefined;
}

export type GroupPlanSendDbStoreOptions = {
  /** The listed company's name and official domains by slug; the default reads the company directory. */
  getCompanyDirectoryEntry?: (slug: string) => Promise<{ name: string; domains: string[] } | undefined>;
  prepare?: typeof prepareCompanyReferralRequestOutsideTx;
  create?: typeof createPreparedCompanyReferralRequestInTx;
  /** Test seam: runs inside the transaction after the creator returns and before the proposal completes. */
  afterCreate?: () => Promise<void>;
};

export function createGroupPlanSendDbStore(db: GroupPlanDb, options: GroupPlanSendDbStoreOptions = {}): GroupPlanSendStore<PreparedCompanyReferralRequestHandle> {
  const directoryEntry = options.getCompanyDirectoryEntry ?? getCompanyDirectoryEntry;
  const prepare = options.prepare ?? prepareCompanyReferralRequestOutsideTx;
  const create = options.create ?? createPreparedCompanyReferralRequestInTx;
  const logEvent = async (writer: Pick<GroupPlanDb, "insert">, event: GroupPlanSendEvent) => {
    await writer.insert(operationalActivityLogs).values({
      actorUserId: event.actorUserId, action: event.action, outcome: event.outcome, resourceType: "group_plan_send_approval",
      resourceId: (event.approvalId ?? event.delegationId ?? "").slice(0, 120) || null,
      metadata: JSON.stringify({
        actorRole: event.actorRole, agent: false, delegationId: event.delegationId ?? null,
        preparerPersonId: event.preparerPersonId ?? null, candidatePersonId: event.candidatePersonId ?? null,
        requestId: event.requestId ?? null, reason: event.detail ?? null,
      }),
    });
  };

  return {
    async readApproval(approvalId) {
      const [row] = await db.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.id, approvalId)).limit(1);
      return row ? decodeGroupPlanSendApproval(row) : undefined;
    },
    async findProposalByKey(candidatePersonId, idempotencyKey) {
      const [row] = await db.select().from(groupPlanSendApprovals).where(and(
        eq(groupPlanSendApprovals.candidateCanonicalPersonId, candidatePersonId), eq(groupPlanSendApprovals.idempotencyKey, idempotencyKey),
      )).limit(1);
      return row ? decodeGroupPlanSendApproval(row) : undefined;
    },
    async insertProposal(approval, { maxOpen, now }) {
      return db.transaction(async tx => {
        // Same order as a send: the delegation row first, so a proposal never lands on a revoked permission.
        const [delegation] = await tx.select().from(groupPlanDelegations).where(eq(groupPlanDelegations.id, approval.delegationId)).for("update");
        if (!delegation || delegation.revokedAt !== null || delegation.expiresAt.getTime() <= now.getTime()
          || delegation.revision !== approval.delegationRevision || delegation.groupId !== approval.groupId
          || delegation.buyerCanonicalPersonId !== approval.buyerId || delegation.candidateCanonicalPersonId !== approval.candidateId) {
          return "inactive" as const;
        }
        const [open] = await tx.select({ open: count() }).from(groupPlanSendApprovals).where(and(
          eq(groupPlanSendApprovals.delegationId, approval.delegationId), eq(groupPlanSendApprovals.state, "proposed"),
          gt(groupPlanSendApprovals.expiresAt, now),
        ));
        if (Number(open?.open ?? 0) >= maxOpen) return "limit" as const;
        try {
          await tx.insert(groupPlanSendApprovals).values({
            id: approval.id, groupId: approval.groupId, delegationId: approval.delegationId,
            delegationRevision: approval.delegationRevision, buyerCanonicalPersonId: approval.buyerId,
            candidateCanonicalPersonId: approval.candidateId, jobUrl: approval.jobUrl, companySlug: approval.companySlug,
            candidateMessage: approval.candidateMessage, documentIds: [...approval.documentIds], acceptedCost: approval.acceptedCost,
            quoteFingerprint: approval.quoteFingerprint, idempotencyKey: approval.idempotencyKey, state: approval.state,
            createdAt: new Date(approval.createdAt), expiresAt: new Date(approval.expiresAt), approvedAt: null, requestId: null,
          });
        } catch (error) {
          if (isDuplicateKeyError(error)) return "duplicate" as const;
          throw error;
        }
        return "inserted" as const;
      });
    },
    async listForCandidate(candidatePersonId, limit) {
      const rows = await db.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.candidateCanonicalPersonId, candidatePersonId))
        .orderBy(desc(groupPlanSendApprovals.createdAt), desc(groupPlanSendApprovals.id)).limit(limit);
      return rows.map(decodeGroupPlanSendApproval);
    },
    async listForDelegation(delegationId, limit) {
      const rows = await db.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.delegationId, delegationId))
        .orderBy(desc(groupPlanSendApprovals.createdAt), desc(groupPlanSendApprovals.id)).limit(limit);
      return rows.map(decodeGroupPlanSendApproval);
    },
    async companyListed(companySlug) {
      return Boolean(await directoryEntry(companySlug));
    },
    blockedBetween: (first, second) => blocked(db, first, second),
    async prepareRequest(userId, input) {
      const company = await directoryEntry(input.companySlug);
      if (!company) return { ok: false, code: "company_unavailable" };
      try {
        const prepared = await prepare(userId, {
          targetRoleUrl: input.targetRoleUrl, submittedTargetRoleUrl: input.targetRoleUrl,
          selectedCompany: { name: company.name, domains: [...company.domains] },
          personalPitch: input.personalPitch, attachmentIds: [...input.attachmentIds],
          idempotencyKey: input.idempotencyKey, expectedCost: input.expectedCost,
          // GROUP-plan send (2 Jan 2027): the buyer's prepaid seat pays, so the candidate's own card is not the funder.
          fundedByPrepaidSeat: true,
        });
        return { ok: true, prepared };
      } catch (error) {
        const refusal = groupPlanSendCreatorRefusal(error);
        if (refusal) return { ok: false, code: refusal.code };
        throw error;
      }
    },
    async withLockedApproval(approvalId, run) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await db.transaction(async raw => {
            const tx = raw as unknown as LedgerTx;
            const [approvalRow] = await tx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.id, approvalId)).for("update");
            if (!approvalRow) throw new GroupPlanSendRefusalError("not_found");
            const [delegationRow] = await tx.select().from(groupPlanDelegations).where(eq(groupPlanDelegations.id, approvalRow.delegationId)).for("update");
            await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups).where(eq(groupPlanGroups.id, approvalRow.groupId)).for("share");
            const [allocationRow] = delegationRow
              ? await tx.select().from(groupPlanAllocations).where(eq(groupPlanAllocations.id, delegationRow.allocationId)).for("share")
              : [];
            const transaction: GroupPlanSendTransaction<PreparedCompanyReferralRequestHandle> = {
              approval: decodeGroupPlanSendApproval(approvalRow),
              delegation: delegationRow ? decodeGroupPlanDelegation(delegationRow) : undefined,
              allocation: allocationRow ? allocationFacts(allocationRow) : undefined,
              accountState: personId => personState(tx, personId),
              async callerActive(caller) {
                const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
                  .from(users).where(eq(users.id, caller.userId)).limit(1);
                return Boolean(account && !account.suspended && account.canonicalPersonId === caller.canonicalPersonId);
              },
              blockedBetween: (first, second) => blocked(tx, first, second),
              async createRequest(prepared): Promise<GroupPlanSendCreated> {
                let created: Awaited<ReturnType<typeof createPreparedCompanyReferralRequestInTx>>;
                try {
                  created = await create(tx, prepared);
                } catch (error) {
                  throw groupPlanSendCreatorRefusal(error) ?? error;
                }
                await options.afterCreate?.();
                return {
                  requestId: created.requestId, companyDomain: created.companyDomain,
                  coverageStatus: created.coverageStatus === "waiting_for_company_coverage" ? "waiting_for_company_coverage" : "covered",
                  replayed: created.replayed === true,
                };
              },
              async markSent(update) {
                const changed = await tx.update(groupPlanSendApprovals).set({
                  state: "sent", approvedAt: new Date(update.approvedAt), requestId: update.requestId,
                  documentIds: [...update.documentIds], candidateMessage: update.candidateMessage,
                  acceptedCost: update.acceptedCost, quoteFingerprint: update.quoteFingerprint,
                }).where(and(eq(groupPlanSendApprovals.id, approvalId), eq(groupPlanSendApprovals.state, "proposed")));
                if (Number(changed[0]?.affectedRows ?? 0) !== 1) throw new GroupPlanSendRefusalError("request_conflict");
              },
              async markDenied() {
                const changed = await tx.update(groupPlanSendApprovals).set({ state: "denied" })
                  .where(and(eq(groupPlanSendApprovals.id, approvalId), eq(groupPlanSendApprovals.state, "proposed")));
                if (Number(changed[0]?.affectedRows ?? 0) !== 1) throw new GroupPlanSendRefusalError("request_conflict");
              },
              async markExpired() {
                const changed = await tx.update(groupPlanSendApprovals).set({ state: "expired" })
                  .where(and(eq(groupPlanSendApprovals.id, approvalId), eq(groupPlanSendApprovals.state, "proposed")));
                if (Number(changed[0]?.affectedRows ?? 0) !== 1) throw new GroupPlanSendRefusalError("request_conflict");
              },
              recordEvent: event => logEvent(tx, event),
            };
            return run(transaction);
          }, { isolationLevel: "serializable" });
        } catch (error) {
          if (isLockConflict(error) && attempt < 2) continue;
          if (isLockConflict(error)) throw new GroupPlanSendRefusalError("request_conflict");
          throw error;
        }
      }
    },
    recordEvent: event => logEvent(db, event),
  };
}

export type { GroupPlanSendRefusal };
