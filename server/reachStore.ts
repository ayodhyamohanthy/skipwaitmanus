// REACH-backend (D-429): the one write and the one read of company-resolution telemetry.
//
// Admission is one transaction in the packet's lock order: receipt key -> collection day -> company day -> distinct
// witness. A duplicate receipt is a neutral replay that writes and re-evaluates nothing; any failure rolls back the
// receipt, the counters and the witness together. Counts never wrap: the 0132 CHECK constraints refuse an unsafe or
// mismatched counter inside the same transaction. Every timestamp is computed by the application and sent as a UTC
// string, never DB NOW(). Nothing here stores or returns a person, account, query, IP or session.
import { sql, type SQL } from "drizzle-orm";
import type { MySql2Database, MySqlRawQueryResult } from "drizzle-orm/mysql2";
import { z } from "zod";
import {
  reachCollectionDaySchema, reachCompanyKeySchema, reachCountsSchema, reachResolutionReceiptSchema, reachUtcDaySchema,
  reachUtcTimestampSchema, type ReachCollectionDay, type ReachEvidence, type ReachResolutionReceipt,
} from "../shared/reach";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";

export type ReachStoreFailure = "reach_store_unavailable" | "reach_store_corrupt" | "reach_store_write_failed" | "reach_store_read_failed";

/** A closed failure code: safe to capture, never the driver error, SQL or a value. */
export class ReachStoreError extends Error {
  constructor(readonly code: ReachStoreFailure) { super(code); this.name = "ReachStoreError"; }
}

export type ReachDb = MySql2Database<Record<string, unknown>>;

export type ReachSearcherWitness = { searcherHash: string; hashKeyEpoch: string };
export type ReachAdmission = {
  receipt: ReachResolutionReceipt;
  /** The admitted action's application time, inside the receipt's day. */
  startedAt: string;
  /** Only for an opted-in, signed-in, non-internal person. */
  searcher?: ReachSearcherWitness;
};
export type ReachAdmitResult = "recorded" | "replayed";

export type ReachCompanyWeek = { companyKey: string } & z.infer<typeof reachCountsSchema>;
export type ReachSearcherDayCount = { dayUtc: string; hashKeyEpoch: string; count: number };
export type ReachWeekRows = {
  companies: ReachCompanyWeek[];
  collectionDays: ReachCollectionDay[];
  earliestStartedAt: string | null;
  searchers: ReachSearcherDayCount[];
};

export type ReachStore = {
  hasReceipt(actionId: string): Promise<boolean>;
  admit(admission: ReachAdmission): Promise<ReachAdmitResult>;
  /** Inclusive UTC days, read in one consistent snapshot so counters, days and witnesses agree. */
  readWeek(window: { firstDay: string; lastDay: string }): Promise<ReachWeekRows>;
};

const EVIDENCE_COLUMN: Readonly<Record<ReachEvidence, string>> = {
  reachable: "reachableSearches",
  present_unavailable: "presentUnavailableSearches",
  none: "noReferrerSearches",
  unknown: "unknownSearches",
};
/** A week of distinct companies beyond this is refused rather than read into memory. */
export const REACH_WEEK_COMPANY_LIMIT = 100_000;
const MAX_ATTEMPTS = 3;
const RETRYABLE_ERRNOS = new Set([1205, 1213]); // lock wait timeout, deadlock: the whole transaction rolled back

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const searcherSchema = z.strictObject({ searcherHash: digestSchema, hashKeyEpoch: digestSchema });
const admissionSchema = z.strictObject({ receipt: reachResolutionReceiptSchema, startedAt: reachUtcTimestampSchema, searcher: searcherSchema.optional() })
  .refine(value => value.startedAt.slice(0, 10) === value.receipt.dayUtc, "The action time must belong to the receipt's day");

/** "2026-12-01T12:00:00.000Z" -> "2026-12-01 12:00:00.000", the DATETIME(3) literal, with no driver timezone conversion. */
export const sqlTime = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
/** The DATETIME(3) string the driver returns, back to the exact UTC ISO form; anything else is corrupt. */
function isoFromSql(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(value);
  const iso = match ? `${match[1]}T${match[2]}.${(match[3] ?? "").padEnd(3, "0").slice(0, 3)}Z` : "";
  const parsed = reachUtcTimestampSchema.safeParse(iso);
  if (!parsed.success) throw new ReachStoreError("reach_store_corrupt");
  return parsed.data;
}
/** COUNT/SUM results arrive as CAST(... AS CHAR): checked before any JS number exists, never clamped. */
function safeCount(value: string): number {
  if (!/^\d{1,16}$/.test(value)) throw new ReachStoreError("reach_store_corrupt");
  const count = Number(value);
  if (!Number.isSafeInteger(count)) throw new ReachStoreError("reach_store_corrupt");
  return count;
}

function rowsOf<T extends z.ZodType>(result: MySqlRawQueryResult, row: T): Array<z.infer<T>> {
  const parsed = z.array(row).safeParse(result[0]);
  if (!parsed.success) throw new ReachStoreError("reach_store_corrupt");
  return parsed.data;
}

