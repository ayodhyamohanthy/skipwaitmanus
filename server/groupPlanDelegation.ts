/**
 * GROUP-delegation (§6.8, packet docs/plans/GROUP-plan-split.md; build-ahead under D-315):
 * a candidate permits one group buyer to draft and propose referral requests, with a visible
 * expiry and immediate revocation. Every actual send still needs the candidate's own approval.
 *
 * Rules kept here, not only in copy:
 * - Consent is candidate-only and never follows from payment or a claim; default is no permission.
 * - The group, buyer, candidate, scope, explicit expiry and revision are bound from the server's
 *   owned allocation and the signed-in candidate, never from a buyer body.
 * - A revoked, expired, suspended or older-revision permission gives a buyer no candidate data
 *   and no drafting right. Regrant after revocation creates the next revision.
 * - A buyer DTO carries no candidate/buyer identity, address, document, resume, wallet or reply.
 * - GROUP-claim/GROUP-payments own the durable paid allocation row; this module takes an
 *   injected store so the security rules are executable before those rows land.
 */
import { randomUUID } from "node:crypto";
import {
  delegationSchema, groupPlanBuyerDelegationSchema, groupPlanDelegationConsentInputSchema,
  groupPlanDelegationStatusSchema, groupPlanIdSchema, groupPlanInstantSchema,
  type Delegation, type GroupPlanAllocation, type GroupPlanBuyerDelegation,
  type GroupPlanDelegationConsentInput, type GroupPlanDelegationStatus,
} from "../shared/groupPlan";

export const GROUP_PLAN_DELEGATION_SCOPE = "draft_and_propose" as const;

/** Allocation states whose candidate may consent: payment is proven and a candidate is bound. */
const CLAIMED_ALLOCATION_STATES: readonly GroupPlanAllocation["state"][] = ["claimed", "activating", "active"];

export type GroupPlanDelegationRefusal =
  | "invalid_input"
  | "account_unavailable"
  | "allocation_not_found"
  | "candidate_proof_required"
  | "payment_unverified"
  | "requires_review"
  | "expiry_invalid"
  | "already_active"
  | "consent_required"
  | "delegation_inactive"
  | "delegation_not_found"
  | "group_mismatch";

export type GroupPlanDelegationResult =
  | { ok: true; delegation: Delegation; status: GroupPlanDelegationStatus }
  | { ok: false; code: GroupPlanDelegationRefusal };

export type GroupPlanDelegationCaller = {
  userId: number;
  canonicalPersonId: number;
};

/** The server-owned facts a delegation binds to; never accepted from a client body. */
export type GroupPlanDelegationAllocation = Pick<
  GroupPlanAllocation,
  "id" | "groupId" | "buyerCanonicalPersonId" | "candidateId" | "state" | "paidAt" | "claimedAt"
>;

export type GroupPlanDelegationEvent = {
  action: "group.delegation.consented" | "group.delegation.revoked" | "group.delegation.denied";
  outcome: "success" | "denied";
  delegationId?: string;
  allocationId?: string;
  canonicalPersonId?: number;
  detail?: GroupPlanDelegationRefusal;
};

export type GroupPlanDelegationStore = {
  getAllocation: (allocationId: string) => Promise<GroupPlanDelegationAllocation | undefined>;
  getDelegation: (delegationId: string) => Promise<Delegation | undefined>;
  latestForAllocation: (allocationId: string) => Promise<Delegation | undefined>;
  /** One conditional insert: false when another consent won the allocation/revision key. */
  insertDelegation: (delegation: Delegation) => Promise<boolean>;
  /** One conditional update: false when the row is already revoked or no longer exists. */
  revokeDelegation: (input: { delegationId: string; revokedAt: string }) => Promise<boolean>;
  accountState: (canonicalPersonId: number) => Promise<{ suspended: boolean; deleted: boolean }>;
  recordEvent: (event: GroupPlanDelegationEvent) => Promise<void>;
};

const instantOf = (date: Date): string => {
  try { return groupPlanInstantSchema.parse(date.toISOString()); } catch { throw new RangeError("Invalid delegation instant"); }
};

