// The Drizzle side of PAY-invoice-reconcile: the narrow store the runner needs, built on the same outbox table.
import { and, asc, eq } from "drizzle-orm";
import { bandedFoundingMemberships, billingReviewOutbox, tokenBalances } from "../drizzle/schema";
import { getDb } from "./db";
import type { HeldTerm, ReconcileStore } from "./billingReviewReconcile";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/**
 * What we hold for a subscription, named the way a support read would say it. The wallet is checked first because a
 * paid term lives there, then the founding membership, which names the subscription even when the wallet's own id has
 * drifted - the same two records the cancellation match uses.
 */
export async function heldTermFor(db: Db, subscriptionId: string): Promise<HeldTerm | null> {
  const [wallet] = await db.select().from(tokenBalances).where(eq(tokenBalances.subscriptionId, subscriptionId)).limit(1);
  if (wallet) {
    const amount = Number((wallet as { subscriptionAmount?: unknown }).subscriptionAmount ?? 0);
    return {
      record: `wallet:tokenBalances#${wallet.id}`,
      field: "subscriptionId",
      subscriptionId,
      planId: String(wallet.plan),
      amount: Number.isFinite(amount) ? amount : 0,
      currency: String((wallet as { subscriptionCurrency?: unknown }).subscriptionCurrency ?? "INR"),
    };
  }
  const [membership] = await db.select().from(bandedFoundingMemberships).where(eq(bandedFoundingMemberships.subscriptionId, subscriptionId)).limit(1);
  if (!membership?.userId) return null;
  const [memberWallet] = await db.select().from(tokenBalances).where(and(eq(tokenBalances.userId, membership.userId), eq(tokenBalances.role, "job_seeker"))).limit(1);
  const amount = Number((memberWallet as { subscriptionAmount?: unknown } | undefined)?.subscriptionAmount ?? 0);
  return {
    record: `membership:bandedFoundingMemberships#${membership.id}`,
    field: "subscriptionId",
    subscriptionId,
    planId: String(membership.planId),
    amount: Number.isFinite(amount) ? amount : 0,
    currency: String((memberWallet as { subscriptionCurrency?: unknown } | undefined)?.subscriptionCurrency ?? "INR"),
  };
}

export function createDrizzleReconcileStore(database: () => Promise<Db | null> = getDb): ReconcileStore {
  const require = async () => {
    const db = await database();
    if (!db) throw new Error("Database unavailable");
    return db;
  };
  return {
    async listPending(limit) {
      const db = await require();
      const rows = await db.select({ id: billingReviewOutbox.id, payload: billingReviewOutbox.payload })
        .from(billingReviewOutbox)
        .where(eq(billingReviewOutbox.status, "pending"))
        .orderBy(asc(billingReviewOutbox.id))
        .limit(limit);
      return rows;
    },
    async heldTerm(subscriptionId) {
      return heldTermFor(await require(), subscriptionId);
    },
    async resolve(id, input) {
      const db = await require();
      // Accepted is terminal for the sender: a resolved row must not also be emailed as an open question.
      await db.update(billingReviewOutbox).set({
        status: "accepted",
        resolution: input.note.slice(0, 200),
        resolvedAt: input.at,
        acceptedAt: input.at,
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), eq(billingReviewOutbox.status, "pending")));
    },
    async stayParked(id, input) {
      const db = await require();
      await db.update(billingReviewOutbox).set({
        lastError: `${input.reason}: ${input.note}`.slice(0, 80),
        updatedAt: input.at,
      }).where(and(eq(billingReviewOutbox.id, id), eq(billingReviewOutbox.status, "pending")));
    },
  };
}
