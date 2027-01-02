/**
 * AGENT-PAY-backend (D-443, D-475): bounded, user-scoped agent payment and
 * spend grants over the existing banded checkout and referral-spend paths.
 *
 * AGENT_PAYMENT_GRANTS_ENABLED is "true" in wrangler.jsonc; false is the
 * one-line rollback. Card entry and 3-D
 * Secure always stay on Chargebee's hosted page with the person present; this
 * module never sees or stores card data and never charges a saved card.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  agentCheckoutProposals,
  agentReferralSpends,
  assistantApprovals,
  bandedCheckoutIntents,
  seekerAgentControls,
  seekerAgentGrants,
  users,
} from "../drizzle/schema";
import { acceptedAskCostSchema, type AcceptedAskCost } from "../shared/acceptedAskCost";
import {
  AGENT_PAYMENT_GRANTS_ENABLED,
  agentCheckoutConfirmResultSchema,
  agentCheckoutIntentInputSchema,
  agentCheckoutIntentResultSchema,
  agentCheckoutProposalViewSchema,
  agentPaymentGrantSettingsSchema,
  agentPaymentSpendInputSchema,
  type AgentCheckoutConfirmResult,
  type AgentCheckoutIntentInput,
  type AgentCheckoutIntentResult,
  type AgentCheckoutProposalView,
  type AgentPaymentGrantSettings,
} from "../shared/agentPaymentGrants";
import { getApprovalExpiresAtMs } from "../shared/assistant";
import { bandedPlanCatalogPrice } from "../shared/bandedCatalog";
import { bandedReferralQuote, currencyForCountry } from "../shared/subscriptionManagement";
import { LEVEL_DISPLAY_NAME, planFamilyEntry, type PlanFamilyId } from "../shared/planFamily";
import { AGENT_ERROR, MCP_GRANT_PROVIDER } from "../shared/seekerAgents";
import {
  bandedCheckoutIntentId,
  bandedRuntime,
  startBandedPlanCheckout,
  startBandedReferralCheckout,
  type BandedCheckoutDeps,
  type BandedRuntime,
} from "./bandedCheckout";
import { bandedCheckoutStore } from "./bandedCheckoutStore";
import {
  CheckoutRecoveryNotConfiguredError,
  recoverCreditCheckout,
  recoverSubscriptionCheckout,
  type CheckoutRecoveryDeps,
  type PaymentRecoveryRow,
} from "./checkoutRecovery";
import type { TokenRole } from "./chargebee";

type Db = MySql2Database<Record<string, unknown>>;
type GrantRow = typeof seekerAgentGrants.$inferSelect;
type ProposalRow = typeof agentCheckoutProposals.$inferSelect;
type SpendRow = typeof agentReferralSpends.$inferSelect;

export type AgentPaymentGrantState = { settings: AgentPaymentGrantSettings; spentReferrals: number };

/** A refusal with a stable code and plain words; routes map status/code without leaking internals. */
export class AgentPaymentError extends Error {
  constructor(readonly code: string, readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
    this.name = "AgentPaymentError";
  }
}

export const DISABLED_AGENT_PAYMENT_SETTINGS: AgentPaymentGrantSettings = Object.freeze({
  scopes: [],
  allowPaidBalanceSpend: false,
  maxReferralsPerGrant: 0,
  allowedBands: [],
  allowedPlanIds: [],
});

const disabledSettings = (): AgentPaymentGrantSettings => ({
  scopes: [],
  allowPaidBalanceSpend: false,
  maxReferralsPerGrant: 0,
  allowedBands: [],
  allowedPlanIds: [],
});

/** JSON columns arrive parsed from MySQL and may arrive as text in a fixture; read both safely. */
function storedArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  return [];
}

/** Stored payment columns read fail-closed: a malformed or older row grants no capability. */
export function paymentSettingsFromGrant(row: Pick<GrantRow, "paymentScopes" | "allowPaidBalanceSpend" | "maxReferralsPerGrant" | "allowedBands" | "allowedPlanIds">): AgentPaymentGrantSettings {
  const parsed = agentPaymentGrantSettingsSchema.safeParse({
    scopes: storedArray(row.paymentScopes),
    allowPaidBalanceSpend: row.allowPaidBalanceSpend === true,
    maxReferralsPerGrant: row.maxReferralsPerGrant,
    allowedBands: storedArray(row.allowedBands),
    allowedPlanIds: storedArray(row.allowedPlanIds),
  });
  return parsed.success ? parsed.data : disabledSettings();
}

export function agentPaymentGrantState(row: Pick<GrantRow, "paymentScopes" | "allowPaidBalanceSpend" | "maxReferralsPerGrant" | "paidReferralsSpent" | "allowedBands" | "allowedPlanIds">): AgentPaymentGrantState {
  return { settings: paymentSettingsFromGrant(row), spentReferrals: row.paidReferralsSpent };
}

function paymentSettingsColumns(settings: AgentPaymentGrantSettings) {
  return {
    paymentScopes: settings.scopes.length ? settings.scopes : null,
    allowPaidBalanceSpend: settings.allowPaidBalanceSpend,
    maxReferralsPerGrant: settings.maxReferralsPerGrant,
    allowedBands: settings.allowedBands.length ? settings.allowedBands : null,
    allowedPlanIds: settings.allowedPlanIds.length ? settings.allowedPlanIds : null,
  };
}

/** GET /api/seeker/agents/:id/payment-grant: the signed-in owner's own grant only. */
export async function readAgentPaymentGrant(db: Db, userId: number, grantId: number): Promise<AgentPaymentGrantState> {
  const [row] = await db.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, grantId), eq(seekerAgentGrants.userId, userId))).limit(1);
  if (!row) throw new AgentPaymentError("not_found", 404, "Unknown agent");
  return agentPaymentGrantState(row);
}

/**
 * POST /api/seeker/agents/:id/payment-grant. Validates the strict shared
 * settings contract, writes only the payment columns and never resets the
 * lifetime `paidReferralsSpent` counter on settings, pause or revoke. A cap
 * below the referrals already spent is refused while spending is on, because
 * the counter never resets and the panel would read "Used 2 of 1"; turning
 * spending off (cap 0) stays allowed.
 */
