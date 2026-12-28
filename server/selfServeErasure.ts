// PRIVACY-self-serve-account-deletion (D-2023): the signed-in account holder starts deletion
// themselves from /settings. This is only the door onto the existing audited erasure workflow
// (server/privacyErasure.ts): the same eight idempotent steps, the same retained-record rules,
// and the same founder refusal. It never invents a second deletion path.
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { privacyRequests, referralRequests } from "../drizzle/schema";
import type { ErasureFailureReason, ErasureStepId } from "../shared/privacyErasure";
import { createPrivacyErasureRequest, getDb } from "./db";
import { completePrivacyErasure, createDbErasureStore, type ErasureActivity, type ErasureRunResult } from "./privacyErasure";
import { isFounderSubject, type ErasureSubject } from "./privacyErasureSteps";

export type SelfServeBlock = "own_work" | "held_work";

/** Refused before any mutation, so the person stays signed in and the account is untouched. */
export const SELF_SERVE_BLOCKED_MESSAGES: Readonly<Record<SelfServeBlock, string>> = {
  own_work: "You have an open or accepted referral request on your account. Withdraw the open request in My requests, or wait until it ends, then delete your account.",
  held_work: "You have a referral request waiting for your decision, or an accepted referral you have not marked Referred. Pass, step back, or mark it Referred first, then delete your account.",
};

export type SelfServeDeletionOutcome =
  | { outcome: "deleted" }
  | { outcome: "blocked"; block: SelfServeBlock; message: string }
  | { outcome: "incomplete"; failedStep: ErasureStepId | null; reason: ErasureFailureReason | null }
  | { outcome: "founder_refused" };

export type SelfServeErasureStore = {
  loadSubject(userId: number): Promise<ErasureSubject | undefined>;
  /** The person's own request is closed by the existing withdrawal; one an employee claimed or accepted stops first. */
  hasOwnOpenWork(subject: ErasureSubject): Promise<boolean>;
  /** A request the person is reviewing as a referrer, or accepted and not yet marked Referred. */
  hasHeldOpenWork(subject: ErasureSubject): Promise<boolean>;
  /** Create or reuse the erasure request and move it to in_review for this self-serve run. */
  beginRequest(userId: number): Promise<number>;
};

export type SelfServeErasureDeps = {
  store: SelfServeErasureStore;
  runErasure(input: { requestId: number; userId: number }): Promise<ErasureRunResult>;
};

export type SelfServeErasureWiring = {
  sendEmail?: (input: { to: string; subject: string; html: string }) => Promise<{ sent: boolean; reason?: string }>;
  record?: (entry: ErasureActivity) => void;
};

/**
 * Refuse before any mutation when the existing erasure workflow would stop after ending sign-in:
 * a request the person holds as a referrer, or their own request an employee claimed or accepted.
 * The same blockers `open_work_closed` reports later; checking first keeps the account usable.
 */
export async function selfServeErasureBlockers(
  subject: ErasureSubject,
  store: Pick<SelfServeErasureStore, "hasHeldOpenWork" | "hasOwnOpenWork">,
): Promise<SelfServeBlock | null> {
  if (await store.hasHeldOpenWork(subject)) return "held_work";
  if (await store.hasOwnOpenWork(subject)) return "own_work";
  return null;
}

export async function selfServeDeleteAccount(
  input: { userId: number },
  deps: SelfServeErasureDeps,
): Promise<SelfServeDeletionOutcome> {
  const subject = await deps.store.loadSubject(input.userId);
  if (!subject) throw new Error("Account not found");
  if (isFounderSubject(subject)) return { outcome: "founder_refused" };
  const block = await selfServeErasureBlockers(subject, deps.store);
  if (block) return { outcome: "blocked", block, message: SELF_SERVE_BLOCKED_MESSAGES[block] };
  const requestId = await deps.store.beginRequest(input.userId);
  const result = await deps.runErasure({ requestId, userId: input.userId });
  if (result.erasure.outcome === "completed") return { outcome: "deleted" };
  return { outcome: "incomplete", failedStep: result.erasure.failedStep, reason: result.erasure.reason };
}

async function createDbSelfServeStore(): Promise<SelfServeErasureStore> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return {
    async loadSubject(userId) {
      const store = await createDbErasureStore();
      return store.resolveSubject(0, userId);
    },
    async hasHeldOpenWork(subject) {
      if (subject.accountIds.length === 0) return false;
      const rows = await db.select({ id: referralRequests.id }).from(referralRequests)
        .where(and(inArray(referralRequests.referrerId, [...subject.accountIds]), inArray(referralRequests.status, ["pending", "approved"])))
        .limit(1);
      return rows.length > 0;
    },
    async hasOwnOpenWork(subject) {
      if (subject.accountIds.length === 0) return false;
      const rows = await db.select({ id: referralRequests.id }).from(referralRequests)
        .where(and(
          inArray(referralRequests.jobSeekerId, [...subject.accountIds]),
          or(eq(referralRequests.status, "approved"), and(eq(referralRequests.status, "pending"), isNotNull(referralRequests.referrerId))),
        ))
        .limit(1);
      return rows.length > 0;
    },
    async beginRequest(userId) {
      const created = await createPrivacyErasureRequest(userId);
      const now = new Date();
      await db.update(privacyRequests)
        .set({ status: "in_review", source: "self_serve", activeKey: `erasure:${userId}`, resolution: "Self-serve deletion requested", reviewedByUserId: userId, reviewedAt: now })
        .where(and(eq(privacyRequests.id, created.id), eq(privacyRequests.userId, userId), eq(privacyRequests.status, "requested")));
      const current = (await db.select({ status: privacyRequests.status }).from(privacyRequests).where(eq(privacyRequests.id, created.id)).limit(1))[0];
      if (!current || (current.status !== "in_review" && current.status !== "completed")) throw new Error("We could not start your account deletion");
      return created.id;
    },
  };
}

/** The route's default: the database-backed store, the shared erasure workflow, and the scoped email sender. */
export async function selfServeDeleteAccountWithDb(input: { userId: number }, wiring: SelfServeErasureWiring = {}): Promise<SelfServeDeletionOutcome> {
  const store = await createDbSelfServeStore();
  return selfServeDeleteAccount(input, {
    store,
    runErasure: async ({ requestId, userId }) => completePrivacyErasure(
      { requestId, adminUserId: userId },
      { sendEmail: wiring.sendEmail, record: wiring.record },
    ),
  });
}
