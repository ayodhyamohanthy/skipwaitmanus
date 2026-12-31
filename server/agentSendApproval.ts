// SKIPPY-6 (D-290 (1), D-142): a seeker's own agent may only *request* a send.
//
// The request lands in the existing assistantApprovals queue with `grantId`
// set. Nothing is sent and nothing is spent until the seeker approves it in
// their own session. This module is that approve path for agent-requested
// rows; every other approval (and every decline) keeps the queue's existing
// behaviour through decideAssistantApproval.
//
// The ask itself runs through the same createCompanyReferralRequest the in-app
// form uses (D-137), so the company check, the credit rules, the waiting-ask
// hold and the refund rules are the ones the product already has.
import { and, eq, gte } from "drizzle-orm";
import { assistantApprovals, askOrigins, seekerAgentControls, seekerAgentGrants, seekerAgentEvents } from "../drizzle/schema";
import { isApprovalExpired } from "../shared/assistant";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import { AGENT_PAYMENT_GRANTS_ENABLED } from "../shared/agentPaymentGrants";
import {
  AGENT_ERROR,
  AGENT_SEND_DAILY_CAP,
  AGENT_SEND_HOURLY_CAP,
  AGENT_SEND_PER_REQUEST_CEILING,
  MCP_GRANT_PROVIDER,
} from "../shared/seekerAgents";
import { quoteApprovalCost } from "./assistantApprovalCost";
import { listCompanyDirectory } from "./companyDirectory";
import { createCompanyReferralRequest, decideAssistantApproval, getDb, listMyUnattachedResumes, previewBandedAskCost } from "./db";
import { AskPriceChangedError, CoverageOpenedUpError } from "./planGates";
import { bandedSalesEnabled } from "./bandedCheckout";
import { admitAgentPaidSpendTx, agentSpendDraftId, agentSpendIdempotencyKeyForApproval, attachAgentPaidSpendRequest, completeAgentPaidSpend, failAgentPaidSpend, AgentPaymentError } from "./agentPaymentGrants";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type AgentSendRefusalCode = "grant" | "limit" | "cost" | "company" | "resume" | "needs_referrals" | "cost_changed" | "payment";

/** A refusal the seeker can act on. The route maps each code to a plain answer. */
export class AgentSendRefusal extends Error {
  constructor(message: string, readonly code: AgentSendRefusalCode) {
    super(message);
    this.name = "AgentSendRefusal";
  }
}

export type AgentSendApprovalDeps = {
  getDb: typeof getDb;
  quoteCost: (targetRoleUrl: string) => { level: number; cost: number };
  createRequest: typeof createCompanyReferralRequest;
  listCompanies: typeof listCompanyDirectory;
  listResumes: typeof listMyUnattachedResumes;
  decidePlain: typeof decideAssistantApproval;
  now: () => number;
  /** AGENT-PAY-backend (D-443, D-475): reads AGENT_PAYMENT_GRANTS_ENABLED ("true" in wrangler.jsonc); overridable in tests. */
  agentPaymentsEnabled?: () => boolean;
  /** Fresh exact allocation for an agent spend under banded sales; null when quoting is unavailable. */
  quotePaidSpend?: (userId: number, targetRoleUrl: string) => Promise<AcceptedAskCost | null>;
};

async function defaultPaidSpendQuote(userId: number, targetRoleUrl: string): Promise<AcceptedAskCost | null> {
  if (!bandedSalesEnabled()) return null;
  try {
    return (await previewBandedAskCost(userId, targetRoleUrl)).acceptedCost;
  } catch {
    return null;
  }
}

const defaultDeps: AgentSendApprovalDeps = {
  getDb,
  quoteCost: quoteApprovalCost,
  createRequest: createCompanyReferralRequest,
  listCompanies: listCompanyDirectory,
  listResumes: listMyUnattachedResumes,
  decidePlain: decideAssistantApproval,
  now: Date.now,
  agentPaymentsEnabled: () => AGENT_PAYMENT_GRANTS_ENABLED,
  quotePaidSpend: defaultPaidSpendQuote,
};

type ApprovalRow = typeof assistantApprovals.$inferSelect;

const parseIds = (raw: string | null): number[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0) : [];
  } catch { return []; }
};

/**
 * The queue's decision route, with the agent-send path in front of it.
 * `attachmentIds` is the resume the seeker chose on the card; without one the
 * most recent unattached resume is used, exactly as the card's default shows.
 */
