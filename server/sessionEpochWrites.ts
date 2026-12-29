import { eq, inArray } from "drizzle-orm";
import { canonicalPeople, users } from "../drizzle/schema";

type WriteTx = {
  update(table: any): { set(values: any): { where(condition: any): Promise<unknown> } };
};

export type SessionEpochWrite = {
  /** The canonical person behind the accounts, when the subject has one. */
  canonicalPersonId: number | null | undefined;
  /** Every account row whose session epoch moves with it. */
  userIds: readonly number[];
  now: Date;
  /** Also suspend both rows (erasure), not only cut their sessions. */
  suspend?: boolean;
};

/**
 * Moves the session epoch of a canonical person and its account rows.
 *
 * The order is the contract: the canonical person row is written first, then the user rows.
 * Every gate-family caller takes its row locks in that order - lockContinuityUserTx locks
 * canonicalPeople before users (server/referrerContinuityState.ts:50-51) - so a writer that
 * took `users` first could sit on the row a gate is waiting for while it waits for the person
 * row that gate already holds. Two writers used to do exactly that, revokeUserSessions and the
 * erasure's endAccess step; both go through here now, and sessionEpochWrites.test.ts fails if
 * the sequence flips back.
 */
export async function writeSessionEpochTx(tx: WriteTx, input: SessionEpochWrite): Promise<void> {
  const values = input.suspend ? { suspended: true, sessionsValidAfter: input.now } : { sessionsValidAfter: input.now };
  if (input.canonicalPersonId) {
    await tx.update(canonicalPeople).set(values).where(eq(canonicalPeople.id, input.canonicalPersonId));
  }
  if (input.userIds.length === 0) return;
  await tx.update(users).set(values).where(inArray(users.id, [...input.userIds]));
}
