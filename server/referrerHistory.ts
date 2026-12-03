import type { ContinuityState } from "../shared/referrerContinuity";
import { getDb } from "./db";
import { ContinuityRefusalError, readContinuityHistoryTx } from "./referrerContinuityState";


/** userId is selected by authentication; no alternate-owner selector exists. */
export async function readPrivateReferrerHistory(userId: number): Promise<ContinuityState["history"]> {
  const db = await getDb();
  if (!db) throw new ContinuityRefusalError("provider_unavailable");
  return db.transaction(tx => readContinuityHistoryTx(tx, userId));
}