export async function decideAssistantApprovalWithAgentSend(
  userId: number,
  approvalId: number,
  decision: "approved" | "declined",
  options: { attachmentIds?: number[]; actor?: "seeker" | "agent_auto" } = {},
  deps: AgentSendApprovalDeps = defaultDeps,
) {
  const db = await deps.getDb();
  if (!db) throw new Error("Database unavailable");
  const row = (await db.select().from(assistantApprovals).where(and(eq(assistantApprovals.id, approvalId), eq(assistantApprovals.userId, userId))).limit(1))[0];
  if (!row) throw new Error("This approval is not in your account");
  // Seeker-initiated approvals, non-ask kinds (checkout_prepare), and every
  // decline keep today's path exactly.
  if (row.kind !== "ask_send" || row.grantId == null || decision === "declined") return deps.decidePlain(userId, approvalId, decision);
  return approveAgentSend({ userId, approvalId, row, grantId: row.grantId, chosen: options.attachmentIds, actor: options.actor ?? "seeker", deps });
}

async function approveAgentSend(input: { userId: number; approvalId: number; row: ApprovalRow; grantId: number; chosen?: number[]; actor?: "seeker" | "agent_auto"; deps: AgentSendApprovalDeps }) {
  const { userId, approvalId, row, grantId, actor = "seeker", deps } = input;
  const nowMs = deps.now();
  if (row.status !== "pending") throw new Error("This approval was already handled");
  // The queue's own expiry retires a waiting row with nothing spent (#644).
  if (isApprovalExpired(row.expiresAt.getTime(), nowMs)) return deps.decidePlain(userId, approvalId, "approved");

  const targetRoleUrl = row.targetRoleUrl;
  if (!targetRoleUrl) throw new AgentSendRefusal("This request has no job link", "company");
  // Re-quote with the same functions the charge uses; a changed cost is refused
  // before anything moves (the S-3 rule).
  const quote = deps.quoteCost(targetRoleUrl);
  if (row.creditCount != null && quote.cost !== row.creditCount) throw new AgentSendRefusal("The cost changed. Nothing was spent.", "cost");
  if (quote.cost > AGENT_SEND_PER_REQUEST_CEILING) throw new AgentSendRefusal(AGENT_ERROR.creditLimit, "limit");

  const fromMcp = row.provider === MCP_GRANT_PROVIDER;
  // The company the agent drafted for, so a link outside its domains fails
  // exactly as it does on the company page. An MCP proposal names no company:
  // a direct employer link is matched the same way, and a hosted job-board
  // link (no domain) goes to the request creator's strict employer check, as
  // it does for the seeker's own legacy-assistant approvals.
  const domain = (row.companyDomain ?? "").trim().toLowerCase();
  const directory = await deps.listCompanies();
  const company = domain ? directory.companies.find(entry => entry.domains.some(value => value.trim().toLowerCase() === domain)) : undefined;
  if (!company && !(fromMcp && !domain)) throw new AgentSendRefusal("Choose a company from the list", "company");

  const paymentsOn = deps.agentPaymentsEnabled?.() === true;
  let paidQuote: AcceptedAskCost | null = null;
  if (paymentsOn) {
    paidQuote = await (deps.quotePaidSpend ?? defaultPaidSpendQuote)(userId, targetRoleUrl);
    if (!paidQuote) throw new AgentSendRefusal("Agent spending is not available right now. Nothing was sent or charged.", "payment");
  }

  const db = await deps.getDb();
  if (!db) throw new Error("Database unavailable");
  const now = new Date(nowMs);
  let admittedSpendId: number | null = null;

  // One transaction for the limit check: the grant row lock serializes two
  // concurrent approvals of this grant, so neither can pass the caps the other
  // is about to use.
  const grant = await db.transaction(async tx => {
    const locked = (await tx.select().from(seekerAgentGrants).where(eq(seekerAgentGrants.id, grantId)).limit(1).for("update"))[0];
    if (!locked || locked.userId !== userId) throw new AgentSendRefusal(AGENT_ERROR.revoked, "grant");
    if (locked.revokedAt) throw new AgentSendRefusal(AGENT_ERROR.revoked, "grant");
    if (locked.expiresAt.getTime() <= nowMs) throw new AgentSendRefusal(AGENT_ERROR.expired, "grant");
    if (fromMcp ? !locked.canDraft : !locked.canSend) throw new AgentSendRefusal(fromMcp ? AGENT_ERROR.scope : AGENT_ERROR.sendScope, "grant");
    const control = (await tx.select({ pausedAt: seekerAgentControls.pausedAt }).from(seekerAgentControls).where(eq(seekerAgentControls.userId, userId)).limit(1))[0];
    if (control?.pausedAt != null) throw new AgentSendRefusal(AGENT_ERROR.paused, "grant");
    // The caps count this grant's approved sends. Selecting the rows (at most a
    // day's cap) keeps the check readable and lets a fixture evaluate it without
    // a SQL aggregate.
    const sentSince = async (since: Date) => (await tx.select({ id: assistantApprovals.id }).from(assistantApprovals)
      .where(and(eq(assistantApprovals.grantId, grantId), eq(assistantApprovals.status, "approved"), gte(assistantApprovals.decidedAt, since)))).length;
    const hourly = await sentSince(new Date(nowMs - HOUR_MS));
    const daily = await sentSince(new Date(nowMs - DAY_MS));
    if (hourly >= AGENT_SEND_HOURLY_CAP || daily >= AGENT_SEND_DAILY_CAP) throw new AgentSendRefusal(AGENT_ERROR.sendLimit, "limit");
    if (paymentsOn && paidQuote) {
      try {
        const admitted = await admitAgentPaidSpendTx(tx, {
          userId,
          grantId,
          draftId: agentSpendDraftId(approvalId, row.idempotencyKey),
          idempotencyKey: agentSpendIdempotencyKeyForApproval(approvalId),
          acceptedCost: paidQuote,
          approvalId,
          actor: actor === "agent_auto" ? "agent_auto" : "seeker",
          parentConsent: fromMcp ? "draft" : "send",
          requireAutoSend: actor === "agent_auto",
          nowMs,
        });
        admittedSpendId = admitted.id;
      } catch (error) {
        if (error instanceof AgentPaymentError) throw new AgentSendRefusal(error.message, "payment");
        throw error;
      }
    }
    const marked = await tx.update(assistantApprovals).set({ status: "approved", decidedAt: now, decidedBy: actor })
      .where(and(eq(assistantApprovals.id, approvalId), eq(assistantApprovals.status, "pending")));
    if (Number(marked[0]?.affectedRows) !== 1) throw new Error("This approval was already handled");
    return locked;
  });

  // The seeker's chosen resume, else their most recent one (the card's default).
  let ids = (input.chosen ?? []).filter(value => Number.isInteger(value) && value > 0);
  if (!ids.length) ids = parseIds(row.attachmentIds);
  if (!ids.length) {
    const resumes = await deps.listResumes(userId);
    if (resumes[0]) ids = [resumes[0].id];
  }
  if (!ids.length) {
    await revertToPending(db, approvalId);
    throw new AgentSendRefusal("Add a resume before you approve this send", "resume");
  }

  try {
    const created = await deps.createRequest(userId, {
      ...(company ? { selectedCompany: { name: company.name, domains: [...company.domains] } } : {}),
      targetRoleUrl,
      personalPitch: row.note?.trim() || "No personal note was included with this referral request.",
      attachmentIds: ids,
      idempotencyKey: row.idempotencyKey ?? `agent-draft-${approvalId}`,
      ...(paymentsOn && paidQuote ? { expectedCost: paidQuote } : {}),
    });
    // D-142: the referrer sees "Sent via the seeker's assistant" for this ask.
    await db.insert(askOrigins).values({ referralRequestId: created.requestId, channel: "agent", agentGrantId: grant.id })
      .onDuplicateKeyUpdate({ set: { channel: "agent", agentGrantId: grant.id } });
    await db.update(assistantApprovals).set({ executedRequestId: created.requestId }).where(eq(assistantApprovals.id, approvalId));
    if (admittedSpendId !== null) {
      const done = paidQuote?.units === 0
        ? attachAgentPaidSpendRequest(db, admittedSpendId, created.requestId)
        : completeAgentPaidSpend(db, admittedSpendId, created.requestId);
      await done.catch(error => {
        console.error("[agent-payment] spend completion failed", { approvalId, requestId: created.requestId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      });
    }
    await db.insert(seekerAgentEvents).values({ userId, grantId: grant.id, agentName: grant.name, action: "agent.send_approved", outcome: "success", detail: `request ${created.requestId}` });
    return { id: approvalId, status: "approved" as const, requestId: created.requestId };
  } catch (error) {
    // Nothing was sent: release the reserved budget unit, put the row back to
    // waiting so the seeker can fix the cause, and say why in plain words.
    if (admittedSpendId !== null) await failAgentPaidSpend(db, admittedSpendId, error instanceof Error ? error.message : "send failed").catch(() => undefined);
    await revertToPending(db, approvalId);
    const message = error instanceof Error ? error.message : "";
    await Promise.resolve(db.insert(seekerAgentEvents).values({ userId, grantId: grant.id, agentName: grant.name, action: "agent.send_approved", outcome: "failure", detail: message.slice(0, 500) })).catch(() => undefined);
    if (paymentsOn && (error instanceof AskPriceChangedError || error instanceof CoverageOpenedUpError)) {
      throw new AgentSendRefusal("The cost changed. Nothing was sent or charged.", "cost_changed");
    }
    if (/no referral credit available/i.test(message)) throw new AgentSendRefusal(AGENT_ERROR.needsReferrals, "needs_referrals");
    throw error;
  }
}

async function revertToPending(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, approvalId: number) {
  await db.update(assistantApprovals).set({ status: "pending", decidedAt: null, decidedBy: null })
    .where(and(eq(assistantApprovals.id, approvalId), eq(assistantApprovals.status, "approved")));
}
