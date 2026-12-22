import { z } from "zod";
import { trackClarityEvent } from "@/lib/clarity";
import { isPostApprovalReferralStatus, referralStatuses } from "@shared/referral";
import { vouchBasisSchema, vouchChoiceCountEvent, vouchLabel, type VouchBasis } from "@shared/referralVouch";

/*
 * REFER-honest-vouch (D-511) on the client: every accept path (queue, conversation, email review) reads the
 * server's confirmation the same way, counts a choice only for a confirmed new acceptance, and after a conflict
 * or an uncertain response rereads the authorized acceptance before it says anything was saved.
 */

export type ConfirmedAcceptance = { vouchBasis: VouchBasis | null; replayed: boolean };

const confirmationSchema = z.object({ status: z.literal("approved"), vouchBasis: vouchBasisSchema.nullable(), replayed: z.boolean() });

/** The server's confirmation of an acceptance; null for anything that does not confirm one. */
export function readConfirmedAcceptance(payload: unknown): ConfirmedAcceptance | null {
  const parsed = confirmationSchema.safeParse(payload);
  return parsed.success ? { vouchBasis: parsed.data.vouchBasis, replayed: parsed.data.replayed } : null;
}

/** Consent-gated (trackClarityEvent is a no-op without consent) and field-free; never a replay, recovery or legacy null. */
export function countConfirmedVouch(outcome: ConfirmedAcceptance | null): void {
  if (outcome && !outcome.replayed && outcome.vouchBasis) trackClarityEvent(vouchChoiceCountEvent(outcome.vouchBasis));
}

const detailSchema = z.object({ request: z.object({ status: z.enum(referralStatuses), vouchBasis: vouchBasisSchema.nullish() }) });

/**
 * GET /api/company-referrals/:id serves only the employee the request is assigned to, and its answer only once
 * that employee accepted. An open accepted status there is this account's own acceptance, returned as a replay
 * (never counted); anything else, including a failed read, means no acceptance can be claimed.
 */
export async function recoverAcceptance(requestId: number, read: (path: string) => Promise<unknown>): Promise<ConfirmedAcceptance | null> {
  try {
    const parsed = detailSchema.safeParse(await read(`/api/company-referrals/${requestId}`));
    if (!parsed.success) return null;
    const { status, vouchBasis } = parsed.data.request;
    if (!isPostApprovalReferralStatus(status) || status === "closed") return null;
    return { vouchBasis: vouchBasis ?? null, replayed: true };
  } catch {
    return null;
  }
}

/** The answer actually saved, never the one picked when they differ. */
export function acceptedNotice(outcome: ConfirmedAcceptance, picked: VouchBasis | null): string {
  if (!outcome.replayed || (outcome.vouchBasis !== null && outcome.vouchBasis === picked)) return "Request accepted. You can now message the job seeker privately.";
  if (outcome.vouchBasis) return `You accepted this request earlier with the answer “${vouchLabel(outcome.vouchBasis)}”. That answer was kept.`;
  return "You accepted this request earlier. That acceptance was kept.";
}