/** A revoked delegation stays revoked; an unrevoked one expires at its exact bound. */
export function groupPlanDelegationStatus(delegation: Delegation, now: Date): GroupPlanDelegationStatus {
  if (delegation.revokedAt !== null) return "revoked";
  return now.getTime() >= Date.parse(delegation.expiresAt) ? "expired" : "active";
}

/** Buyer DTO: ids of their own permission, scope, status and expiry only. */
export function groupPlanBuyerDelegation(delegation: Delegation, now: Date): GroupPlanBuyerDelegation {
  return groupPlanBuyerDelegationSchema.parse({
    id: delegation.id,
    groupId: delegation.groupId,
    allocationId: delegation.allocationId,
    revision: delegation.revision,
    scope: delegation.scope,
    status: groupPlanDelegationStatus(delegation, now),
    expiresAt: delegation.expiresAt,
  });
}

const refusal = async (
  store: GroupPlanDelegationStore,
  code: GroupPlanDelegationRefusal,
  context: { allocationId?: string; delegationId?: string; canonicalPersonId?: number },
): Promise<{ ok: false; code: GroupPlanDelegationRefusal }> => {
  await store.recordEvent({ action: "group.delegation.denied", outcome: "denied", detail: code, ...context });
  return { ok: false, code };
};

/**
 * The candidate consents to one buyer preparing proposals on their paid, claimed seat.
 * Payment and claim are prerequisites, never consent; a regrant after revocation takes the next revision.
 */
