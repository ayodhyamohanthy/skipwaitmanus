/**
 * GROUP-send (§6.8, §4.5, packet docs/plans/GROUP-plan-split.md): a buyer with the candidate's active
 * draft/propose permission proposes one referral request; only the candidate's own approval sends it, once,
 * through the existing referral creator. Behind GROUP_PLAN_ENABLED / GROUP_DELEGATED_SEND_ENABLED (off).
 *
 * Rules kept here, not only in copy:
 * - The buyer supplies a job link, a company and a draft note. Identities, documents, cost and expiry come
 *   from the server; a proposal stores no documents and the buyer never sees or picks candidate files.
 * - The candidate approves from their own session with their own documents, the exact final note and the
 *   cost they were quoted. The fingerprint binds that cost to this proposal's job, company and revision.
 * - Approval re-checks, inside one transaction under the delegation and proposal row locks: proposal owner,
 *   state and expiry; delegation revision, scope, expiry and revocation; the paid, claimed allocation; both
 *   accounts; a block between buyer and candidate. The unchanged creator then re-checks cost, caps, own
 *   employer, document ownership and every other real-account limit, and the proposal becomes `sent` in the
 *   same transaction, so a request is never created without its approval or charged twice.
 * - A revocation that commits first refuses the send with nothing spent; a send that commits first stands.
 *   A second approval, a retry or a lost response returns the original request.
 * - Buyer views are coarse: awaiting the candidate, sent or closed. No candidate identity, document, cost,
 *   request id, referrer, block or decline reason reaches the buyer.
 * - Audit names the preparer (buyer) and the candidate separately; nothing is attributed to an AI agent.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  groupPlanBuyerProposalSchema, groupPlanCandidateProposalSchema, groupPlanIdSchema, groupPlanInstantSchema,
  groupPlanSendDecisionInputSchema, groupPlanSendProposalInputSchema, sendApprovalSchema,
  type Delegation, type GroupPlanBuyerProposal, type GroupPlanCandidateProposal, type GroupPlanSendDecisionInput,
  type GroupPlanSendProposalInput, type SendApproval,
} from "../shared/groupPlan";
import { acceptedAskCostSchema, type AcceptedAskCost } from "../shared/acceptedAskCost";
import { resolveAskNote } from "../shared/askNote";
import { assignJobLevel } from "../shared/jobLevel";
import { referralLevelForJobLevel } from "../shared/planFamily";
import {
  authorizeBuyerDelegation, groupPlanDelegationStatus, GROUP_PLAN_DELEGATION_SCOPE,
  type GroupPlanDelegationAllocation, type GroupPlanDelegationCaller, type GroupPlanDelegationRefusal,
  type GroupPlanDelegationStore,
} from "./groupPlanDelegation";

/** A proposal waits at most this long for the candidate, and never past the permission's own expiry. */
export const GROUP_PLAN_PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Open proposals per permission, so a buyer cannot flood a candidate's approvals. */
export const GROUP_PLAN_MAX_OPEN_PROPOSALS = 10;
/** Allocation states whose candidate may send on a paid, claimed seat (the delegation set). */
const SENDABLE_ALLOCATION_STATES: readonly GroupPlanDelegationAllocation["state"][] = ["claimed", "activating", "active"];
const FINGERPRINT_VERSION = "skipwait.group-send.quote.v1";
const PROPOSAL_KEY_VERSION = "skipwait.group-send.proposal.v1";

export type GroupPlanSendCaller = GroupPlanDelegationCaller;

export type GroupPlanSendRefusal =
  | "invalid_input"
  | "not_found"
  | "consent_required"
  | "delegation_inactive"
  | "group_mismatch"
  | "account_unavailable"
  | "requires_review"
  | "company_unavailable"
  | "proposal_limit"
  | "idempotency_conflict"
  | "approval_expired"
  | "already_decided"
  | "quote_changed"
  | "insufficient_credits"
  | "request_refused"
  | "invalid_attachment"
  | "request_conflict";

/** A refusal the store raises inside the transaction, so everything written so far rolls back. */
export class GroupPlanSendRefusalError extends Error {
  constructor(readonly code: GroupPlanSendRefusal, readonly currentCost?: AcceptedAskCost) {
    super(code);
    this.name = "GroupPlanSendRefusalError";
  }
}

