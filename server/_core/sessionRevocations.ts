import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { sessionRevocations, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { isPoolQueueFull } from "../poolQueueFull";
import { revokePushBindingsTx } from "../pushNotificationStore";

const chainSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const receiptSchema = z.object({
  sessionChainId: chainSchema,
  userId: z.number().int().min(1).max(2_147_483_647),
  revokedAt: z.date().min(new Date("1000-01-01T00:00:00.000Z")).max(new Date("9999-12-31T23:59:59.999Z")),
});

async function requiredDatabase() {
  try {
    const database = await getDb();
    if (database) return database;
  } catch { /* Provider errors never leave this boundary. */ }
  throw new Error("SESSION_REVOCATION_UNAVAILABLE");
}

/** A failed durable read must never be interpreted as an unrevoked chain. */
export async function isSessionChainRevoked(sessionChainId: string): Promise<boolean> {
  if (!chainSchema.safeParse(sessionChainId).success) throw new Error("SESSION_REVOCATION_INVALID_INPUT");
  const database = await requiredDatabase();
  try {
    const [receipt] = await database.select({ userId: sessionRevocations.userId }).from(sessionRevocations)
      .where(eq(sessionRevocations.sessionChainId, sessionChainId)).limit(1);
    return receipt !== undefined;
  } catch (error) {
    // BUG-8041: keep a full request-pool queue refusal distinguishable so the session check can retry it.
    if (isPoolQueueFull(error)) throw error;
    throw new Error("SESSION_REVOCATION_READ_FAILED");
  }
}

/** Immutable receipt: repeated writes retain the original owner, timestamp and reason. */
export async function revokeSessionChain(input: { sessionChainId: string; userId: number; revokedAt: Date }): Promise<void> {
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) throw new Error("SESSION_REVOCATION_INVALID_INPUT");
  const receipt = parsed.data;
  const database = await requiredDatabase();
  let stored: { userId: number } | undefined;
  try {
    await database.transaction(async tx => {
      // PUSH-integration: this device's push binding is revoked under the same
      // recipient gate dispatch uses, before the session receipt is committed.
      const account = (await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users)
        .where(eq(users.id, receipt.userId)).limit(1))[0];
      if (account?.canonicalPersonId) {
        await revokePushBindingsTx(tx as never, {
          canonicalPersonId: account.canonicalPersonId, sessionChainId: receipt.sessionChainId,
          recipientUserId: receipt.userId, now: receipt.revokedAt,
        });
      }
      // The primary key serializes concurrent writers. A duplicate is a no-op,
      // including a conflicting owner; readback below refuses that conflict.
      await tx.insert(sessionRevocations).values({ ...receipt, reason: "logout" })
        .onDuplicateKeyUpdate({ set: { sessionChainId: sql`${sessionRevocations.sessionChainId}` } });
      [stored] = await tx.select({ userId: sessionRevocations.userId }).from(sessionRevocations)
        .where(eq(sessionRevocations.sessionChainId, receipt.sessionChainId)).limit(1);
    });
  } catch {
    throw new Error("SESSION_REVOCATION_WRITE_FAILED");
  }
  if (!stored) throw new Error("SESSION_REVOCATION_WRITE_FAILED");
  if (stored.userId !== receipt.userId) throw new Error("SESSION_REVOCATION_OWNER_CONFLICT");
}