export async function consentToDelegation(input: {
  caller: GroupPlanDelegationCaller;
  consent: GroupPlanDelegationConsentInput;
  now: Date;
  store: GroupPlanDelegationStore;
  newId?: () => string;
}): Promise<GroupPlanDelegationResult> {
  const { caller, now, store } = input;
  const parsed = groupPlanDelegationConsentInputSchema.safeParse(input.consent);
  if (!parsed.success) return refusal(store, "invalid_input", { canonicalPersonId: caller.canonicalPersonId });
  const consent = parsed.data;
  const consentedAt = instantOf(now);

  const account = await store.accountState(caller.canonicalPersonId);
  if (account.suspended || account.deleted) {
    return refusal(store, "account_unavailable", { allocationId: consent.allocationId, canonicalPersonId: caller.canonicalPersonId });
  }

  const allocation = await store.getAllocation(consent.allocationId);
  if (!allocation) {
    return refusal(store, "allocation_not_found", { allocationId: consent.allocationId, canonicalPersonId: caller.canonicalPersonId });
  }
  if (allocation.candidateId === null || allocation.candidateId !== caller.canonicalPersonId || allocation.claimedAt === null) {
    return refusal(store, "candidate_proof_required", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }
  if (allocation.state === "requires_review") {
    return refusal(store, "requires_review", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }
  if (!CLAIMED_ALLOCATION_STATES.includes(allocation.state) || allocation.paidAt === null) {
    return refusal(store, "payment_unverified", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }
  if (Date.parse(consent.expiresAt) <= now.getTime()) {
    return refusal(store, "expiry_invalid", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }

  const latest = await store.latestForAllocation(allocation.id);
  if (latest && groupPlanDelegationStatus(latest, now) === "active") {
    return refusal(store, "already_active", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId, delegationId: latest.id });
  }
  const revision = latest ? latest.revision + 1 : 1;
  if (revision > 2_147_483_647) {
    return refusal(store, "invalid_input", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }

  const candidate = {
    version: 1 as const,
    id: groupPlanIdSchema.parse((input.newId ?? randomUUID)()),
    groupId: allocation.groupId,
    buyerId: allocation.buyerCanonicalPersonId,
    candidateId: caller.canonicalPersonId,
    allocationId: allocation.id,
    revision,
    scope: consent.scope,
    consentVersion: consent.consentVersion,
    consentedAt,
    expiresAt: consent.expiresAt,
    revokedAt: null,
  };
  const parsedDelegation = delegationSchema.safeParse(candidate);
  if (!parsedDelegation.success) {
    return refusal(store, "invalid_input", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }
  const delegation = parsedDelegation.data;
  if (!await store.insertDelegation(delegation)) {
    return refusal(store, "already_active", { allocationId: allocation.id, canonicalPersonId: caller.canonicalPersonId });
  }
  await store.recordEvent({
    action: "group.delegation.consented", outcome: "success",
    delegationId: delegation.id, allocationId: delegation.allocationId, canonicalPersonId: caller.canonicalPersonId,
  });
  return { ok: true, delegation, status: "active" };
}

/** The candidate revokes immediately; another person never learns whether the id exists. */
export async function revokeDelegation(input: {
  delegationId: string;
  caller: GroupPlanDelegationCaller;
  now: Date;
  store: GroupPlanDelegationStore;
}): Promise<GroupPlanDelegationResult> {
  const { delegationId, caller, now, store } = input;
  if (!groupPlanIdSchema.safeParse(delegationId).success) {
    return refusal(store, "delegation_not_found", { canonicalPersonId: caller.canonicalPersonId });
  }
  const delegation = await store.getDelegation(delegationId);
  if (!delegation || delegation.candidateId !== caller.canonicalPersonId) {
    return refusal(store, "delegation_not_found", { delegationId, canonicalPersonId: caller.canonicalPersonId });
  }
  if (delegation.revokedAt !== null) {
    return { ok: true, delegation, status: "revoked" };
  }
  const revokedAt = instantOf(now);
  const updated = delegationSchema.safeParse({ ...delegation, revokedAt });
  if (!updated.success) {
    return refusal(store, "invalid_input", { delegationId, canonicalPersonId: caller.canonicalPersonId });
  }
  const revoked = await store.revokeDelegation({ delegationId, revokedAt });
  if (!revoked) {
    const current = await store.getDelegation(delegationId);
    if (current?.revokedAt != null) return { ok: true, delegation: current, status: "revoked" };
    return refusal(store, "delegation_inactive", { delegationId, canonicalPersonId: caller.canonicalPersonId });
  }
  await store.recordEvent({
    action: "group.delegation.revoked", outcome: "success", delegationId,
    allocationId: delegation.allocationId, canonicalPersonId: caller.canonicalPersonId,
  });
  return { ok: true, delegation: updated.data, status: "revoked" };
}

/**
 * The buyer draft/propose gate for a future GROUP-send/API integration. Every condition is
 * re-checked from server facts: buyer identity, group, exact revision, scope, expiry, revocation,
 * the owned paid allocation and both account states. A second buyer sees no candidate data.
 */
export async function authorizeBuyerDelegation(input: {
  caller: GroupPlanDelegationCaller;
  delegationId: string;
  expectedRevision?: number;
  expectedGroupId?: string;
  now: Date;
  store: GroupPlanDelegationStore;
}): Promise<GroupPlanDelegationResult> {
  const { caller, delegationId, expectedRevision, expectedGroupId, now, store } = input;
  const deny = (code: GroupPlanDelegationRefusal) => refusal(store, code, { delegationId, canonicalPersonId: caller.canonicalPersonId });
  if (!groupPlanIdSchema.safeParse(delegationId).success) return deny("consent_required");
  const delegation = await store.getDelegation(delegationId);
  if (!delegation || delegation.buyerId !== caller.canonicalPersonId) return deny("consent_required");
  if (delegation.candidateId === caller.canonicalPersonId) return deny("consent_required");
  if (expectedGroupId !== undefined && delegation.groupId !== expectedGroupId) return deny("group_mismatch");
  if (expectedRevision !== undefined && delegation.revision !== expectedRevision) return deny("delegation_inactive");
  if (delegation.scope !== GROUP_PLAN_DELEGATION_SCOPE) return deny("delegation_inactive");
  if (groupPlanDelegationStatus(delegation, now) !== "active") return deny("delegation_inactive");

  const allocation = await store.getAllocation(delegation.allocationId);
  if (!allocation || allocation.groupId !== delegation.groupId
    || allocation.buyerCanonicalPersonId !== delegation.buyerId
    || allocation.candidateId !== delegation.candidateId
    || allocation.paidAt === null || allocation.claimedAt === null
    || !CLAIMED_ALLOCATION_STATES.includes(allocation.state)) return deny("delegation_inactive");

  for (const canonicalPersonId of [delegation.buyerId, delegation.candidateId]) {
    const account = await store.accountState(canonicalPersonId);
    if (account.suspended || account.deleted) return deny("delegation_inactive");
  }
  return { ok: true, delegation, status: "active" };
}
