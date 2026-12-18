// Scheduled job "reach-telemetry-retention" (REACH-backend, D-429): bounded technical minimization of reach rows.
//
//   receipts          deleted once past their ten-minute admission horizon plus a one-hour clock-skew grace
//                     (an expired action is refused before any receipt lookup, so a purged receipt never re-admits)
//   daily searchers   deleted once their UTC day is more than eight days old
//   company days and collection days keep 90 UTC days of counts and collection metadata
//
// Cutoffs are computed here from the application clock, never DB NOW() (AGENTS.md invariant 5), with strict
// older-than comparisons, deterministic key order, 500 rows a batch and 20 batches a run shared round-robin, so
// one backlog never starves another table. Cleanup ignores the collection switch: rows written while collection
// was on are still minimized after it is switched off. No other table is touched.
import { sql, type SQL } from "drizzle-orm";
import { REACH_COUNT_RETENTION_DAYS, REACH_RETENTION_BATCH_SIZE, REACH_RETENTION_MAX_BATCHES, REACH_SEARCHER_RETENTION_DAYS } from "../shared/reach";
import { getDb } from "./db";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { sqlTime, type ReachDb } from "./reachStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

const DAY_MS = 86_400_000;
/** Purging a receipt this long after its horizon keeps a slightly slow instance clock from re-admitting a retry. */
export const REACH_RECEIPT_PURGE_GRACE_MS = 60 * 60_000;

export const REACH_RETENTION_TABLES = ["reachResolutionReceipts", "reachDailySearchers", "reachCompanyDays", "reachCollectionDays"] as const;
export type ReachRetentionTable = typeof REACH_RETENTION_TABLES[number];
/** Invitation-arrival rows (0164) are private canonical-person records pruned on the same 90-day UTC boundary. */
export const REACH_INVITE_RETENTION_TABLE = "reachInviteArrivals" as const;
export type ReachPrunableTable = ReachRetentionTable | typeof REACH_INVITE_RETENTION_TABLE;
export type ReachRetentionCutoffs = Readonly<Record<ReachPrunableTable, string>>;

export type ReachRetentionStore = {
  /** Deletes at most `limit` rows strictly older than `cutoff`, in key order; returns how many it deleted. */
  deleteBatch(table: ReachPrunableTable, cutoff: string, limit: number): Promise<number>;
};

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Receipts compare DATETIME(3) expiry, arrivals their DATETIME(3) time; the other tables compare their UTC day. */
export function reachRetentionCutoffs(nowMs: number): ReachRetentionCutoffs {
  if (!Number.isFinite(nowMs)) throw new RangeError("Reach retention needs a valid clock");
  const today = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const counts = utcDay(today - REACH_COUNT_RETENTION_DAYS * DAY_MS);
  return {
    reachResolutionReceipts: sqlTime(new Date(nowMs - REACH_RECEIPT_PURGE_GRACE_MS).toISOString()),
    reachDailySearchers: utcDay(today - REACH_SEARCHER_RETENTION_DAYS * DAY_MS),
    reachCompanyDays: counts,
    reachCollectionDays: counts,
    reachInviteArrivals: sqlTime(new Date(today - REACH_COUNT_RETENTION_DAYS * DAY_MS).toISOString()),
  };
}

const DELETES: Readonly<Record<ReachPrunableTable, (cutoff: string, limit: number) => SQL>> = {
  reachResolutionReceipts: (cutoff, limit) => sql`DELETE FROM \`reachResolutionReceipts\` WHERE \`expiresAt\` < ${cutoff} ORDER BY \`expiresAt\`, \`actionId\` LIMIT ${limit}`,
  reachDailySearchers: (cutoff, limit) => sql`DELETE FROM \`reachDailySearchers\` WHERE \`dayUtc\` < ${cutoff} ORDER BY \`dayUtc\`, \`companyKey\`, \`searcherHash\` LIMIT ${limit}`,
  reachCompanyDays: (cutoff, limit) => sql`DELETE FROM \`reachCompanyDays\` WHERE \`dayUtc\` < ${cutoff} ORDER BY \`dayUtc\`, \`companyKey\` LIMIT ${limit}`,
  reachCollectionDays: (cutoff, limit) => sql`DELETE FROM \`reachCollectionDays\` WHERE \`dayUtc\` < ${cutoff} ORDER BY \`dayUtc\` LIMIT ${limit}`,
  reachInviteArrivals: (cutoff, limit) => sql`DELETE FROM \`reachInviteArrivals\` WHERE \`arrivedAt\` < ${cutoff} ORDER BY \`arrivedAt\`, \`canonicalPersonId\` LIMIT ${limit}`,
};

/** The driver reports a missing table as ER_NO_SUCH_TABLE (1146), possibly wrapped by Drizzle. */
function isMissingTableError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let level = 0; level < 5 && current && typeof current === "object" && !seen.has(current); level += 1) {
    seen.add(current);
    const typed = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (typed.errno === 1146 || typed.code === "ER_NO_SUCH_TABLE") return true;
    current = typed.cause;
  }
  return false;
}

export function createDrizzleReachRetentionStore(db: ReachDb): ReachRetentionStore {
  return {
    async deleteBatch(table, cutoff, limit) {
      let result;
      try { result = await db.execute(DELETES[table](cutoff, limit)); }
      catch (error) {
        // Isolated fixtures that build only the 0132 tables have no 0164 invite table: nothing to minimize.
        if (table === REACH_INVITE_RETENTION_TABLE && isMissingTableError(error)) return 0;
        throw error;
      }
      const [header] = result;
      const deleted = header.affectedRows;
      if (!Number.isSafeInteger(deleted) || deleted < 0 || deleted > limit) throw new RangeError("reach_retention_unexpected_count");
      return deleted;
    },
  };
}

async function defaultStore(): Promise<ReachRetentionStore> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  return createDrizzleReachRetentionStore(db);
}

export function createReachRetention(store: () => Promise<ReachRetentionStore> = defaultStore) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const cutoffs = reachRetentionCutoffs(nowMs);
    const resolved = await store();
    const pending = new Set<ReachRetentionTable>(REACH_RETENTION_TABLES);
    let processed = 0;
    let batches = 0;
    while (pending.size && batches < REACH_RETENTION_MAX_BATCHES) {
      for (const table of REACH_RETENTION_TABLES) {
        if (!pending.has(table) || batches >= REACH_RETENTION_MAX_BATCHES) continue;
        batches += 1;
        const deleted = await resolved.deleteBatch(table, cutoffs[table], REACH_RETENTION_BATCH_SIZE);
        processed += deleted;
        if (deleted < REACH_RETENTION_BATCH_SIZE) pending.delete(table);
      }
    }
    // Invitation arrivals keep their own bounded pass so the four-table round-robin and its 20-batch budget stay
    // unchanged while a search backlog can never starve canonical-person arrival minimization.
    for (let inviteBatches = 0; inviteBatches < REACH_RETENTION_MAX_BATCHES; inviteBatches += 1) {
      const deleted = await resolved.deleteBatch(REACH_INVITE_RETENTION_TABLE, cutoffs.reachInviteArrivals, REACH_RETENTION_BATCH_SIZE);
      processed += deleted;
      if (deleted < REACH_RETENTION_BATCH_SIZE) break;
    }
    return { processed, failed: 0 };
  };
}