export async function writeAgentPaymentGrant(db: Db, userId: number, grantId: number, rawSettings: unknown): Promise<AgentPaymentGrantState> {
  const parsed = agentPaymentGrantSettingsSchema.safeParse(rawSettings);
  if (!parsed.success) throw new AgentPaymentError("invalid_settings", 400, parsed.error.issues[0]?.message ?? "Check these payment limits and try again.");
  return db.transaction(async tx => {
    const [locked] = await tx.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, grantId), eq(seekerAgentGrants.userId, userId))).limit(1).for("update");
    if (!locked) throw new AgentPaymentError("not_found", 404, "Unknown agent");
    if (parsed.data.allowPaidBalanceSpend && parsed.data.maxReferralsPerGrant < locked.paidReferralsSpent) {
      const spent = locked.paidReferralsSpent;
      throw new AgentPaymentError("invalid_settings", 400, `You have already used ${spent} referrals from this cap. Choose ${spent} or more, or turn paid spending off.`);
    }
    await tx.update(seekerAgentGrants).set(paymentSettingsColumns(parsed.data))
      .where(and(eq(seekerAgentGrants.id, grantId), eq(seekerAgentGrants.userId, userId)));
    return { settings: parsed.data, spentReferrals: locked.paidReferralsSpent };
  });
}

export type AgentPaidSpendActor = "seeker" | "agent_auto";
export type AgentSpendParentConsent = "send" | "draft";

export type AdmitAgentPaidSpendInput = {
  userId: number;
  grantId: number;
  draftId: number;
  idempotencyKey: string;
  acceptedCost: AcceptedAskCost;
  approvalId?: number | null;
  actor?: AgentPaidSpendActor;
  parentConsent?: AgentSpendParentConsent;
  requireAutoSend?: boolean;
  nowMs: number;
};

export type AdmittedAgentSpend = {
  id: number;
  userId: number;
  grantId: number;
  draftId: number;
  idempotencyKey: string;
  acceptedCost: AcceptedAskCost;
  band: AcceptedAskCost["band"];
  units: 0 | 1;
  status: "admitted" | "executed" | "failed";
  approvalId: number | null;
  requestId: number | null;
  replay: boolean;
};

const toCell = (value: unknown): AcceptedAskCost => {
  const raw = typeof value === "string" ? (() => { try { return JSON.parse(value) as unknown; } catch { return null; } })() : value;
  return acceptedAskCostSchema.parse(raw);
};

const toSpend = (row: SpendRow, replay: boolean): AdmittedAgentSpend => ({
  id: row.id,
  userId: row.userId,
  grantId: row.grantId,
  draftId: row.draftId,
  idempotencyKey: row.idempotencyKey,
  acceptedCost: toCell(row.acceptedCost),
  band: row.band,
  units: row.units === 1 ? 1 : 0,
  status: row.status,
  approvalId: row.approvalId,
  requestId: row.requestId,
  replay,
});