function errnoOf(error: Error | object | null | undefined): number | undefined {
  const seen = new Set<object>();
  let current: object | null | undefined = error;
  for (let level = 0; level < 5 && current && !seen.has(current); level += 1) {
    seen.add(current);
    const typed: { errno?: number | string; cause?: object } = current;
    if (typeof typed.errno === "number") return typed.errno;
    current = typed.cause;
  }
  return undefined;
}
const isRetryable = (error: Error | object) => RETRYABLE_ERRNOS.has(errnoOf(error) ?? 0);

const companyWeekRow = z.object({
  companyKey: z.string(), resolvedSearches: z.string(), reachableSearches: z.string(),
  presentUnavailableSearches: z.string(), noReferrerSearches: z.string(), unknownSearches: z.string(),
});
const collectionDayRow = z.object({ dayUtc: z.string(), hashKeyEpoch: z.string().nullable(), distinctState: z.string(), startedAt: z.string() });
const searcherCountRow = z.object({ dayUtc: z.string(), hashKeyEpoch: z.string(), count: z.string() });
const startedRow = z.object({ startedAt: z.string() });
const presenceRow = z.object({ present: z.union([z.number(), z.string()]) });

function parseCompanyWeek(row: z.infer<typeof companyWeekRow>): ReachCompanyWeek {
  const counts = reachCountsSchema.safeParse({
    resolvedSearches: safeCount(row.resolvedSearches), reachableSearches: safeCount(row.reachableSearches),
    presentUnavailableSearches: safeCount(row.presentUnavailableSearches), noReferrerSearches: safeCount(row.noReferrerSearches),
    unknownSearches: safeCount(row.unknownSearches),
  });
  const key = reachCompanyKeySchema.safeParse(row.companyKey);
  if (!counts.success || !key.success) throw new ReachStoreError("reach_store_corrupt");
  const value = counts.data;
  const sum = value.reachableSearches + value.presentUnavailableSearches + value.noReferrerSearches + value.unknownSearches;
  if (!Number.isSafeInteger(sum) || sum !== value.resolvedSearches) throw new ReachStoreError("reach_store_corrupt");
  return { companyKey: key.data, ...value };
}

function parseCollectionDay(row: z.infer<typeof collectionDayRow>): ReachCollectionDay {
  const parsed = reachCollectionDaySchema.safeParse({ dayUtc: row.dayUtc, hashKeyEpoch: row.hashKeyEpoch, distinctState: row.distinctState, startedAt: isoFromSql(row.startedAt) });
  if (!parsed.success) throw new ReachStoreError("reach_store_corrupt");
  return parsed.data;
}

function parseSearcherCount(row: z.infer<typeof searcherCountRow>): ReachSearcherDayCount {
  const day = reachUtcDaySchema.safeParse(row.dayUtc);
  const epoch = digestSchema.safeParse(row.hashKeyEpoch);
  if (!day.success || !epoch.success) throw new ReachStoreError("reach_store_corrupt");
  return { dayUtc: day.data, hashKeyEpoch: epoch.data, count: safeCount(row.count) };
}

type ReachTx = Parameters<Parameters<ReachDb["transaction"]>[0]>[0];

async function admitTx(tx: ReachTx, admission: ReachAdmission): Promise<ReachAdmitResult> {
  const { receipt, startedAt, searcher } = admission;
  try {
    await tx.execute(sql`INSERT INTO \`reachResolutionReceipts\` (\`actionId\`, \`dayUtc\`, \`companyKey\`, \`evidence\`, \`expiresAt\`)
      VALUES (${receipt.actionId}, ${receipt.dayUtc}, ${receipt.companyKey}, ${receipt.evidence}, ${sqlTime(receipt.expiresAt)})`);
  } catch (error) {
    // The winner already counted this action: never re-evaluate it, increment again, or reveal what it held.
    if (isDuplicateKeyError(error)) return "replayed";
    throw error;
  }
  const epoch = searcher?.hashKeyEpoch ?? null;
  const started = sqlTime(startedAt);
  // A second signing key on one day makes that day's distinct count unavailable, never a sum of incompatible hashes.
  await tx.execute(sql`INSERT INTO \`reachCollectionDays\` (\`dayUtc\`, \`hashKeyEpoch\`, \`distinctState\`, \`startedAt\`)
    VALUES (${receipt.dayUtc}, ${epoch}, 'ok', ${started})
    ON DUPLICATE KEY UPDATE
      \`distinctState\` = IF(${epoch} IS NOT NULL AND \`hashKeyEpoch\` IS NOT NULL AND \`hashKeyEpoch\` <> ${epoch}, 'unavailable', \`distinctState\`),
      \`hashKeyEpoch\` = COALESCE(\`hashKeyEpoch\`, ${epoch}),
      \`startedAt\` = LEAST(\`startedAt\`, CAST(${started} AS DATETIME(3)))`);
  const column = sql.raw(`\`${EVIDENCE_COLUMN[receipt.evidence]}\``);
  await tx.execute(sql`INSERT INTO \`reachCompanyDays\` (\`dayUtc\`, \`companyKey\`, \`resolvedSearches\`, ${column})
    VALUES (${receipt.dayUtc}, ${receipt.companyKey}, 1, 1)
    ON DUPLICATE KEY UPDATE \`resolvedSearches\` = \`resolvedSearches\` + 1, ${column} = ${column} + 1`);
  if (searcher) {
    await tx.execute(sql`INSERT INTO \`reachDailySearchers\` (\`dayUtc\`, \`companyKey\`, \`searcherHash\`, \`hashKeyEpoch\`)
      VALUES (${receipt.dayUtc}, ${receipt.companyKey}, ${searcher.searcherHash}, ${searcher.hashKeyEpoch})
      ON DUPLICATE KEY UPDATE \`searcherHash\` = \`searcherHash\``);
  }
  return "recorded";
}