export type GroupPlanSendCreatorInput = {
  readonly targetRoleUrl: string;
  readonly companySlug: string;
  readonly personalPitch: string;
  readonly attachmentIds: readonly number[];
  readonly idempotencyKey: string;
  readonly expectedCost: AcceptedAskCost;
};

export type GroupPlanSendCreated = {
  readonly requestId: number;
  readonly companyDomain: string;
  readonly coverageStatus: "covered" | "waiting_for_company_coverage";
  readonly replayed: boolean;
};

export type GroupPlanSendEvent = {
  action: "group.send.proposed" | "group.send.sent" | "group.send.denied" | "group.send.expired" | "group.send.refused";
  outcome: "success" | "denied";
  /** The signed-in account that acted: the buyer for a proposal, the candidate for a decision. */
  actorUserId: number;
  actorRole: "buyer" | "candidate";
  approvalId?: string;
  delegationId?: string;
  /** The preparer and the candidate, recorded separately. */
  preparerPersonId?: number;
  candidatePersonId?: number;
  requestId?: number;
  detail?: GroupPlanSendRefusal;
};

/** Locked facts and writes for one approval; every write belongs to the same transaction. */
export interface GroupPlanSendTransaction<Prepared> {
  readonly approval: SendApproval;
  readonly delegation: Delegation | undefined;
  readonly allocation: GroupPlanDelegationAllocation | undefined;
  accountState(canonicalPersonId: number): Promise<{ suspended: boolean; deleted: boolean }>;
  /** The candidate's signed-in account still belongs to them and is not suspended. */
  callerActive(caller: GroupPlanSendCaller): Promise<boolean>;
  blockedBetween(firstPersonId: number, secondPersonId: number): Promise<boolean>;
  /** The unchanged referral creator; a refusal throws `GroupPlanSendRefusalError` and rolls everything back. */
  createRequest(prepared: Prepared): Promise<GroupPlanSendCreated>;
  /** Compare-and-set from `proposed`; any other current state throws and rolls back. */
  markSent(update: Pick<SendApproval, "documentIds" | "candidateMessage" | "acceptedCost" | "quoteFingerprint"> & { approvedAt: string; requestId: number }): Promise<void>;
  markDenied(): Promise<void>;
  markExpired(): Promise<void>;
  recordEvent(event: GroupPlanSendEvent): Promise<void>;
}

export type GroupPlanSendPrepareResult<Prepared> =
  | { ok: true; prepared: Prepared }
  | { ok: false; code: GroupPlanSendRefusal };

export type GroupPlanSendInsertResult = "inserted" | "duplicate" | "limit" | "inactive";

export interface GroupPlanSendStore<Prepared> {
  /** Unlocked read; authorization is applied before anything is shown, and again under the locks. */
  readApproval(approvalId: string): Promise<SendApproval | undefined>;
  findProposalByKey(candidatePersonId: number, idempotencyKey: string): Promise<SendApproval | undefined>;
  /** Inserts under the delegation row lock, re-checking it is unrevoked at this revision and counting open proposals. */
  insertProposal(approval: SendApproval, options: { maxOpen: number; now: Date }): Promise<GroupPlanSendInsertResult>;
  listForCandidate(candidatePersonId: number, limit: number): Promise<SendApproval[]>;
  listForDelegation(delegationId: string, limit: number): Promise<SendApproval[]>;
  companyListed(companySlug: string): Promise<boolean>;
  blockedBetween(firstPersonId: number, secondPersonId: number): Promise<boolean>;
  /** Network-bound creator preparation, before any lock (§4.3). */
  prepareRequest(userId: number, input: GroupPlanSendCreatorInput): Promise<GroupPlanSendPrepareResult<Prepared>>;
  /** Locks approval (X), delegation (X), group (S) and allocation (S) in that order; `run` shares the transaction. */
  withLockedApproval<T>(approvalId: string, run: (tx: GroupPlanSendTransaction<Prepared>) => Promise<T>): Promise<T>;
  recordEvent(event: GroupPlanSendEvent): Promise<void>;
}

export type GroupPlanSendRefused = { ok: false; code: GroupPlanSendRefusal; currentCost?: AcceptedAskCost };