/** Stable wire-shape hashing: the same key with a different body is refused, never replayed. */
export function agentSpendBodyHash(input: { draftId: number; acceptedCost: AcceptedAskCost }): string {
  const canonical = JSON.stringify({
    draftId: input.draftId,
    acceptedCost: {
      units: input.acceptedCost.units,
      band: input.acceptedCost.band,
      source: input.acceptedCost.source.map(source => ({ bucket: source.bucket, units: source.units, cycleKey: source.cycleKey })),
    },
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** A deterministic UUID-shaped idempotency key for an approval-bound spend row (CHAR(36)). */
export function agentSpendIdempotencyKeyForApproval(approvalId: number): string {
  const h = createHash("sha256").update(`agent-approval-spend:${approvalId}`).digest("hex").slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The draft behind an agent approval, else the approval id for transports without a draft. */
export function agentSpendDraftId(approvalId: number, referralKey: string | null): number {
  const match = referralKey ? /^agent-draft-(\d+)$/.exec(referralKey) : null;
  const parsed = match ? Number(match[1]) : Number.NaN;
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : approvalId;
}

/**
 * The one paid-spend admission gate. Callers pass their transaction so the
 * grant row lock (`FOR UPDATE`) and the referral creation share one commit path;
 * the lifetime counter can never be bypassed by a concurrent approval.
 *
 * Rechecks every execution: ownership, revocation, expiry, pause-all, parent
 * send/draft consent, auto-send consent, payment scopes, paid-spend consent,
 * allowlisted band and the lifetime cap. The same (user, grant, idempotency
 * key) with the same body replays; a different body is refused 409.
 */
export async function admitAgentPaidSpendTx(tx: Db, input: AdmitAgentPaidSpendInput): Promise<AdmittedAgentSpend> {
  const wire = agentPaymentSpendInputSchema.safeParse({ draftId: input.draftId, idempotencyKey: input.idempotencyKey, acceptedCost: input.acceptedCost });
  if (!wire.success) throw new AgentPaymentError("invalid_spend", 400, wire.error.issues[0]?.message ?? "Check the spend and try again.");
  const acceptedCost = wire.data.acceptedCost;
  const bodyHash = agentSpendBodyHash({ draftId: wire.data.draftId, acceptedCost });

  const [locked] = await tx.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.id, input.grantId)).limit(1).for("update");
  if (!locked || locked.userId !== input.userId) throw new AgentPaymentError("not_found", 404, "Unknown agent");

  const actor = input.actor ?? "seeker";
  const parentConsent = input.parentConsent ?? "send";
  if (locked.revokedAt) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.revoked);
  if (locked.expiresAt.getTime() <= input.nowMs) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.expired);
  const [control] = await tx.select({ pausedAt: seekerAgentControls.pausedAt }).from(seekerAgentControls).where(eq(seekerAgentControls.userId, input.userId)).limit(1).for("update");
  if (control?.pausedAt != null) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.paused);
  if (parentConsent === "send" ? !locked.canSend : !locked.canDraft) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.sendScope);
  if ((actor === "agent_auto" || input.requireAutoSend === true) && !locked.autoSend) {
    throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.autoSendScope);
  }

  const settings = paymentSettingsFromGrant(locked);
  if (!settings.scopes.includes("spend:referrals") || !settings.allowPaidBalanceSpend || settings.maxReferralsPerGrant === 0) {
    throw new AgentPaymentError("payment_scope", 403, "Paid spending is not allowed for this agent.");
  }
  if (!settings.allowedBands.includes(acceptedCost.band)) {
    throw new AgentPaymentError("band_not_allowed", 403, "This referral level is not allowed for this agent.");
  }

  const existing = (await tx.select().from(agentReferralSpends)
    .where(and(eq(agentReferralSpends.userId, input.userId), eq(agentReferralSpends.grantId, input.grantId), eq(agentReferralSpends.idempotencyKey, wire.data.idempotencyKey)))
    .limit(1).for("update"))[0];
  if (existing) {
    if (existing.bodyHash !== bodyHash) throw new AgentPaymentError("idempotency_conflict", 409, "This idempotency key was already used for a different spend.");
    if (existing.status === "executed" || existing.status === "admitted") return toSpend(existing, true);
  }

  let paidReferralsSpent = locked.paidReferralsSpent;
  if (acceptedCost.units === 1) {
    if (paidReferralsSpent >= settings.maxReferralsPerGrant) {
      throw new AgentPaymentError("budget_exhausted", 409, "This agent has reached its paid referral limit.");
    }
    const next = paidReferralsSpent + 1;
    const changed = await tx.update(seekerAgentGrants).set({ paidReferralsSpent: next })
      .where(and(eq(seekerAgentGrants.id, input.grantId), eq(seekerAgentGrants.userId, input.userId), eq(seekerAgentGrants.paidReferralsSpent, paidReferralsSpent)));
    if (Number(changed[0]?.affectedRows ?? 0) !== 1) throw new AgentPaymentError("budget_conflict", 409, "Your referral balance changed. Try again.");
    paidReferralsSpent = next;
  }

  if (existing) {
    // A failed attempt released its budget unit when it failed; this retry re-admits the same row.
    await tx.update(agentReferralSpends).set({
      bodyHash,
      acceptedCost,
      band: acceptedCost.band,
      units: acceptedCost.units,
      status: "admitted",
      approvalId: input.approvalId ?? existing.approvalId,
      failureReason: null,
    }).where(and(eq(agentReferralSpends.id, existing.id), eq(agentReferralSpends.status, "failed")));
    return toSpend({ ...existing, bodyHash, acceptedCost, band: acceptedCost.band, units: acceptedCost.units, status: "admitted", approvalId: input.approvalId ?? existing.approvalId, failureReason: null }, false);
  }

  const inserted = await tx.insert(agentReferralSpends).values({
    userId: input.userId,
    grantId: input.grantId,
    draftId: wire.data.draftId,
    idempotencyKey: wire.data.idempotencyKey,
    bodyHash,
    acceptedCost,
    band: acceptedCost.band,
    units: acceptedCost.units,
    status: "admitted",
    approvalId: input.approvalId ?? null,
  });
  const id = Number(inserted[0]?.insertId ?? 0);
  if (!Number.isInteger(id) || id <= 0) throw new AgentPaymentError("spend_unavailable", 503, "The spend could not be recorded. Try again.");
  return {
    id,
    userId: input.userId,
    grantId: input.grantId,
    draftId: wire.data.draftId,
    idempotencyKey: wire.data.idempotencyKey,
    acceptedCost,
    band: acceptedCost.band,
    units: acceptedCost.units,
    status: "admitted",
    approvalId: input.approvalId ?? null,
    requestId: null,
    replay: false,
  };
}

/** Mark an admitted spend executed once the referral request exists. Idempotent on replay. */
export async function completeAgentPaidSpend(db: Db, spendId: number, requestId: number): Promise<void> {
  await db.transaction(async tx => {
    const [row] = await tx.select().from(agentReferralSpends).where(eq(agentReferralSpends.id, spendId)).limit(1).for("update");
    if (!row) return;
    if (row.status === "executed" && row.requestId === requestId) return;
    if (row.status !== "admitted") return;
    await tx.update(agentReferralSpends).set({ status: "executed", requestId, failureReason: null })
      .where(and(eq(agentReferralSpends.id, spendId), eq(agentReferralSpends.status, "admitted")));
  });
}

/** Attach the created waiting request to an admitted spend without charging it yet (first visibility rechecks). */
export async function attachAgentPaidSpendRequest(db: Db, spendId: number, requestId: number): Promise<void> {
  await db.transaction(async tx => {
    const [row] = await tx.select().from(agentReferralSpends).where(and(eq(agentReferralSpends.id, spendId), eq(agentReferralSpends.status, "admitted"))).limit(1).for("update");
    if (!row) return;
    await tx.update(agentReferralSpends).set({ requestId }).where(and(eq(agentReferralSpends.id, spendId), eq(agentReferralSpends.status, "admitted")));
  });
}

type DeferredGate =
  | { tracked: false }
  | { tracked: true; allowed: false; reason: string }
  | { tracked: true; allowed: true; spendId: number; grantId: number; userId: number };

/**
 * D-475 closing obligation: a zero-cost waiting agent request spends only at
 * first visibility. Recheck, under the locked grant row and in the delivery
 * transaction, revocation, expiry, pause-all, auto-send/send consent, payment
 * scopes, allowlists and the remaining lifetime cap before any charge.
 */
