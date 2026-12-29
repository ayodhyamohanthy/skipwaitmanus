// The lock order of the two session-epoch writers, held as a test rather than a comment.
//
// Every gate-family caller locks canonicalPeople before users (lockContinuityUserTx and the two
// call sites in db.ts). revokeUserSessions and the erasure's endAccess step used to write users
// first and canonicalPeople second - the same two rows in the opposite order, which is all a
// deadlock needs. These cases fail if either writer goes back to that order.
import { describe, expect, it } from "vitest";
import { canonicalPeople, users } from "../drizzle/schema";
import { writeSessionEpochTx } from "./sessionEpochWrites";

const now = new Date("2026-12-29T05:00:00.000Z");

/** A transaction stand-in that keeps every write in the order it was issued. */
function recordingTx() {
  const writes: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const tx = {
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => { writes.push({ table, values }); return [{ affectedRows: 1 }]; },
      }),
    }),
  };
  return { tx, writes };
}

describe("session epoch writes keep the gate family's lock order", () => {
  it("writes the canonical person before the user rows", async () => {
    const { tx, writes } = recordingTx();
    await writeSessionEpochTx(tx, { canonicalPersonId: 3, userIds: [7], now });
    expect(writes.map(write => write.table)).toEqual([canonicalPeople, users]);
    expect(writes.map(write => write.values)).toEqual([{ sessionsValidAfter: now }, { sessionsValidAfter: now }]);
  });

  it("suspends both rows in the same order when the subject is being erased", async () => {
    const { tx, writes } = recordingTx();
    await writeSessionEpochTx(tx, { canonicalPersonId: 3, userIds: [7, 8], now, suspend: true });
    expect(writes.map(write => write.table)).toEqual([canonicalPeople, users]);
    expect(writes.map(write => write.values)).toEqual([
      { suspended: true, sessionsValidAfter: now },
      { suspended: true, sessionsValidAfter: now },
    ]);
  });

  it("writes only the user row when the subject has no canonical person", async () => {
    const { tx, writes } = recordingTx();
    await writeSessionEpochTx(tx, { canonicalPersonId: null, userIds: [7], now });
    expect(writes.map(write => write.table)).toEqual([users]);
  });

  it("writes the person even when no account row is left to move", async () => {
    const { tx, writes } = recordingTx();
    await writeSessionEpochTx(tx, { canonicalPersonId: 3, userIds: [], now });
    expect(writes.map(write => write.table)).toEqual([canonicalPeople]);
  });
});