export type GroupPlanProposeResult =
  | { ok: true; proposal: GroupPlanBuyerProposal; replayed: boolean }
  | GroupPlanSendRefused;

export type GroupPlanDecisionResult =
  | { ok: true; state: "sent"; requestId: number; companyDomain: string | null; coverageStatus: GroupPlanSendCreated["coverageStatus"] | null; replayed: boolean }
  | { ok: true; state: "denied" | "expired" }
  | GroupPlanSendRefused;

const instantOf = (date: Date): string => groupPlanInstantSchema.parse(date.toISOString());
const digest = (...parts: readonly (string | number)[]): string =>
  createHash("sha256").update(parts.map(String).join("\u0000")).digest("hex");

/** Server-derived, never buyer-chosen: one buyer retry key maps to one proposal for this permission. */
export function groupPlanProposalKey(buyerPersonId: number, delegationId: string, clientKey: string): string {
  return digest(PROPOSAL_KEY_VERSION, buyerPersonId, delegationId, clientKey);
}

/**
 * The creator's own idempotency key for one proposal: server-derived and stable, so every retry, second
 * approval or lost response replays the same request. Short enough for the creator's ledger keys, which append
 * a suffix to it in a 64-character column (a 64-character key would overflow and refuse the covered send).
 */
export function groupPlanSendRequestKey(approvalId: string): string {
  return `group-send:${groupPlanIdSchema.parse(approvalId)}`;
}

/** Binds a quoted cost to one proposal's job, company and permission revision. */
export function groupPlanSendQuoteFingerprint(input: {
  approvalId: string; delegationRevision: number; jobUrl: string; companySlug: string; acceptedCost: AcceptedAskCost;
}): string {
  const cost = acceptedAskCostSchema.parse(input.acceptedCost);
  return digest(FINGERPRINT_VERSION, JSON.stringify({
    approvalId: input.approvalId, delegationRevision: input.delegationRevision, jobUrl: input.jobUrl,
    companySlug: input.companySlug,
    acceptedCost: { units: cost.units, band: cost.band, source: cost.source.map(item => ({ bucket: item.bucket, units: item.units, cycleKey: item.cycleKey })) },
  }));
}

/** Before the candidate is quoted, a proposal records only the job's level and no accepted charge. */
function unquotedCost(jobUrl: string): AcceptedAskCost {
  return { units: 0, band: referralLevelForJobLevel(assignJobLevel({ url: jobUrl }).level), source: [] };
}

function delegationActiveFor(approval: SendApproval, delegation: Delegation | undefined, now: Date): delegation is Delegation {
  return delegation !== undefined && delegation.id === approval.delegationId && delegation.groupId === approval.groupId
    && delegation.buyerId === approval.buyerId && delegation.candidateId === approval.candidateId
    && delegation.revision === approval.delegationRevision && delegation.scope === GROUP_PLAN_DELEGATION_SCOPE
    && groupPlanDelegationStatus(delegation, now) === "active";
}

/** Buyer DTO: their own proposal's coarse progress, with no decision time, reason or candidate data. */
export function groupPlanBuyerProposal(approval: SendApproval, delegation: Delegation | undefined, now: Date): GroupPlanBuyerProposal {
  const awaiting = approval.state === "proposed" && now.getTime() < Date.parse(approval.expiresAt)
    && delegationActiveFor(approval, delegation, now);
  return groupPlanBuyerProposalSchema.parse({
    id: approval.id,
    groupId: approval.groupId,
    state: approval.state === "sent" ? "sent" : awaiting ? "awaiting_candidate" : "closed",
    createdAt: approval.createdAt,
    updatedAt: approval.state === "sent" && approval.approvedAt !== null ? approval.approvedAt : approval.createdAt,
  });
}

/** Candidate DTO: their own proposal without the buyer's internal id or the server idempotency key. */
export function groupPlanCandidateProposal(approval: SendApproval): GroupPlanCandidateProposal {
  const { buyerId: _buyerId, idempotencyKey: _idempotencyKey, ...candidate } = approval;
  return groupPlanCandidateProposalSchema.parse(candidate);
}