export async function authorizeDeferredAgentPaidSpendTx(tx: Db, input: { requestId: number; nowMs: number }): Promise<DeferredGate> {
  const [spend] = await tx.select().from(agentReferralSpends)
    .where(and(eq(agentReferralSpends.requestId, input.requestId), eq(agentReferralSpends.units, 0), eq(agentReferralSpends.status, "admitted")))
    .limit(1).for("update");
  if (!spend) return { tracked: false };
  const deny = (reason: string): DeferredGate => ({ tracked: true, allowed: false, reason });
  const [grant] = await tx.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.id, spend.grantId)).limit(1).for("update");
  if (!grant || grant.userId !== spend.userId) return deny("grant_unavailable");
  if (grant.revokedAt) return deny("grant_revoked");
  if (grant.expiresAt.getTime() <= input.nowMs) return deny("grant_expired");
  const [control] = await tx.select({ pausedAt: seekerAgentControls.pausedAt }).from(seekerAgentControls).where(eq(seekerAgentControls.userId, spend.userId)).limit(1).for("update");
  if (control?.pausedAt != null) return deny("paused");
  let approval: { provider: string; decidedBy: string | null } | undefined;
  if (spend.approvalId != null) {
    [approval] = await tx.select({ provider: assistantApprovals.provider, decidedBy: assistantApprovals.decidedBy })
      .from(assistantApprovals).where(eq(assistantApprovals.id, spend.approvalId)).limit(1);
  }
  if (approval?.decidedBy === "agent_auto" && !grant.autoSend) return deny("auto_send_off");
  if (approval?.provider === MCP_GRANT_PROVIDER ? !grant.canDraft : !grant.canSend) return deny("send_scope_off");
  const settings = paymentSettingsFromGrant(grant);
  if (!settings.scopes.includes("spend:referrals") || !settings.allowPaidBalanceSpend || settings.maxReferralsPerGrant === 0) return deny("payment_consent_off");
  if (!settings.allowedBands.includes(spend.band)) return deny("band_not_allowed");
  if (grant.paidReferralsSpent >= settings.maxReferralsPerGrant) return deny("budget_exhausted");
  return { tracked: true, allowed: true, spendId: spend.id, grantId: spend.grantId, userId: spend.userId };
}

/** Count and close a deferred waiting spend after its delivery charge succeeded in the same transaction. */
export async function completeDeferredAgentPaidSpendTx(tx: Db, input: { spendId: number; acceptedCost: AcceptedAskCost }): Promise<void> {
  const [spend] = await tx.select().from(agentReferralSpends).where(eq(agentReferralSpends.id, input.spendId)).limit(1).for("update");
  if (!spend || spend.status !== "admitted") throw new AgentPaymentError("spend_conflict", 409, "The agent spend changed during delivery.");
  const [grant] = await tx.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, spend.grantId), eq(seekerAgentGrants.userId, spend.userId))).limit(1).for("update");
  if (!grant) throw new AgentPaymentError("grant_unavailable", 403, "This agent is no longer available.");
  const settings = paymentSettingsFromGrant(grant);
  if (grant.paidReferralsSpent >= settings.maxReferralsPerGrant) throw new AgentPaymentError("budget_exhausted", 409, "This agent has reached its paid referral limit.");
  const changed = await tx.update(seekerAgentGrants).set({ paidReferralsSpent: grant.paidReferralsSpent + 1 })
    .where(and(eq(seekerAgentGrants.id, grant.id), eq(seekerAgentGrants.userId, grant.userId), eq(seekerAgentGrants.paidReferralsSpent, grant.paidReferralsSpent)));
  if (Number(changed[0]?.affectedRows ?? 0) !== 1) throw new AgentPaymentError("spend_conflict", 409, "Your referral balance changed during delivery.");
  await tx.update(agentReferralSpends).set({
    status: "executed",
    units: 1,
    band: input.acceptedCost.band,
    acceptedCost: input.acceptedCost,
    failureReason: null,
  }).where(and(eq(agentReferralSpends.id, spend.id), eq(agentReferralSpends.status, "admitted")));
}

/**
 * A failed execution releases the one budget unit its admission reserved, so a
 * retry can spend it again. A spend already executed or failed is untouched.
 */
export async function failAgentPaidSpend(db: Db, spendId: number, reason: string): Promise<void> {
  await db.transaction(async tx => {
    const [row] = await tx.select().from(agentReferralSpends).where(eq(agentReferralSpends.id, spendId)).limit(1).for("update");
    if (!row || row.status !== "admitted") return;
    const updated = await tx.update(agentReferralSpends).set({ status: "failed", failureReason: reason.slice(0, 255) })
      .where(and(eq(agentReferralSpends.id, spendId), eq(agentReferralSpends.status, "admitted")));
    if (Number(updated[0]?.affectedRows ?? 0) !== 1) return;
    if (row.units !== 1) return;
    const [grant] = await tx.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, row.grantId), eq(seekerAgentGrants.userId, row.userId))).limit(1).for("update");
    if (!grant || grant.paidReferralsSpent <= 0) return;
    const next = grant.paidReferralsSpent - 1;
    await tx.update(seekerAgentGrants).set({ paidReferralsSpent: next })
      .where(and(eq(seekerAgentGrants.id, grant.id), eq(seekerAgentGrants.userId, grant.userId), eq(seekerAgentGrants.paidReferralsSpent, grant.paidReferralsSpent)));
  });
}

// ---------------------------------------------------------------------------
// Hosted checkout-link preparation (POST /api/agent/v1/checkout-intent)
// ---------------------------------------------------------------------------

export type AgentCheckoutIntentRequest = {
  userId: number;
  grantId: number;
  agentName: string;
  request: AgentCheckoutIntentInput;
  origin: string;
  nowMs: number;
};

export type AgentCheckoutSubscriptionIntent = {
  hostedPageId: string;
  checkoutIntentId: string;
  userId: number;
  role: "job_seeker";
  plan: PlanFamilyId;
  itemPriceId: string;
  amount: number;
  currency: "INR" | "USD";
};

export type AgentCheckoutRuntime = {
  checkout: BandedCheckoutDeps;
  createSubscriptionIntent?: (input: AgentCheckoutSubscriptionIntent) => Promise<unknown>;
  runtime?: () => BandedRuntime | null;
  /** Owner-scoped provider-page recovery deps (server/checkoutRecovery.ts); production wires the Chargebee/db readers. */
  recovery?: CheckoutRecoveryDeps;
};