const between = (column: string, window: { firstDay: string; lastDay: string }): SQL =>
  sql`${sql.raw(`\`${column}\``)} >= ${window.firstDay} AND ${sql.raw(`\`${column}\``)} <= ${window.lastDay}`;

export function createReachStore(db: ReachDb): ReachStore {
  return {
    async hasReceipt(actionId) {
      let result: MySqlRawQueryResult;
      try { result = await db.execute(sql`SELECT 1 AS \`present\` FROM \`reachResolutionReceipts\` WHERE \`actionId\` = ${actionId} LIMIT 1`); }
      catch { throw new ReachStoreError("reach_store_read_failed"); }
      return rowsOf(result, presenceRow).length > 0;
    },

    async admit(admission) {
      const parsed = admissionSchema.safeParse(admission);
      if (!parsed.success) throw new ReachStoreError("reach_store_write_failed");
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await db.transaction(tx => admitTx(tx, parsed.data));
        } catch (error) {
          // A deadlock or lock timeout rolled the whole transaction back, so the same action may run once more.
          if (attempt < MAX_ATTEMPTS && error instanceof Error && isRetryable(error)) continue;
          throw new ReachStoreError("reach_store_write_failed");
        }
      }
    },

    async readWeek(window) {
      if (!reachUtcDaySchema.safeParse(window.firstDay).success || !reachUtcDaySchema.safeParse(window.lastDay).success) throw new ReachStoreError("reach_store_read_failed");
      try {
        return await db.transaction(async tx => {
          const companies = rowsOf(await tx.execute(sql`SELECT \`companyKey\`,
              CAST(SUM(\`resolvedSearches\`) AS CHAR) AS \`resolvedSearches\`, CAST(SUM(\`reachableSearches\`) AS CHAR) AS \`reachableSearches\`,
              CAST(SUM(\`presentUnavailableSearches\`) AS CHAR) AS \`presentUnavailableSearches\`, CAST(SUM(\`noReferrerSearches\`) AS CHAR) AS \`noReferrerSearches\`,
              CAST(SUM(\`unknownSearches\`) AS CHAR) AS \`unknownSearches\`
            FROM \`reachCompanyDays\` WHERE ${between("dayUtc", window)}
            GROUP BY \`companyKey\` ORDER BY \`companyKey\` LIMIT ${REACH_WEEK_COMPANY_LIMIT + 1}`), companyWeekRow);
          if (companies.length > REACH_WEEK_COMPANY_LIMIT) throw new ReachStoreError("reach_store_read_failed");
          const days = rowsOf(await tx.execute(sql`SELECT \`dayUtc\`, \`hashKeyEpoch\`, \`distinctState\`, \`startedAt\`
            FROM \`reachCollectionDays\` WHERE ${between("dayUtc", window)} ORDER BY \`dayUtc\``), collectionDayRow);
          const earliest = rowsOf(await tx.execute(sql`SELECT \`startedAt\` FROM \`reachCollectionDays\` ORDER BY \`dayUtc\` LIMIT 1`), startedRow);
          const searchers = rowsOf(await tx.execute(sql`SELECT \`dayUtc\`, \`hashKeyEpoch\`, CAST(COUNT(DISTINCT \`searcherHash\`) AS CHAR) AS \`count\`
            FROM \`reachDailySearchers\` WHERE ${between("dayUtc", window)}
            GROUP BY \`dayUtc\`, \`hashKeyEpoch\` ORDER BY \`dayUtc\`, \`hashKeyEpoch\``), searcherCountRow);
          const first = earliest[0];
          return {
            companies: companies.map(parseCompanyWeek),
            collectionDays: days.map(parseCollectionDay),
            earliestStartedAt: first ? isoFromSql(first.startedAt) : null,
            searchers: searchers.map(parseSearcherCount),
          };
        }, { isolationLevel: "repeatable read", withConsistentSnapshot: true }); // drizzle joins options with a space, so READ ONLY cannot be combined here
      } catch (error) {
        if (error instanceof ReachStoreError) throw error;
        throw new ReachStoreError("reach_store_read_failed");
      }
    },
  };
}

/** The production store, or undefined when no database is configured (never an in-memory stand-in). */
export async function defaultReachStore(): Promise<ReachStore | undefined> {
  const db = await getDb();
  return db ? createReachStore(db) : undefined;
}