function delegationRefusal(code: GroupPlanDelegationRefusal): GroupPlanSendRefusal {
  if (code === "group_mismatch") return "group_mismatch";
  if (code === "delegation_inactive") return "delegation_inactive";
  return "consent_required";
}

/** The same retry key may only replay the same draft; a sent proposal's note is the candidate's, not the draft. */
function sameDraft(existing: SendApproval, buyerPersonId: number, delegationId: string, proposal: GroupPlanSendProposalInput): boolean {
  const before = existing.state === "proposed" || existing.state === "denied" || existing.state === "expired";
  return existing.buyerId === buyerPersonId && existing.delegationId === delegationId
    && existing.delegationRevision === proposal.delegationRevision && existing.jobUrl === proposal.jobUrl
    && existing.companySlug === proposal.companySlug && (!before || existing.candidateMessage === proposal.candidateMessage);
}

/** The buyer proposes; the candidate is the only one who can send. */
export async function proposeGroupPlanSend<Prepared>(input: {
  caller: GroupPlanSendCaller;
  delegationId: string;
  proposal: GroupPlanSendProposalInput;
  clientKey: string;
  now: Date;
  store: GroupPlanSendStore<Prepared>;
  delegationStore: GroupPlanDelegationStore;
  newId?: () => string;
}): Promise<GroupPlanProposeResult> {
  const { caller, delegationId, now, store } = input;
  const refuse = async (code: GroupPlanSendRefusal): Promise<GroupPlanSendRefused> => {
    await store.recordEvent({ action: "group.send.refused", outcome: "denied", actorUserId: caller.userId, actorRole: "buyer", preparerPersonId: caller.canonicalPersonId, detail: code });
    return { ok: false, code };
  };
  const parsed = groupPlanSendProposalInputSchema.safeParse(input.proposal);
  if (!parsed.success || !groupPlanIdSchema.safeParse(delegationId).success || !/^[\x21-\x7E]{16,64}$/.test(input.clientKey)) {
    return refuse("invalid_input");
  }
  const proposal = parsed.data;
  const authorized = await authorizeBuyerDelegation({
    caller, delegationId, expectedRevision: proposal.delegationRevision, now, store: input.delegationStore,
  });
  if (!authorized.ok) return refuse(delegationRefusal(authorized.code));
  const delegation = authorized.delegation;
  // A block either way ends drafting, and the buyer is never told why.
  if (await store.blockedBetween(delegation.buyerId, delegation.candidateId)) return refuse("delegation_inactive");
  if (!await store.companyListed(proposal.companySlug)) return refuse("company_unavailable");

  const idempotencyKey = groupPlanProposalKey(caller.canonicalPersonId, delegation.id, input.clientKey);
  const replay = async (): Promise<GroupPlanProposeResult | undefined> => {
    const existing = await store.findProposalByKey(delegation.candidateId, idempotencyKey);
    if (!existing) return undefined;
    if (!sameDraft(existing, caller.canonicalPersonId, delegation.id, proposal)) return refuse("idempotency_conflict");
    return { ok: true, proposal: groupPlanBuyerProposal(existing, delegation, now), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  const id = groupPlanIdSchema.parse((input.newId ?? randomUUID)());
  const expiresAtMs = Math.min(Date.parse(delegation.expiresAt), now.getTime() + GROUP_PLAN_PROPOSAL_TTL_MS);
  const acceptedCost = unquotedCost(proposal.jobUrl);
  const parsedApproval = sendApprovalSchema.safeParse({
    version: 1, id, groupId: delegation.groupId, delegationId: delegation.id, delegationRevision: delegation.revision,
    buyerId: delegation.buyerId, candidateId: delegation.candidateId, jobUrl: proposal.jobUrl,
    companySlug: proposal.companySlug, candidateMessage: proposal.candidateMessage, documentIds: [],
    acceptedCost, quoteFingerprint: groupPlanSendQuoteFingerprint({
      approvalId: id, delegationRevision: delegation.revision, jobUrl: proposal.jobUrl, companySlug: proposal.companySlug, acceptedCost,
    }),
    idempotencyKey, createdAt: instantOf(now), expiresAt: instantOf(new Date(expiresAtMs)),
    state: "proposed", approvedAt: null, requestId: null,
  });
  if (!parsedApproval.success) return refuse("invalid_input");
  const approval = parsedApproval.data;
  const inserted = await store.insertProposal(approval, { maxOpen: GROUP_PLAN_MAX_OPEN_PROPOSALS, now });
  if (inserted === "duplicate") return (await replay()) ?? refuse("request_conflict");
  if (inserted === "limit") return refuse("proposal_limit");
  if (inserted === "inactive") return refuse("delegation_inactive");
  await store.recordEvent({
    action: "group.send.proposed", outcome: "success", actorUserId: caller.userId, actorRole: "buyer",
    approvalId: approval.id, delegationId: delegation.id, preparerPersonId: delegation.buyerId, candidatePersonId: delegation.candidateId,
  });
  return { ok: true, proposal: groupPlanBuyerProposal(approval, delegation, now), replayed: false };
}

/**
 * The candidate approves or denies a proposal from their own session. Approval sends through the creator and
 * completes the proposal in one transaction; a retry after commit returns the same request.
 */
export async function decideGroupPlanSend<Prepared>(input: {
  caller: GroupPlanSendCaller;
  approvalId: string;
  decision: GroupPlanSendDecisionInput;
  now: Date;
  store: GroupPlanSendStore<Prepared>;
}): Promise<GroupPlanDecisionResult> {
  const { caller, approvalId, now, store } = input;
  const refuse = async (code: GroupPlanSendRefusal, extra: Partial<GroupPlanSendEvent> = {}, currentCost?: AcceptedAskCost): Promise<GroupPlanSendRefused> => {
    await store.recordEvent({ action: "group.send.refused", outcome: "denied", actorUserId: caller.userId, actorRole: "candidate", candidatePersonId: caller.canonicalPersonId, detail: code, ...extra });
    return currentCost ? { ok: false, code, currentCost } : { ok: false, code };
  };
  const parsed = groupPlanSendDecisionInputSchema.safeParse(input.decision);
  if (!parsed.success || parsed.data.approvalId !== approvalId) return refuse("invalid_input");
  const decision = parsed.data;
  const head = await store.readApproval(approvalId);
  // Another person never learns whether the proposal exists.
  if (!head || head.candidateId !== caller.canonicalPersonId) return refuse("not_found", { approvalId });

  let prepared: Prepared | undefined;
  if (decision.decision === "approve" && head.state === "proposed" && now.getTime() < Date.parse(head.expiresAt)) {
    if (decision.delegationRevision !== head.delegationRevision) return refuse("delegation_inactive", { approvalId });
    const fingerprint = groupPlanSendQuoteFingerprint({
      approvalId: head.id, delegationRevision: head.delegationRevision, jobUrl: head.jobUrl, companySlug: head.companySlug,
      acceptedCost: decision.acceptedCost,
    });
    if (fingerprint !== decision.quoteFingerprint) return refuse("quote_changed", { approvalId });
    // The same note cleaning as the public composer route, applied to the candidate's own final text.
    const note = resolveAskNote({ candidateMessage: decision.candidateMessage });
    if (!note.ok) return refuse("invalid_input", { approvalId });
    const preparedResult = await store.prepareRequest(caller.userId, {
      targetRoleUrl: head.jobUrl, companySlug: head.companySlug, personalPitch: note.personalPitch,
      attachmentIds: decision.documentIds, idempotencyKey: groupPlanSendRequestKey(head.id), expectedCost: decision.acceptedCost,
    });
    if (!preparedResult.ok) return refuse(preparedResult.code, { approvalId });
    prepared = preparedResult.prepared;
  }

  try {
    return await store.withLockedApproval<GroupPlanDecisionResult>(approvalId, async tx => {
      // Refusals under the locks are audited on the same connection and transaction, never a second one.
      const refuseLocked = async (code: GroupPlanSendRefusal, extra: Partial<GroupPlanSendEvent>): Promise<GroupPlanSendRefused> => {
        await tx.recordEvent({ action: "group.send.refused", outcome: "denied", actorUserId: caller.userId, actorRole: "candidate", candidatePersonId: caller.canonicalPersonId, detail: code, ...extra });
        return { ok: false, code };
      };
      const approval = tx.approval;
      if (approval.candidateId !== caller.canonicalPersonId) return refuseLocked("not_found", { approvalId });
      const context = { approvalId, delegationId: approval.delegationId, preparerPersonId: approval.buyerId, candidatePersonId: approval.candidateId };
      if (approval.state === "sent" && approval.requestId !== null) {
        if (decision.decision === "deny") return refuseLocked("already_decided", context);
        // Response loss or a second approval: the original request, never a second send or charge.
        return { ok: true, state: "sent", requestId: approval.requestId, companyDomain: null, coverageStatus: null, replayed: true };
      }
      if (decision.decision === "deny" && (approval.state === "denied" || approval.state === "expired")) return { ok: true, state: approval.state };
      if (approval.state !== "proposed") return refuseLocked("already_decided", context);
      if (now.getTime() >= Date.parse(approval.expiresAt)) {
        await tx.markExpired();
        await tx.recordEvent({ action: "group.send.expired", outcome: "success", actorUserId: caller.userId, actorRole: "candidate", ...context });
        return decision.decision === "deny" ? { ok: true, state: "expired" } : refuseLocked("approval_expired", context);
      }
      if (decision.decision === "deny") {
        await tx.markDenied();
        await tx.recordEvent({ action: "group.send.denied", outcome: "success", actorUserId: caller.userId, actorRole: "candidate", ...context });
        return { ok: true, state: "denied" };
      }

      // Approval: every permission, seat and account fact again, under the locks a revocation also needs.
      if (decision.delegationRevision !== approval.delegationRevision) return refuseLocked("delegation_inactive", context);
      const delegation = tx.delegation;
      if (!delegationActiveFor(approval, delegation, now)) return refuseLocked("delegation_inactive", context);
      const allocation = tx.allocation;
      if (!allocation || allocation.id !== delegation.allocationId || allocation.groupId !== approval.groupId
        || allocation.buyerCanonicalPersonId !== approval.buyerId || allocation.candidateId !== approval.candidateId) {
        return refuseLocked("delegation_inactive", context);
      }
      if (allocation.state === "requires_review" || allocation.state === "refunded" || allocation.state === "cancelled") {
        return refuseLocked("requires_review", context);
      }
      if (!SENDABLE_ALLOCATION_STATES.includes(allocation.state) || allocation.paidAt === null || allocation.claimedAt === null) {
        return refuseLocked("delegation_inactive", context);
      }
      if (!await tx.callerActive(caller)) return refuseLocked("account_unavailable", context);
      for (const personId of [approval.candidateId, approval.buyerId]) {
        const account = await tx.accountState(personId);
        if (account.suspended || account.deleted) {
          return refuseLocked(personId === approval.candidateId ? "account_unavailable" : "delegation_inactive", context);
        }
      }
      if (await tx.blockedBetween(approval.buyerId, approval.candidateId)) return refuseLocked("delegation_inactive", context);
      // A stale unlocked read (it was not `proposed` then) leaves nothing prepared: the candidate retries.
      if (prepared === undefined) return refuseLocked("request_conflict", context);

      const created = await tx.createRequest(prepared);
      const approvedAt = instantOf(now);
      const sent = sendApprovalSchema.safeParse({
        ...approval, state: "sent", approvedAt, requestId: created.requestId, documentIds: decision.documentIds,
        candidateMessage: decision.candidateMessage, acceptedCost: decision.acceptedCost, quoteFingerprint: decision.quoteFingerprint,
      });
      if (!sent.success) throw new GroupPlanSendRefusalError("invalid_input");
      await tx.markSent({
        approvedAt, requestId: created.requestId, documentIds: sent.data.documentIds,
        candidateMessage: sent.data.candidateMessage, acceptedCost: sent.data.acceptedCost, quoteFingerprint: sent.data.quoteFingerprint,
      });
      await tx.recordEvent({ action: "group.send.sent", outcome: "success", actorUserId: caller.userId, actorRole: "candidate", requestId: created.requestId, ...context });
      return {
        ok: true, state: "sent", requestId: created.requestId, companyDomain: created.companyDomain,
        coverageStatus: created.coverageStatus, replayed: created.replayed,
      };
    });
  } catch (error) {
    if (error instanceof GroupPlanSendRefusalError) return refuse(error.code, { approvalId }, error.currentCost);
    throw error;
  }
}

export type GroupPlanCandidateQuote = {
  acceptedCost: AcceptedAskCost;
  coverageStatus: "covered" | "waiting_for_company_coverage";
  quoteFingerprint: string;
};

export type GroupPlanProposalView =
  /** `sendable`: still proposed, unexpired and on an active permission; a quote is offered only then. */
  | { role: "candidate"; proposal: GroupPlanCandidateProposal; expired: boolean; sendable: boolean; quote: GroupPlanCandidateQuote | null }
  | { role: "buyer"; proposal: GroupPlanBuyerProposal };

/** The candidate sees their full proposal and a fresh quote while it can be approved; the buyer, coarse progress. */
export async function readGroupPlanProposal<Prepared>(input: {
  caller: GroupPlanSendCaller;
  approvalId: string;
  now: Date;
  store: GroupPlanSendStore<Prepared>;
  delegationStore: Pick<GroupPlanDelegationStore, "getDelegation">;
  quote?: (userId: number, jobUrl: string) => Promise<{ acceptedCost: AcceptedAskCost; coverageStatus: GroupPlanCandidateQuote["coverageStatus"] }>;
}): Promise<GroupPlanProposalView | undefined> {
  const { caller, approvalId, now, store } = input;
  if (!groupPlanIdSchema.safeParse(approvalId).success) return undefined;
  const approval = await store.readApproval(approvalId);
  if (!approval) return undefined;
  if (approval.candidateId === caller.canonicalPersonId) {
    const expired = approval.state === "proposed" && now.getTime() >= Date.parse(approval.expiresAt);
    const sendable = approval.state === "proposed" && !expired
      && delegationActiveFor(approval, await input.delegationStore.getDelegation(approval.delegationId), now);
    let quote: GroupPlanCandidateQuote | null = null;
    if (sendable && input.quote) {
      try {
        const fresh = await input.quote(caller.userId, approval.jobUrl);
        const acceptedCost = acceptedAskCostSchema.parse(fresh.acceptedCost);
        quote = {
          acceptedCost, coverageStatus: fresh.coverageStatus,
          quoteFingerprint: groupPlanSendQuoteFingerprint({
            approvalId: approval.id, delegationRevision: approval.delegationRevision, jobUrl: approval.jobUrl,
            companySlug: approval.companySlug, acceptedCost,
          }),
        };
      } catch { quote = null; }
    }
    return { role: "candidate", proposal: groupPlanCandidateProposal(approval), expired, sendable, quote };
  }
  if (approval.buyerId === caller.canonicalPersonId) {
    const delegation = await input.delegationStore.getDelegation(approval.delegationId);
    return { role: "buyer", proposal: groupPlanBuyerProposal(approval, delegation, now) };
  }
  return undefined;
}

/** Bounded lists: the candidate's own proposals, or one buyer's coarse progress on one permission. */
export async function listGroupPlanProposals<Prepared>(input: {
  caller: GroupPlanSendCaller;
  delegationId?: string;
  now: Date;
  store: GroupPlanSendStore<Prepared>;
  delegationStore: Pick<GroupPlanDelegationStore, "getDelegation">;
  limit?: number;
}): Promise<{ role: "candidate"; proposals: GroupPlanCandidateProposal[] } | { role: "buyer"; proposals: GroupPlanBuyerProposal[] } | undefined> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 50);
  if (input.delegationId === undefined) {
    const own = await input.store.listForCandidate(input.caller.canonicalPersonId, limit);
    return { role: "candidate", proposals: own.filter(row => row.candidateId === input.caller.canonicalPersonId).map(groupPlanCandidateProposal) };
  }
  if (!groupPlanIdSchema.safeParse(input.delegationId).success) return undefined;
  const delegation = await input.delegationStore.getDelegation(input.delegationId);
  if (!delegation || delegation.buyerId !== input.caller.canonicalPersonId || delegation.candidateId === input.caller.canonicalPersonId) return undefined;
  const rows = await input.store.listForDelegation(delegation.id, limit);
  return {
    role: "buyer",
    proposals: rows.filter(row => row.buyerId === input.caller.canonicalPersonId && row.delegationId === delegation.id)
      .map(row => groupPlanBuyerProposal(row, delegation, input.now)),
  };
}