function checkoutBodyHash(input: AgentCheckoutIntentInput): string {
  const canonical = input.kind === "plan"
    ? { kind: "plan", planId: input.planId, billingCountry: input.billingCountry, idempotencyKey: input.idempotencyKey }
    : { kind: "referrals", billingCountry: input.billingCountry, idempotencyKey: input.idempotencyKey, items: [...input.items].sort((left, right) => left.level.localeCompare(right.level)).map(item => ({ level: item.level, quantity: item.quantity })) };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function approvalSummary(input: AgentCheckoutIntentInput): string {
  if (input.kind === "plan") return `${planFamilyEntry(input.planId).label} plan`;
  return `extra referrals: ${input.items.map(item => `${LEVEL_DISPLAY_NAME[item.level]} × ${item.quantity}`).join(", ")}`;
}

function allowedCheckout(input: AgentCheckoutIntentInput, settings: AgentPaymentGrantSettings): boolean {
  if (!settings.scopes.includes("checkout:prepare")) return false;
  if (input.kind === "plan") return settings.allowedPlanIds.includes(input.planId);
  return input.items.every(item => settings.allowedBands.includes(item.level));
}

function clientResult(row: Pick<ProposalRow, "approvalId" | "hostedPageId" | "checkoutUrl">): AgentCheckoutIntentResult {
  const parsed = agentCheckoutIntentResultSchema.safeParse({
    status: "awaiting_human_checkout",
    approvalId: row.approvalId,
    hostedPageId: row.hostedPageId,
    checkoutUrl: row.checkoutUrl,
  });
  if (!parsed.success) throw new AgentPaymentError("checkout_failed", 502, "The checkout link could not be verified. Nothing has been charged.");
  return parsed.data;
}

async function markProposalFailed(db: Db, proposalId: number, approvalId: number, reason: string, nowMs: number): Promise<void> {
  await db.transaction(async tx => {
    await tx.update(agentCheckoutProposals).set({ status: "failed", failureReason: reason.slice(0, 255) })
      .where(and(eq(agentCheckoutProposals.id, proposalId), eq(agentCheckoutProposals.status, "creating")));
    await tx.update(assistantApprovals).set({ status: "declined", decidedAt: new Date(nowMs), decidedBy: "system" })
      .where(and(eq(assistantApprovals.id, approvalId), eq(assistantApprovals.status, "pending")));
  });
}

/**
 * Prepares one recoverable hosted checkout proposal through the existing
 * banded checkout path. Same key + same body replays the stored hosted page;
 * same key + different body is refused 409. Quoting, sale state, founding
 * places, provider price verification and hosted-page idempotency stay in
 * bandedCheckout.ts — this module never invents a price or charges a card.
 */
export async function prepareAgentCheckoutIntent(db: Db, input: AgentCheckoutIntentRequest, runtimeDeps: AgentCheckoutRuntime): Promise<AgentCheckoutIntentResult> {
  const parsed = agentCheckoutIntentInputSchema.safeParse(input.request);
  if (!parsed.success) throw new AgentPaymentError("invalid_checkout", 400, parsed.error.issues[0]?.message ?? "Check the checkout and try again.");
  const request = parsed.data;
  const bodyHash = checkoutBodyHash(request);
  const now = new Date(input.nowMs);
  const billingRoute = request.billingCountry === "IN" ? "IN" as const : "INTL" as const;
  const currency = currencyForCountry(request.billingCountry);
  const proposalKind = request.kind === "plan" ? "plan" as const : "referral" as const;

  type Prepared = { proposalId: number; approvalId: number; replay: AgentCheckoutIntentResult | null };
  let prepared: Prepared;
  try {
    prepared = await db.transaction(async tx => {
      const [grant] = await tx.select().from(seekerAgentGrants).where(and(eq(seekerAgentGrants.id, input.grantId), eq(seekerAgentGrants.userId, input.userId))).limit(1).for("update");
      if (!grant) throw new AgentPaymentError("not_found", 404, "Unknown agent");
      if (grant.revokedAt) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.revoked);
      if (grant.expiresAt.getTime() <= input.nowMs) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.expired);
      const [control] = await tx.select({ pausedAt: seekerAgentControls.pausedAt }).from(seekerAgentControls).where(eq(seekerAgentControls.userId, input.userId)).limit(1).for("update");
      if (control?.pausedAt != null) throw new AgentPaymentError("grant_unavailable", 403, AGENT_ERROR.paused);
      const settings = paymentSettingsFromGrant(grant);
      if (!settings.scopes.includes("checkout:prepare")) throw new AgentPaymentError("payment_scope", 403, "Checkout preparation is not allowed for this agent.");
      if (!allowedCheckout(request, settings)) {
        throw new AgentPaymentError(request.kind === "plan" ? "plan_not_allowed" : "band_not_allowed", 403, request.kind === "plan" ? "This plan is not allowed for this agent." : "This referral level is not allowed for this agent.");
      }

      const existing = (await tx.select().from(agentCheckoutProposals)
        .where(and(eq(agentCheckoutProposals.userId, input.userId), eq(agentCheckoutProposals.grantId, input.grantId), eq(agentCheckoutProposals.idempotencyKey, request.idempotencyKey)))
        .limit(1).for("update"))[0];
      if (existing) {
        if (existing.bodyHash !== bodyHash) throw new AgentPaymentError("idempotency_conflict", 409, "This idempotency key was already used for a different checkout.");
        if (existing.status === "awaiting_human_checkout") return { proposalId: existing.id, approvalId: existing.approvalId, replay: clientResult(existing) };
        if (existing.status === "creating") throw new AgentPaymentError("checkout_in_progress", 409, "A checkout link is already being prepared. Try again in a moment.");
        // failed: retry the same key with a fresh pending approval and proposal row.
        await tx.update(assistantApprovals).set({ status: "pending", decidedAt: null, decidedBy: null, expiresAt: new Date(getApprovalExpiresAtMs(input.nowMs)) })
          .where(eq(assistantApprovals.id, existing.approvalId));
        await tx.update(agentCheckoutProposals).set({ bodyHash, status: "creating", failureReason: null, hostedPageId: null, checkoutUrl: null })
          .where(and(eq(agentCheckoutProposals.id, existing.id), eq(agentCheckoutProposals.status, "failed")));
        return { proposalId: existing.id, approvalId: existing.approvalId, replay: null };
      }

      const runtime = runtimeDeps.runtime ? runtimeDeps.runtime() : bandedRuntime(runtimeDeps.checkout);
      if (!runtime) throw new AgentPaymentError("checkout_unavailable", 503, "Payments are not available right now. Please try again in a moment.");
      const site = runtime.environment;
      const summary = approvalSummary(request);
      let expectedTotal: number;
      let planId: PlanFamilyId | null = null;
      if (request.kind === "plan") {
        planId = request.planId;
        const price = bandedPlanCatalogPrice(request.planId, currency);
        if (price.kind !== "banded_plan") throw new AgentPaymentError("checkout_unavailable", 503, "Payments are not available right now. Please try again in a moment.");
        expectedTotal = price.amount;
      } else {
        expectedTotal = bandedReferralQuote(request.items, currency).total;
      }
      if (!Number.isInteger(expectedTotal) || expectedTotal <= 0) throw new AgentPaymentError("checkout_unavailable", 503, "Checkout is not available right now.");
      const checkoutIntentId = bandedCheckoutIntentId(proposalKind, site, input.userId, request.idempotencyKey);
      const [otherIntent] = await tx.select({ id: agentCheckoutProposals.id }).from(agentCheckoutProposals).where(and(eq(agentCheckoutProposals.site, site), eq(agentCheckoutProposals.checkoutIntentId, checkoutIntentId))).limit(1);
      if (otherIntent) throw new AgentPaymentError("idempotency_conflict", 409, "This idempotency key was already used for a different checkout.");

      const approval = await tx.insert(assistantApprovals).values({
        userId: input.userId,
        connectionId: null,
        grantId: input.grantId,
        kind: "checkout_prepare",
        status: "pending",
        provider: "agent",
        companyDomain: null,
        role: summary.slice(0, 180),
        note: `Prepared a checkout link for ${summary}. Complete payment on Chargebee's hosted page yourself; nothing is charged until you do.`,
        creditCount: null,
        slotCount: null,
        targetRoleUrl: null,
        attachmentIds: null,
        idempotencyKey: `agent-checkout-${request.idempotencyKey}`,
        expiresAt: new Date(getApprovalExpiresAtMs(input.nowMs)),
      });
      const approvalId = Number(approval[0]?.insertId ?? 0);
      if (!Number.isInteger(approvalId) || approvalId <= 0) throw new AgentPaymentError("checkout_unavailable", 503, "Checkout is not available right now.");
      const proposal = await tx.insert(agentCheckoutProposals).values({
        userId: input.userId,
        grantId: input.grantId,
        idempotencyKey: request.idempotencyKey,
        bodyHash,
        approvalId,
        site,
        kind: proposalKind,
        planId,
        billingRoute,
        currency,
        expectedTotal,
        checkoutIntentId,
        hostedPageId: null,
        checkoutUrl: null,
        status: "creating",
        failureReason: null,
      });
      const proposalId = Number(proposal[0]?.insertId ?? 0);
      if (!Number.isInteger(proposalId) || proposalId <= 0) throw new AgentPaymentError("checkout_unavailable", 503, "Checkout is not available right now.");
      return { proposalId, approvalId, replay: null };
    });
  } catch (error) {
    if (error instanceof AgentPaymentError) throw error;
    const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
    if (code === "ER_DUP_ENTRY") throw new AgentPaymentError("idempotency_conflict", 409, "This idempotency key was already used for a different checkout.");
    throw error;
  }
  if (prepared.replay) return prepared.replay;

  const { proposalId, approvalId } = prepared;
  const runtime = runtimeDeps.runtime ? runtimeDeps.runtime() : bandedRuntime(runtimeDeps.checkout);
  try {
    if (!runtime) throw new AgentPaymentError("checkout_unavailable", 503, "Payments are not available right now. Please try again in a moment.");
    const [user] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);
    const [firstName, ...rest] = (user?.name ?? "").trim().split(/\s+/);
    const customer = { email: user?.email ?? undefined, firstName: firstName || undefined, lastName: rest.join(" ") || undefined };
    const urls = { redirectUrl: `${input.origin}/plans?payment=pending`, cancelUrl: `${input.origin}/plans?payment=cancelled` };
    const request = parsed.data;
    const failStarted = async (started: { status: number; code?: string; error: string }): Promise<never> => {
      const code = started.code ?? `http_${started.status}`;
      await markProposalFailed(db, proposalId, approvalId, code, input.nowMs).catch(() => undefined);
      throw new AgentPaymentError(code, started.status, started.error);
    };
    let checkout: { hostedPageId: string; checkoutUrl: string };
    if (request.kind === "plan") {
      const started = await startBandedPlanCheckout({
        userId: input.userId,
        request: { planId: request.planId, billingCountry: request.billingCountry, idempotencyKey: request.idempotencyKey },
        customer,
        urls,
        deps: runtimeDeps.checkout,
        runtime,
      });
      if (!started.ok) return failStarted(started);
      if (runtimeDeps.createSubscriptionIntent) {
        await runtimeDeps.createSubscriptionIntent({
          hostedPageId: started.checkout.hostedPageId,
          checkoutIntentId: started.checkoutIntentId,
          userId: input.userId,
          role: "job_seeker",
          plan: started.price.plan,
          itemPriceId: started.price.itemPriceId,
          amount: started.price.amount,
          currency: started.price.currency,
        });
      }
      checkout = started.checkout;
    } else {
      const started = await startBandedReferralCheckout({
        userId: input.userId,
        request: { items: request.items, billingCountry: request.billingCountry, idempotencyKey: request.idempotencyKey },
        customer,
        urls,
        deps: runtimeDeps.checkout,
        runtime,
      });
      if (!started.ok) return failStarted(started);
      checkout = started.checkout;
    }
    const result = clientResult({ approvalId, hostedPageId: checkout.hostedPageId, checkoutUrl: checkout.checkoutUrl });
    await db.transaction(async tx => {
      await tx.update(agentCheckoutProposals).set({
        hostedPageId: result.hostedPageId,
        checkoutUrl: result.checkoutUrl,
        status: "awaiting_human_checkout",
        failureReason: null,
      }).where(and(eq(agentCheckoutProposals.id, proposalId), eq(agentCheckoutProposals.status, "creating")));
    });
    return result;
  } catch (error) {
    if (error instanceof AgentPaymentError) {
      await markProposalFailed(db, proposalId, approvalId, error.code, input.nowMs).catch(() => undefined);
      throw error;
    }
    console.error("[agent-payment] checkout preparation failed", { proposalId, grantId: input.grantId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    await markProposalFailed(db, proposalId, approvalId, "checkout_failed", input.nowMs).catch(() => undefined);
    throw new AgentPaymentError("checkout_failed", 502, "Unable to start the secure checkout. Nothing has been charged.");
  }
}

// ---------------------------------------------------------------------------
// Hosted checkout confirmation and proposal read (AGENT-ACT-checkout-recovery)
// ---------------------------------------------------------------------------

export type AgentCheckoutConfirmRequest = {
  userId: number;
  grantId: number;
  agentName: string;
  approvalId?: number;
  hostedPageId?: string;
  hostname?: string;
  nowMs: number;
};

export type AgentCheckoutProposalRequest = { userId: number; grantId: number; approvalId: number };

const BANDED_RECOVERY_STATUS: Record<string, PaymentRecoveryRow["status"]> = {
  fulfilled: "credited", requires_review: "requires_review", cancelled: "cancelled", pending: "pending", creating: "pending",
};

/** A banded extra-referral checkout row read as the recovery contract: the payer's own row only, never another's. */
export async function bandedReferralRecovery(db: Db, userId: number, role: TokenRole, hostedPageId: string): Promise<PaymentRecoveryRow | undefined> {
  if (role !== "job_seeker") return undefined;
  const [intent] = await db.select().from(bandedCheckoutIntents).where(eq(bandedCheckoutIntents.hostedPageId, hostedPageId)).limit(2);
  if (!intent || intent.kind !== "referral" || intent.userId !== userId) return undefined;
  return {
    id: intent.id,
    status: BANDED_RECOVERY_STATUS[intent.status] ?? "pending",
    hostedPageId,
    checkoutIntentId: intent.checkoutIntentId,
    tokenCount: 0,
    amount: intent.expectedTotal,
    currency: intent.currency,
    reconciliationReason: intent.failureReason ?? null,
  };
}

let productionRecoveryDeps: CheckoutRecoveryDeps | undefined;

/** Production recovery wiring: the same db readers and alerters the person's Chargebee recovery routes use. Imported lazily because db.ts imports this module. */
async function productionRecovery(): Promise<CheckoutRecoveryDeps> {
  if (productionRecoveryDeps) return productionRecoveryDeps;
  const [db, alerting] = await Promise.all([import("./db"), import("./errorAlerting")]);
  const deps: CheckoutRecoveryDeps = {
    getPaymentRecovery: async (userId, role, hostedPageId) => {
      const payment = await db.getChargebeePaymentRecovery(userId, role, hostedPageId);
      if (payment) return payment;
      const database = await db.getDb();
      return database ? bandedReferralRecovery(database, userId, role, hostedPageId) : undefined;
    },
    getSubscriptionCheckoutIntent: db.getSubscriptionCheckoutIntent,
    markSubscriptionCheckoutIntentCancelled: db.markSubscriptionCheckoutIntentCancelled,
    markSubscriptionCheckoutIntentReview: db.markSubscriptionCheckoutIntentReview,
    markPaymentForReview: db.markChargebeePaymentForReview,
    getCreditSummary: db.getTokenWallet,
    alertPaymentReview: alerting.createPaymentReviewAlerter(),
    alertRetiredPlanEvent: alerting.createRetiredPlanAlerter(),
    fulfillPayment: db.fulfillChargebeePayment,
    applySubscriptionEvent: db.applyChargebeeSubscriptionEvent,
    recordActivity: db.recordOperationalActivity,
  };
  productionRecoveryDeps = deps;
  return deps;
}

/**
 * Confirms a hosted checkout the calling grant prepared through the same
 * owner-scoped provider-page recovery the person's return routes run
 * (server/checkoutRecovery.ts): a plan answers activated / pending / cancelled /
 * requires_review, extra referrals answer credited / pending / cancelled /
 * requires_review. Only the grant owner's own proposal is looked at: another
 * user's or grant's approvalId or hostedPageId is never read and answers 404.
 * Replay is idempotent (event id hosted_page:<id>); nothing is credited twice.
 */
export async function confirmAgentCheckoutIntent(db: Db, input: AgentCheckoutConfirmRequest, runtimeDeps: AgentCheckoutRuntime): Promise<AgentCheckoutConfirmResult> {
  const byApproval = input.approvalId !== undefined;
  const byPage = input.hostedPageId !== undefined;
  if (byApproval === byPage) throw new AgentPaymentError("invalid_confirm", 400, "Send the approvalId or the hostedPageId from the checkout-intent result.");
  const proposal = (await db.select().from(agentCheckoutProposals).where(and(
    eq(agentCheckoutProposals.userId, input.userId),
    eq(agentCheckoutProposals.grantId, input.grantId),
    byApproval ? eq(agentCheckoutProposals.approvalId, input.approvalId as number) : eq(agentCheckoutProposals.hostedPageId, input.hostedPageId as string),
  )).limit(1))[0];
  if (!proposal) throw new AgentPaymentError("not_found", 404, "We could not find this checkout for your agent.");
  if (proposal.status === "creating") throw new AgentPaymentError("checkout_in_progress", 409, "A checkout link is already being prepared. Try again in a moment.");
  if (proposal.status === "failed" || !proposal.hostedPageId) throw new AgentPaymentError("checkout_failed", 409, "This checkout did not open a payment page. Prepare a new checkout link.");
  const recovery = runtimeDeps.recovery;
  if (!recovery) throw new AgentPaymentError("checkout_unavailable", 503, "Payment confirmation is temporarily unavailable. Try again in a moment.");
  const shared = { userId: input.userId, role: "job_seeker" as const, hostedPageId: proposal.hostedPageId, hostname: input.hostname, site: proposal.site };
  let status: AgentCheckoutConfirmResult["status"];
  try {
    if (proposal.kind === "plan") {
      if (!recovery.getSubscriptionCheckoutIntent || !recovery.applySubscriptionEvent) throw new AgentPaymentError("checkout_unavailable", 503, "Payment confirmation is temporarily unavailable. Try again in a moment.");
      const outcome = await recoverSubscriptionCheckout(recovery, shared);
      if (outcome.status === "not_found") throw new AgentPaymentError("not_found", 404, "We could not find this checkout for your account.");
      status = outcome.status;
    } else {
      if (!recovery.getPaymentRecovery) throw new AgentPaymentError("checkout_unavailable", 503, "Payment confirmation is temporarily unavailable. Try again in a moment.");
      const outcome = await recoverCreditCheckout(recovery, shared);
      if (outcome.status === "not_found") throw new AgentPaymentError("not_found", 404, "We could not find this checkout for your account.");
      status = outcome.status;
    }
  } catch (error) {
    if (error instanceof CheckoutRecoveryNotConfiguredError) throw new AgentPaymentError("checkout_unavailable", 503, "Payment confirmation is temporarily unavailable. Try again in a moment.");
    throw error;
  }
  return agentCheckoutConfirmResultSchema.parse({ status, approvalId: proposal.approvalId, hostedPageId: proposal.hostedPageId });
}

/** The calling grant's own proposal (approval, kind, prepare status, hosted page); another grant's is null. */
export async function readAgentCheckoutProposal(db: Db, input: AgentCheckoutProposalRequest): Promise<AgentCheckoutProposalView | null> {
  const [proposal] = await db.select().from(agentCheckoutProposals).where(and(
    eq(agentCheckoutProposals.userId, input.userId),
    eq(agentCheckoutProposals.grantId, input.grantId),
    eq(agentCheckoutProposals.approvalId, input.approvalId),
  )).limit(1);
  if (!proposal) return null;
  return agentCheckoutProposalViewSchema.parse({
    approvalId: proposal.approvalId,
    kind: proposal.kind,
    status: proposal.status,
    hostedPageId: proposal.hostedPageId,
    checkoutUrl: proposal.checkoutUrl,
  });
}

// ---------------------------------------------------------------------------
// Route wiring
// ---------------------------------------------------------------------------

export type PrepareAgentCheckoutIntent = (input: AgentCheckoutIntentRequest) => Promise<AgentCheckoutIntentResult>;
export type ConfirmAgentCheckoutIntent = (input: AgentCheckoutConfirmRequest) => Promise<AgentCheckoutConfirmResult>;
export type ReadAgentCheckoutProposal = (input: AgentCheckoutProposalRequest) => Promise<AgentCheckoutProposalView | null>;

export type AgentPaymentRouteDeps = {
  enabled: () => boolean;
  readGrantState: (userId: number, grantId: number) => Promise<AgentPaymentGrantState>;
  saveGrantState: (userId: number, grantId: number, settings: AgentPaymentGrantSettings) => Promise<AgentPaymentGrantState>;
  prepareCheckoutIntent: PrepareAgentCheckoutIntent;
  confirmCheckoutIntent?: ConfirmAgentCheckoutIntent;
  readCheckoutIntent?: ReadAgentCheckoutProposal;
};

export type AgentPaymentRouteOptions = {
  enabled?: () => boolean;
  checkout?: () => AgentCheckoutRuntime;
  /** Recovery deps for confirming a hosted checkout; production wires the Chargebee/db readers through productionRecovery(). */
  recovery?: () => CheckoutRecoveryDeps | Promise<CheckoutRecoveryDeps>;
};

/** Production wiring: real DB and existing banded checkout store; AGENT_PAYMENT_GRANTS_ENABLED is "true" in wrangler.jsonc; false is the rollback. */
export function createAgentPaymentRouteDeps(getDatabase: () => Promise<Db | null>, options: AgentPaymentRouteOptions = {}): AgentPaymentRouteDeps {
  const database = async (): Promise<Db> => {
    const db = await getDatabase();
    if (!db) throw new AgentPaymentError("unavailable", 503, "Your agent payment settings are unavailable right now. Try again in a moment.");
    return db;
  };
  const checkoutRuntime = (): AgentCheckoutRuntime => {
    if (options.checkout) return options.checkout();
    const store = bandedCheckoutStore(getDatabase);
    return { checkout: store.checkout, createSubscriptionIntent: store.createSubscriptionIntent };
  };
  const confirmRuntime = async (): Promise<AgentCheckoutRuntime> => {
    const runtime = checkoutRuntime();
    if (runtime.recovery) return runtime;
    return { ...runtime, recovery: options.recovery ? await options.recovery() : await productionRecovery() };
  };
  return {
    enabled: options.enabled ?? (() => AGENT_PAYMENT_GRANTS_ENABLED),
    readGrantState: async (userId, grantId) => readAgentPaymentGrant(await database(), userId, grantId),
    saveGrantState: async (userId, grantId, settings) => writeAgentPaymentGrant(await database(), userId, grantId, settings),
    prepareCheckoutIntent: async input => prepareAgentCheckoutIntent(await database(), input, checkoutRuntime()),
    confirmCheckoutIntent: async input => confirmAgentCheckoutIntent(await database(), input, await confirmRuntime()),
    readCheckoutIntent: async input => readAgentCheckoutProposal(await database(), input),
  };
}
